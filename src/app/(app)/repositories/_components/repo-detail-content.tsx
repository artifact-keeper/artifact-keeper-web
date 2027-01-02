"use client";

import { useState, useCallback, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { adminApi } from "@/lib/api/admin";
import { SCAN_POLICY_LOCK_MIN, backendAtLeast } from "@/lib/backend-version";
import {
  ArrowLeft,
  Boxes,
  Megaphone,
  Bell,
  Check,
  Download,
  Loader2,
  Trash2,
  X,
  Search,
  FileIcon,
  FileArchive,
  Info,
  Shield,
  ExternalLink,
  HeartPulse,
  History,
  Layers,
  Package as PackageIcon,
  PackageSearch,
  Settings,
  RotateCcw,
  Link2,
  Upload,
  Tag,
  Rocket,
  Hammer,
  FileCode2,
  PackageCheck,
} from "lucide-react";

import { repositoriesApi } from "@/lib/api/repositories";
import { artifactsApi } from "@/lib/api/artifacts";
import { securityApi } from "@/lib/api/security";
import { quarantineApi } from "@/lib/api/quarantine";
import { HOLD_SUMMARY_QUERY_KEY, QUARANTINE_HOLDS_QUERY_KEY } from "@/lib/api/holds";
import { mutationErrorToast, isNotFoundError } from "@/lib/error-utils";
import { useFormatHandlers } from "@/hooks/use-format-handlers";
import { isPluginBackedRepo, repoFormatLabel } from "@/lib/repo-format";
import {
  isActivelyQuarantined,
  ociExpectedDigest,
  quarantineBadgeKind,
  isQuarantineRejected,
  quarantineKnowledge,
  quarantineDownloadBlockedReason,
  type QuarantineFields,
} from "@/lib/quarantine";
import {
  ANALYZABLE_DISABLED_REASON,
  isArtifactAnalyzable,
} from "@/lib/artifact-analyzable";
import {
  buildPomDependencySnippet,
  mavenGavcFromMetadata,
  parseMavenGav,
} from "@/lib/maven";
import {
  downloadCountKind,
  PROXY_DOWNLOADS_UNTRACKED_LABEL,
  PROXY_DOWNLOADS_UNTRACKED_REASON,
  PROXY_DOWNLOADS_UNTRACKED_SYMBOL,
} from "@/lib/proxy-downloads";
import { formatRelativeTimestamp, formatCacheExpiry } from "@/lib/cache-time";
import type { Artifact } from "@/types";
import type { UpsertScanConfigRequest } from "@/types/security";
import { supportsVersioning } from "@/lib/api/versions";
import { supportsPackageAnalysis } from "@/lib/package-analysis-formats";
import { supportsScanOnProxy } from "@/lib/scan-on-proxy-formats";
import { formatRouteDownloadPathFor } from "@/lib/artifact-download";
import { toastScanTriggered } from "@/lib/scan-utils";
import {
  SCAN_GATE_SCOPE,
  SCAN_GATE_VIRTUAL_NOTE,
  describeBlockOnPolicyViolation,
  describeSeverityThreshold,
  severityThresholdState,
} from "@/lib/scan-gate";
import { ArtifactVersionsSection } from "./artifact-versions-section";
import { SbomTabContent } from "./sbom-tab-content";
import { SecurityTabContent } from "./security-tab-content";
import { PackageAnalysisTabContent } from "./package-analysis-tab-content";
import { ProxyScanSummarySection } from "./proxy-scan-summary";
import { HealthTabContent } from "./health-tab-content";
import { NotificationsTabContent } from "./notifications-tab-content";
import { VirtualMembersPanel } from "./virtual-members-panel";
import { CondaAllowlistSettings } from "./conda-allowlist-settings";
import { CondaAllowlistSummary } from "./conda-allowlist-summary";
import { supportsCondaAllowlist } from "@/lib/api/conda-allowlist";
import { PypiTracksPanel } from "./pypi-tracks-panel";
import { RepoLabelsPanel } from "./repo-labels-panel";
import { StorageBackendBadge } from "./storage-backend-badge";
import { CacheOnlyBadge } from "./upstream-mode-badge";
import { useUpstreamMode } from "@/hooks/use-upstream-mode";
import { ScanOnProxyNote } from "./scan-on-proxy-note";
import { ArtifactOriginSection } from "./artifact-origin-section";
import { artifactDetailKey, artifactScansKey, invalidateGroup } from "@/lib/query-keys";
import { PackagesTabContent } from "./packages-tab-content";
import {
  isMcpFormat,
  isRemoteMcpRepo,
  MCP_GENERIC_DELETE_REASON,
  mcpServerVersionFromArtifactPath,
} from "@/lib/mcp/format";
import { McpCurationQueue } from "@/app/(app)/(admin)/curation/_components/mcp-curation-queue";
import {
  ArtifactBrowserToggle,
  DOCKER_FAMILY_FORMATS,
  supportsGrouping,
  supportsTree,
  type ArtifactViewMode,
} from "./artifact-browser-toggle";
import { MavenComponentList } from "./maven-component-list";
import { DockerTagList } from "./docker-tag-list";
import { ImageBuildTab } from "./image-build-tab";
import {
  ImageInspectPanel,
  isContainerImageFormat,
  manifestPathParts,
} from "./image-inspect-panel";
import { ArtifactFolderTree } from "./artifact-folder-tree";
import { QuarantineBadge } from "@/components/common/quarantine-badge";
import { QuarantineBanner } from "@/components/common/quarantine-banner";
import { RepoSettingsTab } from "./repo-settings-tab";
import { VisibilityBadge } from "@/components/common/visibility-badge";
import { resolveVisibility } from "@/lib/repo-visibility";
import { RepoStoragePanel } from "./repo-storage-panel";
import { RepoFolderStoragePanel } from "./repo-folder-storage-panel";
import { resolveInitialRepoTab } from "@/lib/repo-tabs";
import { hasProxyScanSummary } from "@/lib/proxy-scan";
import { formatBytes, REPO_TYPE_COLORS } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { useSystemConfig } from "@/providers/system-config-provider";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbSeparator,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { CopyButton } from "@/components/common/copy-button";
import { MiddleEllipsis } from "@/components/common/middle-ellipsis";
import {
  condaFilename,
  condaPackageFields,
  isCondaFormat,
  isCondaWithdrawal,
} from "@/lib/conda";
import { condaApi, noticeForPackage } from "@/lib/api/conda";
import { repoHeaderSize } from "@/lib/repo-size";
import { withoutAttestationBundle } from "@/lib/attestation";
import { ArtifactAttestationSection } from "./artifact-attestation-section";
import { CondaPackageSection } from "./conda-package-section";
import { EnvironmentsTabContent } from "./environments-tab-content";
import { SafeText } from "@/components/common/safe-text";
import { environmentsApi } from "@/lib/api/environments";
import { formatHasLockfiles, showEnvironmentsTab } from "@/lib/environment-formats";
import { CondaWithdrawButton } from "./conda-withdraw-dialog";
import { ChannelNoticesPanel } from "./channel-notices-panel";
import { FileUpload } from "@/components/common/file-upload";
import { useInstanceQuota } from "@/hooks/use-instance-quota";
import { effectiveMaxUpload, QuotaRefusalError } from "@/lib/quota";
import { quotaKeys } from "@/lib/api/quota";
import { RepoSetupGuide } from "@/components/setup/repo-setup-guide";
import { CiTokenCard } from "@/components/setup/ci-token-dialog";
import { ListError } from "@/components/common/list-error";
import { repodataRootExample, validateRepodataUploadPath } from "@/lib/rpm-repodata";

interface RepoDetailContentProps {
  repoKey: string;
  standalone?: boolean;
  /** Called with the new key after a rename in Settings (#1402). */
  onRenamed?: (newKey: string) => void;
}

/**
 * The two admin decisions available on a held artifact. The backend only
 * allows `quarantined -> released|rejected`, so there is nothing to offer on
 * an artifact that has already been rejected.
 */
type QuarantineAction = "release" | "reject";

export function RepoDetailContent({ repoKey, standalone = false, onRenamed }: RepoDetailContentProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { isAuthenticated, user } = useAuth();
  const { config: systemConfig } = useSystemConfig();
  const instanceQuota = useInstanceQuota();

  // artifact search / pagination
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Grouped vs flat vs tree artifact-browser view (issues #254, #330, #2791).
  // The URL `?view=flat|grouped|tree` query param is the source of truth so the
  // choice survives a refresh and is shareable.  Absence falls back to the
  // per-format default.
  const urlView = searchParams.get("view");
  const viewModeOverride: ArtifactViewMode | null =
    urlView === "flat" || urlView === "grouped" || urlView === "tree"
      ? urlView
      : null;

  // artifact detail dialog
  const [detailOpen, setDetailOpen] = useState(false);
  const [selectedArtifact, setSelectedArtifact] = useState<Artifact | null>(null);
  // Controlled so the Security tab's vendored-advisories roll-up can hand the
  // reader straight to the Analysis tab. Reset to "details" on every open,
  // which is what the previously uncontrolled Tabs did by unmounting.
  const [artifactTab, setArtifactTab] = useState("details");

  // The repository tab, once the user (or the allowlist summary line) picks
  // one. Until then the Tabs show the URL/format default, exactly as the
  // former uncontrolled `defaultValue` did.
  const [repoTab, setRepoTab] = useState<string | null>(null);

  // Which quarantine decision the admin is confirming, and the optional reason
  // recorded with a rejection (#650).
  const [quarantineAction, setQuarantineAction] = useState<QuarantineAction | null>(null);
  const [quarantineReason, setQuarantineReason] = useState("");
  const closeQuarantineDialog = useCallback(() => {
    setQuarantineAction(null);
    setQuarantineReason("");
  }, []);

  // The artifact whose deletion waits for a confirmation (#1396).
  const [deleteTarget, setDeleteTarget] = useState<Artifact | null>(null);

  // Polite live region for destructive-action outcomes (delete / cache
  // invalidate). Toasts alone are not reliably announced by screen readers,
  // so the result is also written here. Kept separate from the view-mode
  // status region below, whose content is derived from `viewMode`.
  const [actionAnnounce, setActionAnnounce] = useState("");

  // security form local state
  // Only the operator's edits are held, over the fetched row, so a save sends
  // just those and cannot write back fields saved from Settings since (#1229).
  const [secEdits, setSecEdits] = useState<Partial<UpsertScanConfigRequest>>({});

  // --- queries ---
  const { data: repository, isLoading: repoLoading, error: repoError, refetch: refetchRepo } = useQuery({
    queryKey: ["repository", repoKey],
    queryFn: () => repositoriesApi.get(repoKey),
    enabled: !!repoKey,
  });

  // Installed format handlers — resolves the custom layout name for repos
  // backed by a WASM plugin (#592), which report `format: "generic"`.
  const { data: formatHandlers, isPending: formatHandlersPending } =
    useFormatHandlers();

  // A Remote's upstream mode for the "Cache-only" header badge (#1094).
  const { data: upstreamMode } = useUpstreamMode(repository);
  const repoFormat = repository?.format;
  const repoType = repository?.repo_type;
  // Derive effective view mode: explicit user choice wins; otherwise default
  // to `grouped` for formats that support grouping.
  const viewMode: ArtifactViewMode =
    viewModeOverride ??
    (repoFormat && supportsGrouping(repoFormat) ? "grouped" : "flat");
  // Both grouped views are server-side: Maven/Gradle GAV components (#254,
  // backend ak#701) and Docker tag rollups (#330, backend ak#1336).  Docker
  // grouping was previously re-derived client-side from ONE page of the
  // flat artifact list, which rendered "No image tags found" whenever the
  // first page (sorted by path) contained no `…/manifests/<tag>` rows —
  // trivially hit by any large repository.
  const useServerGrouping =
    viewMode === "grouped" &&
    (repoFormat === "maven" || repoFormat === "gradle");
  // The whole Docker family shares the OCI manifest+blobs layout, so the
  // server-side docker_tag rollup applies to all of them (#418).
  const isDockerGrouped =
    viewMode === "grouped" &&
    !!repoFormat &&
    DOCKER_FAMILY_FORMATS.has(repoFormat);
  // Container-image repositories get the image builder/inspector (Build tab
  // and the Image tab of a manifest's detail dialog) whatever the view mode.
  const isContainerRepo = isContainerImageFormat(repoFormat);
  // Builds push into local repositories only, so remote and virtual
  // container repositories do not get the tab (it would only say so, and
  // the tab strip is full enough already).
  const showBuildTab = isContainerRepo && repository?.repo_type === "local";
  // A Remote MCP registry's approval queue (artifact-keeper#5253). The
  // backend lets the repository's administrators decide its catalog rows
  // (`/api/v1/repositories/{key}/mcp/catalog`), not only instance admins, so
  // the queue is a tab here for anyone the single-repository response reports
  // `mcp_caller_is_repo_admin` for. `/curation` stays the instance-wide view.
  const canCurateMcp =
    !!repository &&
    isRemoteMcpRepo(repository) &&
    (!!user?.is_admin || repository.mcp_caller_is_repo_admin === true);
  // Folder-tree view for RAW/Generic repos (#2791): folders load one level
  // at a time from /api/v1/tree (#850), not from the flat artifact list.
  const isTreeView =
    viewMode === "tree" && !!repoFormat && supportsTree(repoFormat);
  // First-class version history (#571, backend artifact-keeper#2367): only
  // repositories that opted in via `versioning_enabled` AND whose format
  // participates (Generic/Mlmodel) get the Versions tab in the artifact
  // detail dialog. Everything else keeps the existing dialog unchanged.
  const versioningActive =
    !!repository?.versioning_enabled &&
    !!repoFormat &&
    supportsVersioning(repoFormat);
  // Package analysis (vendored components + install scripts) is only
  // produced for the formats the backend unpacks (`PACKAGE_ANALYSIS_FORMATS`:
  // conda, conda_native, npm, pypi, rpm, debian), so the Analysis tab is
  // format-gated the same way the Versions tab is.
  const packageAnalysisActive =
    !!repoFormat && supportsPackageAnalysis(repoFormat);

  const handleViewModeChange = useCallback(
    (next: ArtifactViewMode) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("view", next);
      // `replace` avoids polluting browser history with each toggle.
      // `scroll: false` keeps the user anchored on the artifacts tab.
      router.replace(`?${params.toString()}`, { scroll: false });
      setPage(1);
    },
    [router, searchParams],
  );

  // An MCP repository refuses the generic artifact delete (400, admins
  // included: artifact-keeper#5257); a server version is soft-deleted through
  // the registry from its server page. So MCP artifacts get no Delete here,
  // only a way to that server in the Servers tab (`?server=` filters the
  // gallery to it, the card opens the page with the Delete version action).
  const isMcpRepo = isMcpFormat(repoFormat);
  // Remote and Virtual MCP registries take no version writes at all
  // (`405 mcp_read_only`), so there is no delete to send the caller to.
  const mcpDeletable =
    isMcpRepo && (repository?.repo_type === "local" || repository?.repo_type === "staging");
  // A virtual repository has no files of its own; the server deletes only in the
  // member repository that holds the file (#1440).
  const offersDelete = !isMcpRepo && repoType !== "virtual";
  const openMcpServer = useCallback(
    (path: string) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("tab", "packages");
      const sv = mcpServerVersionFromArtifactPath(path);
      if (sv) params.set("server", sv.name);
      else params.delete("server");
      setDetailOpen(false);
      setSelectedArtifact(null);
      setRepoTab("packages");
      router.replace(`?${params.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  const { data: artifactsData, isLoading: artifactsLoading, error: artifactsError, refetch: refetchArtifacts } = useQuery({
    queryKey: [
      "artifacts",
      repoKey,
      searchQuery,
      page,
      pageSize,
      useServerGrouping ? "grouped:maven" : isDockerGrouped ? "grouped:docker" : "flat",
    ],
    queryFn: () =>
      artifactsApi.listGrouped(repoKey, {
        q: searchQuery || undefined,
        per_page: pageSize,
        page,
        // The pagination bar renders `pagination.total` verbatim ("1-20 of N",
        // "Page 1 of M"), so it needs the real count. Without this the backend
        // returns a per-page lower bound (offset + rows + has_more) and the bar
        // reads "1-20 of 21", then "21-40 of 41", growing with the page.
        count: "exact" as const,
        ...(useServerGrouping ? { group_by: "maven_component" as const } : {}),
        ...(isDockerGrouped ? { group_by: "docker_tag" as const } : {}),
      }),
    // The lazy tree reads /api/v1/tree and does not need the artifact list.
    // A search typed in tree mode reuses this ordinary paginated search.
    enabled: !!repoKey && (!isTreeView || searchQuery.trim().length > 0),
  });

  // The server says why a virtual repository is empty for a caller who can read
  // none of its members (#1412). Same query as the Members tab.
  const { data: virtualMembers } = useQuery({
    queryKey: ["virtual-members", repoKey],
    queryFn: () => repositoriesApi.listMembers(repoKey),
    enabled: isAuthenticated && repoType === "virtual",
  });
  const emptyNotice = virtualMembers?.notice;

  // --- quarantine state for the artifact in the detail dialog ---
  //
  // Every current artifact payload (listing, by-id, by-path) carries the
  // verdict as `quarantine_status` (artifact-keeper#2966), but never the
  // *reason* — that is disclosed only by the authenticated,
  // repo-visibility-checked GET /api/v1/quarantine/{id} (#2912). So the
  // status endpoint is queried exactly when the dialog has something to gain
  // from it: the artifact is held (the reason is worth showing) or the
  // payload carried no verdict at all (older backend — absent means "the
  // server did not look", not "not held"; reading it as the latter is what
  // left the quarantine banner unreachable, #650). A clear artifact costs no
  // extra request.
  const selectedArtifactId = selectedArtifact?.id;
  const selectedKnowledge = quarantineKnowledge(selectedArtifact);
  const { data: fetchedQuarantine } = useQuery({
    queryKey: ["quarantine-status", selectedArtifactId],
    queryFn: async () =>
      selectedArtifactId ? await quarantineApi.getStatus(selectedArtifactId) : null,
    enabled: detailOpen && !!selectedArtifactId && selectedKnowledge !== "clear",
  });
  // Prefer the fetched status once it lands: it carries the reason and a
  // freshly computed verdict, while the listing row only has the verdict.
  const quarantine: QuarantineFields | null = !selectedArtifact
    ? null
    : (fetchedQuarantine ?? selectedArtifact);
  const quarantineBlocked = isActivelyQuarantined(quarantine);
  // A conda withdrawal is a permanent hold plus a CEP-6 notice naming the
  // file; a policy or scan hold has no notice. One notices fetch per hosted
  // conda channel tells the two apart for the rows and the dialog.
  // Best-effort: no notices (older backend, fetch failure) keeps the generic
  // quarantine wording.
  const { data: channelNotices } = useQuery({
    queryKey: ["conda-notices", repoKey],
    queryFn: () => condaApi.getNotices(repoKey),
    enabled:
      isCondaFormat(repoFormat) &&
      (repository?.repo_type === "local" || repository?.repo_type === "staging"),
    retry: false,
  });
  const noticedFiles = useMemo(
    () =>
      new Set(
        (channelNotices ?? [])
          .map((n) => n.package)
          .filter((f): f is string => !!f),
      ),
    [channelNotices],
  );
  const selectedWithdrawn =
    !!selectedArtifact &&
    isCondaWithdrawal(
      repoFormat,
      quarantineBlocked,
      condaFilename(selectedArtifact.path),
      noticedFiles,
    );
  const selectedNotice =
    selectedWithdrawn && selectedArtifact
      ? noticeForPackage(channelNotices, condaFilename(selectedArtifact.path))
      : undefined;
  // Download stats for the detail dialog's "Last downloaded" row (#472).
  // Best-effort: if the stats fetch fails (older backend, transient error)
  // the row is simply hidden — the dialog itself is unaffected.
  const { data: artifactStats } = useQuery({
    queryKey: ["artifact-stats", selectedArtifactId],
    queryFn: async () =>
      selectedArtifactId ? await artifactsApi.getStats(selectedArtifactId) : null,
    enabled: detailOpen && !!selectedArtifactId,
  });
  // The artifact's origin (#914) is only on the per-artifact endpoints, never
  // on the listing row the dialog usually opens from, so fetch it by id.
  // Skipped for proxy-cached rows (synthetic id, no `artifacts` row, so no
  // origin) and when the row already carries one (the grouped view's by-path
  // fetch). Best-effort: a failure or an older backend just hides the block.
  const needsOrigin =
    detailOpen &&
    !!selectedArtifactId &&
    selectedArtifact?.analyzable !== false &&
    !selectedArtifact?.origin;
  const { data: artifactDetail } = useQuery({
    queryKey: artifactDetailKey(selectedArtifactId ?? ""),
    queryFn: () => artifactsApi.getById(selectedArtifactId as string),
    enabled: needsOrigin,
    retry: false,
  });
  const selectedOrigin =
    selectedArtifact?.origin ??
    (artifactDetail?.id === selectedArtifactId ? artifactDetail?.origin : null);
  // The by-id record also carries the uploader and the full metadata
  // (attestation and its verification); prefer it over the listing row.
  const selectedDetail =
    artifactDetail?.id === selectedArtifactId ? artifactDetail : undefined;
  const selectedMetadata = selectedDetail?.metadata ?? selectedArtifact?.metadata;
  const selectedUploader =
    selectedDetail?.uploaded_by_username ?? selectedArtifact?.uploaded_by_username;
  const selectedFormatPath = selectedArtifact
    ? formatRouteDownloadPathFor(repository, selectedArtifact.path, formatHandlers)
    : null;
  // A rejection is terminal: the backend only accepts
  // `quarantined -> released|rejected`, so offering either on an already
  // rejected artifact would only ever produce a 409.
  const quarantineActionable = quarantineBlocked && !isQuarantineRejected(quarantine);

  const {
    data: repoSecurity,
    isLoading: securityLoading,
    isFetching: securityFetching,
  } = useQuery({
    queryKey: ["repository-security", repoKey],
    queryFn: () => securityApi.getRepoSecurity(repoKey),
    enabled: !!repoKey && !!user?.is_admin,
  });

  // The backend version, from the same cached `/health` query the sidebar and
  // Settings use: 1.12.0 locks the proxy scan policy on an instance
  // administrator's first save, from this tab as from Settings (#1229).
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
    // The Docker tag view reads the version for its multi-arch badge
    enabled: !!user?.is_admin || isDockerGrouped,
  });
  const secFirstSaveLocks =
    !!user?.is_admin &&
    !!repoSecurity &&
    !repoSecurity.config &&
    backendAtLeast(health?.version, SCAN_POLICY_LOCK_MIN);

  // initialise security form from fetched data
  const securityDefaults: UpsertScanConfigRequest = {
    scan_enabled: repoSecurity?.config?.scan_enabled ?? false,
    scan_on_upload: repoSecurity?.config?.scan_on_upload ?? true,
    scan_on_proxy: repoSecurity?.config?.scan_on_proxy ?? false,
    block_on_policy_violation: repoSecurity?.config?.block_on_policy_violation ?? false,
    severity_threshold: repoSecurity?.config?.severity_threshold ?? "high",
  };
  const currentSecForm: UpsertScanConfigRequest = { ...securityDefaults, ...secEdits };
  // This form has no proxy scan action; it is read from the stored row only
  // to explain the gate (#1255). Not reported: the backend default, fail open.
  const secProxyScanAction = repoSecurity?.config?.proxy_scan_action;
  const secSeverityState = severityThresholdState(
    currentSecForm.block_on_policy_violation,
    secProxyScanAction,
  );
  const setSecField = <K extends keyof UpsertScanConfigRequest>(
    key: K,
    value: UpsertScanConfigRequest[K],
  ) => setSecEdits((e) => ({ ...e, [key]: value }));
  // With no row yet the whole form is the first save; otherwise only the
  // fields that differ from the stored row are sent, as Settings does (#1122).
  const secPatch: Partial<UpsertScanConfigRequest> = repoSecurity?.config
    ? Object.fromEntries(
        (Object.keys(secEdits) as (keyof UpsertScanConfigRequest)[])
          .filter((k) => secEdits[k] !== undefined && secEdits[k] !== securityDefaults[k])
          .map((k) => [k, secEdits[k]]),
      )
    : currentSecForm;
  const secChanged = !repoSecurity?.config || Object.keys(secPatch).length > 0;

  // Proxy-cache scan verdicts are readable by any authenticated user with
  // repository visibility, matching the endpoint's own authorization — the
  // scan-config form on this tab is the admin control, the verdicts are not.
  // So the Security tab is no longer admin-only: a non-admin developer gets
  // the summary, and only admins additionally get the form.
  const showProxyScanSummary =
    isAuthenticated && hasProxyScanSummary(repository, formatHandlers);
  const showSecurityTab = !!user?.is_admin || showProxyScanSummary;

  // `scan_on_proxy` is accepted for every format but only *enforced* by the
  // handlers `GET /api/v1/formats` reports as `enforced` (static fallback list
  // on older backends; artifact-keeper#1274, #1259). On a proxying repository of any other format the backend stores the flag,
  // logs "unsupported for this format" and serves the upstream bytes unscanned,
  // so the toggle must not read as an enableable promise of scanning. Hosted
  // (local/staging) repositories proxy nothing and keep the control unchanged.
  const proxiesUpstream =
    repository?.repo_type === "remote" || repository?.repo_type === "virtual";
  const scanOnProxyEnforced =
    proxiesUpstream &&
    !!repoFormat &&
    supportsScanOnProxy(repoFormat, formatHandlers);
  const scanOnProxyUnenforced = proxiesUpstream && !scanOnProxyEnforced;
  // Hold the note back until the format list answers, so a format only the
  // backend knows is enforced does not flash "served unscanned" first.
  const showScanOnProxyNote = proxiesUpstream && !formatHandlersPending;

  // --- mutations ---
  // After a file was added or deleted here. The packages are built from the
  // files, so the Packages tab and the package pages change too (#1480).
  const invalidateContents = useCallback(() => {
    for (const key of ["artifacts", "artifact-tree", "repository"]) {
      queryClient.invalidateQueries({ queryKey: [key, repoKey] });
    }
    invalidateGroup(queryClient, "artifacts");
  }, [repoKey, queryClient]);

  const deleteMutation = useMutation({
    mutationFn: (path: string) =>
      isMcpRepo
        ? Promise.reject(new Error(MCP_GENERIC_DELETE_REASON))
        : artifactsApi.delete(repoKey, path),
    onSuccess: () => {
      invalidateContents();
      setDeleteTarget(null);
      setDetailOpen(false);
      setSelectedArtifact(null);
      toast.success("Artifact deleted");
      setActionAnnounce("Artifact deleted.");
    },
    onError: mutationErrorToast("Failed to delete artifact"),
  });

  const scanArtifactMutation = useMutation({
    mutationFn: (artifactId: string) =>
      securityApi.triggerScan({ artifact_id: artifactId }),
    onSuccess: (res, artifactId) => {
      toastScanTriggered(res);
      // The scan's rows exist once the request is answered. With them on screen,
      // the Security tab follows the scan to its end (#1373).
      queryClient.invalidateQueries({ queryKey: artifactScansKey(artifactId) });
    },
    onError: mutationErrorToast("Failed to trigger scan"),
  });

  // Invalidate a single cached entry on a Remote (proxy) repository
  // (artifact-keeper#1539 / artifact-keeper-web#446). Backend rejects this on
  // non-Remote repos with 400, but we also gate the button below on
  // `repository.repo_type === "remote"` so the operation is never offered
  // for repos without a cache.
  const invalidateCacheMutation = useMutation({
    mutationFn: (path: string) => artifactsApi.invalidateCache(repoKey, path),
    onSuccess: () => {
      // Drop the artifacts list and repo summary from the cache so the next
      // fetch goes back to upstream (the underlying download endpoint will
      // re-populate the proxy cache on the next access).
      queryClient.invalidateQueries({ queryKey: ["artifacts", repoKey] });
      queryClient.invalidateQueries({ queryKey: ["artifact-tree", repoKey] });
      queryClient.invalidateQueries({ queryKey: ["repository", repoKey] });
      // The open dialog holds a stale copy of the artifact whose
      // cache_cached_at / cache_expires_at fields no longer reflect reality.
      // Close it rather than show outdated freshness fields; the artifacts
      // list refetch above gives the operator the current state.
      setDetailOpen(false);
      setSelectedArtifact(null);
      const message =
        "Cache entry invalidated; next download will re-fetch from upstream.";
      toast.success(message);
      setActionAnnounce(message);
    },
    onError: mutationErrorToast("Failed to invalidate cache"),
  });

  // Release or reject a held artifact (#650). Both endpoints are admin-only on
  // the backend; the buttons are gated on `user?.is_admin` as well so an
  // operator is never offered an action that can only come back 403.
  const quarantineMutation = useMutation({
    mutationFn: ({
      artifactId,
      action,
      reason,
      expectedDigest,
    }: {
      artifactId: string;
      action: QuarantineAction;
      reason: string;
      /** The OCI manifest digest the admin reviewed (#1238). */
      expectedDigest?: string;
    }) =>
      action === "release"
        ? quarantineApi.release(artifactId, expectedDigest)
        : quarantineApi.reject(artifactId, reason || undefined, expectedDigest),
    onSuccess: (result, { artifactId, action }) => {
      // The tag moved before the action landed (#1238): the backend applied it
      // to the reviewed image's row and left the image the tag names now, and
      // so this row, unchanged. Refetch rather than rewrite the dialog copy.
      if (result?.moved_to_digest) {
        queryClient.invalidateQueries({ queryKey: ["artifacts", repoKey] });
        queryClient.invalidateQueries({ queryKey: ["artifact-tree", repoKey] });
        queryClient.invalidateQueries({ queryKey: ["quarantine-status", artifactId] });
        queryClient.invalidateQueries({ queryKey: QUARANTINE_HOLDS_QUERY_KEY });
        queryClient.invalidateQueries({ queryKey: HOLD_SUMMARY_QUERY_KEY });
        closeQuarantineDialog();
        const verb = action === "release" ? "released" : "rejected";
        const message = `The tag moved to ${result.moved_to_digest} before the action landed. The image you reviewed${
          result.held_digest ? ` (${result.held_digest})` : ""
        } was ${verb}; the new image was not changed.`;
        toast.warning(message);
        setActionAnnounce(message);
        return;
      }
      // The listing row for this artifact now carries a stale verdict, as does
      // any cached status lookup for it.
      queryClient.invalidateQueries({ queryKey: ["artifacts", repoKey] });
      queryClient.invalidateQueries({ queryKey: ["artifact-tree", repoKey] });
      queryClient.invalidateQueries({ queryKey: ["quarantine-status", artifactId] });
      queryClient.invalidateQueries({ queryKey: QUARANTINE_HOLDS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: HOLD_SUMMARY_QUERY_KEY });
      // Apply the same transition the backend just wrote to the copy the open
      // dialog holds: both transitions clear `quarantine_until`, a release
      // moves the status to "released", a rejection to "rejected". The status
      // lookup above was invalidated and refetches the reason on its own.
      // Without this the dialog would keep describing the old hold until it
      // was closed and reopened, and the refetched listing would silently
      // disagree with it.
      setSelectedArtifact((prev) =>
        prev && prev.id === artifactId
          ? {
              ...prev,
              quarantine_status: action === "release" ? "released" : "rejected",
              quarantine_until: null,
            }
          : prev,
      );
      closeQuarantineDialog();
      const message =
        action === "release"
          ? "Artifact released from quarantine. A scan policy can still refuse the download."
          : "Artifact rejected; downloads stay blocked.";
      toast.success(message);
      setActionAnnounce(message);
    },
    onError: mutationErrorToast("Quarantine action failed"),
  });

  const scanRepoMutation = useMutation({
    mutationFn: () =>
      securityApi.triggerScan({ repository_id: repository?.id }),
    onSuccess: (res) =>
      toastScanTriggered(res, { repository_id: repository?.id }),
    onError: mutationErrorToast("Failed to trigger scan"),
  });

  const updateSecurityMutation = useMutation({
    mutationFn: (values: Partial<UpsertScanConfigRequest>) => {
      // The instance lock (#1185): an instance administrator's PUT without
      // `instance_locked` LOCKS the proxy scan policy, so send the stored value
      // back when the GET reported it, and never from anyone else (403).
      const locked = repoSecurity?.config?.instance_locked;
      return securityApi.updateRepoSecurity(repoKey, {
        ...values,
        ...(user?.is_admin && locked !== undefined
          ? { instance_locked: locked }
          : {}),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["repository-security", repoKey] });
      // The Settings tab caches the same row under its own key.
      queryClient.invalidateQueries({ queryKey: ["scan-config", repoKey] });
      setSecEdits({}); // reset to refetched defaults
      toast.success("Security settings saved");
    },
    onError: mutationErrorToast("Failed to save security settings"),
  });

  // --- handlers ---
  const handleDownload = useCallback(
    async (artifact: Artifact) => {
      // The download gate refuses held artifacts with a 409 (or a 403 for a
      // rejection). Say so here rather than letting the click turn into a
      // failed download with no explanation (#650). The controls that call
      // this are disabled for a held artifact; this covers the paths that
      // reach it another way.
      if (isActivelyQuarantined(artifact)) {
        const blockedReason = quarantineDownloadBlockedReason(artifact);
        toast.error(blockedReason);
        setActionAnnounce(blockedReason);
        return;
      }
      const formatPath = formatRouteDownloadPathFor(repository, artifact.path, formatHandlers);
      const url = formatPath ?? artifactsApi.getDownloadUrl(repoKey, artifact.path);
      // A scan policy can refuse a hosted file that has no recorded hold.
      if (!formatPath && (repoType === "local" || repoType === "staging")) {
        const refusal = await artifactsApi.downloadRefusal(url);
        if (refusal) {
          toast.error(refusal);
          setActionAnnounce(refusal);
          return;
        }
      }
      // Maven artifacts store a bare artifactId as `name`, so saving under it
      // drops the version and extension (#477). The real filename is the last
      // path segment; fall back to `name` when the path is somehow empty.
      const filename = artifact.path.split("/").pop() || artifact.name;
      try {
        const ticket = formatPath
          ? await artifactsApi.createDownloadTicketForPath(formatPath)
          : await artifactsApi.createDownloadTicket(repoKey, artifact.path);
        const link = document.createElement("a");
        link.href = `${url}?ticket=${ticket}`;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } catch {
        // Fallback: try without ticket (backend may allow cookie auth)
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    },
    [repoKey, repository, repoType, formatHandlers]
  );

  const handleUpload = useCallback(
    async (file: File, path: string | undefined, onProgress: (percent: number) => void) => {
      try {
        await artifactsApi.upload(repoKey, file, path, onProgress);
      } catch (err) {
        // A quota refusal means the quota banner is out of date; refresh it.
        if (err instanceof QuotaRefusalError) {
          queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
          queryClient.invalidateQueries({ queryKey: quotaKeys.system });
        }
        throw err;
      }
      invalidateContents();
    },
    [repoKey, queryClient, invalidateContents]
  );

  const showDetail = useCallback((artifact: Artifact) => {
    setSelectedArtifact(artifact);
    setArtifactTab("details");
    setDetailOpen(true);
  }, []);

  // Grouped (Maven) view only knows a file's path, not its full Artifact
  // record.  Fetch the detail on demand so clicking a file row inside a GAV
  // group opens the same dialog as the flat list (issues #444, #445).
  const loadArtifact = useCallback(
    async (filePath: string): Promise<Artifact> => {
      // For a virtual repository the by-path route streams the file itself and
      // for a proxied file of a remote one it is a 404, so both take the
      // listing row (#1364).
      if (repoType !== "virtual") {
        try {
          return await artifactsApi.get(repoKey, filePath);
        } catch (err) {
          if (repoType !== "remote") throw err;
        }
      }
      let row = await artifactsApi.findRow(repoKey, filePath);
      if (!row && repoType === "virtual") {
        // A virtual's own listing leaves out what its remote members cached.
        const { members } = await repositoriesApi.listMembers(repoKey);
        for (const m of members) {
          if (m.member_repo_type !== "remote") continue;
          row = await artifactsApi.findRow(m.member_repo_key, filePath).catch(() => undefined);
          if (row) break;
        }
      }
      if (!row) throw new Error("Artifact not found");
      return row;
    },
    [repoKey, repoType],
  );
  const showDetailByPath = useCallback(
    async (filePath: string, filename: string, totalSize?: number) => {
      try {
        const artifact = await loadArtifact(filePath);
        // An image index is stored with size 0; the tag list knows the total of
        // its platform images (#1441).
        setSelectedArtifact(
          totalSize && !artifact.size_bytes ? { ...artifact, size_bytes: totalSize } : artifact,
        );
        setArtifactTab("details");
        setDetailOpen(true);
      } catch {
        toast.error(`Could not load details for ${filename}`);
      }
    },
    [loadArtifact],
  );

  // `?path=` names one file, as the search results link to it (#1370).
  const urlPath = searchParams.get("path");
  useEffect(() => {
    if (urlPath && repoType) {
      // Sets state only after the request has been answered.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void showDetailByPath(urlPath, urlPath.split("/").pop() || urlPath);
    }
  }, [urlPath, repoType, showDetailByPath]);

  // --- artifact columns ---
  // Maven-family repos store many files per GAV that differ only by
  // classifier and/or extension (`lib-1.0.jar` vs `lib-1.0-sources.jar` vs
  // `lib-1.0.tar.gz`); the flat view could not tell them apart (#474). The
  // coordinates come from the backend-parsed metadata when present, with the
  // path parser as fallback (#482).
  const isMavenFamily = repoFormat === "maven" || repoFormat === "gradle";
  const isConda = isCondaFormat(repoFormat);
  // PEP 708 tracks are declared on the hosted repository that owns the
  // project; the backend refuses them on remote and virtual repositories, so
  // the tab belongs on local and staging PyPI repositories (#1066).
  const isPypiTracksRepo =
    repoFormat === "pypi" &&
    (repository?.repo_type === "local" || repository?.repo_type === "staging");
  // The Environments tab only helps where the ecosystem has a supported
  // lockfile, or where environments are already registered. The stored list is
  // only fetched when the format alone does not decide it, and shares its cache
  // entry with the tab's own query (#1037).
  const formatLocksEnvironments = formatHasLockfiles(repoFormat);
  const { data: storedEnvironments } = useQuery({
    queryKey: ["environments", repoKey],
    queryFn: () => environmentsApi.list(repoKey),
    retry: false,
    enabled: isAuthenticated && !!repoFormat && !formatLocksEnvironments,
  });
  const showEnvironments =
    isAuthenticated && showEnvironmentsTab(repoFormat, storedEnvironments?.length ?? 0);
  const artifactGavc = (a: Artifact) =>
    mavenGavcFromMetadata(a.metadata) ?? parseMavenGav(a.path);
  // Whether a download count is a real number or an unmeasured blank (#808).
  // The repository is still loading on the first render pass; treat the count
  // as real until it arrives rather than flashing "not tracked".
  const downloadsKind = (a: Pick<Artifact, "download_count">) =>
    repository
      ? downloadCountKind(a.download_count, repository, formatHandlers)
      : "count";
  // Proxy-cached rows carry no `version` (the cache catalog has no column for
  // one), so every file in a mirrored Maven repo showed a dash. Fall back to
  // the coordinates, which prefer backend metadata and parse the path second.
  const artifactVersion = (a: Artifact) =>
    a.version || (isMavenFamily ? artifactGavc(a)?.version : undefined);
  const artifactColumns: DataTableColumn<Artifact>[] = [
    {
      id: "name",
      header: "Name",
      accessor: (a) => a.name,
      sortable: true,
      // The name is width-capped and middle-elided (#768). Uncapped, a long
      // filename set this column's width directly — every table cell is
      // `whitespace-nowrap`, so nothing wrapped — and widened the table past
      // the detail panel. The panel's ScrollArea viewport sizes its content
      // with `display: table` and is `overflow-x: hidden`, so the extra width
      // applied to the whole detail column (displacing right-aligned controls
      // in the cards above) and was then clipped, unreachable. One long
      // filename was enough to hide Downloads, Created and the row actions
      // outright.
      //
      // Elided in the MIDDLE, not the end: artifact names are distinguished by
      // their tail as often as their head (`…-tlsconsul` vs
      // `…-tlsconsul-docker`), which end-truncation would collapse into
      // identical-looking rows. Full name via tooltip and the detail dialog.
      cell: (a) => (
        <div className="flex items-center gap-2 max-w-[360px]">
          <button
            className="flex min-w-0 items-center gap-2 text-sm font-medium text-primary hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              showDetail(a);
            }}
          >
            <FileIcon className="size-4 shrink-0 text-muted-foreground" />
            <MiddleEllipsis text={a.name} />
          </button>
          {(() => {
            // Held, policy-refused, withdrawn and rejected each get their own
            // badge; a rejected file is not "Quarantined" (#1085). The listing
            // carries no reason (#2966); the badge tooltip falls back to the
            // hold expiry. `shrink-0` keeps the badge legible when the name
            // beside it is being truncated.
            const kind = quarantineBadgeKind(a, {
              withdrawn: isCondaWithdrawal(
                repoFormat,
                isActivelyQuarantined(a),
                condaFilename(a.path),
                noticedFiles,
              ),
            });
            return kind ? (
              <QuarantineBadge
                kind={kind}
                quarantineUntil={a.quarantine_until}
                className="shrink-0"
              />
            ) : null;
          })()}
        </div>
      ),
    },
    {
      id: "path",
      header: "Path",
      accessor: (a) => a.path,
      // Middle-elided with the full path on hover (#957): an end-truncated
      // path hid exactly the part that differs between rows (version, build,
      // `.noarch.rpm`, conda build string).
      cell: (a) => (
        <code className="text-xs text-muted-foreground block max-w-[320px]">
          <MiddleEllipsis text={a.path} tailLength={18} />
        </code>
      ),
    },
    {
      id: "version",
      header: "Version",
      accessor: (a) => artifactVersion(a) ?? "",
      cell: (a) => {
        const version = artifactVersion(a);
        return version ? (
          <Badge variant="outline" className="text-xs font-normal">
            {version}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    },
    // Conda packages differ by platform subdir and build string as often as
    // by version (`linux-64` vs `noarch`, `py310h…` vs `py311h…`); neither was
    // visible in the flat list.
    ...(isConda
      ? [
          {
            id: "subdir",
            header: "Subdir",
            accessor: (a: Artifact) => condaPackageFields(a.path, a.metadata).subdir ?? "",
            sortable: true,
            cell: (a: Artifact) => {
              const subdir = condaPackageFields(a.path, a.metadata).subdir;
              return subdir ? (
                <Badge variant="secondary" className="text-xs font-normal font-mono">
                  {subdir}
                </Badge>
              ) : (
                <span className="text-xs text-muted-foreground">-</span>
              );
            },
          } satisfies DataTableColumn<Artifact>,
          {
            id: "build",
            header: "Build",
            accessor: (a: Artifact) => condaPackageFields(a.path, a.metadata).build ?? "",
            cell: (a: Artifact) => {
              const build = condaPackageFields(a.path, a.metadata).build;
              return build ? (
                <code className="text-xs text-muted-foreground">{build}</code>
              ) : (
                <span className="text-xs text-muted-foreground">-</span>
              );
            },
          } satisfies DataTableColumn<Artifact>,
        ]
      : []),
    ...(isMavenFamily
      ? [
          {
            id: "classifier",
            header: "Classifier",
            accessor: (a: Artifact) => artifactGavc(a)?.classifier ?? "",
            cell: (a: Artifact) => {
              const gavc = artifactGavc(a);
              if (!gavc || (!gavc.classifier && !gavc.extension)) {
                return <span className="text-xs text-muted-foreground">-</span>;
              }
              return (
                <span className="flex items-center gap-1 text-xs">
                  {gavc.classifier && (
                    <Badge variant="outline" className="text-xs font-normal">
                      {gavc.classifier}
                    </Badge>
                  )}
                  {gavc.extension && (
                    <span className="text-muted-foreground">
                      {gavc.extension}
                    </span>
                  )}
                </span>
              );
            },
          } satisfies DataTableColumn<Artifact>,
        ]
      : []),
    {
      id: "size",
      header: "Size",
      accessor: (a) => a.size_bytes,
      sortable: true,
      cell: (a) => (
        <span className="text-sm text-muted-foreground">
          {formatBytes(a.size_bytes)}
        </span>
      ),
    },
    {
      id: "downloads",
      header: "Downloads",
      accessor: (a) => a.download_count,
      sortable: true,
      // Proxy-cached rows carry a real `download_count` since backend
      // artifact-keeper#3388 (1.8.0), but only the instrumented formats ever
      // increment it — the rest sit at 0 forever (artifact-keeper#3446). A
      // bare "0" on those reads as "nothing is pulling through this proxy",
      // which is how a busy repository gets deleted, so an unmeasured count
      // renders as a dash instead (#808).
      cell: (a) =>
        downloadsKind(a) === "untracked" ? (
          <span
            className="text-sm text-muted-foreground"
            title={PROXY_DOWNLOADS_UNTRACKED_REASON}
          >
            <span aria-hidden="true">{PROXY_DOWNLOADS_UNTRACKED_SYMBOL}</span>
            {/* The dash alone is silence to a screen reader, and silence is
                indistinguishable from an empty cell. */}
            <span className="sr-only">
              {PROXY_DOWNLOADS_UNTRACKED_LABEL}. {PROXY_DOWNLOADS_UNTRACKED_REASON}
            </span>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">
            {a.download_count.toLocaleString()}
          </span>
        ),
    },
    {
      id: "created",
      header: "Created",
      accessor: (a) => a.created_at,
      sortable: true,
      cell: (a) => (
        <span className="text-sm text-muted-foreground">
          {new Date(a.created_at).toLocaleDateString()}
        </span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (a) => (
        <div
          className="flex items-center gap-1 justify-end"
          onClick={(e) => e.stopPropagation()}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => showDetail(a)}
              >
                <Info className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Details</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              {/* Wrapped: a disabled button emits no pointer events, so the
                  tooltip explaining why would never open. */}
              <span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={isActivelyQuarantined(a)}
                  aria-label={
                    isActivelyQuarantined(a)
                      ? `Download ${a.name} (blocked)`
                      : `Download ${a.name}`
                  }
                  onClick={() => handleDownload(a)}
                >
                  <Download className="size-3.5" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {isActivelyQuarantined(a)
                ? quarantineDownloadBlockedReason(a)
                : "Download"}
            </TooltipContent>
          </Tooltip>
          {user?.is_admin && (
            <Tooltip>
              <TooltipTrigger asChild>
                {/* Wrapped: a disabled button emits no pointer events, so the
                    tooltip explaining why proxy-cached artifacts can't be
                    scanned would never open. */}
                <span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => scanArtifactMutation.mutate(a.id)}
                    disabled={
                      scanArtifactMutation.isPending ||
                      !isArtifactAnalyzable(a)
                    }
                  >
                    <Shield className="size-3.5" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-sm">
                {isArtifactAnalyzable(a) ? "Scan" : ANALYZABLE_DISABLED_REASON}
              </TooltipContent>
            </Tooltip>
          )}
          {isAuthenticated && mcpDeletable && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Delete through the MCP registry (open the server page)"
                  onClick={() => openMcpServer(a.path)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent className="max-w-sm">
                {MCP_GENERIC_DELETE_REASON}
              </TooltipContent>
            </Tooltip>
          )}
          {/* The backend refuses to delete a cached copy; the detail dialog of a
              remote repository offers "Invalidate cache" (artifact-keeper#7657). */}
          {isAuthenticated && offersDelete && !a.cache_cached_at && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Delete ${a.name}`}
                  className="text-destructive hover:text-destructive"
                  onClick={() => setDeleteTarget(a)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Delete</TooltipContent>
            </Tooltip>
          )}
        </div>
      ),
    },
  ];

  // --- loading / not found ---
  if (repoLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-3 gap-4">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (!repository && repoError && !isNotFoundError(repoError)) {
    return (
      <ListError
        title="Couldn't load this repository"
        error={repoError}
        onRetry={refetchRepo}
      />
    );
  }

  if (!repository) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
        <p className="text-lg font-medium">Repository not found</p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => router.push("/repositories")}
        >
          Back to Repositories
        </Button>
      </div>
    );
  }

  // The server refuses every upload to a remote or virtual repository (#1448).
  const showUploadTab = isAuthenticated && (repoType === "local" || repoType === "staging");
  // Every tab the strip below renders, with the same gates, so `?tab=` can
  // only select a tab this repository and user get (#1444).
  const visibleTabs = [
    "artifacts",
    "packages",
    "setup",
    showUploadTab && "upload",
    showBuildTab && "build",
    repository.repo_type === "virtual" && "members",
    user?.is_admin && isPypiTracksRepo && "pypi-tracks",
    isConda && (repository.repo_type === "local" || repository.repo_type === "staging") && "notices",
    canCurateMcp && "curation",
    showEnvironments && "environments",
    showSecurityTab && "security",
    ...(user?.is_admin ? ["notifications", "settings", "labels"] : []),
  ];
  const urlTab = searchParams.get("tab");
  const activeTab =
    repoTab ??
    (urlTab && visibleTabs.includes(urlTab)
      ? urlTab
      : resolveInitialRepoTab(
          urlTab,
          // Like a view, a linked file belongs to the Artifacts tab.
          searchParams.get("view") || urlPath,
          repoFormat,
        ));

  return (
    <div className="space-y-6">
      {/* Header - conditional on standalone */}
      {standalone ? (
        <>
          {/* Breadcrumb */}
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink href="/repositories">Repositories</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>{repository.key}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>

          {/* Repo metadata header */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => router.push("/repositories")}
              >
                <ArrowLeft className="size-4" />
              </Button>
              <h1 className="text-2xl font-semibold tracking-tight">
                {repository.name}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="text-xs">
                {repoFormatLabel(repository, formatHandlers).toUpperCase()}
              </Badge>
              {isPluginBackedRepo(repository) && (
                <Badge variant="outline" className="text-xs font-normal">
                  WASM plugin
                </Badge>
              )}
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${REPO_TYPE_COLORS[repository.repo_type] ?? ""}`}
              >
                {repository.repo_type}
              </span>
              <VisibilityBadge
                visibility={resolveVisibility(repository)}
                className="text-xs font-normal"
              />
              <StorageBackendBadge storageBackend={repository.storage_backend} />
              {/* Only a Remote's mode is read (#1094). */}
              <CacheOnlyBadge upstreamMode={upstreamMode} className="text-xs" />
              <span className="text-sm text-muted-foreground ml-2">
                {repoHeaderSize(repository)}
              </span>
            </div>

            {repository.description && (
              <SafeText
                as="p"
                className="text-sm text-muted-foreground max-w-2xl"
                value={repository.description}
              />
            )}
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">{repository.name}</h2>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-xs" asChild>
                  <a href={`/repositories/${repoKey}`} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="size-3.5" />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Open in new tab</TooltipContent>
            </Tooltip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="text-xs">
              {repoFormatLabel(repository, formatHandlers).toUpperCase()}
            </Badge>
            {isPluginBackedRepo(repository) && (
              <Badge variant="outline" className="text-xs font-normal">
                WASM plugin
              </Badge>
            )}
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${REPO_TYPE_COLORS[repository.repo_type] ?? ""}`}
            >
              {repository.repo_type}
            </span>
            <VisibilityBadge
              visibility={resolveVisibility(repository)}
              className="text-xs font-normal"
            />
            <StorageBackendBadge storageBackend={repository.storage_backend} />
            {/* Only a Remote's mode is read (#1094). */}
            <CacheOnlyBadge upstreamMode={upstreamMode} className="text-xs" />
            <span className="text-sm text-muted-foreground ml-2">
              {repoHeaderSize(repository)}
            </span>
          </div>
          {repository.description && (
            <SafeText
              as="p"
              className="text-sm text-muted-foreground max-w-2xl"
              value={repository.description}
            />
          )}
        </div>
      )}

      {/* Deduplicated storage usage (epic artifact-keeper#2056). Renders the
          real physical/logical footprint, dedup savings, and — for admins —
          the instance total and reclaimable estimate. Field visibility for
          non-admins on instance-scope backends is enforced by the backend and
          handled gracefully by the panel. */}
      {/* Package allowlist state of a virtual conda channel (#971). Admins
          edit it on Settings; anyone else the backend shows it to reads it
          on Members. */}
      <CondaAllowlistSummary
        repository={repository}
        enabled={isAuthenticated}
        onOpen={() => {
          setRepoTab(user?.is_admin ? "settings" : "members");
          // After the tab panel mounts.
          setTimeout(() => {
            document
              .getElementById("settings-allowlist")
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 50);
        }}
      />

      <RepoStoragePanel
        repository={repository}
        isAdmin={!!user?.is_admin}
      />

      {/* Per-folder deduplicated storage (epic artifact-keeper#2056, sub-task
          4). Lists each top-level folder's real physical footprint and dedup
          split. The folder-level figures are not yet part of the generated SDK,
          so the panel reads them from the tree response via a validated
          trust-boundary adapter and renders nothing until a backend reports
          them — no empty panel on backends that predate the folder API. */}
      <RepoFolderStoragePanel
        repository={repository}
        isAdmin={!!user?.is_admin}
      />

      {/* Tabs. The default primary tab is format-driven (#2793): package-oriented
          formats (Maven/npm/PyPI/…) open on Packages, where their catalog lives;
          RAW/Generic and container formats keep Artifacts. An explicit `?tab=`
          wins, and any `?view=` artifact deep-link pins Artifacts. `repository`
          is loaded before this renders (guards above), so the format is known
          when the uncontrolled Tabs mounts. */}
      <Tabs
        value={activeTab}
        onValueChange={setRepoTab}
      >
        {/* Wraps instead of running past a narrow detail pane (split view). */}
        <TabsList
          variant="line"
          className="max-w-full flex-wrap justify-start group-data-[orientation=horizontal]/tabs:h-auto [&>*]:flex-none"
        >
          <TabsTrigger value="artifacts">
            <FileArchive className="size-3.5 mr-1" />
            Artifacts
          </TabsTrigger>
          <TabsTrigger value="packages">
            <PackageIcon className="size-3.5 mr-1" />
            {isMcpFormat(repository.format) ? "Servers" : "Packages"}
          </TabsTrigger>
          <TabsTrigger value="setup">
            <Rocket className="size-3.5 mr-1" />
            Setup
          </TabsTrigger>
          {showUploadTab && (
            <TabsTrigger value="upload">
              <Upload className="size-3.5 mr-1" />
              Upload
            </TabsTrigger>
          )}
          {showBuildTab && (
            <TabsTrigger value="build">
              <Hammer className="size-3.5 mr-1" />
              Build
            </TabsTrigger>
          )}
          {repository.repo_type === "virtual" && (
            <TabsTrigger value="members">
              <Layers className="size-3.5 mr-1" />
              Members
            </TabsTrigger>
          )}
          {user?.is_admin && isPypiTracksRepo && (
            <TabsTrigger value="pypi-tracks">
              <Link2 className="size-3.5 mr-1" />
              Tracks
            </TabsTrigger>
          )}
          {isConda &&
            (repository.repo_type === "local" || repository.repo_type === "staging") && (
              <TabsTrigger value="notices">
                <Megaphone className="size-3.5 mr-1" />
                Notices
              </TabsTrigger>
            )}
          {canCurateMcp && (
            <TabsTrigger value="curation">
              <PackageCheck className="size-3.5 mr-1" />
              Curation
            </TabsTrigger>
          )}
          {showEnvironments && (
            <TabsTrigger value="environments">
              <Boxes className="size-3.5 mr-1" />
              Environments
            </TabsTrigger>
          )}
          {showSecurityTab && (
            <TabsTrigger value="security">
              <Shield className="size-3.5 mr-1" />
              Security
            </TabsTrigger>
          )}
          {user?.is_admin && (
            <TabsTrigger value="notifications">
              <Bell className="size-3.5 mr-1" />
              Notifications
            </TabsTrigger>
          )}
          {user?.is_admin && (
            <TabsTrigger value="settings">
              <Settings className="size-3.5 mr-1" />
              Settings
            </TabsTrigger>
          )}
          {user?.is_admin && (
            <TabsTrigger value="labels">
              <Tag className="size-3.5 mr-1" />
              Labels
            </TabsTrigger>
          )}
        </TabsList>

        {/* --- Artifacts Tab --- */}
        <TabsContent value="artifacts" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative max-w-sm flex-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                placeholder="Search artifacts..."
                className="pl-8"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            {repoFormat &&
              (supportsGrouping(repoFormat) || supportsTree(repoFormat)) && (
                <ArtifactBrowserToggle
                  value={viewMode}
                  onChange={handleViewModeChange}
                  format={repoFormat}
                />
              )}
            {user?.is_admin && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => scanRepoMutation.mutate()}
                disabled={scanRepoMutation.isPending}
              >
                <Shield className="size-4" />
                {scanRepoMutation.isPending ? "Scanning..." : "Scan All"}
              </Button>
            )}
          </div>

          {/*
            M4: SR users get an announcement when the toggle changes the
            view mode.  `role=status` + `aria-live=polite` queues the
            update without interrupting current speech, and `sr-only`
            keeps it visually invisible.
          */}
          <div role="status" aria-live="polite" className="sr-only">
            {viewMode === "grouped"
              ? `Showing grouped ${
                  repoFormat && DOCKER_FAMILY_FORMATS.has(repoFormat)
                    ? "tag"
                    : "component"
                } view`
              : viewMode === "tree"
                ? "Showing folder tree view"
                : "Showing flat list view"}
          </div>

          {/* Outcome announcements for destructive actions (delete / cache
              invalidate). Polite so it does not interrupt; sr-only because the
              same text is shown visually via toast. */}
          <div role="status" aria-live="polite" className="sr-only">
            {actionAnnounce}
          </div>

          {useServerGrouping ? (
            <MavenComponentList
              formatDownloadPath={(path) =>
                formatRouteDownloadPathFor(repository, path, formatHandlers)
              }
              components={artifactsData?.components ?? []}
              loading={artifactsLoading}
              error={artifactsError}
              onRetry={refetchArtifacts}
              total={artifactsData?.pagination?.total}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              onFileSelect={showDetailByPath}
              emptyMessage={
                emptyNotice ??
                "No Maven components could be grouped — switch to flat view to see raw files."
              }
            />
          ) : isTreeView ? (
            searchQuery.trim().length > 0 ? (
              <DataTable
                columns={artifactColumns}
                data={artifactsData?.items ?? []}
                total={artifactsData?.pagination?.total}
                page={page}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(s) => {
                  setPageSize(s);
                  setPage(1);
                }}
                loading={artifactsLoading}
                error={artifactsError}
                onRetry={refetchArtifacts}
                emptyMessage={emptyNotice ?? "No artifacts match your search."}
                rowKey={(a) => a.id}
                onRowClick={showDetail}
              />
            ) : (
              <ArtifactFolderTree
                repositoryKey={repoKey}
                onFileSelect={showDetailByPath}
                selectedPath={selectedArtifact?.path ?? null}
                emptyMessage={emptyNotice ?? "No artifacts in this repository."}
              />
            )
          ) : isDockerGrouped ? (
            <DockerTagList
              tags={artifactsData?.docker_tags ?? []}
              loading={artifactsLoading}
              backendVersion={health?.version}
              error={artifactsError}
              onRetry={refetchArtifacts}
              total={artifactsData?.pagination?.total}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              // The grouped row only carries the manifest's artifact id, not
              // the full Artifact — resolve it by its deterministic path
              // (`v2/{image}/manifests/{tag}`, composed by the push handler)
              // so clicking a tag opens the same detail dialog as flat view.
              onTagClick={(t) =>
                showDetailByPath(
                  `v2/${t.image}/manifests/${t.tag}`,
                  `${t.image}:${t.tag}`,
                  t.total_size_bytes,
                )
              }
              onScan={
                user?.is_admin
                  ? (t) => scanArtifactMutation.mutate(t.id)
                  : undefined
              }
              scanPending={scanArtifactMutation.isPending}
              emptyMessage={emptyNotice}
            />
          ) : (
            <DataTable
              columns={artifactColumns}
              data={artifactsData?.items ?? []}
              total={artifactsData?.pagination?.total}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              loading={artifactsLoading}
              error={artifactsError}
              onRetry={refetchArtifacts}
              emptyMessage={emptyNotice ?? "No artifacts in this repository."}
              rowKey={(a) => a.id}
              onRowClick={showDetail}
            />
          )}
        </TabsContent>

        {/* --- Packages Tab --- */}
        <TabsContent value="packages" className="mt-4">
          <PackagesTabContent
            repositoryKey={repoKey}
            repositoryFormat={repository.format}
            repositoryType={repository.repo_type}
          />
        </TabsContent>

        {/* --- Setup Tab (#560): same format-aware guide as the central Setup page. --- */}
        {showBuildTab && (
          <TabsContent value="build" className="mt-4">
            <ImageBuildTab repoKey={repoKey} canBuild={isAuthenticated} />
          </TabsContent>
        )}

        <TabsContent value="setup" className="mt-4">
          <div className="max-w-3xl space-y-4">
            <p className="text-sm text-muted-foreground">
              Configure your tools to publish to and install from{" "}
              <span className="font-medium text-foreground">{repository.key}</span>.
            </p>
            {/* artifact-keeper#6944: account, grant and restricted token in
                one flow. Instance admins only until the repository-admin
                policy is decided there. */}
            {user?.is_admin && <CiTokenCard repository={repository} />}
            <RepoSetupGuide repo={repository} />
          </div>
        </TabsContent>

        {/* --- Upload Tab --- */}
        {showUploadTab && (
          // Kept mounted so that a running upload survives a look at another tab.
          <TabsContent
            value="upload"
            className="mt-4"
            forceMount
            hidden={activeTab !== "upload"}
          >
            <div className="max-w-lg">
              <h3 className="text-sm font-medium mb-4">
                Upload an artifact to {repository.key}
              </h3>
              <FileUpload
                onUpload={handleUpload}
                showPathInput
                repositoryKey={repoKey}
                onChunkedComplete={invalidateContents}
                maxUploadSizeBytes={effectiveMaxUpload(
                  systemConfig.max_upload_size_bytes,
                  instanceQuota?.maxUploadBytes
                )}
                {...(repository.format === "rpm" && (repository.repodata_depth ?? 0) > 0
                  ? {
                      pathLabel: "Artifact path (required)",
                      pathPlaceholder: `${repodataRootExample(repository.repodata_depth ?? 0)}/package.rpm`,
                      pathHint: `Repodata Depth ${repository.repodata_depth}: enter the full relative path including the filename, with at least ${repository.repodata_depth} directories. Packages under each metadata root share its YUM metadata; sibling roots are independent.`,
                      validatePath: (path: string) => validateRepodataUploadPath(path, repository.repodata_depth ?? 0),
                    }
                  : {})}
              />
            </div>
          </TabsContent>
        )}

        {/* --- Members Tab (Virtual Repos) --- */}
        {repository.repo_type === "virtual" && (
          <TabsContent value="members" className="mt-4">
            <VirtualMembersPanel repository={repository} />
            {!user?.is_admin && isAuthenticated && supportsCondaAllowlist(repository) && (
              <div className="mt-8">
                <CondaAllowlistSettings repository={repository} readOnly />
              </div>
            )}
          </TabsContent>
        )}

        {/* --- PyPI Tracks Tab (PEP 708, hosted PyPI repos) --- */}
        {user?.is_admin && isPypiTracksRepo && (
          <TabsContent value="pypi-tracks" className="mt-4">
            <PypiTracksPanel repository={repository} />
          </TabsContent>
        )}

        {/* --- Notices Tab (conda CEP-6 channel notices, #913) --- */}
        {isConda &&
          (repository.repo_type === "local" || repository.repo_type === "staging") && (
            <TabsContent value="notices" className="mt-4">
              <ChannelNoticesPanel repoKey={repoKey} />
            </TabsContent>
          )}

        {/* --- Environments Tab (registered lockfiles, PURL lookup) --- */}
        {showEnvironments && (
          <TabsContent value="environments" className="mt-4">
            <EnvironmentsTabContent repoKey={repoKey} canRegister={!!user?.is_admin} />
          </TabsContent>
        )}

        {/* --- Security Tab --- */}
        {showSecurityTab && (
          <TabsContent value="security" className="mt-4 space-y-6">
            {/* Proxy-cache verdicts. Not admin-gated: the endpoint authorizes
                any authenticated user with repository visibility, and gating
                it here would leave non-admin developers with the per-artifact
                panel and no way to see which digests are affected. */}
            {showProxyScanSummary && (
              <>
                <ProxyScanSummarySection repositoryKey={repoKey} />
                {user?.is_admin && <Separator />}
              </>
            )}
            {!user?.is_admin ? null : securityLoading ? (
              <div className="space-y-3 max-w-md">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : (
              <form
                className="space-y-5 max-w-md"
                onSubmit={(e) => {
                  e.preventDefault();
                  updateSecurityMutation.mutate(secPatch);
                }}
              >
                <div className="flex items-center justify-between">
                  <Label htmlFor="sec-enabled">Enable Scanning</Label>
                  <Switch
                    id="sec-enabled"
                    checked={currentSecForm.scan_enabled}
                    onCheckedChange={(v) =>
                      setSecField("scan_enabled", v)
                    }
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="sec-upload">Scan on Upload</Label>
                  <Switch
                    id="sec-upload"
                    checked={currentSecForm.scan_on_upload}
                    onCheckedChange={(v) =>
                      setSecField("scan_on_upload", v)
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="sec-proxy">Scan on Proxy</Label>
                    <Switch
                      id="sec-proxy"
                      checked={currentSecForm.scan_on_proxy}
                      // Ungated formats keep the *disable* path: a stored
                      // `true` (set before this fix, or by the API) must stay
                      // switchable so an operator can turn the illusion off.
                      disabled={
                        scanOnProxyUnenforced && !currentSecForm.scan_on_proxy
                      }
                      // Only a proxying repository renders a note to point at.
                      aria-describedby={
                        showScanOnProxyNote ? "sec-proxy-note" : undefined
                      }
                      onCheckedChange={(v) =>
                        setSecField("scan_on_proxy", v)
                      }
                    />
                  </div>
                  {showScanOnProxyNote && (
                    <ScanOnProxyNote
                      id="sec-proxy-note"
                      enforced={scanOnProxyEnforced}
                      formatLabel={repoFormatLabel(
                        repository,
                        formatHandlers,
                      ).toUpperCase()}
                    />
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="sec-block">Block on Violation</Label>
                    <Switch
                      id="sec-block"
                      aria-describedby="sec-block-help"
                      checked={currentSecForm.block_on_policy_violation}
                      onCheckedChange={(v) =>
                        setSecField("block_on_policy_violation", v)
                      }
                    />
                  </div>
                  <p
                    id="sec-block-help"
                    className="text-xs text-muted-foreground"
                  >
                    {describeBlockOnPolicyViolation(
                      currentSecForm.block_on_policy_violation,
                      secProxyScanAction,
                    )}{" "}
                    {SCAN_GATE_SCOPE}
                    {repository.repo_type === "virtual" &&
                      ` ${SCAN_GATE_VIRTUAL_NOTE}`}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sec-severity">Severity Threshold</Label>
                  <Select
                    value={currentSecForm.severity_threshold}
                    onValueChange={(v) =>
                      setSecField("severity_threshold", v)
                    }
                    // The backend ignores the threshold unless the switch
                    // is on and the action enforces (#1255).
                    disabled={secSeverityState !== "applied"}
                  >
                    <SelectTrigger
                      id="sec-severity"
                      className="w-full"
                      aria-describedby="sec-severity-help"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="critical">Critical</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="low">Low</SelectItem>
                    </SelectContent>
                  </Select>
                  <p
                    id="sec-severity-help"
                    className="text-xs text-muted-foreground"
                  >
                    {describeSeverityThreshold(
                      secSeverityState,
                      "Block on Violation",
                    )}
                  </p>
                </div>
                {/* The lock is changed in Settings; here it is only shown
                    (#1213). */}
                {repoSecurity?.config?.instance_locked !== undefined && (
                  <p className="text-xs text-muted-foreground">
                    {repoSecurity.config.instance_locked
                      ? "Proxy scan policy locked: a repository administrator can tighten it but not weaken it. Change the lock in Settings, under Scanning & enforcement."
                      : "Proxy scan policy not locked: the repository's administrators can change it. Lock it in Settings, under Scanning & enforcement."}
                  </p>
                )}
                {/* No config row yet: the backend locks the policy on an
                    instance administrator's first save (#1213, #1229). */}
                {secFirstSaveLocks && (
                  <p className="text-xs text-muted-foreground">
                    This repository has no scanning settings yet. Saving them
                    for the first time locks the proxy scan policy; you can
                    hand it back to the repository&apos;s administrators
                    afterwards in Settings, under Scanning &amp; enforcement.
                  </p>
                )}
                {/* A save sends the stored lock back, so wait for a refetch
                    to finish rather than send a stale one (#1213). */}
                <Button
                  type="submit"
                  disabled={
                    updateSecurityMutation.isPending || securityFetching || !secChanged
                  }
                >
                  {updateSecurityMutation.isPending
                    ? "Saving..."
                    : "Save Settings"}
                </Button>
              </form>
            )}
          </TabsContent>
        )}

        {/* --- Notifications Tab --- */}
        {user?.is_admin && (
          <TabsContent value="notifications" className="mt-4">
            <NotificationsTabContent repositoryId={repository.id} />
          </TabsContent>
        )}

        {/* --- Curation Tab (Remote MCP registries) --- */}
        {canCurateMcp && (
          <TabsContent value="curation" className="mt-4">
            <McpCurationQueue key={repository.key} repoKey={repository.key} />
          </TabsContent>
        )}

        {/* --- Settings Tab --- */}
        {user?.is_admin && (
          <TabsContent value="settings" className="mt-4">
            <RepoSettingsTab key={repository.id} repository={repository} onRenamed={onRenamed} />
          </TabsContent>
        )}

        {/* --- Labels Tab --- */}
        {user?.is_admin && (
          <TabsContent value="labels" className="mt-4">
            <RepoLabelsPanel repository={repository} />
          </TabsContent>
        )}
      </Tabs>

      {/* --- Artifact Detail Dialog --- */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileIcon className="size-4" />
              {selectedArtifact?.name ?? "Artifact Details"}
            </DialogTitle>
          </DialogHeader>
          {quarantineBlocked && (
            <QuarantineBanner
              reason={quarantine?.quarantine_reason}
              quarantineUntil={quarantine?.quarantine_until}
              status={quarantine?.quarantine_status}
              withdrawn={selectedWithdrawn}
              notice={selectedNotice?.message}
            />
          )}
          {selectedArtifact && (
            <Tabs
              value={artifactTab}
              onValueChange={setArtifactTab}
              className="flex-1 overflow-hidden flex flex-col"
            >
              <TabsList variant="line" className="shrink-0">
                <TabsTrigger value="details">
                  <Info className="size-3.5 mr-1" />
                  Details
                </TabsTrigger>
                {versioningActive && (
                  <TabsTrigger value="versions">
                    <History className="size-3.5 mr-1" />
                    Versions
                  </TabsTrigger>
                )}
                <TabsTrigger value="sbom">
                  <FileIcon className="size-3.5 mr-1" />
                  SBOM
                </TabsTrigger>
                <TabsTrigger value="security">
                  <Shield className="size-3.5 mr-1" />
                  Security
                </TabsTrigger>
                {packageAnalysisActive && (
                  <TabsTrigger value="analysis">
                    <PackageSearch className="size-3.5 mr-1" />
                    Analysis
                  </TabsTrigger>
                )}
                <TabsTrigger value="health">
                  <HeartPulse className="size-3.5 mr-1" />
                  Health
                </TabsTrigger>
                {isContainerRepo && manifestPathParts(selectedArtifact.path) && (
                  <TabsTrigger value="image">
                    <FileCode2 className="size-3.5 mr-1" />
                    Image
                  </TabsTrigger>
                )}
              </TabsList>

              {isContainerRepo && manifestPathParts(selectedArtifact.path) && (
                <TabsContent value="image" className="flex-1 overflow-y-auto mt-4">
                  <ImageInspectPanel
                    repoKey={repoKey}
                    image={manifestPathParts(selectedArtifact.path)!.image}
                    reference={manifestPathParts(selectedArtifact.path)!.reference}
                  />
                </TabsContent>
              )}

              <TabsContent value="details" className="flex-1 overflow-y-auto mt-4">
                <div className="space-y-3 text-sm">
                  <DetailRow label="Name" value={selectedArtifact.name} />
                  <DetailRow label="Path" value={selectedArtifact.path} copy />
                  {selectedArtifact.version && (
                    <DetailRow label="Version" value={selectedArtifact.version} />
                  )}
                  <DetailRow
                    label="Size"
                    value={
                      !selectedArtifact.size_bytes &&
                      /\.image\.index\.|\.manifest\.list\./.test(selectedArtifact.content_type)
                        ? "Multi-arch index, no size of its own"
                        : `${formatBytes(selectedArtifact.size_bytes)} (${selectedArtifact.size_bytes.toLocaleString()} bytes)`
                    }
                  />
                  <DetailRow
                    label="Content Type"
                    value={selectedArtifact.content_type}
                  />
                  {/* Same measured-zero vs not-measured distinction as the
                      Downloads column (#808); the dialog has room for words,
                      so it says so rather than showing a dash. */}
                  <DetailRow
                    label="Downloads"
                    value={
                      downloadsKind(selectedArtifact) === "untracked"
                        ? PROXY_DOWNLOADS_UNTRACKED_LABEL
                        : selectedArtifact.download_count.toLocaleString()
                    }
                    title={
                      downloadsKind(selectedArtifact) === "untracked"
                        ? PROXY_DOWNLOADS_UNTRACKED_REASON
                        : undefined
                    }
                  />
                  {artifactStats?.last_downloaded && (
                    <DetailRow
                      label="Last downloaded"
                      value={new Date(
                        artifactStats.last_downloaded
                      ).toLocaleString()}
                    />
                  )}
                  {/* Who pulled it: the admin download audit, filtered to this
                      artifact. Proxy-cached rows have no artifact record. */}
                  {user?.is_admin && selectedArtifact.analyzable !== false && (
                    <div className="grid grid-cols-[100px_1fr] gap-2 items-start">
                      <span className="text-muted-foreground text-xs font-medium pt-0.5">
                        Download audit
                      </span>
                      <Link
                        href={`/downloads?artifact_id=${encodeURIComponent(selectedArtifact.id)}`}
                        className="text-sm underline underline-offset-2"
                      >
                        View who downloaded this artifact
                      </Link>
                    </div>
                  )}
                  {quarantineBlocked && (
                    <>
                      <DetailRow
                        label="Quarantine"
                        value={
                          // The reason is redacted for callers who cannot
                          // access the repository, so fall back to the status
                          // rather than rendering a blank row.
                          quarantine?.quarantine_reason ||
                          (isQuarantineRejected(quarantine)
                            ? "Rejected in review"
                            : "Active")
                        }
                      />
                      {quarantine?.quarantine_until && (
                        <DetailRow
                          label="Quarantine Until"
                          value={new Date(quarantine.quarantine_until).toLocaleString()}
                        />
                      )}
                    </>
                  )}
                  <DetailRow
                    label="Created"
                    value={new Date(selectedArtifact.created_at).toLocaleString()}
                  />
                  {selectedUploader && (
                    <DetailRow label="Uploaded by" value={selectedUploader} />
                  )}
                  {repository.repo_type === "remote" &&
                    selectedArtifact.cache_cached_at && (
                      <DetailRow
                        label="Cached"
                        value={formatRelativeTimestamp(
                          selectedArtifact.cache_cached_at
                        )}
                        title={new Date(
                          selectedArtifact.cache_cached_at
                        ).toLocaleString()}
                      />
                    )}
                  {repository.repo_type === "remote" &&
                    selectedArtifact.cache_expires_at && (
                      <DetailRow
                        label="Cache expires"
                        value={formatCacheExpiry(
                          selectedArtifact.cache_expires_at
                        )}
                        title={new Date(
                          selectedArtifact.cache_expires_at
                        ).toLocaleString()}
                      />
                    )}
                  <DetailRow
                    label="SHA-256"
                    value={selectedArtifact.checksum_sha256}
                    copy
                    mono
                  />
                  <DetailRow
                    label="Download URL"
                    value={
                      selectedFormatPath
                        ? artifactsApi.getAbsoluteUrl(selectedFormatPath)
                        : artifactsApi.getAbsoluteDownloadUrl(repoKey, selectedArtifact.path)
                    }
                    copy
                    mono
                  />
                  <ArtifactOriginSection
                    origin={selectedOrigin}
                    currentRepositoryKey={selectedArtifact.repository_key || repoKey}
                  />
                  {isConda && (
                    <>
                      <CondaPackageSection
                        path={selectedArtifact.path}
                        metadata={selectedMetadata}
                      />
                      <ArtifactAttestationSection
                        metadata={selectedMetadata}
                        channel={{ repoKey, path: selectedArtifact.path }}
                      />
                    </>
                  )}
                  {(repoFormat === "maven" || repoFormat === "gradle") && (
                    <MavenGavSection
                      path={selectedArtifact.path}
                      metadata={selectedArtifact.metadata}
                    />
                  )}
                  {selectedArtifact.metadata &&
                    Object.keys(selectedArtifact.metadata).length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">
                          Metadata
                        </p>
                        <pre className="rounded-md bg-muted p-3 text-xs overflow-auto max-h-40">
                          {JSON.stringify(
                            withoutAttestationBundle(selectedArtifact.metadata),
                            null,
                            2,
                          )}
                        </pre>
                      </div>
                    )}
                </div>
              </TabsContent>

              {versioningActive && (
                <TabsContent
                  value="versions"
                  className="flex-1 overflow-y-auto mt-4"
                >
                  <ArtifactVersionsSection
                    repoKey={repoKey}
                    artifact={selectedArtifact}
                  />
                </TabsContent>
              )}

              <TabsContent value="sbom" className="flex-1 overflow-y-auto mt-4">
                <SbomTabContent
                  artifact={selectedArtifact}
                  repositoryFormat={repoFormat}
                />
              </TabsContent>

              <TabsContent value="security" className="flex-1 overflow-y-auto mt-4">
                <SecurityTabContent
                  artifact={selectedArtifact}
                  packageAnalysisSupported={packageAnalysisActive}
                  onOpenAnalysis={
                    packageAnalysisActive
                      ? () => setArtifactTab("analysis")
                      : undefined
                  }
                />
              </TabsContent>

              {packageAnalysisActive && (
                <TabsContent value="analysis" className="flex-1 overflow-y-auto mt-4">
                  <PackageAnalysisTabContent artifact={selectedArtifact} />
                </TabsContent>
              )}

              <TabsContent value="health" className="flex-1 overflow-y-auto mt-4">
                <HealthTabContent artifact={selectedArtifact} />
              </TabsContent>
            </Tabs>
          )}
          <DialogFooter className="shrink-0">
            <Button
              variant="outline"
              onClick={() => setDetailOpen(false)}
            >
              Close
            </Button>
            {selectedArtifact && (
              <>
                {user?.is_admin && (
                  <Button
                    variant="outline"
                    onClick={() => scanArtifactMutation.mutate(selectedArtifact.id)}
                    disabled={
                      scanArtifactMutation.isPending ||
                      !isArtifactAnalyzable(selectedArtifact)
                    }
                    title={
                      isArtifactAnalyzable(selectedArtifact)
                        ? undefined
                        : ANALYZABLE_DISABLED_REASON
                    }
                  >
                    <Shield className="size-4" />
                    {scanArtifactMutation.isPending ? "Scanning..." : "Scan"}
                  </Button>
                )}
                {user?.is_admin && quarantineActionable && (
                  <>
                    <Button
                      variant="outline"
                      disabled={quarantineMutation.isPending}
                      onClick={() => setQuarantineAction("release")}
                    >
                      <Check className="size-4 text-emerald-600" />
                      Release
                    </Button>
                    <Button
                      variant="outline"
                      disabled={quarantineMutation.isPending}
                      onClick={() => setQuarantineAction("reject")}
                    >
                      <X className="size-4 text-destructive" />
                      Reject
                    </Button>
                  </>
                )}
                {user?.is_admin &&
                  isConda &&
                  (repository.repo_type === "local" || repository.repo_type === "staging") &&
                  !selectedWithdrawn && (
                    <CondaWithdrawButton repoKey={repoKey} path={selectedArtifact.path} />
                  )}
                {isMcpRepo ? (
                  mcpDeletable && (
                    <Button
                      variant="outline"
                      title={MCP_GENERIC_DELETE_REASON}
                      onClick={() => {
                        if (selectedArtifact) openMcpServer(selectedArtifact.path);
                      }}
                    >
                      <Trash2 className="size-4" />
                      Delete in the MCP registry
                    </Button>
                  )
                ) : offersDelete && !selectedArtifact.cache_cached_at && (
                  <Button
                    variant="destructive"
                    onClick={() => setDeleteTarget(selectedArtifact)}
                    disabled={deleteMutation.isPending}
                  >
                    <Trash2 className="size-4" />
                    Delete
                  </Button>
                )}
                {repository.repo_type === "remote" && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="outline"
                        disabled={invalidateCacheMutation.isPending}
                        title="Evict this artifact from the proxy cache; next download re-fetches from upstream"
                      >
                        <RotateCcw className="size-4" />
                        {invalidateCacheMutation.isPending
                          ? "Invalidating..."
                          : "Invalidate cache"}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Invalidate cache entry?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This evicts{" "}
                          <span className="font-medium">
                            {selectedArtifact.name}
                          </span>{" "}
                          from the proxy cache. The next download re-fetches it
                          from upstream, which may be slower and could return a
                          different artifact if upstream has changed.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => {
                            if (selectedArtifact) {
                              invalidateCacheMutation.mutate(
                                selectedArtifact.path
                              );
                            }
                          }}
                        >
                          Invalidate
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
                {/* A held artifact's bytes are refused by the download gate,
                    so the control says so instead of handing the user a 409.
                    The banner above carries the explanation. */}
                <Button
                  disabled={quarantineBlocked}
                  title={
                    quarantineBlocked
                      ? quarantineDownloadBlockedReason(quarantine)
                      : undefined
                  }
                  onClick={() => selectedArtifact && handleDownload(selectedArtifact)}
                >
                  <Download className="size-4" />
                  {quarantineBlocked ? "Download blocked" : "Download"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete artifact"
        description={
          // Empty while the dialog fades out.
          deleteTarget
            ? `Delete "${deleteTarget.path}" from ${repoKey}? The web interface cannot restore it, and the server may refuse to publish a different file under the same version.`
            : ""
        }
        confirmText="Delete"
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.path);
        }}
      />

      {/* --- Quarantine decision confirmation (#650) ---
          Structured like the age gate review queue's approve/reject
          confirmation so the two admin review surfaces behave the same way.
          Release takes no reason: the backend clears `quarantine_reason` when
          it lifts a hold, so an input there would be discarded. */}
      <Dialog
        open={quarantineAction !== null}
        onOpenChange={(open) => {
          if (!open) closeQuarantineDialog();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {quarantineAction === "reject" ? "Reject" : "Release"}{" "}
              {selectedArtifact?.name}
            </DialogTitle>
            <DialogDescription>
              {quarantineAction === "reject"
                ? "Rejecting is permanent: the artifact stays blocked and cannot be released afterwards. The reason is stored on the artifact and recorded in the audit log."
                : "Releasing lifts the hold and clears the recorded quarantine reason. A scan policy of the repository can still refuse the download; to allow it, acknowledge the findings or change the policy."}
            </DialogDescription>
          </DialogHeader>
          {quarantineAction === "reject" && (
            <div className="py-2">
              <Input
                placeholder="Reason (optional)"
                value={quarantineReason}
                onChange={(e) => setQuarantineReason(e.target.value)}
                aria-label="Rejection reason"
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={closeQuarantineDialog}>
              Cancel
            </Button>
            <Button
              variant={quarantineAction === "reject" ? "destructive" : "default"}
              disabled={quarantineMutation.isPending}
              onClick={() => {
                if (!selectedArtifact || !quarantineAction) return;
                quarantineMutation.mutate({
                  artifactId: selectedArtifact.id,
                  action: quarantineAction,
                  reason: quarantineReason.trim(),
                  expectedDigest: ociExpectedDigest(selectedArtifact),
                });
              }}
            >
              {quarantineMutation.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : null}
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// -- detail row helper --

/**
 * Maven GAV coordinates plus a copy/paste pom.xml dependency snippet. Shown
 * in the artifact detail view for maven/gradle repositories so users can
 * identify the GAV and reuse it. (issue #442)
 *
 * The backend parses the coordinates (classifier included) once at upload
 * time and stores them in `artifact.metadata`; prefer that over re-parsing
 * the path client-side, falling back to `parseMavenGav` for backends that
 * predate the stored form (#482).
 */
function MavenGavSection({
  path,
  metadata,
}: {
  path: string;
  metadata?: Record<string, unknown>;
}) {
  const gav = mavenGavcFromMetadata(metadata) ?? parseMavenGav(path);
  if (!gav) return null;
  const snippet = buildPomDependencySnippet(gav);
  return (
    <div data-testid="maven-gav-section" className="space-y-3">
      <DetailRow label="Group ID" value={gav.groupId} copy mono />
      <DetailRow label="Artifact ID" value={gav.artifactId} copy mono />
      <DetailRow label="Version" value={gav.version} copy mono />
      {gav.classifier && (
        <DetailRow label="Classifier" value={gav.classifier} copy mono />
      )}
      {gav.extension && (
        <DetailRow label="Extension" value={gav.extension} copy mono />
      )}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <p className="text-xs font-medium text-muted-foreground">
            pom.xml dependency
          </p>
          <CopyButton value={snippet} />
        </div>
        <pre
          data-testid="maven-pom-snippet"
          className="overflow-auto rounded-md bg-muted p-3 text-xs"
        >
          {snippet}
        </pre>
      </div>
    </div>
  );
}

function DetailRow({
  label,
  value,
  copy,
  mono,
  title,
}: {
  label: string;
  value: string;
  copy?: boolean;
  mono?: boolean;
  /**
   * Override the hover-tooltip text. Defaults to `value` when omitted.
   * Useful for rows where the visible text is a derived/abbreviated form
   * (e.g. "in 4 hours") and the full ISO-8601 timestamp belongs in the
   * tooltip rather than the visible cell — see the cache_cached_at /
   * cache_expires_at rows added in #449.
   */
  title?: string;
}) {
  return (
    <div className="grid grid-cols-[100px_1fr] gap-2 items-start">
      <span className="text-muted-foreground text-xs font-medium pt-0.5">{label}</span>
      <div className="flex items-center gap-1 min-w-0">
        <span
          className={`break-all ${mono ? "font-mono text-xs" : ""}`}
          title={title ?? value}
        >
          {value}
        </span>
        {copy && <CopyButton value={value} />}
      </div>
    </div>
  );
}
