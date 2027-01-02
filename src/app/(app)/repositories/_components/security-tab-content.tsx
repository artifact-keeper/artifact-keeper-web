"use client";

import { useEffect, useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  AlertTriangle,
  Clock,
  ChevronDown,
  CheckCircle2,
  XCircle,
  Eye,
  Link2,
  Link2Off,
  Activity,
} from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/providers/auth-provider";
import { sbomApi } from "@/lib/api/sbom";
import { dtApi } from "@/lib/api/dependency-track";
import { mutationErrorToast } from "@/lib/error-utils";
import { describeRevoke, reportRevokeOutcome } from "@/lib/acknowledgements";
import {
  ANALYZABLE_DISABLED_REASON,
  SCAN_NEEDS_ADMIN,
  isArtifactAnalyzable,
} from "@/lib/artifact-analyzable";
import { ArtifactScansSection } from "./artifact-scans-section";
import { InstallScriptFindingsSummary } from "./install-script-findings-summary";
import { ProxyScanPanel } from "./proxy-scan-panel";
import { securityApi } from "@/lib/api/security";
import {
  ARTIFACT_SCANS_PER_PAGE,
  artifactScansKey,
  invalidateGroup,
} from "@/lib/query-keys";
import {
  SCAN_STATUS_NOT_APPLICABLE,
  isScanFailed,
  isScanIncomplete,
  isScanInProgress,
  isScanNotCataloged,
} from "@/lib/scan-utils";
import type { ScanResult } from "@/types/security";
import type { CveHistoryEntry, CveStatus } from "@/types/sbom";
import type { Artifact } from "@/types";
import type {
  DtFinding,
  DtProjectMetrics,
  DtProject,
} from "@/types/dependency-track";

import { DtUnavailableNotice } from "@/components/dt/unavailable-notice";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { VulnIdLink } from "@/components/common/vuln-id-link";
import { ListError } from "@/components/common/list-error";
import { VendoredAdvisoriesSummary } from "./vendored-advisories-summary";
import { openSeverityBreakdown, OPEN_SEVERITY_COUNTS_HINT } from "@/lib/severity-counts";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface SecurityTabContentProps {
  artifact: Artifact;
  /**
   * Whether the repository's format participates in package analysis
   * (`supportsPackageAnalysis`). Gates the vendored-advisories roll-up — the
   * artifact payload carries no format, so the caller has to say.
   */
  packageAnalysisSupported?: boolean;
  /** Switch the artifact dialog to its Analysis tab. */
  onOpenAnalysis?: () => void;
}

// ---------------------------------------------------------------------------
// Constants & helpers
// ---------------------------------------------------------------------------

const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const SEVERITY_COLORS: Record<string, string> = {
  critical: "bg-red-500",
  high: "bg-orange-500",
  medium: "bg-yellow-500",
  low: "bg-blue-500",
};

const SEVERITY_BADGE: Record<string, string> = {
  critical: "text-red-600 bg-red-100 dark:bg-red-950/40",
  high: "text-orange-600 bg-orange-100 dark:bg-orange-950/40",
  medium: "text-yellow-600 bg-yellow-100 dark:bg-yellow-950/40",
  low: "text-blue-600 bg-blue-100 dark:bg-blue-950/40",
};

const STATUS_CONFIG: Record<string, { icon: typeof ShieldAlert; color: string; label: string }> = {
  open: { icon: ShieldAlert, color: "text-red-500", label: "Open" },
  fixed: { icon: ShieldCheck, color: "text-green-500", label: "Fixed" },
  acknowledged: { icon: Eye, color: "text-yellow-500", label: "Acknowledged" },
  false_positive: { icon: XCircle, color: "text-muted-foreground", label: "False Positive" },
};

/** DT analysis states for triage dropdown */
const DT_ANALYSIS_STATES = [
  { state: "NOT_AFFECTED", label: "Not Affected", icon: XCircle, color: "text-muted-foreground" },
  { state: "EXPLOITABLE", label: "Exploitable", icon: ShieldAlert, color: "text-red-500" },
  { state: "IN_TRIAGE", label: "In Triage", icon: Eye, color: "text-yellow-500" },
  { state: "RESOLVED", label: "Resolved", icon: CheckCircle2, color: "text-green-500" },
  { state: "FALSE_POSITIVE", label: "False Positive", icon: XCircle, color: "text-muted-foreground" },
  { state: "NOT_SET", label: "Not Set", icon: AlertTriangle, color: "text-muted-foreground" },
] as const;

/**
 * While a scan is unfinished the scan list is asked again at this pace, and at
 * most this often. The server announces a finished scan to nobody (#1373).
 */
