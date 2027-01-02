import { parseRetryAfter } from '@/lib/sign-in-guards';

/**
 * Bounded retry for a backend that is shedding load or briefly unavailable
 * (#1281).
 *
 * From backend 1.13.0 these answers are on by default:
 * - the database admission gate answers `503` with `code: "POOL_EXHAUSTED"`
 *   and a `Retry-After` of 1 to 30 seconds instead of waiting for a pool slot
 *   (artifact-keeper#4182); `DATABASE_UNAVAILABLE` is the same status when the
 *   database could not answer;
 * - a virtual repository answers `503` with `Retry-After: 1` while a member is
 *   down (artifact-keeper#5620);
 * - a Remote whose upstream circuit breaker is open can answer a retryable
 *   `503` (artifact-keeper#5013).
 *
 * Only GET and HEAD are retried here, never a mutation: an upload or a delete
 * may not be idempotent, so a shed mutation surfaces as an error whose
 * message says when to try again (`apiErrorHint`). TanStack Query does not
 * retry these statuses again on top (`shouldRetryQuery`), so one request
 * waits at most `MAX_TOTAL_RETRY_WAIT_MS`.
 */

/** Statuses that mean "busy, come back later" rather than "failed". */
export const OVERLOAD_STATUSES: ReadonlySet<number> = new Set([429, 503]);

/** `503` body codes the backend documents as safe to retry. */
export const RETRYABLE_503_CODES: ReadonlySet<string> = new Set([
  'POOL_EXHAUSTED',
  'DATABASE_UNAVAILABLE',
]);

/** Retries after the first attempt. */
export const MAX_OVERLOAD_RETRIES = 2;
/** A longer `Retry-After` is not waited out; the error is shown instead. */
export const MAX_RETRY_DELAY_MS = 10_000;
/** Total time one request may spend waiting across its retries. */
export const MAX_TOTAL_RETRY_WAIT_MS = 15_000;
/** Wait for a retryable `503` that carries no `Retry-After`. */
export const DEFAULT_RETRY_DELAY_MS = 1_000;

export function isOverloadStatus(status: number | undefined | null): boolean {
  return typeof status === 'number' && OVERLOAD_STATUSES.has(status);
}

export function isIdempotentMethod(method: string | undefined): boolean {
  const m = (method ?? 'GET').toUpperCase();
  return m === 'GET' || m === 'HEAD';
}

/** `Retry-After` of a response in seconds, when present and usable. */
export function retryAfterSeconds(response: Response): number | undefined {
  // Test doubles and some proxies hand back responses without headers.
  return parseRetryAfter(response.headers?.get?.('Retry-After'));
}

function bodyField(text: string, field: 'code' | 'message'): string | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object') {
      const value = (parsed as Record<string, unknown>)[field];
      if (typeof value === 'string') return value;
    }
  } catch {
    // not JSON
  }
  return undefined;
}

/** The `code` of a `{ code, message }` JSON body, or undefined. */
export function bodyCode(text: string): string | undefined {
  return bodyField(text, 'code');
}

/** The `message` of a `{ code, message }` JSON body, or undefined when missing or empty. */
export function bodyMessage(text: string): string | undefined {
  return bodyField(text, 'message') || undefined;
}

/**
 * How long to wait before retrying `response`, in milliseconds, or null when
 * it should not be retried: not a `429` / `503`, or a `429` or unknown `503`
 * without a `Retry-After`.
 */
export async function overloadRetryDelay(response: Response): Promise<number | null> {
  if (!isOverloadStatus(response.status)) return null;
  const retryAfter = retryAfterSeconds(response);
  if (retryAfter !== undefined) return retryAfter * 1000;
  if (response.status !== 503) return null;
  let text = '';
  try {
    text = await response.clone().text();
  } catch {
    // unreadable body: no code
  }
  const code = bodyCode(text);
  return code !== undefined && RETRYABLE_503_CODES.has(code) ? DEFAULT_RETRY_DELAY_MS : null;
}

function defaultSleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

