"use client";

import { useDocumentTitle } from "@/hooks/use-document-title";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle,
  Crosshair,
  Undo2,
  AlertCircle,
  AlertTriangle,
  ShieldAlert,
  Info,
  Bug,
} from "lucide-react";
import { toast } from "sonner";

import { securityApi } from "@/lib/api/security";
import { acknowledgementsApi } from "@/lib/api/acknowledgements";
import { blastRadiusHref } from "@/lib/api/blast-radius";
import { describeRevoke, reportRevokeOutcome } from "@/lib/acknowledgements";
import { useRepositories } from "@/hooks/use-repositories";
import { mutationErrorToast } from "@/lib/error-utils";
import { invalidateGroup } from "@/lib/query-keys";
import {
  isScanIncomplete,
  isScanNotCataloged,
  NOT_CATALOGED_EXPLANATION,
  SCAN_STATUS_NOT_APPLICABLE,
} from "@/lib/scan-utils";
import type {
  AcknowledgeOptions,
  AcknowledgementScope,
  ScanFinding,
} from "@/types/security";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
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

import { StatCard } from "@/components/common/stat-card";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ScanTypeBadge } from "@/components/common/scan-type-badge";
import { VulnIdLink } from "@/components/common/vuln-id-link";
import { asVulnDbReport, useVulnDbStatus } from "@/components/security/vuln-db-panel";
import { ListError } from "@/components/common/list-error";
import {
  dbAgeAtScan,
  formatDbAge,
  formatDbLimit,
  isLiveFeed,
  wasDbStaleAtScan,
} from "@/lib/vuln-db";

// -- constants --

const STATUS_BADGE: Record<string, string> = {
  completed:
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800",
  running:
    "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-blue-200 dark:border-blue-800",
  pending: "bg-secondary text-secondary-foreground border-border",
  failed:
    "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800",
  error:
    "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800",
};

const SEVERITY_BADGE: Record<string, string> = {
  critical:
    "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800",
  high: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 border-orange-200 dark:border-orange-800",
  medium:
    "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800",
  low: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-blue-200 dark:border-blue-800",
  info: "bg-secondary text-secondary-foreground border-border",
};

const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

const ACK_REASONS = [
  { value: "false_positive", label: "False Positive" },
  { value: "risk_accepted", label: "Risk Accepted" },
  { value: "mitigated", label: "Mitigated" },
  { value: "other", label: "Other" },
];

