/**
 * Docker display helpers.
 *
 * This module used to hold the client-side Docker artifact grouping (issue
 * #330): the frontend re-derived tag rows from ONE page of the flat artifact
 * list using registry path conventions. That approach silently missed every
 * tag whose manifest row sorted past the first page and could not compute
 * true image sizes, so the grouped view now consumes the backend's
 * server-side rollup (`?group_by=docker_tag`, backend ak#1336) instead —
 * same pattern as the Maven component grouping. Only the presentation-layer
 * digest helper remains here.
 */

import { OCI_PLATFORM_COUNT_MIN, backendAtLeast } from "@/lib/backend-version";
import type { DockerTag } from "@/types";

const DIGEST_PREFIX = "sha256:";

/**
 * Whether a tag serves two or more image platforms. Uses the backend's
 * `platform_count` where it has one, an older backend (or an index it has no
 * platforms for) only says the tag is an index.
 */
export function isMultiArch(
  tag: Pick<DockerTag, "is_index" | "platform_count">,
  backendVersion: string | null | undefined,
): boolean {
  const counted = backendAtLeast(backendVersion, OCI_PLATFORM_COUNT_MIN);
  if (counted && typeof tag.platform_count === "number") {
    return tag.platform_count >= 2;
  }
  return tag.is_index;
}

/** Truncate a `sha256:abcdef…` digest to a short user-friendly form. */
export function truncateDigest(digest: string | undefined | null, head = 12): string {
  if (!digest) return "";
  if (digest.startsWith(DIGEST_PREFIX)) {
    return `${DIGEST_PREFIX}${digest.slice(DIGEST_PREFIX.length, DIGEST_PREFIX.length + head)}`;
  }
  return digest.length > head ? `${digest.slice(0, head)}…` : digest;
}
