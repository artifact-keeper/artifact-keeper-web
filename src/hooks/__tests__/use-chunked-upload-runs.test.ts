// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

// Tests of the upload loop over time, with the real React. The mocked-React
// suite next to this file covers the single steps.

vi.mock("@/lib/api/uploads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/uploads")>()),
  createUploadSession: vi.fn(),
  uploadChunk: vi.fn(),
  getUploadSession: vi.fn(),
  completeUploadSession: vi.fn(),
  cancelUploadSession: vi.fn(),
}));
// The checksum stands for the content: one per file name.
vi.mock("@/lib/sha256-stream", () => ({
  sha256Blob: async (file: File) => `sha-${file.name}`,
}));

vi.mock("sonner", () => ({ toast: { warning: vi.fn() } }));

import { toast } from "sonner";
import * as uploads from "@/lib/api/uploads";
import { useChunkedUpload } from "../use-chunked-upload";

const api = vi.mocked(uploads);
const STORAGE_KEY = "upload-session-repo-p.bin";
const CHUNK = 1000;

function makeFile(name: string, chunks = 2): File {
  return new File([new Uint8Array(CHUNK * chunks)], name);
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useChunkedUpload runs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    localStorage.clear();
    let sessions = 0;
    api.createUploadSession.mockImplementation(async ({ total_size }) => ({
      session_id: `sess-${++sessions}`,
      chunk_count: total_size / CHUNK,
      chunk_size: CHUNK,
      expires_at: "2027-01-02T00:00:00Z",
    }));
    api.uploadChunk.mockResolvedValue({} as uploads.ChunkResult);
    api.completeUploadSession.mockResolvedValue({} as uploads.CompleteResult);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function setup() {
    const onComplete = vi.fn();
    const hook = renderHook(() =>
      useChunkedUpload({ repositoryKey: "repo", threshold: 1, chunkSize: CHUNK, onComplete })
    );
    const start = async (file: File) => {
      act(() => {
        hook.result.current.upload(file, "p.bin").catch(() => {});
      });
      await wait();
    };
    return { ...hook, onComplete, start };
  }

  it("keeps a cancelled run away from the next one (#1501)", async () => {
    const firstChunk = deferred<uploads.ChunkResult>();
    const firstCancel = deferred();
    api.uploadChunk
      .mockReturnValueOnce(firstChunk.promise)
      .mockReturnValue(new Promise(() => {}));
    api.cancelUploadSession.mockReturnValueOnce(firstCancel.promise);
    const { result, start } = setup();

    await start(makeFile("a"));
    act(() => void result.current.cancel());
    expect(api.uploadChunk.mock.calls[0][5]?.aborted).toBe(true);
    await start(makeFile("a"));

    // The old chunk fails and the old DELETE answers while the new run is on.
    firstChunk.reject(new Error("invalid session status: cancelled"));
    firstCancel.resolve();
    await wait(10_000);

    expect(api.uploadChunk.mock.calls.map(([id]) => id)).toEqual(["sess-1", "sess-2"]);
    expect(result.current.status).toBe("uploading");
    expect(result.current.error).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toContain("sess-2");

    act(() => void result.current.cancel());
    expect(api.cancelUploadSession).toHaveBeenLastCalledWith("sess-2");
    expect(result.current.status).toBe("idle");
  });

  it("does not finalize while paused during the last chunk (#1503)", async () => {
    const chunk = deferred<uploads.ChunkResult>();
    api.uploadChunk.mockReturnValueOnce(chunk.promise);
    const { result, start } = setup();

    await start(makeFile("a", 1));
    act(() => result.current.pause());
    chunk.resolve({} as uploads.ChunkResult);
    await wait(5000);
    expect(result.current.status).toBe("paused");
    expect(api.completeUploadSession).not.toHaveBeenCalled();

    act(() => result.current.resume());
    await wait(500);
    expect(api.completeUploadSession).toHaveBeenCalledWith("sess-1");
    expect(result.current.status).toBe("complete");
  });

  /** A session saved by an earlier, interrupted upload of the file "a". */
  function saveSession(extra: object = { checksum: "sha-a" }) {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ sessionId: "sess-saved", savedAt: Date.now(), ...extra })
    );
  }

  /** The saved session as the server reports it, with one of two chunks. */
  const savedStatus = {
    session_id: "sess-saved",
    status: "in_progress",
    total_size: 2 * CHUNK,
    bytes_received: CHUNK,
    chunks_completed: 1,
    chunks_total: 2,
  } as uploads.UploadSession;

  it("keeps the saved session while the server is unreachable (#1502)", async () => {
    saveSession();
    api.getUploadSession.mockRejectedValueOnce(new Error("Failed to fetch"));
    const { result, start } = setup();

    await start(makeFile("a"));
    expect(result.current.status).toBe("error");
    expect(api.createUploadSession).not.toHaveBeenCalled();

    api.getUploadSession.mockResolvedValueOnce(savedStatus);
    await start(makeFile("a"));
    expect(api.createUploadSession).not.toHaveBeenCalled();
    expect(api.uploadChunk).toHaveBeenCalledTimes(1);
    expect(api.completeUploadSession).toHaveBeenCalledWith("sess-saved");
  });

  it("starts over when the server says that the saved session is gone", async () => {
    saveSession();
    api.getUploadSession.mockRejectedValueOnce(
      new uploads.UploadSessionExpiredError("sess-saved")
    );
    const { start } = setup();

    await start(makeFile("a"));
    expect(api.completeUploadSession).toHaveBeenCalledWith("sess-1");
  });

  it.each([
    ["another file of the same size", { checksum: "sha-a" }],
    ["a session saved without a checksum", {}],
  ])("does not resume %s (#1414)", async (_label, extra) => {
    saveSession(extra);
    api.getUploadSession.mockResolvedValue({
      ...savedStatus,
      bytes_received: 2 * CHUNK,
      chunks_completed: 2,
    });
    const { start } = setup();

    await start(makeFile("b"));
    expect(api.createUploadSession).toHaveBeenCalledWith(
      expect.objectContaining({ checksum_sha256: "sha-b" })
    );
    expect(api.uploadChunk).toHaveBeenCalledTimes(2);
    expect(api.completeUploadSession).toHaveBeenCalledWith("sess-1");
  });

  it("resumes its own interrupted upload of the same file (#1414)", async () => {
    api.uploadChunk.mockRejectedValue(new Error("Failed to fetch"));
    const { start } = setup();
    await start(makeFile("a"));
    await wait(10_000);

    api.uploadChunk.mockResolvedValue({} as uploads.ChunkResult);
    api.getUploadSession.mockResolvedValue(savedStatus);
    await start(makeFile("a"));
    expect(api.getUploadSession).toHaveBeenCalledWith("sess-1");
    expect(api.createUploadSession).toHaveBeenCalledTimes(1);
    expect(api.completeUploadSession).toHaveBeenCalledWith("sess-1");
  });

  it("reset clears a failed upload and leaves a running one alone (#1399)", async () => {
    api.createUploadSession.mockRejectedValueOnce(new Error("refused"));
    const { result, start } = setup();
    await start(makeFile("a"));
    expect(result.current.status).toBe("error");
    act(() => result.current.reset());
    expect(result.current.status).toBe("idle");
    expect(result.current.error).toBeNull();

    api.uploadChunk.mockReturnValue(new Promise(() => {}));
    await start(makeFile("a"));
    act(() => result.current.reset());
    expect(result.current.status).toBe("uploading");
  });

  it("stops on unmount and keeps the session for a resume (#1397)", async () => {
    const chunk = deferred<uploads.ChunkResult>();
    api.uploadChunk.mockReturnValueOnce(chunk.promise);
    const { unmount, start } = setup();
    await start(makeFile("a"));

    unmount();
    expect(api.uploadChunk.mock.calls[0][5]?.aborted).toBe(true);
    expect(toast.warning).toHaveBeenCalledTimes(1);
    chunk.reject(new Error("aborted"));
    await wait(10_000);
    expect(api.uploadChunk).toHaveBeenCalledTimes(1);
    expect(api.completeUploadSession).not.toHaveBeenCalled();
    expect(api.cancelUploadSession).not.toHaveBeenCalled();
    expect(localStorage.getItem(STORAGE_KEY)).toContain("sess-1");
  });

  it("finishes an upload that is already being finalized on unmount (#1397)", async () => {
    const complete = deferred<uploads.CompleteResult>();
    api.completeUploadSession.mockReturnValueOnce(complete.promise);
    const { unmount, onComplete, start } = setup();
    await start(makeFile("a"));

    unmount();
    expect(toast.warning).not.toHaveBeenCalled();
    complete.resolve({} as uploads.CompleteResult);
    await wait();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