const SCAN_POLL_MS = 5_000;
const SCAN_POLL_MAX = 120;

/** Rows per page of the two findings tables, which hold their whole list. */
const PAGE_SIZE = 10;

/** `page`, or the last page that still has rows after the list has shrunk. */
function clampPage(page: number, rowCount: number): number {
  return Math.min(page, Math.max(1, Math.ceil(rowCount / PAGE_SIZE)));
}

/**
 * Attempt to resolve a Dependency-Track project UUID for an artifact.
 * Priority: explicit metadata field > name+version match from DT project list.
 */
function resolveDtProjectUuid(
  artifact: Artifact,
  dtProjects: DtProject[] | undefined,
): string | null {
  // Check explicit metadata link
  const fromMeta = artifact.metadata?.dt_project_uuid;
  if (typeof fromMeta === "string" && fromMeta.length > 0) return fromMeta;

  // Fallback: match by artifact name & version against DT projects
  if (!dtProjects) return null;
  const match = dtProjects.find(
    (p) =>
      p.name === artifact.name &&
      (p.version === (artifact.version ?? null)),
  );
  return match?.uuid ?? null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function SecurityTabContent({
  artifact,
  packageAnalysisSupported = false,
  onOpenAnalysis,
}: SecurityTabContentProps) {
  const queryClient = useQueryClient();
  // The server lets only an administrator change a CVE's status.
  const { user } = useAuth();
  const isAdmin = !!user?.is_admin;
  // Proxy-cached remote artifacts can't be scanned (artifact-keeper#2292);
  // used below to give honest guidance instead of "run a scan".
  const analyzable = isArtifactAnalyzable(artifact);

  // Whether a vulnerability scan has completed for this artifact.
  //
  // Without this, `total === 0` was rendered as a green shield reading "No
  // vulnerabilities detected" — which is what an unscanned artifact looks
  // like, and what a genuinely clean one looks like, using the same colour
  // and the same icon. That is the #4035 failure ("a scan that never opened
  // the archive is indistinguishable from a clean one") reproduced in the UI.
  //
  // Shares `ArtifactScansSection`'s query key, so this costs no extra request.
  const { data: scanList, isLoading: scansLoading } = useQuery({
    queryKey: artifactScansKey(artifact.id, 1),
    queryFn: () =>
      securityApi.listArtifactScans(artifact.id, {
        page: 1,
        per_page: ARTIFACT_SCANS_PER_PAGE,
      }),
    retry: false,
  });
  const unfinishedScans = (scanList?.items ?? [])
    .filter((s) => isScanInProgress(s.status))
    .map((s) => s.id)
    .join();
  useEffect(() => {
    if (!unfinishedScans) return;
    let polls = 0;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (++polls >= SCAN_POLL_MAX) clearInterval(timer);
      queryClient.invalidateQueries({ queryKey: artifactScansKey(artifact.id) });
    }, SCAN_POLL_MS);
    return () => clearInterval(timer);
  }, [unfinishedScans, artifact.id, queryClient]);

  // A row alone proves nothing (#1352): it may still be running, have failed,
  // or belong to a scanner that does not look for vulnerabilities.
  const vulnerabilityScans = latestVulnerabilityScans(scanList?.items ?? []);
  const scanFailed = vulnerabilityScans.some((s) => isScanFailed(s.status));
  const scanRunning = vulnerabilityScans.some(
    (s) => isScanIncomplete(s.status) && !isScanFailed(s.status),
  );

  // The green all-clear is the strongest claim this tab makes, so it needs
  // both halves of the evidence: an artifact-keyed scan completed, AND the
  // artifact is one the artifact-keyed sources can describe at all.
  //
  // Proxy-cached content fails the second half structurally (#788): it has no
  // `artifacts` row, so CVE history, scan_findings and Dependency-Track are
  // all empty for it no matter what the download-time proxy scan found. A
  // 403-blocked vulnerable artifact used to land here and render green. Its
  // real verdict is digest-keyed and comes from `ProxyScanPanel` above.
  // A completed scan that cataloged nothing (#4154) graded nothing, so its
  // zero findings must not turn the shield green. Judged on the latest scan of
  // each scanner type: an older not-cataloged scan superseded by a complete
  // one no longer counts.
  const notCatalogedScan = latestNotCatalogedScan(scanList?.items ?? []);
  const allClear =
    analyzable &&
    vulnerabilityScans.length > 0 &&
    !scanRunning &&
    !scanFailed &&
    !notCatalogedScan;
  const [page, setPage] = useState(1);
  const [dtFindingsPage, setDtFindingsPage] = useState(1);

  // -------------------------------------------------------------------------
  // Existing CVE history query
  // -------------------------------------------------------------------------

  // Keyed by the finished scans too: a CVE list read before the last scan
  // finished must not be taken for that scan's result (#1373).
  const finishedScans = (scanList?.items ?? [])
    .filter((s) => !isScanInProgress(s.status) && s.status !== SCAN_STATUS_NOT_APPLICABLE)
    .map((s) => s.id)
    .join();
  const {
    data: cveHistory,
    isLoading: cvesLoading,
    error: cvesError,
    refetch: refetchCves,
  } = useQuery({
    queryKey: ["cve-history", artifact.id, finishedScans],
    queryFn: () => sbomApi.getCveHistory(artifact.id),
    enabled: !scansLoading,
  });

  const updateStatusMutation = useMutation({
    mutationFn: ({ cveId, status, reason }: { cveId: string; status: CveStatus; reason?: string }) =>
      sbomApi.updateCveStatus(cveId, { status, reason }),
    onSuccess: (entry, { status }) => {
      queryClient.invalidateQueries({ queryKey: ["cve-history", artifact.id] });
      // The security dashboard counts the same decisions (#1459).
      invalidateGroup(queryClient, "security");
      if (status !== "open") {
        toast.success("CVE status updated");
        return;
      }
      // Reopening revokes the decisions on this advisory, as far as this
      // credential has authority. Those past it stay in force (#1072).
      const outcome = describeRevoke({
        leftEffective: entry.acknowledgements_left_effective,
        stillAcknowledged: entry.status === "acknowledged",
      });
      if (outcome.complete) {
        toast.success("CVE status updated");
      } else {
        reportRevokeOutcome(outcome);
      }
    },
    onError: mutationErrorToast("Failed to update CVE status"),
  });

  // -------------------------------------------------------------------------
  // Dependency-Track integration queries
  // -------------------------------------------------------------------------

  const { data: dtStatus } = useQuery({
    queryKey: ["dt-status"],
    queryFn: () => dtApi.getStatus(),
    staleTime: 60_000,
    retry: false,
  });

  const dtEnabled = dtStatus?.enabled === true && dtStatus?.healthy === true;

  // Only fetch DT projects when DT is enabled (needed for UUID resolution)
  const { data: dtProjects } = useQuery({
    queryKey: ["dt-projects"],
    queryFn: () => dtApi.listProjects(),
    enabled: dtEnabled,
    staleTime: 120_000,
  });

  const dtProjectUuid = useMemo(
    () => resolveDtProjectUuid(artifact, dtProjects),
    [artifact, dtProjects],
  );

  // DT project metrics
  const { data: dtMetrics, isLoading: dtMetricsLoading } = useQuery({
    queryKey: ["dt-project-metrics", dtProjectUuid],
    queryFn: () => dtApi.getProjectMetrics(dtProjectUuid!),
    enabled: dtEnabled && dtProjectUuid != null,
  });

  // DT project findings
  const { data: dtFindings, isLoading: dtFindingsLoading, error: dtFindingsError, refetch: refetchDtFindings } = useQuery({
    queryKey: ["dt-project-findings", dtProjectUuid],
    queryFn: () => dtApi.getProjectFindings(dtProjectUuid!),
    enabled: dtEnabled && dtProjectUuid != null,
  });

  // DT triage mutation
  const dtTriageMutation = useMutation({
    mutationFn: (params: { componentUuid: string; vulnerabilityUuid: string; state: string }) =>
      dtApi.updateAnalysis({
        project_uuid: dtProjectUuid!,
        component_uuid: params.componentUuid,
        vulnerability_uuid: params.vulnerabilityUuid,
        state: params.state,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dt-project-findings", dtProjectUuid] });
      queryClient.invalidateQueries({ queryKey: ["dt-project-metrics", dtProjectUuid] });
      toast.success("Dependency-Track analysis updated");
    },
    onError: mutationErrorToast("Failed to update analysis"),
  });

  // -------------------------------------------------------------------------
  // CVE severity breakdown (existing logic)
  // -------------------------------------------------------------------------

  // #4338: the severity bar counts OPEN CVEs only, the same definition the
  // dashboards use (see lib/severity-counts.ts); fixed and acknowledged
  // entries are tallied in the status row below instead.
  const breakdown = {
    severity: openSeverityBreakdown(cveHistory ?? []),
    status: (cveHistory ?? []).reduce(
      (acc, cve) => {
        // The server has no separate status for a false positive. It saves one
        // as acknowledged; an older one may still send the name (#1458).
        const status = (cve.status === "false_positive" ? "acknowledged" : cve.status) as keyof typeof acc;
        if (status in acc) acc[status]++;
        return acc;
      },
      { open: 0, fixed: 0, acknowledged: 0 },
    ),
  };

  const total = cveHistory?.length ?? 0;
  const openTotal =
    breakdown.severity.critical +
    breakdown.severity.high +
    breakdown.severity.medium +
    breakdown.severity.low;

  // Sort by severity (critical first), then by date
  const sortedCves = [...(cveHistory ?? [])].sort((a, b) => {
    const sevA = SEVERITY_ORDER[a.severity?.toLowerCase() ?? "low"] ?? 3;
    const sevB = SEVERITY_ORDER[b.severity?.toLowerCase() ?? "low"] ?? 3;
    if (sevA !== sevB) return sevA - sevB;
    return new Date(b.first_detected_at).getTime() - new Date(a.first_detected_at).getTime();
  });

  // -------------------------------------------------------------------------
  // Sort DT findings by severity
  // -------------------------------------------------------------------------

  const sortedDtFindings = useMemo(() => {
    if (!dtFindings) return [];
    return [...dtFindings].sort((a, b) => {
      const sevA = SEVERITY_ORDER[a.vulnerability.severity?.toLowerCase() ?? "low"] ?? 3;
      const sevB = SEVERITY_ORDER[b.vulnerability.severity?.toLowerCase() ?? "low"] ?? 3;
      return sevA - sevB;
    });
  }, [dtFindings]);

  // DataTable renders the rows it is given, so each table gets one page (#1457).
  const cvePage = clampPage(page, sortedCves.length);
  const dtPage = clampPage(dtFindingsPage, sortedDtFindings.length);

  // -------------------------------------------------------------------------
  // CVE table columns (existing)
  // -------------------------------------------------------------------------

  const columns: DataTableColumn<CveHistoryEntry>[] = [
    {
      id: "cve_id",
      header: "Advisory",
      accessor: (c) => c.cve_id,
      sortable: true,
      cell: (c) => <VulnIdLink id={c.cve_id} />,
    },
    {
      id: "severity",
      header: "Severity",
      accessor: (c) => SEVERITY_ORDER[c.severity?.toLowerCase() ?? "low"] ?? 3,
      sortable: true,
      cell: (c) => (
        <Badge variant="outline" className={`text-xs uppercase ${SEVERITY_BADGE[c.severity?.toLowerCase() ?? ""] ?? ""}`}>
          {c.severity ?? "Unknown"}
        </Badge>
      ),
    },
    {
      id: "component",
      header: "Component",
      accessor: (c) => c.affected_component ?? "",
      cell: (c) => (
        <div className="max-w-[180px]">
          <span className="text-sm truncate block">{c.affected_component ?? "-"}</span>
          {c.affected_version && (
            <span className="text-xs text-muted-foreground">@ {c.affected_version}</span>
          )}
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessor: (c) => c.status,
      cell: (c) => {
        const config = STATUS_CONFIG[c.status] ?? STATUS_CONFIG.open;
        const Icon = config.icon;
        return (
          <div className="flex items-center gap-1.5">
            <Icon className={`size-3.5 ${config.color}`} />
            <div>
              <span className="text-xs capitalize">{config.label}</span>
              {c.status !== "open" && c.acknowledged_reason && (
                <p className="text-xs text-muted-foreground">{c.acknowledged_reason}</p>
              )}
            </div>
          </div>
        );
      },
    },
    {
      id: "cvss",
      header: "CVSS",
      accessor: (c) => c.cvss_score ?? 0,
      sortable: true,
      cell: (c) =>
        c.cvss_score != null ? (
          <span className="text-sm font-medium tabular-nums">{c.cvss_score.toFixed(1)}</span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        ),
    },
    {
      id: "detected",
      header: "Detected",
      accessor: (c) => c.first_detected_at,
      sortable: true,
      cell: (c) => (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="size-3" />
          {new Date(c.first_detected_at).toLocaleDateString()}
        </div>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (c) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-7 px-2" disabled={updateStatusMutation.isPending}>
              <ChevronDown className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => updateStatusMutation.mutate({ cveId: c.id, status: "acknowledged", reason: "Acknowledged via UI" })}
              disabled={c.status === "acknowledged"}
            >
              <Eye className="size-4 mr-2 text-yellow-500" />
              Acknowledge
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => updateStatusMutation.mutate({ cveId: c.id, status: "acknowledged", reason: "Marked as false positive" })}
              disabled={c.status === "acknowledged" || c.status === "false_positive"}
            >
              <XCircle className="size-4 mr-2 text-muted-foreground" />
              Acknowledge as false positive
            </DropdownMenuItem>
            {c.status !== "open" && (
              <DropdownMenuItem
                onClick={() => updateStatusMutation.mutate({ cveId: c.id, status: "open" })}
              >
                <ShieldAlert className="size-4 mr-2 text-red-500" />
                Reopen
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  // -------------------------------------------------------------------------
  // DT findings table columns
  // -------------------------------------------------------------------------

  const dtFindingsColumns: DataTableColumn<DtFinding>[] = [
    {
      id: "vulnId",
      header: "Advisory",
      accessor: (f) => f.vulnerability.vulnId,
      sortable: true,
      cell: (f) => (
        <VulnIdLink
          id={f.vulnerability.vulnId}
          source={f.vulnerability.source}
        />
      ),
    },
    {
      id: "severity",
      header: "Severity",
      accessor: (f) => SEVERITY_ORDER[f.vulnerability.severity?.toLowerCase() ?? "low"] ?? 3,
      sortable: true,
      cell: (f) => {
        const sev = f.vulnerability.severity?.toLowerCase() ?? "";
        return (
          <Badge variant="outline" className={`text-xs uppercase ${SEVERITY_BADGE[sev] ?? ""}`}>
            {f.vulnerability.severity ?? "Unknown"}
          </Badge>
        );
      },
    },
    {
      id: "component",
      header: "Component",
      accessor: (f) => f.component.name,
      cell: (f) => (
        <div className="max-w-[180px]">
          <span className="text-sm truncate block">{f.component.name}</span>
          {f.component.version && (
            <span className="text-xs text-muted-foreground">@ {f.component.version}</span>
          )}
        </div>
      ),
    },
    {
      id: "cvss",
      header: "CVSS",
      accessor: (f) => f.vulnerability.cvssV3BaseScore ?? 0,
      sortable: true,
      cell: (f) =>
        f.vulnerability.cvssV3BaseScore != null ? (
          <span className="text-sm font-medium tabular-nums">{f.vulnerability.cvssV3BaseScore.toFixed(1)}</span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        ),
    },
    {
      id: "analysisState",
      header: "Analysis",
      accessor: (f) => f.analysis?.state ?? "NOT_SET",
      cell: (f) => {
        const state = f.analysis?.state ?? "NOT_SET";
        const matched = DT_ANALYSIS_STATES.find((s) => s.state === state);
        const label = matched?.label ?? state;
        const color = matched?.color ?? "text-muted-foreground";
        return <span className={`text-xs ${color}`}>{label}</span>;
      },
    },
    {
      id: "cwe",
      header: "CWE",
      accessor: (f) => f.vulnerability.cwe?.cweId ?? 0,
      cell: (f) =>
        f.vulnerability.cwe ? (
          <span className="text-xs text-muted-foreground">
            CWE-{f.vulnerability.cwe.cweId}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: (f) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-7 px-2" disabled={dtTriageMutation.isPending}>
              <ChevronDown className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {DT_ANALYSIS_STATES.map(({ state, label, icon: StateIcon, color }) => (
              <DropdownMenuItem
                key={state}
                onClick={() =>
                  dtTriageMutation.mutate({
                    componentUuid: f.component.uuid,
                    vulnerabilityUuid: f.vulnerability.uuid,
                    state,
                  })
                }
                disabled={f.analysis?.state === state}
              >
                <StateIcon className={`size-4 mr-2 ${color}`} />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <div className="space-y-6">
      {/* -----------------------------------------------------------------
          Vendored native libraries. Above everything else on purpose: the
          CVE history and Dependency-Track findings below are both driven by
          the package's DECLARED components, so a CVE inside a statically
          linked libwebp shows up in neither — including in the "No
          vulnerabilities detected" empty state.
          ----------------------------------------------------------------- */}
      <VendoredAdvisoriesSummary
        artifact={artifact}
        enabled={packageAnalysisSupported}
        onOpenAnalysis={onOpenAnalysis}
      />

      {/* -----------------------------------------------------------------
          Install-script findings. Same rationale as the vendored roll-up
          above: a malicious `postinstall` is not a declared dependency, so
          neither the CVE history nor Dependency-Track can see it, and
          without this line the artifact renders the "No vulnerabilities
          detected" empty state while the Analysis tab reports HIGH findings.
          ----------------------------------------------------------------- */}
      <InstallScriptFindingsSummary
        artifact={artifact}
        enabled={packageAnalysisSupported}
        onOpenAnalysis={onOpenAnalysis}
      />

      {/* ----------------------------------------------------------------- */}
      {/* Dependency-Track Integration Status */}
      {/* ----------------------------------------------------------------- */}
      {dtStatus && (
        <DtIntegrationStatusBar
          enabled={dtStatus.enabled}
          healthy={dtStatus.healthy}
          url={dtStatus.url}
          projectLinked={dtProjectUuid != null}
        />
      )}

      {/* ----------------------------------------------------------------- */}
      {/* Proxy scan verdict (proxy-cached artifacts only) */}
      {/* ----------------------------------------------------------------- */}
      {/* Proxy-cached artifacts have no `artifacts` row, so every
          artifact-keyed source below — CVE history, scan_findings,
          Dependency-Track — is structurally empty for them. Reading that
          emptiness as "no vulnerabilities" is exactly the bug: a download the
          gate returned 403 for showed a green all-clear. The digest-keyed
          proxy verdict is the authoritative answer for this content, so it
          leads. */}
      {!analyzable && (
        <>
          <ProxyScanPanel
            repositoryKey={artifact.repository_key}
            path={artifact.path}
          />
          <Separator />
        </>
      )}

      {/* ----------------------------------------------------------------- */}
      {/* Header */}
      {/* ----------------------------------------------------------------- */}
      <div className="flex items-center gap-3">
        <ShieldAlert className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-medium">Security Vulnerabilities</h3>
        {total > 0 && (
          <Badge variant="secondary" className="text-xs">
            {total} total
          </Badge>
        )}
      </div>

      {scansLoading || cvesLoading ? (
        <>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-32 w-full" />
        </>
      ) : analyzable && cvesError && !cveHistory ? (
        <ListError
          data-testid="vulns-not-loaded"
          title="The CVE list could not be loaded, so this is not a clean result."
          error={cvesError}
          onRetry={refetchCves}
        />
      ) : total === 0 ? (
        <div
          className="flex flex-col items-center justify-center py-12 text-center"
          data-testid={
            allClear
              ? "vulns-none-found"
              : !analyzable
                ? "vulns-not-assessed"
                : scanRunning
                  ? "vulns-scan-running"
                  : scanFailed
                    ? "vulns-scan-failed"
                    : notCatalogedScan
                      ? "vulns-not-cataloged"
                      : "vulns-not-assessed"
          }
        >
          {allClear ? (
            <ShieldCheck className="size-12 text-green-500/50 mb-4" />
          ) : (
            <ShieldQuestion className="size-12 text-muted-foreground/50 mb-4" />
          )}
          <p className="text-sm text-muted-foreground">
            {allClear
              ? "No vulnerabilities detected for this artifact."
              : !analyzable
                ? "CVE history is not available for this artifact."
                : scanRunning
                  ? "A vulnerability scan is still running."
                  : scanFailed
                    ? "The last vulnerability scan failed."
                    : notCatalogedScan
                      ? "Not cataloged: the last scan could not read this package's contents."
                      : "This artifact has not been scanned for vulnerabilities."}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {!analyzable
              ? ANALYZABLE_DISABLED_REASON
              : allClear
                ? "This reflects the most recent scan."
                : scanRunning
                  ? "There is no complete result yet. See the scans below."
                  : scanFailed
                    ? `This is not a clean result. See the scans below. ${isAdmin ? "You can run the scan again." : SCAN_NEEDS_ADMIN}`
                    : notCatalogedScan
                      ? `${notCatalogedScan.scan_completeness_reason ? `${notCatalogedScan.scan_completeness_reason}. ` : ""}Nothing was assessed — this is not a clean result.`
                      : `Nothing has been checked yet — this is not a clean result. ${isAdmin ? "Generate an SBOM and run a security scan to check for CVEs." : SCAN_NEEDS_ADMIN}`}
          </p>
        </div>
      ) : (
        <>
          {/* Severity Breakdown Bar: open CVEs only (#4338) */}
          <div className="space-y-3" title={OPEN_SEVERITY_COUNTS_HINT}>
            <p className="text-xs text-muted-foreground">Open CVEs by severity</p>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
              {(["critical", "high", "medium", "low"] as const).map((sev) => {
                const count = breakdown.severity[sev];
                if (count === 0) return null;
                const pct = (count / openTotal) * 100;
                return (
                  <div
                    key={sev}
                    className={`${SEVERITY_COLORS[sev]} transition-all`}
                    style={{ width: `${pct}%` }}
                    title={`${sev}: ${count}`}
                  />
                );
              })}
            </div>
            <div className="flex gap-4 flex-wrap">
              {(["critical", "high", "medium", "low"] as const).map((sev) => (
                <div key={sev} className="flex items-center gap-1.5 text-xs">
                  <div className={`size-2.5 rounded-full ${SEVERITY_COLORS[sev]}`} />
                  <span className="capitalize">{sev}</span>
                  <span className="font-medium">{breakdown.severity[sev]}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Status Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {Object.entries(breakdown.status).map(([key, count]) => {
              const config = STATUS_CONFIG[key];
              const Icon = config.icon;
              return (
                <div key={key} className="flex items-center gap-2 rounded-lg border bg-card p-3">
                  <Icon className={`size-4 ${config.color}`} />
                  <div>
                    <p className="text-xs text-muted-foreground">{config.label}</p>
                    <p className="text-lg font-semibold">{count}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* CVE Table */}
          <DataTable
            columns={isAdmin ? columns : columns.filter((c) => c.id !== "actions")}
            data={sortedCves.slice((cvePage - 1) * PAGE_SIZE, cvePage * PAGE_SIZE)}
            page={cvePage}
            pageSize={PAGE_SIZE}
            total={sortedCves.length}
            onPageChange={setPage}
            emptyMessage="No CVEs found"
            rowKey={(c) => c.id}
          />
        </>
      )}

      {/* Native scan_findings (#368) — pre-#368 the per-artifact Security
          tab never queried scan_findings, so a user who triggered a scan
          had to navigate to /security/scans to find it. Mounting the
          dedicated section here makes the tab a true single-pane-of-glass. */}
      <Separator />
      <ArtifactScansSection
        key={artifact.id}
        artifactId={artifact.id}
        analyzable={analyzable}
      />

      {/* ----------------------------------------------------------------- */}
      {/* Dependency-Track Findings Section */}
      {/* ----------------------------------------------------------------- */}
      {dtStatus && (
        <>
          <Separator />

          <div className="space-y-6">
            {/* DT section header */}
            <div className="flex items-center gap-3">
              <Activity className="size-5 text-muted-foreground" />
              <h3 className="text-sm font-medium">Dependency-Track Findings</h3>
              {dtEnabled && dtFindings && dtFindings.length > 0 && (
                <Badge variant="secondary" className="text-xs">
                  {dtFindings.length} findings
                </Badge>
              )}
            </div>

            {/* Warning banner when DT is unavailable */}
            {!dtEnabled && (
              <DtUnavailableNotice enabled={dtStatus.enabled}>
                Real-time vulnerability scanning, findings, and triage are temporarily offline.
                The service will reconnect automatically when the container recovers.
              </DtUnavailableNotice>
            )}

            {/* Warning when DT is healthy but no project linked */}
            {dtEnabled && dtProjectUuid == null && (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <Activity className="size-10 text-muted-foreground/50 mb-3" />
                <p className="text-sm text-muted-foreground">
                  No Dependency-Track project linked to this artifact.
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Set a <code className="text-xs">dt_project_uuid</code> in the artifact metadata or ensure a matching project exists in Dependency-Track.
                </p>
              </div>
            )}

            {/* DT project metrics summary */}
            {dtEnabled && dtProjectUuid != null && (
              <>
                {dtMetricsLoading ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Skeleton key={i} className="h-16 w-full" />
                    ))}
                  </div>
                ) : dtMetrics ? (
                  <DtMetricsSummary metrics={dtMetrics} />
                ) : null}

                {/* DT findings table */}
                {dtFindingsLoading ? (
                  <Skeleton className="h-32 w-full" />
                ) : dtFindingsError && !dtFindings ? (
                  <ListError
                    title="Couldn't load the Dependency-Track findings"
                    error={dtFindingsError}
                    onRetry={refetchDtFindings}
                  />
                ) : sortedDtFindings.length > 0 ? (
                  <DataTable
                    columns={dtFindingsColumns}
                    data={sortedDtFindings.slice((dtPage - 1) * PAGE_SIZE, dtPage * PAGE_SIZE)}
                    page={dtPage}
                    pageSize={PAGE_SIZE}
                    total={sortedDtFindings.length}
                    onPageChange={setDtFindingsPage}
                    emptyMessage="No Dependency-Track findings"
                    rowKey={(f) => `${f.component.uuid}-${f.vulnerability.uuid}`}
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center py-8 text-center">
                    <ShieldCheck className="size-10 text-green-500/50 mb-3" />
                    <p className="text-sm text-muted-foreground">
                      No findings reported by Dependency-Track for this project.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/**
 * Status bar showing whether the Dependency-Track integration is connected.
 */
function dtConnectionLabel(connected: boolean, enabled: boolean): string {
  if (connected) return "Connected";
  if (!enabled) return "Not configured";
  return "Unhealthy";
}

function DtIntegrationStatusBar({
  enabled,
  healthy,
  url,
  projectLinked,
}: {
  enabled: boolean;
  healthy: boolean;
  url: string | null;
  projectLinked: boolean;
}) {
  const connected = enabled && healthy;
  // Off on purpose is not an error (#1460).
  const badgeColor = connected
    ? "text-green-600 bg-green-100 dark:bg-green-950/40"
    : enabled
      ? "text-red-600 bg-red-100 dark:bg-red-950/40"
      : "text-muted-foreground";

  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
      {connected ? (
        <Link2 className="size-4 text-green-500 shrink-0" />
      ) : (
        <Link2Off
          className={`size-4 shrink-0 ${enabled ? "text-red-500" : "text-muted-foreground"}`}
        />
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">Dependency-Track</span>
          <Badge
            variant="outline"
            className={`text-xs ${badgeColor}`}
          >
            {dtConnectionLabel(connected, enabled)}
          </Badge>
          {projectLinked && (
            <Badge variant="outline" className="text-xs text-blue-600 bg-blue-100 dark:bg-blue-950/40">
              Project Linked
            </Badge>
          )}
        </div>
        {url && (
          <p className="text-xs text-muted-foreground truncate mt-0.5">{url}</p>
        )}
      </div>
    </div>
  );
}

/**
 * Metrics summary cards for a Dependency-Track project.
 */
function DtMetricsSummary({ metrics }: { metrics: DtProjectMetrics }) {
  const severityCounts = [
    { label: "Critical", count: metrics.critical, color: SEVERITY_COLORS.critical, badgeColor: SEVERITY_BADGE.critical },
    { label: "High", count: metrics.high, color: SEVERITY_COLORS.high, badgeColor: SEVERITY_BADGE.high },
    { label: "Medium", count: metrics.medium, color: SEVERITY_COLORS.medium, badgeColor: SEVERITY_BADGE.medium },
    { label: "Low", count: metrics.low, color: SEVERITY_COLORS.low, badgeColor: SEVERITY_BADGE.low },
  ];

  const totalViolations = metrics.policyViolationsTotal;

  return (
    <div className="space-y-3">
      {/* Severity breakdown bar for DT */}
      {metrics.findingsTotal > 0 && (
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
          {severityCounts.map(({ label, count, color }) => {
            if (count === 0) return null;
            const pct = (count / metrics.findingsTotal) * 100;
            return (
              <div
                key={label}
                className={`${color} transition-all`}
                style={{ width: `${pct}%` }}
                title={`${label}: ${count}`}
              />
            );
          })}
        </div>
      )}

      {/* Metric cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {severityCounts.map(({ label, count, color }) => (
          <div key={label} className="flex items-center gap-2 rounded-lg border bg-card p-3">
            <div className={`size-3 rounded-full ${color}`} />
            <div>
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-lg font-semibold">{count}</p>
            </div>
          </div>
        ))}

        {/* Policy violations card */}
        <div className="flex items-center gap-2 rounded-lg border bg-card p-3">
          <AlertTriangle className="size-4 text-yellow-500" />
          <div>
            <p className="text-xs text-muted-foreground">Policy Violations</p>
            <p className="text-lg font-semibold">{totalViolations}</p>
          </div>
        </div>
      </div>

      {/* Audit progress */}
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span>
          Audited: {metrics.findingsAudited} / {metrics.findingsTotal}
        </span>
        <span>
          Suppressed: {metrics.suppressions}
        </span>
        <span>
          Risk Score: {metrics.inheritedRiskScore.toFixed(0)}
        </span>
      </div>
    </div>
  );
}

/** Scan types that do not look for known vulnerabilities. */
const NON_VULNERABILITY_SCAN_TYPES = new Set([
  "license",
  "malware",
  "openscap",
  "mcp_lint",
  "model",
]);

/** The most recent scan of each scanner type. */
function latestPerScanType(scans: ScanResult[]): ScanResult[] {
  const latest = new Map<string, ScanResult>();
  for (const s of scans) {
    const prev = latest.get(s.scan_type);
    if (!prev || s.created_at > prev.created_at) latest.set(s.scan_type, s);
  }
  return [...latest.values()];
}

/** The latest scan of each vulnerability scanner that applies to the artifact. */
function latestVulnerabilityScans(scans: ScanResult[]): ScanResult[] {
  return latestPerScanType(scans).filter(
    (s) =>
      !NON_VULNERABILITY_SCAN_TYPES.has(s.scan_type) &&
      s.status !== SCAN_STATUS_NOT_APPLICABLE,
  );
}

/**
 * The most recent not-cataloged scan among the latest completed scan of each
 * scanner type (#4154), or undefined when every latest scan cataloged.
 */
export function latestNotCatalogedScan(scans: ScanResult[]): ScanResult | undefined {
  return latestPerScanType(scans.filter((s) => s.status === "completed")).find((s) =>
    isScanNotCataloged(s.status, s.scan_completeness),
  );
}
