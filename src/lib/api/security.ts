import '@/lib/sdk-client';
import {
  getDashboard as sdkGetDashboard,
  getAllScores as sdkGetAllScores,
  triggerScan as sdkTriggerScan,
  listScans as sdkListScans,
  getScan as sdkGetScan,
  listFindings as sdkListFindings,
  acknowledgeFinding as sdkAcknowledgeFinding,
  revokeAcknowledgment as sdkRevokeAcknowledgment,
  listPolicies as sdkListPolicies,
  createPolicy as sdkCreatePolicy,
  getPolicy as sdkGetPolicy,
  updatePolicy as sdkUpdatePolicy,
  deletePolicy as sdkDeletePolicy,
  getRepoSecurity as sdkGetRepoSecurity,
  updateRepoSecurity as sdkUpdateRepoSecurity,
  listRepoScans as sdkListRepoScans,
  listArtifactScans as sdkListArtifactScans,
} from '@artifact-keeper/sdk';
import type {
  DashboardResponse as SdkDashboardResponse,
  ScoreResponse as SdkScoreResponse,
  ScanResponse as SdkScanResponse,
  ScanListResponse as SdkScanListResponse,
  FindingResponse as SdkFindingResponse,
  FindingListResponse as SdkFindingListResponse,
  PolicyResponse as SdkPolicyResponse,
  ScanConfigResponse as SdkScanConfigResponse,
  RepoSecurityResponse as SdkRepoSecurityResponse,
  TriggerScanRequest as SdkTriggerScanRequest,
  TriggerScanResponse as SdkTriggerScanResponse,
  CreatePolicyRequest as SdkCreatePolicyRequest,
  UpdatePolicyRequest as SdkUpdatePolicyRequest,
  UpsertScanConfigRequest as SdkUpsertScanConfigRequest,
  AcknowledgeRequest as SdkAcknowledgeRequest,
} from '@artifact-keeper/sdk';
import type {
  DashboardSummary,
  RepoSecurityScore,
  ScanResult,
  ScanFinding,
  ScanPolicy,
  ScanConfig,
  RepoSecurityInfo,
  CreatePolicyRequest,
  UpdatePolicyRequest,
  TriggerScanRequest,
  TriggerScanResponse,
  UpsertScanConfigRequest,
  AcknowledgeOptions,
  RevokeAcknowledgmentOptions,
} from '@/types/security';
import { assertData } from '@/lib/api/fetch';
import { adaptPredicates } from '@/lib/policy-predicates';
import { unwrap } from '@/lib/sdk-utils';

export interface ScanListResponse {
  items: ScanResult[];
  total: number;
}

export interface FindingListResponse {
  items: ScanFinding[];
  total: number;
}

// The scan-type and finding filters below are not in the generated SDK yet
// (backend 1.10.0, artifact-keeper#3410). They still go through the SDK
// functions rather than `apiFetch`: the generated query serializer forwards
// every key of the `query` object it is handed, so the extra parameters reach
// the wire unchanged and the response shape is the one the SDK already models.
// Drop these declarations when the SDK is regenerated against 1.10.0.

export interface ListScansParams {
  repository_id?: string;
  artifact_id?: string;
  status?: string;
  /**
   * Restrict the listing to one scan engine, e.g. `grype` or `external`.
   * `total` comes back as the filtered count. An unknown value is a backend
   * 400 naming the accepted set, never an unfiltered listing.
   */
  scan_type?: string;
  page?: number;
  per_page?: number;
}

export interface ListFindingsParams {
  /**
   * Which artifact's copy of this scan to list (backend 1.12.0). A reused row
   * reports its source's id, so without this the rows are the source's.
   */
  artifact_id?: string;
  /**
   * One of `critical` / `high` / `medium` / `low` / `info`. Anything else is
   * a backend 400 naming the accepted set.
   */
  severity?: string;
  /** Exact match on a finding's `source` (the scanner that reported it). */
  source?: string;
  /** Exact match on a finding's `cve_id`. */
  cve_id?: string;
  page?: number;
  per_page?: number;
}

// Adapters: SDK uses `?: T | null` for fields the local types declare as
// `: T | null`. Coerce undefined → null for stable rendering (#206 / #359).

function adaptDashboard(sdk: SdkDashboardResponse): DashboardSummary {
  return {
    repos_with_scanning: sdk.repos_with_scanning,
    total_scans: sdk.total_scans,
    total_findings: sdk.total_findings,
    critical_findings: sdk.critical_findings,
    high_findings: sdk.high_findings,
    policy_violations_blocked: sdk.policy_violations_blocked,
    // Not in the generated SDK yet (backend 1.12.0). Stay undefined on an older
    // backend, so the page leaves the tile out rather than showing a false zero.
    proxy_blocked: (sdk as SdkDashboardResponse & { proxy_blocked?: number }).proxy_blocked,
    proxy_would_block: (sdk as SdkDashboardResponse & { proxy_would_block?: number })
      .proxy_would_block,
    repos_grade_a: sdk.repos_grade_a,
    repos_grade_f: sdk.repos_grade_f,
  };
}

