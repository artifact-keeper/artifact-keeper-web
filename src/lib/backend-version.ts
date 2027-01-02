/**
 * Feature gates on the connected backend's version, as `/health` reports it
 * (`version` is the backend's `CARGO_PKG_VERSION`).
 */

const SEMVER_RE =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

interface ParsedVersion {
  core: [number, number, number];
  prerelease: boolean;
}

function parse(version: string | null | undefined): ParsedVersion | null {
  if (typeof version !== "string") return null;
  const m = SEMVER_RE.exec(version.trim());
  if (!m) return null;
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3])],
    prerelease: m[4] !== undefined,
  };
}

/** Whether `version` is a release or pre-release this module can compare (not, say, "dev"). */
export function isComparableVersion(version: string | null | undefined): boolean {
  return parse(version) !== null;
}

/**
 * Whether `version` is at least `minimum`, by semver precedence.
 *
 * Deliberately conservative, because a gate that opens too early offers a
 * feature the server does not have:
 * - an unknown or unparseable version (or a pre-release `minimum`) is
 *   `false`;
 * - a pre-release sorts before its release, so `1.11.0-rc.1` and
 *   `1.11.0-dev` are below `1.11.0` (backend `main` builds report the last
 *   released workspace version, not the next one, so a pre-release of the
 *   minimum is not evidence that the feature is in);
 * - build metadata (`+sha`) is ignored, as semver says, so `1.11.0+abc123`
 *   is `1.11.0`.
 */
export function backendAtLeast(
  version: string | null | undefined,
  minimum: string
): boolean {
  const have = parse(version);
  const need = parse(minimum);
  // The minimum names a release; pre-release identifiers are not compared.
  if (!have || !need || need.prerelease) return false;
  for (let i = 0; i < 3; i++) {
    if (have.core[i] !== need.core[i]) return have.core[i] > need.core[i];
  }
  // Same numeric version: a pre-release is below the release.
  return !have.prerelease;
}

/**
 * Backend release that accepts and enforces `repo_selector` on personal
 * tokens (`POST /api/v1/auth/tokens`, artifact-keeper#4219).
 */
export const PERSONAL_TOKEN_REPO_SELECTOR_MIN = "1.11.0";

/**
 * Backend release with the personal token selector preview
 * (`POST /api/v1/auth/tokens/repo-selector/preview`, artifact-keeper#7530).
 * Earlier backends only have the admin-only service-account preview, so the
 * Create Access Token dialog shows Preview Matched Repos on them to admins
 * only (#1333)
 */
export const PERSONAL_TOKEN_PREVIEW_MIN = "1.13.12";

/**
 * Backend release that accepts the package age policy on Remote (proxy)
 * repositories: proxied content carries a releasable, release-date-aware
 * hold from artifact-keeper#4264 (#3912). Earlier backends answer 400.
 */
export const PROXY_AGE_POLICY_MIN = "1.11.0";

/**
 * Backend release with the instance lock on a repository's proxy scan policy
 * (artifact-keeper#4363). From it, an instance administrator's first save on
 * a repository with no scan config row locks the policy.
 */
export const SCAN_POLICY_LOCK_MIN = "1.12.0";

/**
 * Backend release that accepts `proxy_scan_action = record_only`
 * (artifact-keeper#3645). Earlier backends store it as `fail_open`.
 */
export const RECORD_ONLY_MIN = "1.11.0";

/**
 * Backend release with the package exception queue: `/api/v1/exceptions/reviews`,
 * `/api/v1/exceptions/requests`, `/api/v1/admin/security-reviewers` and the
 * `exception_request_url` setting (artifact-keeper#5782, artifact-keeper#5783).
 * Both backend PRs moved from the 1.13.0 to the 1.14.0 milestone, and backend
 * 1.13.0 has no `/api/v1/exceptions` routes (#1290).
 * Earlier backends answer 404, so every entry point is hidden on them.
 */
export const EXCEPTIONS_MIN = "1.14.0";

/**
 * Backend release with bulk build delete (`POST /api/v1/builds/delete`,
 * artifact-keeper#6119). Earlier backends answer 405, so the Builds page
 * hides the row checkboxes and the delete button.
 */
export const BUILD_DELETE_MIN = "1.13.0";

/**
 * Backend release with OIDC RP-initiated logout (artifact-keeper#6505): the
 * `rp_initiated_logout` and `post_logout_redirect_uri` provider settings, and
 * `end_session_url` in the logout response. Earlier backends ignore both.
 */
export const OIDC_RP_LOGOUT_MIN = "1.13.0";

/**
 * Backend release with the administrator reset of another user's 2FA
 * (`POST /api/v1/users/{id}/totp/reset`, artifact-keeper#7669).
 */
export const TOTP_RESET_MIN = "1.13.9";

/**
 * Backend release whose Docker tag listing reports `platform_count`, the
 * image platforms an index serves with attestation manifests left out
 * (artifact-keeper#7519). Earlier backends only say whether the
 * manifest is an index, so a single-arch BuildKit image with attestations
 * reads as multi-arch there.
 */
export const OCI_PLATFORM_COUNT_MIN = "1.14.0";

/**
 * Backend release that clears an optional SSO provider setting sent as an
 * empty string (artifact-keeper#7759). Earlier backends store the empty text.
 */
export const SSO_CLEAR_FIELDS_MIN = "1.13.12";
