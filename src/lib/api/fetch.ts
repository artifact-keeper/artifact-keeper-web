import {
  getActiveInstanceBaseUrl,
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  goToPasswordChange,
  renewSession,
} from '@/lib/sdk-client';
import {
  fetchWithOverloadRetry,
  isOverloadStatus,
  retryAfterSeconds,
} from '@/lib/api/overload';

/**
 * Throw if a successful SDK response had no body when the caller expects one.
 * SDK response types model `data` as `T | undefined` so the success-path needs
 * an explicit assertion for callers that aren't OK with `undefined`.
 *
 * Rejects `undefined`, `null`, and `''` (an empty string body almost never
 * represents a meaningful payload — it's typically a proxy or misconfigured
 * endpoint returning 200 with no JSON). Other falsy values like `0`, `false`,
 * and `[]` are valid payloads and are returned unchanged.
 */
export function assertData<T>(data: T | undefined, context: string): T {
  if (data === undefined || data === null || (data as unknown) === '') {
    throw new Error(`Empty response body for ${context}`);
  }
  return data;
}

/**
 * Narrow a free-form `string` from the SDK to a known string-literal union.
 * Returns `fallback` for unrecognized values. Use this at the SDK-to-local
 * type boundary so a backend value the web doesn't model yet renders as the
 * fallback rather than crashing. Pass `warn` to surface unknown values in
 * the console — recommended whenever the fallback could mask a real bug.
 */
export function narrowEnum<T extends string>(
  value: string,
  allowed: ReadonlySet<T>,
  fallback: T,
  warn?: string,
): T {
  if (allowed.has(value as T)) return value as T;
  if (warn) console.warn(warn);
  return fallback;
}

/**
 * A non-2xx response from `apiFetch`, carrying the status and raw body so
 * callers can branch on them without parsing the message.
 *
 * The message is byte-identical to the plain `Error` this replaced
 * (`API error <status>: <body>`) because callers already match on it, e.g.
 * `versions.ts` normalizes a 404 to an empty list via a regex over
 * `err.message`. Existing consumers keep working unchanged; new code should
 * read `.status` and `.body` instead.
 */
export class ApiError extends Error {
  /** HTTP status code of the failing response. */
  readonly status: number;
  /** Raw response body text. Empty string when the body could not be read. */
  readonly body: string;
  /**
   * Seconds from the `Retry-After` header of a `429` / `503`, when present
   * (#1281). Same name as on the sign-in errors (`unwrapSignIn`).
   */
  readonly retryAfter?: number;

  constructor(status: number, body: string, retryAfter?: number) {
    super(`API error ${status}: ${body}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}

/**
 * The backend's own message text out of an `ApiError` body, which is the
 * `{ code, message }` JSON every `AppError` serializes to. Returns null for
 * anything else (an HTML error page, an empty body, a non-`ApiError`).
 *
 * `ApiError.message` deliberately keeps its `API error <status>: <raw body>`
 * envelope for the callers that match on it, so a surface that wants to show
 * the server's refusal verbatim — an out-of-range token expiry, a policy the
 * backend rejected as inconsistent — reads it through here instead.
 */
export function apiErrorMessage(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(error.body);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;
  const message = (parsed as { message?: unknown }).message;
  return typeof message === 'string' && message.length > 0 ? message : null;
}

/**
 * Build a query string from optional params, dropping `undefined` and `''` so
 * an unset filter is omitted rather than sent as an empty value. Returns `''`
 * when nothing is set, so it can be appended to a path unconditionally.
 */
export function queryString(
  params: Record<string, string | number | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

/**
 * `send`, and once more after a session refresh when the answer is a 401 for an
 * expired access token, as the SDK client does (#1381). A 428 leads to the
 * password form (#1408).
 */
export async function fetchWithSession(
  url: string,
  send: () => Promise<Response>,
): Promise<Response> {
  const sentAt = performance.now();
  const response = await send();
  if (response.status === 428) goToPasswordChange(url);
  if (response.status !== 401) return response;
  const body = await response.clone().text().catch(() => '');
  return (await renewSession(url, body, sentAt)) ? send() : response;
}

/**
 * Shared fetch wrapper for API modules that don't use the generated SDK.
 * Adds base URL resolution, JSON headers, credentials, and error handling.
 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getActiveInstanceBaseUrl()}${path}`;
  const { headers: callerHeaders, ...rest } = init ?? {};

  // Build headers with defaults first so caller values take precedence.
  const headers = new Headers({
    'Content-Type': 'application/json',
    [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
  });
  const incoming = new Headers(callerHeaders);
  incoming.forEach((value, key) => {
    headers.set(key, value);
  });

  // GET and HEAD are retried after Retry-After while the backend sheds load
  // (#1281); mutations are sent once.
  const response = await fetchWithSession(url, () =>
    fetchWithOverloadRetry(
      () =>
        fetch(url, {
          credentials: 'include',
          ...rest,
          headers,
        }),
      { method: rest.method, signal: rest.signal },
    ),
  );
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const retryAfter = isOverloadStatus(response.status)
      ? retryAfterSeconds(response)
      : undefined;
    throw new ApiError(response.status, body, retryAfter);
  }
  if (response.status === 204) return undefined as T;

  // Guard against empty response bodies (e.g. 200 with no content, or a 204
  // that was rewritten to 200 by the Next.js middleware proxy). Calling
  // response.json() on an empty body throws a SyntaxError which would cause
  // mutations to appear to fail even though the server processed the request.
  const text = await response.text();
  if (!text.trim()) return undefined as T;
  return JSON.parse(text) as T;
}