function adaptScore(sdk: SdkScoreResponse): RepoSecurityScore {
  return {
    id: sdk.id,
    repository_id: sdk.repository_id,
    score: sdk.score,
    grade: sdk.grade ?? null,
    total_findings: sdk.critical_count + sdk.high_count + sdk.medium_count + sdk.low_count,
    critical_count: sdk.critical_count,
    high_count: sdk.high_count,
    medium_count: sdk.medium_count,
    low_count: sdk.low_count,
    acknowledged_count: sdk.acknowledged_count,
    last_scan_at: sdk.last_scan_at ?? null,
    calculated_at: sdk.calculated_at,
    // #4154 fields: not all in the generated SDK yet; read defensively.
    has_failed_scan: (sdk as { has_failed_scan?: boolean }).has_failed_scan ?? undefined,
    has_uncataloged_scan:
      (sdk as { has_uncataloged_scan?: boolean }).has_uncataloged_scan ?? undefined,
  };
}

function adaptScan(sdk: SdkScanResponse): ScanResult {
  return {
    id: sdk.id,
    artifact_id: sdk.artifact_id,
    artifact_name: sdk.artifact_name ?? null,
    artifact_version: sdk.artifact_version ?? null,
    repository_id: sdk.repository_id,
    scan_type: sdk.scan_type,
    status: sdk.status,
    findings_count: sdk.findings_count,
    critical_count: sdk.critical_count,
    high_count: sdk.high_count,
    medium_count: sdk.medium_count,
    low_count: sdk.low_count,
    info_count: sdk.info_count,
    scanner_version: sdk.scanner_version ?? null,
    error_message: sdk.error_message ?? null,
    started_at: sdk.started_at ?? null,
    completed_at: sdk.completed_at ?? null,
    created_at: sdk.created_at,
    scan_completeness:
      (sdk as { scan_completeness?: string | null }).scan_completeness ?? null,
    scan_completeness_reason:
      (sdk as { scan_completeness_reason?: string | null }).scan_completeness_reason ?? null,
    is_reused: sdk.is_reused,
    source_scan_id: sdk.source_scan_id ?? null,
    vuln_db_version:
      (sdk as { vuln_db_version?: string | null }).vuln_db_version ?? null,
    vuln_db_published_at:
      (sdk as { vuln_db_published_at?: string | null }).vuln_db_published_at ?? null,
  };
}

function adaptScanList(sdk: SdkScanListResponse): ScanListResponse {
  return { items: sdk.items.map(adaptScan), total: sdk.total };
}

function adaptFinding(sdk: SdkFindingResponse): ScanFinding {
  const decision = sdk as SdkFindingResponse & {
    acknowledgement_id?: string | null;
    acknowledgement_expires_at?: string | null;
    acknowledgements_left_effective?: number | null;
  };
  return {
    id: sdk.id,
    scan_result_id: sdk.scan_result_id,
    artifact_id: sdk.artifact_id,
    severity: sdk.severity,
    title: sdk.title,
    description: sdk.description ?? null,
    cve_id: sdk.cve_id ?? null,
    affected_component: sdk.affected_component ?? null,
    affected_version: sdk.affected_version ?? null,
    fixed_version: sdk.fixed_version ?? null,
    source: sdk.source ?? null,
    source_url: sdk.source_url ?? null,
    is_acknowledged: sdk.is_acknowledged,
    acknowledged_by: sdk.acknowledged_by ?? null,
    acknowledged_reason: sdk.acknowledged_reason ?? null,
    acknowledged_at: sdk.acknowledged_at ?? null,
    // Not in the generated SDK yet (backend 1.12.0, artifact-keeper#5224).
    acknowledgement_id: decision.acknowledgement_id ?? null,
    acknowledgement_expires_at: decision.acknowledgement_expires_at ?? null,
    acknowledgements_left_effective: decision.acknowledgements_left_effective ?? null,
    created_at: sdk.created_at,
  };
}

function adaptFindingList(sdk: SdkFindingListResponse): FindingListResponse {
  return { items: sdk.items.map(adaptFinding), total: sdk.total };
}

