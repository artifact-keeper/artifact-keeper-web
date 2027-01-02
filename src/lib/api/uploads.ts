import '@/lib/sdk-client';
import {
  createSession as sdkCreateSession,
  getSessionStatus as sdkGetSessionStatus,
  complete as sdkComplete,
  cancel as sdkCancel,
} from '@artifact-keeper/sdk';
import type {
  CreateSessionRequest,
  CreateSessionResponse,
  SessionStatusResponse,
  ChunkResponse,
  CompleteResponse,
} from '@artifact-keeper/sdk';
import { getActiveInstanceBaseUrl, CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from '@/lib/sdk-client';
import { assertData, fetchWithSession } from '@/lib/api/fetch';
import { quotaRefusalFrom } from '@/lib/quota';

// --- Re-export SDK types under the names the rest of the codebase expects ---

export type { CreateSessionResponse };

/** Alias for the SDK's SessionStatusResponse, matching the old hand-rolled type. */
export type UploadSession = SessionStatusResponse;

/** Alias kept for backward compatibility with the hook's public interface. */
export type CompleteResult = CompleteResponse;

/** Alias kept for backward compatibility. */
export type ChunkResult = ChunkResponse;

/** Parameters for creating an upload session (maps to CreateSessionRequest). */
export type CreateSessionParams = CreateSessionRequest;

// --- Custom error classes (not provided by the SDK) ---

export class UploadSessionExpiredError extends Error {
  constructor(sessionId: string) {
    super(`Upload session ${sessionId} has expired`);
    this.name = 'UploadSessionExpiredError';
  }
}

export class ChecksumMismatchError extends Error {
  constructor() {
    super('File checksum does not match. The file may have changed during upload.');
    this.name = 'ChecksumMismatchError';
  }
}

// --- Helpers ---

function errorMessage(error: unknown): string {
  const fallback =
    error && typeof error === 'object' ? 'the server gave no reason' : String(error);
  return bodyText(error) ?? fallback;
}

/**
 * The human-readable text of a backend error body. Upload-service errors are
 * `{ error }` while `AppError` responses are `{ code, message }`, so read both.
 */
function bodyText(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const { error: err, message } = error as Record<string, unknown>;
  const text = typeof err === 'string' && err.trim() ? err : message;
  return typeof text === 'string' && text.trim() ? text : undefined;
}

/**
 * A 409 from completion is a checksum mismatch only when the body says so
 * (`UploadError::ChecksumMismatch` renders "checksum mismatch: expected …").
 * Since artifact-keeper#4015 the same status also means the path holds an
 * immutable version, and neither body carries a distinguishing `code`.
 */
function isChecksumMismatch(error: unknown): boolean {
  return /checksum mismatch/i.test(bodyText(error) ?? '');
}

// --- API Functions ---

export async function createUploadSession(
  params: CreateSessionParams
): Promise<CreateSessionResponse> {
  const { data, error, response } = await sdkCreateSession({ body: params });
  if (error) {
    const refusal = response ? quotaRefusalFrom(response.status, error) : null;
    if (refusal) throw refusal;
    throw new Error(`Failed to create upload session: ${errorMessage(error)}`);
  }
  const session = assertData(data, 'createUploadSession');
  // Only a request that asks for deduplication is answered without a session.
  if (!('session_id' in session)) {
    throw new Error('Failed to create upload session: the server returned no session');
  }
  return session;
}

/**
 * Upload a binary chunk. The SDK's uploadChunk declares body as never because
 * the OpenAPI spec uses application/octet-stream, which the generated client
 * cannot serialize. We keep a raw fetch call for this endpoint.
 */
export async function uploadChunk(
  sessionId: string,
  start: number,
  end: number,
  total: number,
  data: Blob,
  signal?: AbortSignal
): Promise<ChunkResult> {
  const url = `${getActiveInstanceBaseUrl()}/api/v1/uploads/${sessionId}`;
  const response = await fetchWithSession(url, () => fetch(url, {
    method: 'PATCH',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Range': `bytes ${start}-${end - 1}/${total}`,
      [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    },
    body: data,
    signal,
  }));
  if (!response.ok) {
    if (response.status === 410) {
      throw new UploadSessionExpiredError(sessionId);
    }
    const body = await response.text().catch(() => '');
    const refusal = quotaRefusalFrom(response.status, body);
    if (refusal) throw refusal;
    throw new Error(`Chunk upload failed (${response.status}): ${body}`);
  }
  return response.json() as Promise<ChunkResult>;
}

export async function getUploadSession(
  sessionId: string
): Promise<UploadSession> {
  const { data, error, response } = await sdkGetSessionStatus({
    path: { session_id: sessionId },
  });
  if (error) {
    // 404: the server has already removed the session.
    if (response?.status === 410 || response?.status === 404) {
      throw new UploadSessionExpiredError(sessionId);
    }
    throw new Error(
      `Failed to get upload session: ${errorMessage(error)}`
    );
  }
  return assertData(data, 'getUploadSession');
}

export async function completeUploadSession(
  sessionId: string
): Promise<CompleteResult> {
  const { data, error, response } = await sdkComplete({
    path: { session_id: sessionId },
  });
  if (error) {
    const refusal = response ? quotaRefusalFrom(response.status, error) : null;
    if (refusal) throw refusal;
    if (response?.status === 409) {
      if (isChecksumMismatch(error)) {
        throw new ChecksumMismatchError();
      }
      // Any other conflict (e.g. an immutable version already at this path)
      // is shown in the backend's own words.
      throw new Error(
        bodyText(error) ?? 'Failed to finalize upload (HTTP 409 Conflict)'
      );
    }
    if (response?.status === 410) {
      throw new UploadSessionExpiredError(sessionId);
    }
    throw new Error(
      `Failed to finalize upload: ${errorMessage(error)}`
    );
  }
  const result = assertData(data, 'completeUploadSession');
  // Only a request with `Prefer: respond-async` is answered with a status to poll.
  if ('session_id' in result) {
    throw new Error('Failed to finalize upload: the server is still processing it');
  }
  return result;
}

export async function cancelUploadSession(
  sessionId: string
): Promise<void> {
  const { error } = await sdkCancel({
    path: { session_id: sessionId },
  });
  if (error) {
    throw new Error(
      `Failed to cancel upload: ${errorMessage(error)}`
    );
  }
}
