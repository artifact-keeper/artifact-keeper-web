"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { toast } from "sonner";
import {
  createUploadSession,
  uploadChunk,
  getUploadSession,
  completeUploadSession,
  cancelUploadSession,
  UploadSessionExpiredError,
  ChecksumMismatchError,
} from "@/lib/api/uploads";
import type { CompleteResult, UploadSession } from "@/lib/api/uploads";
import { sha256Blob } from "@/lib/sha256-stream";
import { QuotaRefusalError } from "@/lib/quota";

// --- Types ---

export type UploadStatus =
  | "idle"
  | "hashing"
  | "uploading"
  | "paused"
  | "finalizing"
  | "complete"
  | "error";

export interface UploadProgress {
  bytesUploaded: number;
  totalBytes: number;
  chunksCompleted: number;
  chunksTotal: number;
  percentage: number;
  speed: number;
  eta: number;
}

export interface UseChunkedUploadOptions {
  repositoryKey: string;
  artifactPath?: string;
  chunkSize?: number;
  threshold?: number;
  onProgress?: (progress: UploadProgress) => void;
  onComplete?: (result: CompleteResult) => void;
  onError?: (error: Error) => void;
}

export interface UseChunkedUploadReturn {
  upload: (file: File, path?: string) => Promise<void>;
  pause: () => void;
  resume: () => void;
  cancel: () => void;
  /** Forget a failed upload. Does nothing in any other state. */
  reset: () => void;
  progress: UploadProgress;
  status: UploadStatus;
  error: Error | null;
  hasPendingSession: (file: File, path?: string) => boolean;
}

// --- Constants ---

const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024; // 8MB
const DEFAULT_THRESHOLD = 100 * 1024 * 1024; // 100MB
const SPEED_WINDOW_SIZE = 5;
const MAX_CHUNK_RETRIES = 3;

// --- Helpers ---

function sessionStorageKey(repoKey: string, path: string): string {
  return `upload-session-${repoKey}-${path}`;
}

function saveSession(
  repoKey: string,
  path: string,
  sessionId: string,
  checksum: string
): void {
  try {
    localStorage.setItem(
      sessionStorageKey(repoKey, path),
      JSON.stringify({ sessionId, checksum, savedAt: Date.now() })
    );
  } catch {
    // localStorage might be full or unavailable
  }
}