function formatDuration(start: string | null, end: string | null): string {
  if (!start || !end) return "-";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

// useSearchParams() requires a Suspense boundary for static prerendering.
export default function SecurityScanDetailPage() {
  return (
    <Suspense fallback={null}>
      <ScanDetailContent />
    </Suspense>
  );
}

function ScanDetailContent() {
  useDocumentTitle("Scan Details");
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();

  // A reused scan row reports its source's id, so the id alone means the source.
  // The link from a row carries which copy was clicked (see `scanDetailHref`).
  const searchParams = useSearchParams();
  const copyArtifactId = searchParams.get("artifact_id") ?? undefined;
  const copyRepositoryId = searchParams.get("repository_id") ?? undefined;

  // -- pagination & filters --
  // Severity / source / CVE are applied by the backend (artifact-keeper#3410)
  // so `total` counts the matching findings, not the ones that happened to
  // land on the current page. The text filters are committed on submit rather
  // than per keystroke: each one is a request.
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [severityFilter, setSeverityFilter] = useState<string>("__all__");
  const [sourceFilter, setSourceFilter] = useState("");
  const [cveFilter, setCveFilter] = useState("");
  const [sourceInput, setSourceInput] = useState("");
  const [cveInput, setCveInput] = useState("");

  // -- acknowledge dialog --
  const [ackOpen, setAckOpen] = useState(false);
  const [ackFindingId, setAckFindingId] = useState<string | null>(null);
  const [ackReason, setAckReason] = useState("risk_accepted");
  const [ackNotes, setAckNotes] = useState("");
  const [ackExpiresAt, setAckExpiresAt] = useState("");
  const [ackExpiryError, setAckExpiryError] = useState<string | null>(null);
  const [ackScope, setAckScope] = useState<AcknowledgementScope>("repository");

  // -- revoke dialog --
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeFindingId, setRevokeFindingId] = useState<string | null>(null);

  // -- queries --
  const { data: scan, isLoading: scanLoading } = useQuery({
    queryKey: ["security", "scan", id],
    queryFn: () => securityApi.getScan(id!),
    enabled: !!id,
  });

  // The repository a decision made from this page applies in. On a copy with no
  // repository in the link it stays unset: the scan's own repository would be the
  // source's, so naming it could open or close the wrong gate. The backend then
  // uses the row's repository, or asks with a 409 when that is ambiguous.
  const viewingRepositoryId =
    copyRepositoryId ?? (copyArtifactId ? undefined : scan?.repository_id);

  // The instance's age limit, to flag a scan that ran on a database past it.
  // Null on an older backend or for a non-admin: then nothing is flagged.
  const { data: vulnDbData } = useVulnDbStatus();
  const vulnDbMaxAge = asVulnDbReport(vulnDbData)?.max_age_seconds ?? null;
  const scanDbStale = !!scan && wasDbStaleAtScan(scan, vulnDbMaxAge);
  const scanDbAge = scan ? dbAgeAtScan(scan) : null;

  const { data: repositories } = useRepositories({ per_page: 1000 });
  const viewingRepositoryLabel = viewingRepositoryId
    ? (repositories?.items?.find((r) => r.id === viewingRepositoryId)?.key ??
      viewingRepositoryId.slice(0, 8))
    : null;

  // The list answers only a caller who may act in every repository, the same
  // check `all_repositories` needs, so a 200 is what earns the option. Asked only
  // once the dialog is open. An older backend answers 404 and offers nothing.
  const { isSuccess: canActEverywhere } = useQuery({
    queryKey: ["security", "acknowledgements", "can-act-everywhere"],
    queryFn: () => acknowledgementsApi.list({ per_page: 1 }),
    enabled: ackOpen,
    retry: false,
    staleTime: 60_000,
  });

  // `__all__` is the Select's stand-in for "no filter"; it must never reach
  // the query string, which only accepts the canonical severity vocabulary.
  const severity = severityFilter === "__all__" ? undefined : severityFilter;

  const {
    data: findingsData,
    isLoading: findingsLoading,
    error: findingsError,
    refetch: refetchFindings,
  } = useQuery({
    queryKey: [
      "security",
      "findings",
      id,
      page,
      pageSize,
      severity,
      sourceFilter || undefined,
      cveFilter || undefined,
      copyArtifactId,
    ],
    queryFn: () =>
      securityApi.listFindings(id!, {
        artifact_id: copyArtifactId,
        page,
        per_page: pageSize,
        severity,
        source: sourceFilter || undefined,
        cve_id: cveFilter || undefined,
      }),
    enabled: !!id,
    retry: false,
  });

  // -- mutations --
  function resetAckForm() {
    setAckFindingId(null);
    setAckReason("risk_accepted");
    setAckNotes("");
    setAckExpiresAt("");
    setAckExpiryError(null);
    setAckScope("repository");
  }

  const acknowledgeMutation = useMutation({
    mutationFn: ({
      findingId,
      reason,
      options,
    }: {
      findingId: string;
      reason: string;
      options: AcknowledgeOptions;
    }) => securityApi.acknowledgeFinding(findingId, reason, options),
    onSuccess: () => {
      // The dashboard counts and scores change with a decision too (#1459).
      invalidateGroup(queryClient, "security");
      setAckOpen(false);
      resetAckForm();
      toast.success("Finding acknowledged.");
    },
    onError: mutationErrorToast("Failed to acknowledge finding"),
  });

  const revokeMutation = useMutation({
    mutationFn: (findingId: string) =>
      securityApi.revokeAcknowledgment(findingId, {
        repository_id: viewingRepositoryId,
      }),
    onSuccess: (finding) => {
      // The dashboard counts and scores change with a decision too (#1459).
      invalidateGroup(queryClient, "security");
      setRevokeOpen(false);
      setRevokeFindingId(null);
      reportRevokeOutcome(
        describeRevoke({
          leftEffective: finding.acknowledgements_left_effective,
          stillAcknowledged: finding.is_acknowledged,
        }),
      );
    },
    onError: mutationErrorToast("Failed to revoke acknowledgment"),
  });

  const findings = findingsData?.items ?? [];
  const hasFilters =
    severityFilter !== "__all__" || sourceFilter !== "" || cveFilter !== "";

  function submitAcknowledge() {
    if (!ackFindingId) return;
    const options: AcknowledgeOptions = {};
    if (ackExpiresAt) {
      const expires = new Date(ackExpiresAt);
      if (Number.isNaN(expires.getTime()) || expires.getTime() <= Date.now()) {
        setAckExpiryError("Choose a time in the future, or leave it empty.");
        return;
      }
      options.expires_at = expires.toISOString();
    }
    setAckExpiryError(null);
    // A decision for every repository names no repository; the backend ignores
    // one there, and sending it would read as if it narrowed the decision.
    if (ackScope === "all_repositories") {
      options.scope = "all_repositories";
    } else if (viewingRepositoryId) {
      options.repository_id = viewingRepositoryId;
    }
    acknowledgeMutation.mutate({
      findingId: ackFindingId,
      reason: ackNotes.trim() ? `${ackReason}: ${ackNotes.trim()}` : ackReason,
      options,
    });
  }

  function applyTextFilters() {
    setSourceFilter(sourceInput.trim());
    setCveFilter(cveInput.trim());
    setPage(1);
  }

  function clearFilters() {
    setSeverityFilter("__all__");
    setSourceFilter("");
    setCveFilter("");
    setSourceInput("");
    setCveInput("");
    setPage(1);
  }

  // -- table columns --
  const columns: DataTableColumn<ScanFinding>[] = [
    {
      id: "severity",
      header: "Severity",
      accessor: (r) => SEVERITY_ORDER[r.severity] ?? 5,
      sortable: true,
      cell: (r) => (
        <Badge
          variant="outline"
          className={`border font-semibold uppercase text-xs ${SEVERITY_BADGE[r.severity] ?? ""}`}
        >
          {r.severity}
        </Badge>
      ),
    },
    {
      id: "title",
      header: "Title",
      accessor: (r) => r.title,
      sortable: true,
      cell: (r) => (
        <div className="max-w-xs">
          <p className="text-sm font-medium truncate">{r.title}</p>
          {r.description && (
            <p className="text-xs text-muted-foreground truncate mt-0.5">
              {r.description}
            </p>
          )}
        </div>
      ),
    },
    {
      id: "component",
      header: "Package",
      accessor: (r) => r.affected_component ?? "",
      cell: (r) => (
        <span className="text-sm">
          {r.affected_component ?? "-"}
        </span>
      ),
    },
    {
      id: "installed_version",
      header: "Installed",
      cell: (r) =>
        r.affected_version ? (
          <code className="text-xs text-red-600 dark:text-red-400">
            {r.affected_version}
          </code>
        ) : (
          <span className="text-sm text-muted-foreground">-</span>
        ),
    },
    {
      id: "fixed_version",
      header: "Fixed",
      cell: (r) =>
        r.fixed_version ? (
          <code className="text-xs text-emerald-600 dark:text-emerald-400">
            {r.fixed_version}
          </code>
        ) : (
          <span className="text-sm text-muted-foreground">-</span>
        ),
    },
    {
      id: "cve_id",
      header: "Advisory",
      accessor: (r) => r.cve_id ?? "",
      cell: (r) =>
        r.cve_id ? (
          <div className="flex items-center gap-1.5">
            <VulnIdLink id={r.cve_id} />
            <Link
              href={blastRadiusHref(r.cve_id)}
              aria-label={`Blast radius of ${r.cve_id}`}
              title="Who is exposed to this vulnerability?"
              className="inline-flex items-center text-muted-foreground hover:text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <Crosshair className="size-3.5" />
            </Link>
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">-</span>
        ),
    },
    {
      id: "source",
      header: "Source",
      accessor: (r) => r.source ?? "",
      sortable: true,
      // The vendor identity of an `external` scan lives here, not in
      // `scan_type` (artifact-keeper#3411), so it needs its own column.
      cell: (r) =>
        r.source ? (
          <span className="text-sm">{r.source}</span>
        ) : (
          <span className="text-sm text-muted-foreground">-</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      cell: (r) =>
        r.is_acknowledged ? (
          <div className="space-y-1">
            <Badge
              variant="outline"
              className="bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-400 border-cyan-200 dark:border-cyan-800 text-xs font-medium"
            >
              <CheckCircle className="size-3 mr-1" />
              Acknowledged
            </Badge>
            {r.acknowledgement_expires_at && (
              <p className="text-xs text-muted-foreground" data-testid="ack-expires">
                Until {new Date(r.acknowledgement_expires_at).toLocaleString()}
              </p>
            )}
          </div>
        ) : (
          <Badge
            variant="outline"
            className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800 text-xs font-medium"
          >
            Open
          </Badge>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: (r) =>
        r.is_acknowledged ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              setRevokeFindingId(r.id);
              setRevokeOpen(true);
            }}
          >
            <Undo2 className="size-3.5 mr-1" />
            Revoke
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              setAckFindingId(r.id);
              setAckOpen(true);
            }}
          >
            <CheckCircle className="size-3.5 mr-1" />
            Acknowledge
          </Button>
        ),
    },
  ];

  // -- loading state --
  if (scanLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb / back */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2"
          onClick={() => router.push("/security/scans")}
        >
          <ArrowLeft className="size-4 mr-1" />
          Scans
        </Button>
        <span>/</span>
        <span className="font-medium text-foreground">
          Scan #{id?.slice(0, 8)}
        </span>
      </div>

      {/* Scan metadata header */}
      {scan && (
        <Card>
          <CardContent className="pt-6">
            <div className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">
              <div>
                <p className="text-xs text-muted-foreground mb-1">Status</p>
                <Badge
                  variant="outline"
                  className={`border font-medium capitalize text-xs ${STATUS_BADGE[scan.status] ?? ""}`}
                >
                  {scan.status === SCAN_STATUS_NOT_APPLICABLE
                    ? "Not applicable"
                    : scan.status}
                </Badge>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Scanner</p>
                <ScanTypeBadge
                  scanType={scan.scan_type}
                  scannerVersion={scan.scanner_version}
                />
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">
                  Artifact
                </p>
                <p className="text-sm font-medium">
                  {scan.artifact_name ?? scan.artifact_id.slice(0, 12)}
                  {scan.artifact_version && (
                    <span className="text-muted-foreground ml-1">
                      {scan.artifact_version}
                    </span>
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">
                  Duration
                </p>
                <p className="text-sm">
                  {formatDuration(scan.started_at, scan.completed_at)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Started</p>
                <p className="text-sm">
                  {scan.started_at
                    ? new Date(scan.started_at).toLocaleString()
                    : "-"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">
                  Completed
                </p>
                <p className="text-sm">
                  {scan.completed_at
                    ? new Date(scan.completed_at).toLocaleString()
                    : "-"}
                </p>
              </div>
              {(scan.vuln_db_version || scan.vuln_db_published_at) && (
                <div data-testid="scan-vuln-db">
                  <p className="text-xs text-muted-foreground mb-1">
                    Vulnerability DB
                  </p>
                  <p className="text-sm">
                    {scan.vuln_db_version ? (
                      <code className="text-xs">{scan.vuln_db_version}</code>
                    ) : (
                      "-"
                    )}
                  </p>
                  {scan.vuln_db_published_at && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {isLiveFeed(scan.vuln_db_version)
                        ? `queried ${new Date(scan.vuln_db_published_at).toLocaleString()}`
                        : `built ${new Date(scan.vuln_db_published_at).toLocaleString()}`}
                      {scanDbAge != null &&
                        `, ${formatDbAge(scanDbAge)} before the scan`}
                    </p>
                  )}
                </div>
              )}
              {scan.error_message && (
                <div className="col-span-full">
                  <p className="text-xs text-muted-foreground mb-1">Error</p>
                  <p className="text-sm text-red-600 dark:text-red-400">
                    {scan.error_message}
                  </p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* A copy's findings and decisions are its repository's, not the source's. */}
      {copyArtifactId && (
        <Alert data-testid="scan-copy-notice">
          <Info className="size-4" />
          <AlertTitle>Viewing a copy of this scan</AlertTitle>
          <AlertDescription>
            {/* One paragraph: the description lays out its children as a grid. */}
            <p>
              These results were copied from another scan of the same bytes. The
              scan details above are the original&apos;s. The findings below are
              the copy&apos;s
              {viewingRepositoryLabel ? (
                <>
                  {" "}
                  in <span className="font-medium">{viewingRepositoryLabel}</span>,
                  and a decision made here applies there
                </>
              ) : null}
              .
            </p>
          </AlertDescription>
        </Alert>
      )}

      {/* Failed/error scan warning banner */}
      {scan && (scan.status === "failed" || scan.status === "error") && (
        <div className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-800 dark:bg-red-950/30">
          <AlertCircle className="size-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-red-800 dark:text-red-400">
              This scan failed to complete
            </p>
            <p className="text-xs text-red-700 dark:text-red-500 mt-1">
              {scan.error_message
                ? scan.error_message
                : "The scanner encountered an error. Findings data below may be incomplete or missing. Try triggering a new scan."}
            </p>
          </div>
        </div>
      )}

      {/* Not-cataloged scan warning (#4154): zero findings, nothing assessed */}
      {scan && isScanNotCataloged(scan.status, scan.scan_completeness) && (
        <div
          className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30"
          data-testid="scan-not-cataloged"
        >
          <AlertTriangle className="size-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
              Not cataloged
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
              {scan.scan_completeness_reason
                ? `${scan.scan_completeness_reason}. `
                : ""}
              {NOT_CATALOGED_EXPLANATION}
            </p>
          </div>
        </div>
      )}

      {/* Scanned on a database past the instance's age limit (#1254) */}
      {scan && scanDbStale && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30"
          data-testid="scan-vuln-db-stale"
        >
          <AlertTriangle className="size-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
              Scanned on an out-of-date database
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
              The database was built {formatDbAge(scanDbAge)} before this scan,
              past the current {formatDbLimit(vulnDbMaxAge as number, "adjective")}{" "}
              limit. Vulnerabilities
              published since then are not in these results. Rescan once the
              database is updated.
            </p>
          </div>
        </div>
      )}

      {/* Summary stat cards (only shown for completed scans) */}
      {scan && !isScanIncomplete(scan.status) && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard
            icon={Bug}
            label="Total Findings"
            value={scan.findings_count}
            color={scan.findings_count > 0 ? "yellow" : "green"}
          />
          <StatCard
            icon={AlertCircle}
            label="Critical"
            value={scan.critical_count}
            color={scan.critical_count > 0 ? "red" : "green"}
          />
          <StatCard
            icon={AlertTriangle}
            label="High"
            value={scan.high_count}
            color={scan.high_count > 0 ? "red" : "green"}
          />
          <StatCard
            icon={ShieldAlert}
            label="Medium"
            value={scan.medium_count}
            color={scan.medium_count > 0 ? "yellow" : "green"}
          />
          <StatCard
            icon={Info}
            label="Low"
            value={scan.low_count}
            color="blue"
          />
        </div>
      )}

      {/* Findings filters */}
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold tracking-tight">Findings</h2>
        <Select
          value={severityFilter}
          onValueChange={(v) => {
            setSeverityFilter(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-[150px]" aria-label="Severity">
            <SelectValue placeholder="Severity" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All severities</SelectItem>
            <SelectItem value="critical">Critical</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="low">Low</SelectItem>
            <SelectItem value="info">Info</SelectItem>
          </SelectContent>
        </Select>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            applyTextFilters();
          }}
        >
          <Input
            aria-label="Source"
            placeholder="Source (e.g. grype)"
            className="h-9 w-[180px]"
            value={sourceInput}
            onChange={(e) => setSourceInput(e.target.value)}
          />
          <Input
            aria-label="CVE"
            placeholder="CVE (e.g. CVE-2024-3094)"
            className="h-9 w-[200px]"
            value={cveInput}
            onChange={(e) => setCveInput(e.target.value)}
          />
          <Button type="submit" variant="outline" size="sm">
            Apply
          </Button>
        </form>
        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Clear
          </Button>
        )}
      </div>

      {/* A rejected filter value comes back as a 400 naming the accepted set —
          show the backend's own text rather than an empty findings table. */}
      {findingsError && (
        <ListError
          className="rounded-md border"
          data-testid="findings-error"
          title="Could not load findings"
          error={findingsError}
          onRetry={refetchFindings}
          stale={!!findingsData}
          onPreviousPage={page > 1 ? () => setPage(page - 1) : undefined}
        />
      )}

      {/* Findings table */}
      {(findingsData || !findingsError) && (
        <DataTable
          columns={columns}
          data={findings}
          total={findingsData?.total}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => {
            setPageSize(s);
            setPage(1);
          }}
          loading={findingsLoading}
          emptyMessage={
            scan?.status === SCAN_STATUS_NOT_APPLICABLE
              ? "This scanner does not apply to this artifact, so it checked nothing."
              : scan && isScanIncomplete(scan.status)
                ? scan.status === "failed" || scan.status === "error"
                  ? "No findings available. The scan did not complete successfully."
                  : "Scan is still in progress."
                : hasFilters
                  ? "No findings match these filters."
                  : "No findings for this scan."
          }
          rowKey={(r) => r.id}
        />
      )}

      {/* Acknowledge Finding Dialog */}
      <Dialog
        open={ackOpen}
        onOpenChange={(o) => {
          setAckOpen(o);
          if (!o) resetAckForm();
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Acknowledge Finding</DialogTitle>
            <DialogDescription>
              Acknowledging a finding records a decision to accept the risk for
              these exact bytes: this advisory, on this component and version. A
              rescan keeps it. A new build under the same version is not covered.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {ackScope === "repository" && viewingRepositoryLabel && (
              <p className="text-sm" data-testid="ack-repository">
                Applies in{" "}
                <span className="font-medium">{viewingRepositoryLabel}</span>.
                Other repositories holding these bytes are not covered.
              </p>
            )}
            <div className="space-y-2">
              <Label>Reason</Label>
              <Select value={ackReason} onValueChange={setAckReason}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ACK_REASONS.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ack-notes">Notes (optional)</Label>
              <Textarea
                id="ack-notes"
                rows={3}
                placeholder="Additional context for acknowledging this finding..."
                value={ackNotes}
                onChange={(e) => setAckNotes(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ack-expires-at">Expires (optional)</Label>
              <Input
                id="ack-expires-at"
                type="datetime-local"
                value={ackExpiresAt}
                aria-invalid={ackExpiryError ? true : undefined}
                onChange={(e) => {
                  setAckExpiresAt(e.target.value);
                  setAckExpiryError(null);
                }}
              />
              {ackExpiryError ? (
                <p className="text-xs text-destructive" data-testid="ack-expiry-error">
                  {ackExpiryError}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  The finding reopens at this time. Leave it empty to keep the
                  decision until it is revoked.
                </p>
              )}
            </div>
            {canActEverywhere && (
              <div className="space-y-2">
                <Label>Applies in</Label>
                <Select
                  value={ackScope}
                  onValueChange={(v) => setAckScope(v as AcknowledgementScope)}
                >
                  <SelectTrigger className="w-full" aria-label="Applies in">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="repository">This repository</SelectItem>
                    <SelectItem value="all_repositories">Every repository</SelectItem>
                  </SelectContent>
                </Select>
                {ackScope === "all_repositories" && (
                  <p
                    className="text-xs text-amber-700 dark:text-amber-400"
                    data-testid="ack-scope-warning"
                  >
                    Accepts this finding for these bytes in every repository that
                    holds them or later receives them, with no further decision
                    there.
                  </p>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setAckOpen(false);
                resetAckForm();
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={acknowledgeMutation.isPending}
              onClick={submitAcknowledge}
            >
              {acknowledgeMutation.isPending
                ? "Acknowledging..."
                : "Acknowledge"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke Acknowledgment Confirmation */}
      <ConfirmDialog
        open={revokeOpen}
        onOpenChange={(o) => {
          setRevokeOpen(o);
          if (!o) setRevokeFindingId(null);
        }}
        title="Revoke Acknowledgment"
        description="The finding opens again, counts against the repository security score, and the scan policy can refuse the artifact. Copies a promotion made of this decision are revoked too, where you have authority over them. Are you sure?"
        confirmText="Revoke"
        danger
        loading={revokeMutation.isPending}
        onConfirm={() => {
          if (revokeFindingId) {
            revokeMutation.mutate(revokeFindingId);
          }
        }}
      />
    </div>
  );
}
