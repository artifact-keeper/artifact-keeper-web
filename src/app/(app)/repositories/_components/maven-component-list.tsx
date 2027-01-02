"use client";

import { useState } from "react";
import { ChevronRight, Download, FileIcon, Package as PackageIcon } from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DataTablePagination,
  useStepBackFromEmptyPage,
} from "@/components/common/data-table-pagination";
import { ListError } from "@/components/common/list-error";
import { artifactsApi } from "@/lib/api/artifacts";
import { isPomFile, mavenFilePath } from "@/lib/maven";
import { cn, formatBytes } from "@/lib/utils";
import type { MavenComponent } from "@/types";

interface MavenComponentListProps {
  components: MavenComponent[];
  loading?: boolean;
  emptyMessage?: string;
  /** As in `DataTable` */
  error?: unknown;
  onRetry?: () => unknown;
  /**
   * Total component count from the server.  Used for the "showing N of M"
   * helper text and to drive pagination when paginated.  Optional.
   */
  total?: number;
  /** Current 1-based page (server-side pagination, issue #443). */
  page?: number;
  /** Components per page. */
  pageSize?: number;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  /**
   * Called when an individual file within a component group is clicked.
   * Receives the repository-relative artifact path so the caller can open
   * the artifact detail dialog (issue #444).  Without this, clicking a file
   * row does nothing.
   */
  onFileSelect?: (filePath: string, filename: string) => void;
  /** The format route path that serves a file instead of the generic route (#1330) */
  formatDownloadPath?: (filePath: string) => string | null;
}

/**
 * Renders Maven/Gradle artifacts grouped by GAV (groupId, artifactId,
 * version).  Each component row is a collapsible disclosure: collapsed it
 * shows summary stats; expanded it reveals the individual filenames (jar,
 * pom, zip, checksums, …) that share the same coordinates.  Each file row is
 * clickable and opens the artifact detail dialog (issues #444, #445).
 *
 * Source: backend ak#701 — `?group_by=maven_component`.
 */
