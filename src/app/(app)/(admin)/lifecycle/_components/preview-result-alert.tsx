"use client";

import { Eye } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { formatBytes } from "@/lib/utils";
import type { PolicyExecutionResult } from "@/types/lifecycle";

export interface PreviewResultAlertProps {
  result: PolicyExecutionResult;
}

/** "12 artifacts", or "0 artifacts and 2 cached files" if any are cached. */
export function countRemovals(artifacts: number, cachedFiles: number): string {
  const count = `${artifacts} ${artifacts === 1 ? "artifact" : "artifacts"}`;
  if (cachedFiles === 0) return count;
  return `${count} and ${cachedFiles} cached ${cachedFiles === 1 ? "file" : "files"}`;
}

/**
 * The outcome of a policy dry run.
 *
 * The size figure comes from `bytes_matched` (backend 1.10.0,
 * artifact-keeper#2024), not `bytes_freed`: a dry run frees nothing, so
 * `bytes_freed` is legitimately 0 and the panel used to report every preview
 * as "free 0 B" — which reads as "there is nothing to clean up". A backend
 * without the field reports the artifact count alone rather than a made-up 0.
 */
export function PreviewResultAlert({ result }: PreviewResultAlertProps) {
  const { artifacts_matched: matched, bytes_matched: bytes, proxy_cache: cache } = result;

  return (
    <Alert>
      <Eye className="size-4" />
      <AlertTitle>Preview: {result.policy_name}</AlertTitle>
      <AlertDescription>
        <p>
          Would delete {countRemovals(matched, cache?.entries_matched ?? 0)}
          {bytes !== null && (
            <> and reclaim {formatBytes(bytes + (cache?.bytes_matched ?? 0))}</>
          )}
          . Nothing has been deleted.
        </p>
        {cache?.skipped_reason && <p>Cached files are not cleaned: {cache.skipped_reason}.</p>}
        {result.errors.length > 0 && (
          <div className="text-destructive">
            {result.errors.length} error(s):
            <ul className="list-disc pl-4">
              {result.errors.map((error, i) => (
                <li key={i}>{error}</li>
              ))}
            </ul>
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
}
