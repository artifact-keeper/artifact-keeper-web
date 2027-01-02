"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RefreshCw, Zap } from "lucide-react";

import "@/lib/sdk-client";
import { listScanConfigs } from "@artifact-keeper/sdk";
import { securityApi } from "@/lib/api/security";
import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import { artifactsApi } from "@/lib/api/artifacts";
import { useRepositories } from "@/hooks/use-repositories";
import { scanDetailHref } from "@/lib/acknowledgements";
import {
  isScanIncomplete,
  isScanFailed,
  isScanClean,
  isScanNotCataloged,
  isScanRowVisible,
  NOT_CATALOGED_EXPLANATION,
  toastScanTriggered,
} from "@/lib/scan-utils";
import type { ScanResult } from "@/types/security";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

import { PageHeader } from "@/components/common/page-header";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ListTruncationNotice } from "@/components/common/list-truncation-notice";
import {
  ScanTypeBadge,
  SCAN_TYPES,
  scanTypeLabel,
} from "@/components/common/scan-type-badge";
import { unwrap } from "@/lib/sdk-utils";

// -- status & severity color maps --

const STATUS_COLORS: Record<string, string> = {
  completed:
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800",
  running:
    "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-blue-200 dark:border-blue-800",
  pending:
    "bg-secondary text-secondary-foreground border-border",
  failed:
    "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800",
  error:
    "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800",
};

const SEVERITY_PILL: Record<string, string> = {
  critical:
    "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  high: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
  medium:
    "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  low: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
};

