"use client";

import { Container, Shield } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CopyButton } from "@/components/common/copy-button";
import {
  DataTablePagination,
  useStepBackFromEmptyPage,
} from "@/components/common/data-table-pagination";
import { ListError } from "@/components/common/list-error";
import { formatBytes } from "@/lib/utils";
import type { DockerTag } from "@/types";

import { isMultiArch, truncateDigest } from "../_lib/docker-grouping";

interface DockerTagListProps {
  /** Server-grouped tag rollups (`?group_by=docker_tag`, backend ak#1336). */
  tags: DockerTag[];
  loading?: boolean;
  /**
   * Total tag count from the server.  Used for the "showing N of M" helper
   * text and to drive pagination.  Optional.
   */
  total?: number;
  /** Current 1-based page (server-side pagination). */
  page?: number;
  /** Tags per page. */
  pageSize?: number;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  /** Click handler for a tag row — typically opens the manifest detail dialog. */
  onTagClick?: (tag: DockerTag) => void;
  onScan?: (tag: DockerTag) => void;
  scanPending?: boolean;
  emptyMessage?: string;
  /** The backend's `/health` version, it decides how the multi-arch badge is read */
  backendVersion?: string | null;
  /** As in `DataTable` */
  error?: unknown;
  onRetry?: () => unknown;
}

/**
 * Human label for the server's scan rollup status; `undefined`/`null` means
 * the tag's manifest has never been scanned.
 */
function scanStatusLabel(status: string | null | undefined): string {
  return status ?? "not scanned";
}

/**
 * Renders Docker repository tags grouped server-side (issue #330).
 *
 * Uses `GET /api/v1/repositories/:key/artifacts?group_by=docker_tag`
 * (backend ak#1336) — the same pattern as the Maven component grouping —
 * instead of re-deriving tags client-side from one page of the flat
 * artifact list.  The old client-side grouping only ever saw the first
 * page of the flat list sorted by path, so any repository whose first
 * page contained no `…/manifests/<tag>` rows rendered "No image tags
 * found" even though tags existed; it also could not compute true image
 * sizes.  The server rollup returns every tag with its real (multi-arch
 * aware) total size, last push time, and scan status.
 *
 * Two things the old client-side rows had that the rollup does not:
 * quarantine verdicts and the `analyzable` flag.  The grouped view
 * therefore renders no quarantine claim at all — per the listing-badge
 * contract (#697/#700), an absent verdict means "the server did not
 * look", never "clear", so an OK badge here would be unbacked (#650).
 * Quarantine state stays visible in Flat view and in the artifact detail
 * dialog (which fetches GET /api/v1/quarantine/{id}).  Scan is likewise
 * not gated on `analyzable` (#2292): the backend rejects scans of
 * proxy-cached manifests and the mutation surfaces that as a toast.
 */
