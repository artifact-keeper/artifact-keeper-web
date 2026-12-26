/**
 * Query parameter names a Generic Remote forwards to its upstream
 * (artifact-keeper#6563), checked the way the backend's
 * `generic_query_forwarding::normalize` checks them.
 */

import type { RepositoryFormat, RepositoryType } from "@/types";

/** Most names one Remote may forward. */
export const MAX_FORWARDED_QUERY_PARAMS = 16;

/** Longest name. */
export const MAX_QUERY_PARAM_NAME_LENGTH = 64;

const NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Never forwarded, compared case-insensitively. */
const RESERVED_NAMES = new Set([
  "version",
  "ticket",
  "token",
  "access_token",
  "sig",
  "signature",
  "api_key",
  "apikey",
  "key",
  "auth",
  "password",
  "sv",
  "se",
  "sp",
]);

const RESERVED_PREFIXES = ["x-amz-", "x-goog-"];

/** Whether a Repository of this type and format can forward query parameters. */
export function isGenericRemote(format: RepositoryFormat | string, repoType: RepositoryType | string): boolean {
  return format === "generic" && repoType === "remote";
}

/** A credential or a parameter the download route reads itself. */
export function isReservedQueryParam(name: string): boolean {
  const lower = name.toLowerCase();
  return RESERVED_NAMES.has(lower) || RESERVED_PREFIXES.some((p) => lower.startsWith(p));
}

/**
 * Why `name` cannot join `current`, or null when it can. A name already in
 * the list is left to the caller.
 */
export function validateForwardedQueryParam(name: string, current: readonly string[]): string | null {
  if (name.length === 0) return "Enter a parameter name";
  if (name.length > MAX_QUERY_PARAM_NAME_LENGTH) {
    return `A parameter name is at most ${MAX_QUERY_PARAM_NAME_LENGTH} characters`;
  }
  if (!NAME_PATTERN.test(name)) return "Use only letters, digits, '.', '_' and '-'";
  if (isReservedQueryParam(name)) {
    return `'${name}' is a credential or a parameter the download route reads itself, it is never forwarded`;
  }
  if (current.length >= MAX_FORWARDED_QUERY_PARAMS) {
    return `At most ${MAX_FORWARDED_QUERY_PARAMS} parameters`;
  }
  return null;
}
