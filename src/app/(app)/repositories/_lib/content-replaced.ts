import type { Artifact } from "@/types";

const MAVEN_FORMATS = new Set(["maven", "gradle"]);

/**
 * Whether the backend says when the artifact's bytes last changed: it sends
 * `content_updated_at` (as `null` until a replacement) from
 * artifact-keeper#7540 on. Proxy-cached rows have no stored row to track
 */
export function reportsContentUpdates(artifact: Artifact): boolean {
  return artifact.analyzable !== false && artifact.content_updated_at !== undefined;
}

/**
 * Bytes that are replaced by design, so a replacement is shown neutrally: a
 * Maven `-SNAPSHOT` version (the version directory, as the backend's
 * classifier reads it, so `1.0-SNAPSHOT-rc1` is a release), Maven metadata
 * files, an OCI tag (not a digest), a Protobuf label index, and any artifact
 * of a repository that keeps revisions
 */
export function isExpectedReplacement(
  path: string,
  format: string | undefined,
  versioningEnabled: boolean | undefined
): boolean {
  if (versioningEnabled) return true;
  const tag = /^v2\/.+\/manifests\/([^/]+)$/.exec(path);
  if (tag) return !tag[1].startsWith("sha256:");
  if (path.endsWith("/_labels")) return true;
  if (!format || !MAVEN_FORMATS.has(format)) return false;
  const segments = path.split("/").filter(Boolean);
  const file = segments.at(-1) ?? "";
  if (file.startsWith("maven-metadata.xml")) return true;
  const version = segments.at(-2) ?? "";
  return version.toLowerCase().endsWith("-snapshot");
}
