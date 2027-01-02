import type { FormatHandler } from "@/lib/api/format-handlers";
import { formatHandlerKey, supportsScanOnProxy } from "@/lib/scan-on-proxy-formats";

/**
 * Format route downloads for proxied files (#1330)
 *
 * The generic route (`/api/v1/repositories/{key}/download/{path}`) refuses a
 * proxied file of a scan-on-proxy enforced format with
 * `403 scan_on_proxy_route_required` when the repository scans on proxy
 * (artifact-keeper#4442, #5076). The format route serves the same file whether
 * or not the repository scans, so a Remote or Virtual of an enforced format
 * downloads through it wherever the web knows its URL for the stored path.
 * Everything else keeps the generic route
 */

/**
 * An npm tarball, as a Remote caches it (`name/-/file`) or as a hosted
 * publish stores it (`name/version/file`), scoped or not
 */
const NPM_TARBALL_PATH = /^((?:@[^/]+\/)?[^/@][^/]*)\/[^/]+\/([^/]+\.tgz)$/;
/** A PyPI file as a Remote caches it: `simple/project/file` */
const PYPI_FILE_PATH = /^simple\/[^/]+\/[^/]+$/;

/**
 * An artifact path for use in a URL: each segment percent-encoded, `/` kept
 * (the backend routes are wildcards) and `@` kept (the npm route of a scoped
 * package matches it literally). Takes the stored path, never an encoded one;
 * a `%` in a file name is a character of the name (#1403)
 */
export function encodeArtifactPath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment).replaceAll("%40", "@"))
    .join("/");
}

function hasOnlyPlainSegments(path: string): boolean {
  return path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/**
 * The encoded format route that serves `artifactPath` of `repoKey` for a
 * repository of `format`, or null when the web does not know that route's URL for it
 */
export function formatRouteDownloadPath(
  format: string,
  repoKey: string,
  artifactPath: string,
): string | null {
  if (!hasOnlyPlainSegments(artifactPath)) return null;
  switch (formatHandlerKey(format)) {
    case "npm": {
      const m = NPM_TARBALL_PATH.exec(artifactPath);
      return m ? `/npm/${repoKey}/${encodeArtifactPath(`${m[1]}/-/${m[2]}`)}` : null;
    }
    case "pypi":
      return PYPI_FILE_PATH.test(artifactPath) ? `/pypi/${repoKey}/${encodeArtifactPath(artifactPath)}` : null;
    case "maven":
      return `/maven/${repoKey}/${encodeArtifactPath(artifactPath)}`;
    default:
      return null;
  }
}

export interface DownloadRepository {
  key: string;
  format?: string | null;
  repo_type?: string | null;
}

/**
 * The format route path a download of `artifactPath` in `repository` uses
 * instead of the generic route, or null to keep the generic route
 */
export function formatRouteDownloadPathFor(
  repository: DownloadRepository | null | undefined,
  artifactPath: string,
  handlers?: readonly FormatHandler[] | null,
): string | null {
  if (!repository?.format) return null;
  const proxiesUpstream =
    repository.repo_type === "remote" || repository.repo_type === "virtual";
  if (!proxiesUpstream || !supportsScanOnProxy(repository.format, handlers)) return null;
  return formatRouteDownloadPath(repository.format, repository.key, artifactPath);
}
