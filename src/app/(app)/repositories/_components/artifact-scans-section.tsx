"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ShieldAlert, AlertTriangle, Clock } from "lucide-react";

import { useAuth } from "@/providers/auth-provider";
import { securityApi } from "@/lib/api/security";
import { scanDetailHref } from "@/lib/acknowledgements";
import {
  PROXY_SCAN_AVAILABILITY_NOTE,
  SCAN_NEEDS_ADMIN,
} from "@/lib/artifact-analyzable";
import type { ScanResult } from "@/types/security";
import { ARTIFACT_SCANS_PER_PAGE, artifactScansKey } from "@/lib/query-keys";
import {
  isScanIncomplete,
  isScanNotCataloged,
  NOT_CATALOGED_EXPLANATION,
} from "@/lib/scan-utils";

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import {
  ScanTypeBadge,
  scanTypeLabel,
} from "@/components/common/scan-type-badge";

const SCAN_STATUS_BADGE: Record<string, string> = {
  completed: "text-emerald-600 bg-emerald-100 dark:bg-emerald-950/40",
  running: "text-blue-600 bg-blue-100 dark:bg-blue-950/40",
  failed: "text-red-600 bg-red-100 dark:bg-red-950/40",
  pending: "text-muted-foreground bg-muted",
};

const SEVERITY_BADGE: Record<string, string> = {
  critical: "text-red-600 bg-red-100 dark:bg-red-950/40",
  high: "text-orange-600 bg-orange-100 dark:bg-orange-950/40",
};

/**
 * Lists the security scans run against a specific artifact and links each to
 * its per-scan findings page. Pre-#368 the per-artifact Security tab only
 * showed SBOM CVE history and Dependency-Track findings, never the native
 * `scan_findings` table — so a user who triggered a scan couldn't see the
 * results on the artifact's own page. The SDK method
 * `securityApi.listArtifactScans(artifactId)` already existed but had no
 * consumer; this component is the consumer.
 */
export function ArtifactScansSection({
  artifactId,
  analyzable = true,
}: {
  artifactId: string;
  /**
   * Whether the artifact supports scanning. Proxy-cached remote artifacts are
   * `analyzable: false` (artifact-keeper#2292) — no scan can be triggered for
   * them, so the empty state must not tell the user to "trigger a scan".
   * Defaults to `true` so hosted artifacts and existing callers are
   * unaffected.
   */
  analyzable?: boolean;
}) {
  // The per-scan page is part of the admin area.
  const { user } = useAuth();
  const isAdmin = !!user?.is_admin;
  const [page, setPage] = useState(1);
  const { data, isLoading, isError, error, isPlaceholderData } = useQuery({
    queryKey: artifactScansKey(artifactId, page),
    queryFn: () =>
      securityApi.listArtifactScans(artifactId, {
        page,
        per_page: ARTIFACT_SCANS_PER_PAGE,
      }),
    retry: false,
    placeholderData: (prev) => prev,
  });

  const scans = data?.items ?? [];
  // `total` counts every recorded row. A page can show fewer rows than it
  // holds, because the server folds its not_applicable rows into one.
  const total = data?.total ?? 0;
  // The list can shrink while a later page is open; fall back to the last page.
  const lastPage = Math.max(1, Math.ceil(total / ARTIFACT_SCANS_PER_PAGE));
  if (data && !isPlaceholderData && page > lastPage) setPage(lastPage);

  const columns: DataTableColumn<ScanResult>[] = [
    {
      id: "status",
      header: "Status",
      accessor: (s) => s.status,
      cell: (s) =>
        isScanNotCataloged(s.status, s.scan_completeness) ? (
          <Badge
            variant="outline"
            className="border text-xs uppercase text-amber-700 bg-amber-100 dark:bg-amber-950/40 dark:text-amber-400"
            title={s.scan_completeness_reason ?? NOT_CATALOGED_EXPLANATION}
          >
            not cataloged
          </Badge>
        ) : (
          <Badge
            variant="outline"
            className={`border text-xs uppercase ${SCAN_STATUS_BADGE[s.status] ?? ""}`}
          >
            {s.status}
          </Badge>
        ),
    },
    {
      id: "scan_type",
      header: "Type",
      accessor: (s) => scanTypeLabel(s.scan_type),
      cell: (s) => (
        <ScanTypeBadge
          scanType={s.scan_type}
          scannerVersion={s.scanner_version}
        />
      ),
    },
    {
      id: "findings",
      header: "Findings",
      accessor: (s) => s.findings_count,
      sortable: true,
      cell: (s) =>
        // A scan without a result has no findings count; its 0 is a placeholder.
        isScanIncomplete(s.status) ? (
          <span className="text-xs text-muted-foreground">not assessed</span>
        ) : isScanNotCataloged(s.status, s.scan_completeness) ? (
          <span className="text-xs text-muted-foreground" title={NOT_CATALOGED_EXPLANATION}>
            not assessed
          </span>
        ) : (
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium">{s.findings_count}</span>
          {s.critical_count > 0 && (
            <Badge className={`${SEVERITY_BADGE.critical} border text-xs`}>
              {s.critical_count} crit
            </Badge>
          )}
          {s.high_count > 0 && (
            <Badge className={`${SEVERITY_BADGE.high} border text-xs`}>
              {s.high_count} high
            </Badge>
          )}
        </div>
        ),
    },
    {
      id: "completed_at",
      header: "Completed",
      accessor: (s) => s.completed_at ?? s.created_at,
      sortable: true,
      cell: (s) => (
        <span className="text-xs text-muted-foreground">
          {s.completed_at ? new Date(s.completed_at).toLocaleString() : "—"}
        </span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (s) => (
        <Link
          href={scanDetailHref(s)}
          className="text-xs text-blue-600 hover:underline dark:text-blue-400"
        >
          View findings
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-4" data-testid="artifact-scans-section">
      <div className="flex items-center gap-3">
        <ShieldAlert className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-medium">Scan Results</h3>
        {total > 0 && (
          <Badge variant="secondary" className="text-xs">
            {total} scan{total === 1 ? "" : "s"}
          </Badge>
        )}
      </div>

      {isError ? (
        <div className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-800 dark:bg-red-950/30">
          <AlertTriangle className="size-5 text-red-600 dark:text-red-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-red-800 dark:text-red-400">
              Could not load scan results
            </p>
            <p className="text-xs text-red-700 dark:text-red-500 mt-1">
              {error instanceof Error
                ? error.message
                : "Unable to load scan results for this artifact."}
            </p>
          </div>
        </div>
      ) : isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : total === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center">
          <Clock className="size-10 text-muted-foreground/50 mb-3" />
          <p className="text-sm text-muted-foreground">
            {analyzable
              ? "No security scans have been run against this artifact yet."
              : "This artifact cannot be scanned on demand."}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {analyzable
              ? isAdmin
                ? "Trigger a scan from the artifact actions menu to populate this section."
                : SCAN_NEEDS_ADMIN
              : PROXY_SCAN_AVAILABILITY_NOTE}
          </p>
        </div>
      ) : (
        <DataTable
          columns={isAdmin ? columns : columns.filter((c) => c.id !== "actions")}
          data={scans}
          page={page}
          pageSize={ARTIFACT_SCANS_PER_PAGE}
          total={total}
          onPageChange={setPage}
          fetching={isPlaceholderData}
          emptyMessage="No scan results"
          rowKey={(s) => s.id}
        />
      )}
    </div>
  );
}
