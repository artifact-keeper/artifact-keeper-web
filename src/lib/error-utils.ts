/**
 * Centralized error-to-user-message conversion.
 *
 * The generated SDK throws opaque error objects (not Error instances) when a
 * request fails. Page components that test `err instanceof Error` miss these,
 * and string interpolation produces "[object Object]" in toast messages.
 *
 * This utility handles every shape we encounter:
 *  1. Standard Error instances (from apiFetch and manual throws)
 *  2. SDK error objects with an `.error` string property
 *  3. SDK error objects with a `.message` string property
 *  4. FastAPI-style errors with a `.detail` string property
 *  5. Objects with `.body.message`, `.body.error`, or `.body.detail` (wrapped HTTP errors)
 *  6. Plain strings
 *  7. Anything else falls back to the provided default message
 */

import { toast } from "sonner";
import { bodyCode, bodyMessage, overloadRetryAfter } from "@/lib/api/overload";

/** Return the value if it is a non-empty string, otherwise undefined. */
function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Cap user-untrusted error text at 240 characters so a 50KB stack trace
 * or HTML 500 page can't render as a wall of text in a toast. See #356.
 * Author-controlled fallback strings are not truncated.
 */
const TRUNCATE_CAP = 240;
function truncateForToast(s: string): string {
  if (s.length <= TRUNCATE_CAP) return s;
  const dropped = s.length - TRUNCATE_CAP;
  return `${s.slice(0, TRUNCATE_CAP)}… [truncated, ${dropped} more chars]`;
}

/** Check whether a value is a non-null object (not an array). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Extract an HTTP status code from common error shapes (`error.status`,
 * `error.statusCode`, or `error.body.status`). Returns undefined when no
 * usable status is present. Restricted to standard HTTP status range
 * (100-599) so a stray `status: "active"` field doesn't pollute the prefix.
 */
function extractHttpStatus(error: Record<string, unknown>): number | undefined {
  const candidates: unknown[] = [error.status, error.statusCode];
  if (isPlainObject(error.body)) {
    candidates.push(error.body.status, error.body.statusCode);
  }
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && candidate >= 100 && candidate < 600) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Pull the backend's own message out of an unknown thrown value, in the order
 * of the shapes we encounter. Returns undefined when none of them carries
 * text — the caller decides what to show instead.
 */
function extractDetail(error: unknown): string | undefined {
  if (typeof error === 'string') return nonEmptyString(error);

  if (error instanceof Error) {
    // `ApiError` keeps the raw body; its message is that body in an envelope (#1471).
    const { body } = error as { body?: unknown };
    const said = typeof body === 'string' ? bodyMessage(body) : undefined;
    return said ?? nonEmptyString(error.message);
  }

  if (!isPlainObject(error)) return undefined;

  // SDK errors often carry { error: "some message" }
  const errorField = nonEmptyString(error.error);
  if (errorField) return errorField;

  // Some SDK responses use { message: "..." }
  const messageField = nonEmptyString(error.message);
  if (messageField) return messageField;

  // FastAPI's default error shape is { detail: "..." }. The plugins install
  // path on the backend uses this; without explicit handling the toast falls
  // through to the fallback even when the backend supplied a useful message.
  const detailField = nonEmptyString(error.detail);
  if (detailField) return detailField;

  // Wrapped HTTP errors: { body: { message | error | detail: "..." } }
  if (isPlainObject(error.body)) {
    return (
      nonEmptyString(error.body.message) ??
      nonEmptyString(error.body.error) ??
      nonEmptyString(error.body.detail)
    );
  }

  return undefined;
}

/**
 * Statuses backend 1.10.0 added whose raw body is a dead end for the reader:
 * 423 is a structured JSON scan verdict and 451 a review-queue envelope, and
 * `ApiError` renders both as `API error <status>: {…}` (web #861).
 */
const STATUS_MESSAGES: Readonly<Record<number, string>> = {
  423: 'Download withheld: the security scan for this package is inconclusive ' +
    'and this instance is configured to fail closed. Try again once the scan finishes.',
  451: 'Download withheld by the publish-age policy: this version is newer than ' +
    'the repository requires and is held for review. Older versions are unaffected.',
};

/**
 * The two 409s worth explaining, matched on the backend's own wording.
 * A conflict that matches none of them keeps its original message, so
 * unrelated "already exists" conflicts are not mislabelled.
 */