function loadSession(
  repoKey: string,
  path: string
): { sessionId: string; checksum?: string; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(sessionStorageKey(repoKey, path));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function clearSession(repoKey: string, path: string): void {
  try {
    localStorage.removeItem(sessionStorageKey(repoKey, path));
  } catch {
    // ignore
  }
}

/**
 * SHA-256 of the whole file, read one slice at a time (#887). Never call
 * `file.arrayBuffer()` here: a browser cannot read a file of 2 GiB or more
 * into one buffer and rejects it with `NotReadableError`.
 */
function computeSha256(
  file: File,
  signal: { aborted: boolean }
): Promise<string> {
  return sha256Blob(file, { signal });
}

const INITIAL_PROGRESS: UploadProgress = {
  bytesUploaded: 0,
  totalBytes: 0,
  chunksCompleted: 0,
  chunksTotal: 0,
  percentage: 0,
  speed: 0,
  eta: 0,
};

// --- Hook ---

export function useChunkedUpload(
  options: UseChunkedUploadOptions
): UseChunkedUploadReturn {
  const {
    repositoryKey,
    artifactPath: defaultPath,
    chunkSize: requestedChunkSize = DEFAULT_CHUNK_SIZE,
    threshold = DEFAULT_THRESHOLD,
    onProgress,
    onComplete,
    onError,
  } = options;

  const [status, setStatus] = useState<UploadStatus>("idle");
  const [progress, setProgress] = useState<UploadProgress>(INITIAL_PROGRESS);
  const [error, setError] = useState<Error | null>(null);

  // Refs for controlling the upload loop
  const pausedRef = useRef(false);
  // One controller per run: a cancelled run stops for good and cannot change
  // the state of a later one (#1501).
  const runRef = useRef<AbortController | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const activePathRef = useRef<string>("");

  const updateProgress = useCallback(
    (p: UploadProgress) => {
      setProgress(p);
      onProgress?.(p);
    },
    [onProgress]
  );

  const hasPendingSession = useCallback(
    (file: File, path?: string): boolean => {
      const effectivePath = path || defaultPath || file.name;
      if (file.size < threshold) return false;
      const saved = loadSession(repositoryKey, effectivePath);
      if (!saved) return false;
      // Sessions older than 23 hours are likely expired (server TTL is 24h)
      const MAX_AGE = 23 * 60 * 60 * 1000;
      return Date.now() - saved.savedAt < MAX_AGE;
    },
    [repositoryKey, defaultPath, threshold]
  );

  const uploadChunks = useCallback(
    async (
      file: File,
      sessionId: string,
      effectivePath: string,
      actualChunkSize: number,
      totalChunks: number,
      startFromChunk: number,
      initialBytesUploaded: number,
      signal: AbortSignal
    ): Promise<void> => {
      const speedSamples: { bytes: number; ms: number }[] = [];
      let bytesUploaded = initialBytesUploaded;

      const waitWhilePaused = async () => {
        if (signal.aborted || !pausedRef.current) return;
        setStatus("paused");
        await new Promise<void>((resolve) => {
          const interval = setInterval(() => {
            if (!pausedRef.current || signal.aborted) {
              clearInterval(interval);
              resolve();
            }
          }, 200);
        });
        if (!signal.aborted) setStatus("uploading");
      };

      for (let i = startFromChunk; i < totalChunks; i++) {
        // Check pause/cancel between chunks
        await waitWhilePaused();
        if (signal.aborted) return;

        const start = i * actualChunkSize;
        const end = Math.min(start + actualChunkSize, file.size);
        const blob = file.slice(start, end);

        // Retry logic for individual chunks
        let lastError: Error | null = null;
        for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt++) {
          try {
            const chunkStart = performance.now();
            await uploadChunk(sessionId, start, end, file.size, blob, signal);
            if (signal.aborted) return;
            const chunkMs = performance.now() - chunkStart;
            const chunkBytes = end - start;

            // Rolling window for speed calculation
            speedSamples.push({ bytes: chunkBytes, ms: chunkMs });
            if (speedSamples.length > SPEED_WINDOW_SIZE) {
              speedSamples.shift();
            }

            bytesUploaded += chunkBytes;
            const totalSampleBytes = speedSamples.reduce(
              (sum, s) => sum + s.bytes,
              0
            );
            const totalSampleMs = speedSamples.reduce(
              (sum, s) => sum + s.ms,
              0
            );
            const speed =
              totalSampleMs > 0
                ? (totalSampleBytes / totalSampleMs) * 1000
                : 0;
            const remaining = file.size - bytesUploaded;
            const eta = speed > 0 ? remaining / speed : 0;

            updateProgress({
              bytesUploaded,
              totalBytes: file.size,
              chunksCompleted: i + 1,
              chunksTotal: totalChunks,
              percentage: Math.round((bytesUploaded * 100) / file.size),
              speed,
              eta,
            });

            lastError = null;
            break;
          } catch (err) {
            if (signal.aborted) return;
            // A quota or size refusal will not change on retry.
            if (err instanceof QuotaRefusalError) {
              throw err;
            }
            // Don't retry expired sessions
            if (err instanceof UploadSessionExpiredError) {
              clearSession(repositoryKey, effectivePath);
              sessionIdRef.current = null;
              throw err;
            }
            lastError =
              err instanceof Error ? err : new Error("Chunk upload failed");
            if (attempt < MAX_CHUNK_RETRIES - 1) {
              await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
              if (signal.aborted) return;
            }
          }
        }

        if (lastError) {
          throw lastError;
        }
      }

      // Paused during the last chunk: do not publish before Resume (#1503)
      await waitWhilePaused();
      if (signal.aborted) return;

      // All chunks uploaded, finalize. From here on leaving the page no longer
      // stops the run, the server publishes the file on its own.
      runRef.current = null;
      setStatus("finalizing");
      const result = await completeUploadSession(sessionId);
      clearSession(repositoryKey, effectivePath);
      sessionIdRef.current = null;

      updateProgress({
        bytesUploaded: file.size,
        totalBytes: file.size,
        chunksCompleted: totalChunks,
        chunksTotal: totalChunks,
        percentage: 100,
        speed: 0,
        eta: 0,
      });

      setStatus("complete");
      onComplete?.(result);
    },
    [repositoryKey, updateProgress, onComplete]
  );

  const upload = useCallback(
    async (file: File, path?: string): Promise<void> => {
      const effectivePath = path || defaultPath || file.name;
      activePathRef.current = effectivePath;
      pausedRef.current = false;
      setError(null);

      // Small files use existing single-request upload (caller handles this)
      if (file.size < threshold) {
        return;
      }

      runRef.current?.abort();
      const run = new AbortController();
      runRef.current = run;
      const { signal } = run;
      // Cancel must not reach the session of an earlier, failed upload.
      sessionIdRef.current = null;

      try {
        // Compute SHA256 for the full file
        setStatus("hashing");
        updateProgress({ ...INITIAL_PROGRESS, totalBytes: file.size });

        const checksum = await computeSha256(file, signal);
        if (signal.aborted) return;

        setStatus("uploading");

        // Try to resume an existing session, or create a new one
        let sessionId: string;
        let actualChunkSize = requestedChunkSize;
        let totalChunks: number;
        let startFromChunk = 0;
        let initialBytesUploaded = 0;

        const saved = loadSession(repositoryKey, effectivePath);
        let existing: UploadSession | null = null;
        // Resume only the same content (#1414). The session status has no
        // checksum, so compare with the one saved when the session was created.
        if (saved?.checksum === checksum) {
          sessionIdRef.current = saved.sessionId;
          try {
            existing = await getUploadSession(saved.sessionId);
          } catch (err) {
            // Start over only when the server says that the session is gone. If
            // it cannot be reached, keep the session for the next try (#1502).
            if (!(err instanceof UploadSessionExpiredError)) throw err;
          }
          if (signal.aborted) return;
        }

        if (
          saved &&
          existing?.status === "in_progress" &&
          existing.total_size === file.size
        ) {
          sessionId = saved.sessionId;
          totalChunks = existing.chunks_total;
          startFromChunk = existing.chunks_completed;
          initialBytesUploaded = existing.bytes_received;
        } else {
          // No session, or a stale or mismatched one: create new
          clearSession(repositoryKey, effectivePath);
          const created = await createUploadSession({
            repository_key: repositoryKey,
            artifact_path: effectivePath,
            total_size: file.size,
            checksum_sha256: checksum,
            chunk_size: requestedChunkSize,
            content_type: file.type || "application/octet-stream",
          });
          sessionId = created.session_id;
          actualChunkSize = created.chunk_size;
          totalChunks = created.chunk_count;
          // Cancelled while the session was being created.
          if (signal.aborted) {
            await cancelUploadSession(sessionId);
            return;
          }
        }

        sessionIdRef.current = sessionId;
        saveSession(repositoryKey, effectivePath, sessionId, checksum);

        updateProgress({
          bytesUploaded: initialBytesUploaded,
          totalBytes: file.size,
          chunksCompleted: startFromChunk,
          chunksTotal: totalChunks,
          percentage:
            file.size > 0
              ? Math.round((initialBytesUploaded * 100) / file.size)
              : 0,
          speed: 0,
          eta: 0,
        });

        await uploadChunks(
          file,
          sessionId,
          effectivePath,
          actualChunkSize,
          totalChunks,
          startFromChunk,
          initialBytesUploaded,
          signal
        );
      } catch (err) {
        if (signal.aborted) return;
        const uploadError =
          err instanceof Error ? err : new Error("Upload failed");

        // Provide user-friendly messages for known error types
        if (err instanceof ChecksumMismatchError) {
          setError(
            new Error(
              "File checksum does not match. The file may have changed during upload."
            )
          );
        } else if (err instanceof UploadSessionExpiredError) {
          clearSession(repositoryKey, effectivePath);
          setError(
            new Error(
              "Upload session expired. Please try again."
            )
          );
        } else {
          setError(uploadError);
        }

        runRef.current = null;
        setStatus("error");
        onError?.(uploadError);
        throw uploadError;
      }
    },
    [
      repositoryKey,
      defaultPath,
      requestedChunkSize,
      threshold,
      updateProgress,
      uploadChunks,
      onError,
    ]
  );

  // Leaving the page removes the controls of the upload, so stop it as well: a
  // hidden run could not be cancelled, and resuming would start a second one
  // next to it (#1397). The saved session stays for the resume.
  useEffect(
    () => () => {
      if (!runRef.current) return;
      runRef.current.abort();
      runRef.current = null;
      toast.warning(
        "The upload was stopped because you left the page. Choose the same file again to continue it."
      );
    },
    []
  );

  const pause = useCallback(() => {
    if (status === "uploading") {
      pausedRef.current = true;
      setStatus("paused");
    }
  }, [status]);

  const resume = useCallback(() => {
    if (status === "paused") {
      pausedRef.current = false;
      setStatus("uploading");
    }
  }, [status]);

  const cancel = useCallback(async () => {
    runRef.current?.abort();
    runRef.current = null;
    pausedRef.current = false;

    // Reset before the request: the next upload may start while it is pending.
    const sessionId = sessionIdRef.current;
    if (sessionId) {
      clearSession(repositoryKey, activePathRef.current);
      sessionIdRef.current = null;
    }
    setStatus("idle");
    setProgress(INITIAL_PROGRESS);
    setError(null);

    if (sessionId) {
      try {
        await cancelUploadSession(sessionId);
      } catch {
        // Best-effort cancel
      }
    }
  }, [repositoryKey]);

  const reset = useCallback(() => {
    setStatus((current) => (current === "error" ? "idle" : current));
    setError(null);
  }, []);

  return {
    upload,
    pause,
    resume,
    cancel,
    reset,
    progress,
    status,
    error,
    hasPendingSession,
  };
}