// SDK PolicyResponse declares optional fields the local ScanPolicy doesn't
// model (max_artifact_age_days, min_staging_hours, require_signature) —
// they're consumed elsewhere by the lifecycle module, not here. The local
// type intentionally omits them; the adapter intentionally drops them.
function adaptPolicy(sdk: SdkPolicyResponse): ScanPolicy {
  return {
    id: sdk.id,
    name: sdk.name,
    repository_id: sdk.repository_id ?? null,
    max_severity: sdk.max_severity,
    block_unscanned: sdk.block_unscanned,
    block_on_fail: sdk.block_on_fail,
    is_enabled: sdk.is_enabled,
    // `predicates` is not in the generated SDK yet (#4058); read at runtime.
    predicates: adaptPredicates(
      (sdk as SdkPolicyResponse & { predicates?: unknown }).predicates,
    ),
    created_at: sdk.created_at,
    updated_at: sdk.updated_at,
  };
}

function adaptScanConfig(sdk: SdkScanConfigResponse): ScanConfig {
  return {
    id: sdk.id,
    repository_id: sdk.repository_id,
    scan_enabled: sdk.scan_enabled,
    scan_on_upload: sdk.scan_on_upload,
    scan_on_proxy: sdk.scan_on_proxy,
    block_on_policy_violation: sdk.block_on_policy_violation,
    severity_threshold: sdk.severity_threshold,
    // Read-only, to explain the proxy scan gate (#1255).
    ...(typeof (sdk as { proxy_scan_action?: unknown }).proxy_scan_action === 'string'
      ? { proxy_scan_action: (sdk as { proxy_scan_action: string }).proxy_scan_action }
      : {}),
    // Not on the SDK 1.7.0 type; anything but a boolean means not reported.
    ...(typeof (sdk as { instance_locked?: unknown }).instance_locked === 'boolean'
      ? { instance_locked: (sdk as { instance_locked?: boolean }).instance_locked }
      : {}),
    created_at: sdk.created_at,
    updated_at: sdk.updated_at,
  };
}

function adaptRepoSecurity(sdk: SdkRepoSecurityResponse): RepoSecurityInfo {
  return {
    config: sdk.config ? adaptScanConfig(sdk.config) : null,
    score: sdk.score ? adaptScore(sdk.score) : null,
  };
}

function adaptTriggerScanResponse(sdk: SdkTriggerScanResponse): TriggerScanResponse {
  return {
    message: sdk.message,
    artifacts_queued: sdk.artifacts_queued,
  };
}

function adaptTriggerRequest(req: TriggerScanRequest): SdkTriggerScanRequest {
  return {
    artifact_id: req.artifact_id,
    repository_id: req.repository_id,
  };
}

function adaptCreatePolicyRequest(req: CreatePolicyRequest): SdkCreatePolicyRequest {
  return {
    name: req.name,
    repository_id: req.repository_id,
    max_severity: req.max_severity,
    block_unscanned: req.block_unscanned,
    block_on_fail: req.block_on_fail,
    // Not in the SDK request type yet (#4058): attached only when set.
    ...(req.predicates ? { predicates: req.predicates } : {}),
  } as SdkCreatePolicyRequest;
}

function adaptUpdatePolicyRequest(req: UpdatePolicyRequest): SdkUpdatePolicyRequest {
  return {
    name: req.name,
    max_severity: req.max_severity,
    block_unscanned: req.block_unscanned,
    block_on_fail: req.block_on_fail,
    is_enabled: req.is_enabled,
    // Sent only when the editor owns a document; omitted keeps the stored one.
    ...(req.predicates ? { predicates: req.predicates } : {}),
  } as SdkUpdatePolicyRequest;
}

function adaptUpsertConfigRequest(
  req: Partial<UpsertScanConfigRequest>,
): SdkUpsertScanConfigRequest {
  // Only the fields given go on the wire: the backend merges a patch over the
  // stored row, so an absent field keeps its stored value (#1229). That also
  // keeps `instance_locked`, which is not on the SDK 1.7.0 request type, off
  // the wire unless given.
  const body: Record<string, unknown> = {};
  for (const key of [
    'scan_enabled',
    'scan_on_upload',
    'scan_on_proxy',
    'block_on_policy_violation',
    'severity_threshold',
    'instance_locked',
  ] as const) {
    if (req[key] !== undefined) body[key] = req[key];
  }
  return body as SdkUpsertScanConfigRequest;
}