const CONFLICT_MESSAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\bsaml\b/i,
    'A SAML configuration already uses that name or slug. Pick a different one — ' +
      'slugs are compared in lowercase.',
  ],
  [
    /pinned by the .*environment variables/i,
    'The API token expiry policy is pinned by environment variables on this ' +
      'server, so it cannot be changed here. Unset them and restart to manage it ' +
      'from the UI.',
  ],
];

/**
 * Backend UPSTREAM_ORIGIN_CHANGE_WITH_AUTH (artifact-keeper#4467). The raw
 * message names the REST call to make and runs past the toast cap, which cut
 * off its last step. Matched on the message alone: the settings tab saves
 * through the SDK, which throws the bare `{ code, message }` body with no
 * HTTP status on it, and the wording is specific enough not to misfire.
 */
const UPSTREAM_ORIGIN_CHANGE: readonly [RegExp, string] = [
  /upstream_url cannot move to a different origin/i,
  'The upstream URL cannot move to a different scheme, host or port while ' +
    'upstream credentials are configured. Set Upstream Authentication to None ' +
    'in the Edit Repository dialog, save the new URL, then configure ' +
    'credentials for the new upstream.',
];

/**
 * Backend 1.12.0 (artifact-keeper#5224): a decision about a finding whose scan
 * has copies in other repositories has to name one. The acknowledge and revoke
 * calls name the repository being viewed, so reaching this means the page could
 * not tell which that was. Matched on the message alone, as above: those calls go
 * through the SDK, which throws the bare `{ code, message }` body with no status.
 */
const ACKNOWLEDGEMENT_REPOSITORY_NEEDED: readonly [RegExp, string] = [
  /scan has copies in other repositories/i,
  'This scan was copied into other repositories, so the decision has to say which ' +
    'one it applies to, and this page could not tell. Open the scan from the ' +
    'repository you mean, using its artifact or the scan list, and try again.',
];

/** "Try again in N seconds." from a Retry-After, or a vaguer line without one. */
function tryAgainIn(seconds: number | undefined): string {
  if (seconds === undefined || seconds <= 0) return 'Try again in a moment.';
  return `Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`;
}

/** The backend `code` of an SDK error object or an `ApiError` JSON body. */
function errorCode(error: Record<string, unknown>): string | undefined {
  const code = nonEmptyString(error.code);
  if (code) return code;
  return typeof error.body === 'string' ? bodyCode(error.body) : undefined;
}

/**
 * Copy for a request the backend shed or could not serve for now (#1281):
 * `503` from the 1.13.0 admission gate (`POOL_EXHAUSTED`), the database or
 * storage being unreachable, or a bare `503` / `429` with no code (a proxy
 * page, the rate limiter's plain-text body). GET and HEAD were already
 * retried by the fetch layer, so this is what a mutation, or a query whose
 * retries ran out, shows. `retryAfter` is the `Retry-After` header in
 * seconds, put on the error by `ApiError` or `withOverloadInfo`.
 *
 * Other `503` codes (`SERVICE_UNAVAILABLE`, which also means "feature not
 * configured", and the scanner's) keep the backend message, which names the
 * cause; a `429` with a code is a quota refusal and keeps its own.
 */
function overloadHint(error: Record<string, unknown>, status: number): string | undefined {
  if (status !== 503 && status !== 429) return undefined;
  const code = errorCode(error);
  const wait = tryAgainIn(overloadRetryAfter(error));
  if (status === 429) {
    return code === undefined ? `Too many requests. ${wait}` : undefined;
  }
  switch (code) {
    case 'POOL_EXHAUSTED':
    case 'DATABASE_DEADLOCK':
      return `The server is busy. ${wait}`;
    case 'DATABASE_UNAVAILABLE':
      return `The server's database is temporarily unavailable. ${wait}`;
    case 'STORAGE_UNAVAILABLE':
      return `Storage is temporarily unavailable. ${wait}`;
    case undefined:
      return `The service is temporarily unavailable. ${wait}`;
    default:
      return undefined;
  }
}

/**
 * Friendly replacement copy for an error whose status (or conflict wording)
 * the UI knows how to explain. Returns undefined for everything else, which
 * leaves `toUserMessage` behaving exactly as before.
 */
export function apiErrorHint(error: unknown): string | undefined {
  if (UPSTREAM_ORIGIN_CHANGE[0].test(extractDetail(error) ?? '')) {
    return UPSTREAM_ORIGIN_CHANGE[1];
  }
  if (ACKNOWLEDGEMENT_REPOSITORY_NEEDED[0].test(extractDetail(error) ?? '')) {
    return ACKNOWLEDGEMENT_REPOSITORY_NEEDED[1];
  }

  const status = isPlainObject(error) ? extractHttpStatus(error) : undefined;
  if (status === undefined) return undefined;

  const known = STATUS_MESSAGES[status];
  if (known) return known;

  const overload = overloadHint(error as Record<string, unknown>, status);
  if (overload) return overload;

  if (status === 409) {
    const detail = extractDetail(error) ?? '';
    return CONFLICT_MESSAGES.find(([pattern]) => pattern.test(detail))?.[1];
  }

  return undefined;
}

