/**
 * What a token's scopes say about what it can read (#1279).
 *
 * From backend 1.13.0 a token's scopes also bound what it can read: it reads
 * artifacts in `internal` and `private` repositories only when a scope grants
 * `read:artifacts` or `write:artifacts` (publishing includes reading). A
 * wildcard (`*`, `admin`) or a bare action parent (`read`, `write`) grants
 * those too. A token with none of these (only `delete:artifacts`, a service
 * account's `trigger:sync`, ...) sees in those repositories only what an
 * anonymous caller sees. Public repositories, browser sessions and download
 * tickets are unaffected. An empty scope list is refused when minting.
 *
 * Mirrors the backend's `AuthExtension::reads_artifacts` and
 * `token_service::scopes_grant_access`.
 */

/** The scope the one-click fix adds. */
export const ARTIFACT_READ_SCOPE = "read:artifacts";

const ARTIFACT_READING_SCOPES: ReadonlySet<string> = new Set([
  ARTIFACT_READ_SCOPE,
  "write:artifacts",
  "read",
  "write",
  "admin",
  "*",
]);

/** True when one of `scopes` lets a token read internal and private artifacts. */
export function scopesReadArtifacts(scopes: readonly string[]): boolean {
  return scopes.some((s) => ARTIFACT_READING_SCOPES.has(s));
}

/**
 * True when an existing token's scopes cannot read internal or private
 * artifacts, so it is worth marking in a token list. A token whose scopes the
 * server did not report (`null` / `undefined`) is not marked: nothing is known
 * about it.
 */
export function tokenLacksArtifactRead(
  scopes: readonly string[] | null | undefined
): boolean {
  return Array.isArray(scopes) && !scopesReadArtifacts(scopes);
}

/** Inline reason the create button is disabled with no scope picked. */
export const EMPTY_SCOPES_HINT = "Pick at least one scope.";

/** Notice under the scope picker for a selection that cannot read. */
export const NO_READ_SCOPE_NOTICE =
  "This token cannot read artifacts in internal or private repositories: there it sees only what anonymous users see. Add Read if it needs to download or list them.";

/** Badge text for an existing token that cannot read. */
export const NO_READ_SCOPE_BADGE = "No read scope";

/** Tooltip on that badge. */
export const NO_READ_SCOPE_TOOLTIP =
  "From backend 1.13.0 a token's scopes also bound what it can read. Without Read, Write or Admin this token sees only what anonymous users see in internal and private repositories. To restore access, create a replacement token that includes Read.";