export const securityApi = {
  // Dashboard
  getDashboard: async (): Promise<DashboardSummary> => {
    const data = await unwrap(sdkGetDashboard());
    return adaptDashboard(assertData(data, 'securityApi.getDashboard'));
  },

  // Scores
  getAllScores: async (): Promise<RepoSecurityScore[]> => {
    const data = await unwrap(sdkGetAllScores());
    return assertData(data, 'securityApi.getAllScores').map(adaptScore);
  },

  // Scan operations
  triggerScan: async (
    req: TriggerScanRequest,
  ): Promise<TriggerScanResponse> => {
    const data = await unwrap(sdkTriggerScan({
      body: adaptTriggerRequest(req),
    }));
    return adaptTriggerScanResponse(
      assertData(data, 'securityApi.triggerScan'),
    );
  },

  listScans: async (params?: ListScansParams): Promise<ScanListResponse> => {
    const data = await unwrap(sdkListScans({ query: params }));
    return adaptScanList(assertData(data, 'securityApi.listScans'));
  },

  getScan: async (id: string): Promise<ScanResult> => {
    const data = await unwrap(sdkGetScan({ path: { id } }));
    return adaptScan(assertData(data, 'securityApi.getScan'));
  },

  listFindings: async (
    scanId: string,
    params?: ListFindingsParams,
  ): Promise<FindingListResponse> => {
    const data = await unwrap(sdkListFindings({
      path: { id: scanId },
      query: params,
    }));
    return adaptFindingList(assertData(data, 'securityApi.listFindings'));
  },

  // Finding acknowledgment
  //
  // `repository_id`, `expires_at`, `scope` and the revoke's `?repository_id=` are
  // not in the generated SDK yet (backend 1.12.0, artifact-keeper#5224). They
  // still go through the SDK functions: the client serializes the whole body and
  // forwards every key of `query`, so they reach the wire unchanged. Drop the
  // casts when the SDK is regenerated against 1.12.0.
  acknowledgeFinding: async (
    findingId: string,
    reason: string,
    options: AcknowledgeOptions = {},
  ): Promise<ScanFinding> => {
    const body: SdkAcknowledgeRequest & AcknowledgeOptions = { reason, ...options };
    const data = await unwrap(sdkAcknowledgeFinding({
      path: { id: findingId },
      body,
    }));
    return adaptFinding(assertData(data, 'securityApi.acknowledgeFinding'));
  },

  revokeAcknowledgment: async (
    findingId: string,
    options: RevokeAcknowledgmentOptions = {},
  ): Promise<ScanFinding> => {
    const data = await unwrap(sdkRevokeAcknowledgment({
      path: { id: findingId },
      ...(options.repository_id
        ? { query: { repository_id: options.repository_id } as never }
        : {}),
    }));
    return adaptFinding(
      assertData(data, 'securityApi.revokeAcknowledgment'),
    );
  },

  // Policy CRUD
  listPolicies: async (): Promise<ScanPolicy[]> => {
    const data = await unwrap(sdkListPolicies());
    return assertData(data, 'securityApi.listPolicies').map(adaptPolicy);
  },

  createPolicy: async (req: CreatePolicyRequest): Promise<ScanPolicy> => {
    const data = await unwrap(sdkCreatePolicy({
      body: adaptCreatePolicyRequest(req),
    }));
    return adaptPolicy(assertData(data, 'securityApi.createPolicy'));
  },

  getPolicy: async (id: string): Promise<ScanPolicy> => {
    const data = await unwrap(sdkGetPolicy({ path: { id } }));
    return adaptPolicy(assertData(data, 'securityApi.getPolicy'));
  },

  updatePolicy: async (
    id: string,
    req: UpdatePolicyRequest,
  ): Promise<ScanPolicy> => {
    const data = await unwrap(sdkUpdatePolicy({
      path: { id },
      body: adaptUpdatePolicyRequest(req),
    }));
    return adaptPolicy(assertData(data, 'securityApi.updatePolicy'));
  },

  deletePolicy: async (id: string): Promise<void> => {
    await unwrap(sdkDeletePolicy({ path: { id } }));
  },

  // Repo-scoped security
  getRepoSecurity: async (repoKey: string): Promise<RepoSecurityInfo> => {
    const data = await unwrap(sdkGetRepoSecurity({
      path: { key: repoKey },
    }));
    return adaptRepoSecurity(
      assertData(data, 'securityApi.getRepoSecurity'),
    );
  },

  updateRepoSecurity: async (
    repoKey: string,
    req: Partial<UpsertScanConfigRequest>,
  ): Promise<ScanConfig> => {
    const data = await unwrap(sdkUpdateRepoSecurity({
      path: { key: repoKey },
      body: adaptUpsertConfigRequest(req),
    }));
    return adaptScanConfig(
      assertData(data, 'securityApi.updateRepoSecurity'),
    );
  },

  listRepoScans: async (
    repoKey: string,
    params?: ListScansParams,
  ): Promise<ScanListResponse> => {
    const data = await unwrap(sdkListRepoScans({
      path: { key: repoKey },
      query: params,
    }));
    return adaptScanList(assertData(data, 'securityApi.listRepoScans'));
  },

  listArtifactScans: async (
    artifactId: string,
    params?: ListScansParams,
  ): Promise<ScanListResponse> => {
    const data = await unwrap(sdkListArtifactScans({
      path: { artifact_id: artifactId },
      query: params,
    }));
    return adaptScanList(
      assertData(data, 'securityApi.listArtifactScans'),
    );
  },
};