/**
 * Extract a human-readable message from an unknown thrown value.
 *
 * When the error carries an HTTP status (e.g. `error.status === 409`) but
 * no useful body message, the fallback is prefixed with `(HTTP <status>)` so
 * a 409 Conflict reads differently from a 500 Internal Server Error in
 * toast text. If the backend already supplied a message, that message is
 * shown verbatim (no double-decoration). See #355.
 *
 * A handful of statuses (423, 451, and two specific 409s) get author-written
 * copy instead of the backend body, which for those is either structured JSON
 * or too terse to act on — see `apiErrorHint`.
 *
 * @param error  - The caught value (could be anything)
 * @param fallback - Fallback message when the error shape is unrecognized
 * @returns A string suitable for display in a toast or error banner
 */
export function toUserMessage(error: unknown, fallback: string): string {
  const hint = apiErrorHint(error);
  if (hint) return hint;

  const detail = extractDetail(error);
  if (detail) return truncateForToast(detail);

  // No useful body message — prefix the fallback with the HTTP status when
  // we can determine one, so different errors don't render identically.
  // Fallback is author-controlled and not truncated.
  const status = isPlainObject(error) ? extractHttpStatus(error) : undefined;
  if (status !== undefined) {
    return `(HTTP ${status}) ${fallback}`;
  }

  return fallback;
}

/**
 * Detect whether an error represents an HTTP 403 / authorization denial.
 *
 * Used by access-controlled pages to render a clear "not authorized" state
 * instead of a generic error when the backend rejects a read/write because
 * the caller lacks the required role (see backend #2512 plugin config and
 * #2513 signing-key management, both now admin-gated).
 *
 * Checks the structured HTTP status first (most reliable), then an error/code
 * field, then falls back to message text. Message matching is kept specific to
 * authorization phrasing to avoid false positives from unrelated errors.
 */
export function isForbiddenError(error: unknown): boolean {
  if (isPlainObject(error)) {
    if (extractHttpStatus(error) === 403) return true;

    const code = nonEmptyString(error.code);
    if (code && /forbidden|not[_\s-]?authorized|unauthorized/i.test(code)) {
      return true;
    }
  }

  const msg = toUserMessage(error, '').toLowerCase();
  return (
    msg.includes('forbidden') ||
    msg.includes('not authorized') ||
    msg.includes('permission denied') ||
    msg.includes('requires admin') ||
    msg.includes('admin access') ||
    /\bhttp 403\b/.test(msg)
  );
}

/** Whether the backend said that the thing does not exist, and not merely that the request failed. */
export function isNotFoundError(error: unknown): boolean {
  if (!isPlainObject(error)) return false;
  return extractHttpStatus(error) === 404 || errorCode(error) === 'NOT_FOUND';
}

/**
 * Patterns the backend uses when rejecting a password that was recently used.
 * Kept as a single source of truth so both the change-password page and
 * the profile security tab can detect this specific error.
 */
const PASSWORD_REUSE_PATTERNS = [
  'password history',
  'previously used',
  'recently used',
  'password reuse',
  'password was used',
  'already been used',
];

/**
 * User-facing message shown when the backend rejects a password due to
 * password history rules.
 */
export const PASSWORD_REUSE_MESSAGE =
  'This password was used recently. Please choose a different password.';

/**
 * Check whether an error from the backend indicates the submitted password
 * was rejected because it matches a recently used password.
 *
 * Works with any error shape accepted by `toUserMessage`: Error instances,
 * SDK error objects, wrapped HTTP errors, and plain strings.
 */
export function isPasswordReuseError(error: unknown): boolean {
  const msg = toUserMessage(error, '').toLowerCase();
  return PASSWORD_REUSE_PATTERNS.some((pattern) => msg.includes(pattern));
}

/**
 * Returns a TanStack Query `onError` handler that toasts the backend error
 * via toUserMessage with the given fallback label. Shorthand for the
 * pattern that appears in ~125 mutation callsites.
 *
 * @example
 *   onError: mutationErrorToast("Failed to delete repository"),
 */
export const mutationErrorToast = (label: string) =>
  (err: unknown) => {
    toast.error(toUserMessage(err, label));
  };