export function MavenComponentList({
  components,
  loading = false,
  // M7: actionable default — tells the user what to do, not just that it's empty.
  emptyMessage = "No Maven components found. Switch to Flat to see raw files, or push an artifact with valid GAV coordinates.",
  error,
  onRetry,
  total,
  page = 1,
  pageSize = 20,
  onPageChange,
  onPageSizeChange,
  onFileSelect,
  formatDownloadPath,
}: MavenComponentListProps) {
  useStepBackFromEmptyPage({
    empty: !loading && components.length === 0,
    total,
    page,
    pageSize,
    onPageChange,
  });

  if (loading) {
    return (
      // M3: announce loading to AT — without aria-live, SR users get silence
      // for 200-800ms after toggling and don't know the action took effect.
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="space-y-2"
        data-testid="maven-component-list-loading"
      >
        <span className="sr-only">Loading Maven components…</span>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  if (!components.length && error) {
    return (
      <ListError
        className="rounded-md border"
        error={error}
        onRetry={onRetry}
        onPreviousPage={page > 1 && onPageChange ? () => onPageChange(page - 1) : undefined}
      />
    );
  }

  if (!components.length) {
    return (
      <div
        className="rounded-md border border-dashed py-12 text-center text-sm text-muted-foreground"
        data-testid="maven-component-list-empty"
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!!error && <ListError stale error={error} onRetry={onRetry} />}
      <div className="rounded-md border" data-testid="maven-component-list">
        <ul className="divide-y" role="list">
          {components.map((c) => (
            <MavenComponentRow
              key={`${c.group_id}:${c.artifact_id}:${c.version}`}
              component={c}
              onFileSelect={onFileSelect}
              formatDownloadPath={formatDownloadPath}
            />
          ))}
        </ul>
      </div>
      {/* Pagination over the GAV components themselves (issue #443). */}
      {typeof total === "number" && (
        <DataTablePagination
          total={total}
          page={page}
          pageSize={pageSize}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          itemLabel="components"
        />
      )}
    </div>
  );
}

interface MavenComponentRowProps {
  component: MavenComponent;
  onFileSelect?: (filePath: string, filename: string) => void;
  formatDownloadPath?: (filePath: string) => string | null;
}

function MavenComponentRow({ component, onFileSelect, formatDownloadPath }: MavenComponentRowProps) {
  const [open, setOpen] = useState(false);
  const fileCount = component.artifact_files.length;

  return (
    <li
      className="text-sm"
      data-testid="maven-component-row"
      data-gav={`${component.group_id}:${component.artifact_id}:${component.version}`}
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          {/*
            M1: no `aria-label` on the button — that would replace the
            descendant accessible text, hiding size/downloads from SR users
            and from anyone whose viewport hides those columns at <md width.
            Let the inner text content describe the button instead.
          */}
          <Button
            variant="ghost"
            className={cn(
              "h-auto w-full justify-start gap-3 rounded-none px-4 py-3 text-left",
              "hover:bg-muted/50 focus-visible:bg-muted/50",
            )}
            aria-expanded={open}
          >
            <ChevronRight
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-90",
              )}
              aria-hidden="true"
            />
            <PackageIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
              {/*
                M2: heading so SR users can jump between GAV groups via
                H-key navigation.  Parent page uses h1 + h2; h3 is the
                next available level.
              */}
              <h3 className="truncate text-sm font-medium">
                <span className="text-muted-foreground">{component.group_id}</span>
                <span className="text-muted-foreground">:</span>
                <span>{component.artifact_id}</span>
                <span className="text-muted-foreground">:</span>
                <span className="text-muted-foreground">{component.version}</span>
              </h3>
              {/*
                M1: render size + downloads as actual text in the button
                so SR users always hear them, even when responsive Tailwind
                classes hide them visually at <sm.  Sighted users see the
                same data — the layout reorders via flex/grid.
              */}
              <span className="text-xs text-muted-foreground">
                {fileCount} {fileCount === 1 ? "file" : "files"}
                <span className="mx-1.5" aria-hidden="true">·</span>
                {formatBytes(component.size_bytes)}
                <span className="mx-1.5" aria-hidden="true">·</span>
                {component.download_count.toLocaleString()} downloads
              </span>
            </div>
            <Badge variant="outline" className="font-normal" aria-hidden="true">
              {fileCount} {fileCount === 1 ? "file" : "files"}
            </Badge>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul
            className="divide-y border-t bg-muted/20"
            data-testid="maven-component-files"
            role="list"
          >
            {component.artifact_files.map((filename) => {
              const filePath = mavenFilePath(component, filename);
              const isPom = isPomFile(filename);
              // Every file row opens the artifact detail dialog (issues #444,
              // #445), which is also where Delete lives, so the POM must too:
              // as a bare download link it was the one file of a component that
              // could not be inspected or deleted (#1035). It keeps its POM badge
              // and a separate one-click download from #442, as a sibling of the
              // button so no interactive element nests inside another.
              if (isPom) {
                const downloadUrl =
                  formatDownloadPath?.(filePath) ??
                  artifactsApi.getDownloadUrl(component.repository_key, filePath);
                return (
                  <li
                    key={filename}
                    className="flex items-center"
                    data-testid="maven-component-pom-file"
                    data-filename={filename}
                  >
                    <button
                      type="button"
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-2 rounded px-12 py-2 text-left text-xs text-muted-foreground",
                        "hover:bg-muted/50 hover:text-foreground focus-visible:bg-muted/50",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      )}
                      onClick={() => onFileSelect?.(filePath, filename)}
                      aria-label={`Open details for ${filename}`}
                    >
                      <FileIcon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate font-mono">{filename}</span>
                      <Badge variant="secondary" className="font-normal">
                        POM
                      </Badge>
                    </button>
                    <a
                      href={downloadUrl}
                      download
                      className="mr-3 shrink-0 rounded p-1.5 text-muted-foreground hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Download ${filename}`}
                      title={`Download ${filename}`}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                    </a>
                  </li>
                );
              }
              return (
                <li key={filename} data-testid="maven-component-file" data-filename={filename}>
                  <button
                    type="button"
                    className={cn(
                      "flex w-full items-center gap-2 rounded px-12 py-2 text-left text-xs text-muted-foreground",
                      "hover:bg-muted/50 hover:text-foreground focus-visible:bg-muted/50",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    )}
                    onClick={() => onFileSelect?.(filePath, filename)}
                    aria-label={`Open details for ${filename}`}
                  >
                    <FileIcon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate font-mono">{filename}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
