"use client";

import { Badge } from "@/components/ui/badge";
import type { Artifact } from "@/types";
import {
  isExpectedReplacement,
  reportsContentUpdates,
} from "../_lib/content-replaced";

const REPLACED_NOTE =
  "The content at this path was replaced after it was first stored. The id, created date and download count are kept from the earlier upload.";

/**
 * The "Last modified" row of the artifact detail dialog: when the bytes last
 * changed, with a "Replaced" badge once an upload replaced them. Renders
 * nothing on a backend that does not report it
 */
export function ArtifactLastModified({
  artifact,
  format,
  versioningEnabled,
}: {
  artifact: Artifact;
  format?: string;
  versioningEnabled?: boolean;
}) {
  if (!reportsContentUpdates(artifact)) return null;
  const replacedAt = artifact.content_updated_at;
  const expected = isExpectedReplacement(artifact.path, format, versioningEnabled);
  const shown = new Date(replacedAt ?? artifact.created_at).toLocaleString();
  return (
    <div className="grid grid-cols-[100px_1fr] gap-2 items-start">
      <span
        id="artifact-last-modified-label"
        className="text-muted-foreground text-xs font-medium pt-0.5"
      >
        Last modified
      </span>
      <div
        className="flex flex-wrap items-center gap-2 min-w-0"
        aria-labelledby="artifact-last-modified-label"
        role="group"
      >
        <span className="break-all">{shown}</span>
        {replacedAt && (
          <Badge
            variant={expected ? "secondary" : "outline"}
            className={
              expected
                ? "text-xs font-normal"
                : "text-xs border-amber-500 text-amber-700 dark:text-amber-400"
            }
          >
            Replaced
          </Badge>
        )}
        {replacedAt && !expected && (
          <span className="basis-full text-xs text-muted-foreground">
            {REPLACED_NOTE}
          </span>
        )}
      </div>
    </div>
  );
}