export interface OverloadRetryOptions {
  /** Request method; anything but GET / HEAD is returned as is. */
  method?: string;
  /** Stops waiting (and retrying) when the caller gives up on the request. */
  signal?: AbortSignal | null;
  /** Test seam. */
  sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
}

/**
 * Given the response to a first attempt, retry `send` while the backend says
 * it is overloaded, honouring `Retry-After`, at most `MAX_OVERLOAD_RETRIES`
 * times and `MAX_TOTAL_RETRY_WAIT_MS` in all. Returns the last response,
 * which is still the `503` / `429` when the retries ran out.
 */
export async function retryOverloaded(
  first: Response,
  send: () => Promise<Response>,
  options: OverloadRetryOptions = {},
): Promise<Response> {
  if (!isIdempotentMethod(options.method)) return first;
  const sleep = options.sleep ?? defaultSleep;
  let response = first;
  let waited = 0;
  for (let attempt = 0; attempt < MAX_OVERLOAD_RETRIES; attempt++) {
    const delay = await overloadRetryDelay(response);
    if (delay === null) break;
    if (delay > MAX_RETRY_DELAY_MS || waited + delay > MAX_TOTAL_RETRY_WAIT_MS) break;
    if (options.signal?.aborted) break;
    await sleep(delay, options.signal);
    if (options.signal?.aborted) break;
    waited += delay;
    response = await send();
  }
  return response;
}

/** `send`, then `retryOverloaded` on its response. */
export async function fetchWithOverloadRetry(
  send: () => Promise<Response>,
  options: OverloadRetryOptions = {},
): Promise<Response> {
  return retryOverloaded(await send(), send, options);
}

/**
 * Copy the status and `Retry-After` of an overloaded response onto the error
 * the SDK throws. The SDK throws only the response body, so without this the
 * message code could not tell a shed request from any other failure, nor say
 * how long to wait. Same field names as `unwrapSignIn`: `status`, and
 * `retryAfter` in seconds.
 */
export function withOverloadInfo(error: unknown, response: Response | undefined): unknown {
  if (!response || !isOverloadStatus(response.status)) return error;
  const base: Record<string, unknown> =
    error !== null && typeof error === 'object' && !Array.isArray(error)
      ? { ...(error as Record<string, unknown>) }
      : typeof error === 'string' && error.length > 0
        ? { message: error }
        : {};
  // A body with its own `status` (the degraded /health body, #456) keeps it.
  if (!('status' in base)) base.status = response.status;
  const retryAfter = retryAfterSeconds(response);
  if (retryAfter !== undefined) base.retryAfter = retryAfter;
  return base;
}

/**
 * Whether a thrown value is an overload answer (`429` / `503`) that the
 * fetch layer has already retried: an `ApiError` or an SDK error passed
 * through `withOverloadInfo`.
 */
export function isOverloadError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  return isOverloadStatus((error as { status?: unknown }).status as number);
}

/** Seconds to wait from an overload error, when the backend said. */
export function overloadRetryAfter(error: unknown): number | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  const value = (error as { retryAfter?: unknown }).retryAfter;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * TanStack Query `retry` for queries: the previous default of one retry,
 * except for an overload error, which the fetch layer already retried after
 * `Retry-After`; retrying it again would stack a second round of requests on
 * a server that asked for fewer.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (isOverloadError(error)) return false;
  return failureCount < 1;
}

/** Longest wait between session checks while the server is busy. */
export const MAX_SESSION_RETRY_SECONDS = 30;

/**
 * Seconds before the auth provider checks the session again after a busy
 * answer: the server's Retry-After when it sent one, else 2, 4, 8 ... by
 * attempt, between 1 and `MAX_SESSION_RETRY_SECONDS`.
 */
export function sessionRetryDelay(retryAfter: number | undefined, attempt: number): number {
  const seconds = retryAfter ?? 2 ** (attempt + 1);
  return Math.min(MAX_SESSION_RETRY_SECONDS, Math.max(1, Math.ceil(seconds)));
}