function SeverityCount({
  count,
  label,
  level,
}: {
  count: number;
  label: string;
  level: string;
}) {
  if (count === 0) return null;
  return (
    <span
      className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-xs font-medium ${SEVERITY_PILL[level] ?? ""}`}
    >
      {count}
      {label}
    </span>
  );
}

function formatDuration(start: string | null, end: string | null): string {
  if (!start || !end) return "-";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export default function SecurityScansPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  // -- filter state --
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [statusFilter, setStatusFilter] = useState<string>("__all__");
  const [scanTypeFilter, setScanTypeFilter] = useState<string>("__all__");

  // -- trigger scan dialog --
  const [triggerOpen, setTriggerOpen] = useState(false);
  const [scanMode, setScanMode] = useState<"repo" | "artifact">("repo");
  const [selectedRepoId, setSelectedRepoId] = useState<string | undefined>(
    undefined
  );
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | undefined>(
    undefined
  );

  // -- queries --
  // `__all__` is the Select's stand-in for "no filter" (Radix rejects an empty
  // item value); it must never reach the query string — the backend answers an
  // unknown scan_type with a 400, not an unfiltered list.
  const status = statusFilter === "__all__" ? undefined : statusFilter;
  const scanType = scanTypeFilter === "__all__" ? undefined : scanTypeFilter;

  const { data, isLoading, isFetching, isError, error } = useQuery({
    queryKey: ["security", "scans", page, pageSize, status, scanType],
    queryFn: () =>
      securityApi.listScans({
        page,
        per_page: pageSize,
        status,
        scan_type: scanType,
      }),
    retry: false,
  });

  const { data: reposPage } = useRepositories(
    { per_page: 100 },
    { enabled: triggerOpen },
  );
  const repos = reposPage?.items;

  // A scanner that does not handle an artifact's format records one
  // `not_applicable` row per artifact it skipped, which on a mixed instance is
  // most of the list and is never what someone opening this page is looking
  // for. Hidden unless that status is picked explicitly. The backend has no
  // "exclude this status" parameter, so the page filters what it was sent and
  // says how many rows that removed.
  const rows = isError ? [] : (data?.items ?? []);
  const visibleScans = rows.filter((r) => isScanRowVisible(r.status, statusFilter));
  const hiddenCount = rows.length - visibleScans.length;

  const { data: scanConfigs } = useQuery({
    queryKey: ["security", "scan-configs"],
    queryFn: async () => {
      const data = await unwrap(listScanConfigs());
      return new Set(
        ((data as Array<{ repository_id: string }>) ?? []).map(
          (c) => c.repository_id
        )
      );
    },
    enabled: triggerOpen,
  });

  // Find the repo key from repo id for the artifact list API call
  const selectedRepoKey = selectedRepoId
    ? (repos ?? []).find((r) => r.id === selectedRepoId)?.key
    : undefined;

  const { data: artifactsList, isLoading: artifactsLoading } = useQuery({
    queryKey: ["artifacts-for-scan", selectedRepoKey],
    queryFn: () => artifactsApi.list(selectedRepoKey!, { per_page: 100 }),
    enabled: scanMode === "artifact" && !!selectedRepoKey,
  });

  const triggerScanMutation = useMutation({
    mutationFn: securityApi.triggerScan,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["security", "scans"] });
      setTriggerOpen(false);
      setSelectedRepoId(undefined);
      setSelectedArtifactId(undefined);
      setScanMode("repo");
      toastScanTriggered(res);
    },
    onError: mutationErrorToast("Failed to trigger scan"),
  });

  // -- table columns --
  const columns: DataTableColumn<ScanResult>[] = [
    {
      id: "status",
      header: "Status",
      accessor: (r) => r.status,
      cell: (r) => (
        <Badge
          variant="outline"
          className={`border font-medium capitalize text-xs ${STATUS_COLORS[r.status] ?? ""}`}
        >
          {r.status}
        </Badge>
      ),
    },
    {
      id: "scan_type",
      header: "Scanner",
      accessor: (r) => scanTypeLabel(r.scan_type),
      cell: (r) => (
        <ScanTypeBadge
          scanType={r.scan_type}
          scannerVersion={r.scanner_version}
        />
      ),
    },
    {
      id: "artifact",
      header: "Artifact",
      cell: (r) =>
        r.artifact_name ? (
          <span className="text-sm">
            <span className="font-medium">{r.artifact_name}</span>
            {r.artifact_version && (
              <span className="text-muted-foreground ml-1">
                {r.artifact_version}
              </span>
            )}
          </span>
        ) : (
          <code className="text-xs">{r.artifact_id.slice(0, 12)}...</code>
        ),
    },
    {
      id: "findings",
      header: "Findings",
      accessor: (r) => r.findings_count,
      sortable: true,
      cell: (r) => {
        if (isScanFailed(r.status)) {
          return (
            <Badge
              variant="outline"
              className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800 text-xs font-medium"
            >
              Scan Failed
            </Badge>
          );
        }
        if (isScanIncomplete(r.status)) {
          return (
            <span className="text-xs text-muted-foreground">-</span>
          );
        }
        if (isScanNotCataloged(r.status, r.scan_completeness)) {
          return (
            <Badge
              variant="outline"
              className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800 text-xs font-medium"
              title={r.scan_completeness_reason ?? NOT_CATALOGED_EXPLANATION}
            >
              Not cataloged
            </Badge>
          );
        }
        if (isScanClean(r.status, r.findings_count, r.scan_completeness)) {
          return (
            <Badge
              variant="outline"
              className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800 text-xs font-medium"
            >
              Clean
            </Badge>
          );
        }
        return (
          <div className="flex items-center gap-1">
            <SeverityCount
              count={r.critical_count}
              label="C"
              level="critical"
            />
            <SeverityCount count={r.high_count} label="H" level="high" />
            <SeverityCount count={r.medium_count} label="M" level="medium" />
            <SeverityCount count={r.low_count} label="L" level="low" />
          </div>
        );
      },
    },
    {
      id: "started_at",
      header: "Started",
      accessor: (r) => r.started_at ?? "",
      sortable: true,
      cell: (r) => (
        <span className="text-sm text-muted-foreground">
          {r.started_at ? new Date(r.started_at).toLocaleString() : "-"}
        </span>
      ),
    },
    {
      id: "duration",
      header: "Duration",
      cell: (r) => (
        <span className="text-sm text-muted-foreground">
          {formatDuration(r.started_at, r.completed_at)}
        </span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (r) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            router.push(scanDetailHref(r));
          }}
        >
          View
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Scan Results"
        description="View and manage security scan results across all repositories."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              onClick={() =>
                queryClient.invalidateQueries({
                  queryKey: ["security", "scans"],
                })
              }
            >
              <RefreshCw
                className={`size-4 ${isFetching ? "animate-spin" : ""}`}
              />
            </Button>
            <Button onClick={() => setTriggerOpen(true)}>
              <Zap className="size-4" />
              Trigger Scan
            </Button>
          </div>
        }
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <Select
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-[160px]" aria-label="Status">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All statuses</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="running">Running</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="not_applicable">Not applicable</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={scanTypeFilter}
          onValueChange={(v) => {
            setScanTypeFilter(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-[190px]" aria-label="Scan type">
            <SelectValue placeholder="Scan type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All scan types</SelectItem>
            {SCAN_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {scanTypeLabel(t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {(statusFilter !== "__all__" || scanTypeFilter !== "__all__") && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatusFilter("__all__");
              setScanTypeFilter("__all__");
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {/* A rejected filter value comes back as a 400 naming the accepted set —
          show the backend's own text rather than an empty table. */}
      {isError && (
        <Alert variant="destructive" data-testid="scans-error">
          <AlertTriangle className="size-4" />
          <AlertTitle>Could not load scans</AlertTitle>
          <AlertDescription>
            {toUserMessage(error, "The scan list could not be loaded.")}
          </AlertDescription>
        </Alert>
      )}

      {/* Data table */}
      <DataTable
        columns={columns}
        data={visibleScans}
        total={data?.total}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
        loading={isLoading}
        emptyMessage={
          hiddenCount > 0
            ? "Every scan on this page is not applicable, so none is listed. Try the next page, or pick the \"Not applicable\" status."
            : "No scan results found."
        }
        // A reused scan reports the id of its source, so the id alone repeats (#1389).
        rowKey={(r) => `${r.id}:${r.artifact_id}`}
        onRowClick={(r) => router.push(scanDetailHref(r))}
      />

      {hiddenCount > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {hiddenCount} not-applicable{" "}
          {hiddenCount === 1 ? "scan is" : "scans are"} hidden on this page, so
          the count above includes rows that are not listed. Pick the &quot;Not
          applicable&quot; status to see them.
        </p>
      )}

      {/* Trigger Scan Dialog */}
      <Dialog
        open={triggerOpen}
        onOpenChange={(o) => {
          setTriggerOpen(o);
          if (!o) {
            setSelectedRepoId(undefined);
            setSelectedArtifactId(undefined);
            setScanMode("repo");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Trigger Security Scan</DialogTitle>
            <DialogDescription>
              {scanMode === "repo"
                ? "Select a repository to scan all its artifacts for vulnerabilities."
                : "Select a specific artifact to scan for vulnerabilities."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {/* Scan Mode Toggle */}
            <div className="space-y-2">
              <Label>Scan Mode</Label>
              <div className="flex rounded-lg border p-1 gap-1">
                <button
                  type="button"
                  className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    scanMode === "repo"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => {
                    setScanMode("repo");
                    setSelectedArtifactId(undefined);
                  }}
                >
                  Entire Repository
                </button>
                <button
                  type="button"
                  className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    scanMode === "artifact"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => {
                    setScanMode("artifact");
                  }}
                >
                  Specific Artifact
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Repository</Label>
              <Select
                value={selectedRepoId ?? ""}
                onValueChange={(v) => {
                  setSelectedRepoId(v || undefined);
                  setSelectedArtifactId(undefined);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a repository..." />
                </SelectTrigger>
                <SelectContent>
                  {(repos ?? []).map((r) => {
                    const enabled = scanConfigs?.has(r.id) ?? true;
                    return (
                      <SelectItem
                        key={r.id}
                        value={r.id}
                        disabled={!enabled}
                      >
                        {r.name || r.key} ({r.format})
                        {!enabled && " -- scanning disabled"}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            {/* Artifact selector (only in artifact mode) */}
            {scanMode === "artifact" && selectedRepoId && (
              <div className="space-y-2">
                <Label>Artifact</Label>
                <Select
                  value={selectedArtifactId ?? ""}
                  onValueChange={(v) => setSelectedArtifactId(v || undefined)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue
                      placeholder={
                        artifactsLoading
                          ? "Loading artifacts..."
                          : "Select an artifact..."
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {(artifactsList?.items ?? []).map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name} ({a.path})
                      </SelectItem>
                    ))}
                    {!artifactsLoading &&
                      (artifactsList?.items ?? []).length === 0 && (
                        <SelectItem value="__none__" disabled>
                          No artifacts found
                        </SelectItem>
                      )}
                  </SelectContent>
                </Select>
                <ListTruncationNotice
                  shown={artifactsList?.items.length ?? 0}
                  total={artifactsList?.pagination?.total ?? 0}
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setTriggerOpen(false);
                setSelectedRepoId(undefined);
                setSelectedArtifactId(undefined);
                setScanMode("repo");
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={
                triggerScanMutation.isPending ||
                (scanMode === "repo" ? !selectedRepoId : !selectedArtifactId)
              }
              onClick={() => {
                if (scanMode === "repo" && selectedRepoId) {
                  triggerScanMutation.mutate({
                    repository_id: selectedRepoId,
                  });
                } else if (scanMode === "artifact" && selectedArtifactId) {
                  triggerScanMutation.mutate({
                    artifact_id: selectedArtifactId,
                  });
                }
              }}
            >
              {triggerScanMutation.isPending ? "Starting..." : "Start Scan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