export function DockerTagList({
  tags,
  loading = false,
  error,
  onRetry,
  total,
  page = 1,
  pageSize = 20,
  onPageChange,
  onPageSizeChange,
  onTagClick,
  onScan,
  scanPending = false,
  backendVersion,
  // M7: actionable default — tells users how to add a tag, not just that there isn't one.
  emptyMessage = "No image tags found. Push an image (`docker push <registry>/<image>:<tag>`) to see it here, or switch to Flat view to inspect raw blobs.",
}: DockerTagListProps) {
  useStepBackFromEmptyPage({
    empty: !loading && tags.length === 0,
    total,
    page,
    pageSize,
    onPageChange,
  });

  if (loading) {
    return (
      // M3: announce loading to AT so SR users hear "Loading image tags" instead
      // of silence between toggle click and skeleton render.
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="space-y-2"
        data-testid="docker-tag-list-loading"
      >
        <span className="sr-only">Loading image tags…</span>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  if (!tags.length && error) {
    return (
      <ListError
        className="rounded-md border"
        error={error}
        onRetry={onRetry}
        onPreviousPage={page > 1 && onPageChange ? () => onPageChange(page - 1) : undefined}
      />
    );
  }

  if (!tags.length) {
    return (
      <div
        className="rounded-md border border-dashed py-12 text-center text-sm text-muted-foreground"
        data-testid="docker-tag-list-empty"
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="docker-tag-list">
      {!!error && <ListError stale error={error} onRetry={onRetry} />}
      {/*
        N4: 6-column table will overflow at 360px viewports.  Wrap in
        overflow-x-auto so the page itself doesn't horizontally scroll.
      */}
      <div className="overflow-x-auto rounded-md border">
        {/*
          M5: real <table> already has implicit role="table" — drop the
          redundant attribute.  Add aria-label + visually-hidden caption
          so SR users hear "Image tags table" instead of "table with 6
          columns" with no name.
        */}
        <table className="w-full text-sm" aria-label="Image tags">
          <caption className="sr-only">
            Docker image tags in this repository
          </caption>
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Tag
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Digest
              </th>
              <th scope="col" className="px-3 py-2 font-medium text-right whitespace-nowrap">
                Size
              </th>
              <th scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                Last pushed
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Scan
              </th>
              <th scope="col" className="px-3 py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {tags.map((t) => (
              <tr
                key={`${t.image}:${t.tag}`}
                className="hover:bg-muted/30"
                data-testid="docker-tag-row"
                data-tag={`${t.image}:${t.tag}`}
              >
                <td className="px-3 py-2">
                  {/*
                    N2: explicit aria-label gives a coherent reading order
                    ("View library/node:14 manifest") instead of the
                    visual-order children that would announce as
                    "fourteen, library slash node".
                  */}
                  <button
                    type="button"
                    className="flex items-center gap-2 text-left text-primary hover:underline"
                    aria-label={`View ${t.image}:${t.tag} manifest`}
                    onClick={() => onTagClick?.(t)}
                  >
                    <Container className="size-4 text-muted-foreground" aria-hidden="true" />
                    {/*
                      Long tags (cosign's `sha256-<64 hex>.sig`) are cut to
                      one line with the full name on hover (#957); wrapping
                      them mid-token made the row three lines tall.
                    */}
                    <div className="flex min-w-0 flex-col">
                      <span className="flex min-w-0 items-center gap-1.5 font-medium">
                        <span
                          className="max-w-[20rem] truncate"
                          title={t.tag}
                          data-testid="docker-tag-name"
                        >
                          {t.tag}
                        </span>
                        {isMultiArch(t, backendVersion) && (
                          <Badge variant="outline" className="shrink-0 font-normal">
                            multi-arch
                          </Badge>
                        )}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t.image}
                      </span>
                    </div>
                  </button>
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1">
                    {/*
                      The visible label is truncated but screen readers and
                      hover tooltips expose the full digest via aria-label
                      and title.
                    */}
                    <code
                      className="font-mono text-xs text-muted-foreground"
                      aria-label={`Digest ${t.manifest_digest}`}
                      title={t.manifest_digest}
                    >
                      {truncateDigest(t.manifest_digest)}
                    </code>
                    <CopyButton value={t.manifest_digest} />
                  </div>
                </td>
                <td
                  className="px-3 py-2 text-right text-xs text-muted-foreground whitespace-nowrap"
                  data-testid="docker-tag-size"
                >
                  {formatBytes(t.total_size_bytes)}
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">
                  {new Date(t.last_pushed_at).toLocaleDateString()}
                </td>
                <td className="px-3 py-2">
                  <Badge variant="outline" className="font-normal">
                    {scanStatusLabel(t.scan_status)}
                  </Badge>
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center justify-end gap-1">
                    {onScan && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => onScan(t)}
                            disabled={scanPending}
                            aria-label={`Scan ${t.image}:${t.tag}`}
                          >
                            <Shield className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Scan</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination over the tags themselves (server-side, like #443). */}
      {typeof total === "number" && (
        <DataTablePagination
          total={total}
          page={page}
          pageSize={pageSize}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          itemLabel="tags"
        />
      )}
    </div>
  );
}
