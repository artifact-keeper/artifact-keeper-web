import type { PolicyPredicates } from '@/lib/policy-predicates';
export interface DashboardSummary {
  repos_with_scanning: number;
  total_scans: number;
  total_findings: number;
  critical_findings: number;
  high_findings: number;
  policy_violations_blocked: number;
  /**
   * Distinct proxied digests a repository's scan gate refuses now. Part of
   * `policy_violations_blocked`. Absent on older backends.
   */
  proxy_blocked?: number;
  /**
   * Distinct proxied digests with a stored verdict the gate would refuse if the
   * repository enforced (artifact-keeper#5232). Includes `proxy_blocked`, and is
   * not part of `policy_violations_blocked`. Absent on older backends.
   */
  proxy_would_block?: number;
  repos_grade_a: number;
  repos_grade_f: number;
}

export interface RepoSecurityScore {
  id: string;
  repository_id: string;
  score: number;
  /** `null` when nothing in the repository was assessed (backend 1.12, artifact-keeper#4336) */
  grade: string | null;
  total_findings: number;
  critical_count: number;
  high_count: number;
  medium_count: number;
  low_count: number;
  acknowledged_count: number;
  last_scan_at: string | null;
  calculated_at: string;
  /** The latest applicable scan errored; the grade is floored to F (#2167). */
  has_failed_scan?: boolean;
  /**
   * Some artifact's latest completed scan cataloged nothing although its
   * format expects a catalog (backend artifact-keeper#4154): its zero
   * findings are "not assessed", not "clean". Absent on older backends.
   */
  has_uncataloged_scan?: boolean;
}

export interface ScanResult {
  id: string;
  artifact_id: string;
  artifact_name: string | null;
  artifact_version: string | null;
  repository_id: string;
  scan_type: string;
  status: string;
  findings_count: number;
  critical_count: number;
  high_count: number;
  medium_count: number;
  low_count: number;
  info_count: number;
  scanner_version: string | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  /**
   * `complete`, `partial` or `not_cataloged` (backend artifact-keeper#4154).
   * Absent on older backends.
   */
  scan_completeness?: string | null;
  /** Why the scan is not complete, when known. */
  scan_completeness_reason?: string | null;
  /**
   * The row reuses another scan's results. Its `id` is then the SOURCE's id
   * (backend #1373), while `artifact_id` and `repository_id` are the copy's.
   */
  is_reused?: boolean;
  source_scan_id?: string | null;
  /**
   * The vulnerability database the scan ran against (backend #3014), e.g.
   * `trivy-db-v2`, or `live:osv` for a live advisory feed. Absent on older
   * backends.
   */
  vuln_db_version?: string | null;
  /** When that database was built; for a live feed, the query time. */
  vuln_db_published_at?: string | null;
}

export interface ScanFinding {
  id: string;
  scan_result_id: string;
  artifact_id: string;
  severity: string;
  title: string;
  description: string | null;
  cve_id: string | null;
  affected_component: string | null;
  affected_version: string | null;
  fixed_version: string | null;
  source: string | null;
  source_url: string | null;
  is_acknowledged: boolean;
  acknowledged_by: string | null;
  acknowledged_reason: string | null;
  acknowledged_at: string | null;
  /** The decision covering this finding (artifact-keeper#5224). */
  acknowledgement_id?: string | null;
  /** When that decision lapses; null means until revoked. */
  acknowledgement_expires_at?: string | null;
  /**
   * Only on the answer to a revoke: copies of the decision that stay in force,
   * in repositories this credential has no authority over.
   */
  acknowledgements_left_effective?: number | null;
  created_at: string;
}

/** `all_repositories` needs an unrestricted credential and no repository-only grants. */
export type AcknowledgementScope = "repository" | "all_repositories";

export interface AcknowledgeOptions {
  /** The repository the decision applies in. It must hold these bytes. */
  repository_id?: string;
  /** RFC 3339 instant, in the future. Omitted: until revoked. */
  expires_at?: string;
  /** Omitted: `repository`. */
  scope?: AcknowledgementScope;
}

export interface RevokeAcknowledgmentOptions {
  /** The repository whose decision is meant. */
  repository_id?: string;
}

/** One acknowledgement decision (`AcknowledgementResponse`, artifact-keeper#5224). */
export interface AcknowledgementDecision {
  id: string;
  lineage_id: string;
  /** Null: every repository holding these bytes. */
  repository_id: string | null;
  checksum_sha256: string;
  finding_class: string;
  /** The CVE id, or the finding title when the scanner reported none. */
  advisory: string;
  /** Empty when the finding named no component. */
  component: string;
  /** Empty when the finding named no version. */
  component_version: string;
  /** The highest severity accepted. A finding graded above it stays open. */
  max_severity: string;
  reason: string | null;
  acknowledged_by: string | null;
  acknowledged_at: string;
  expires_at: string | null;
  /** `api`, `promotion` or `migration`. */
  created_via: string;
  carried_by: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  /** `revoked`, or `superseded` when a newer decision replaced it. */
  revoked_reason: string | null;
  /** `active`, `expired` or `revoked`. */
  state: string;
}

export interface AcknowledgementListResponse {
  items: AcknowledgementDecision[];
  total: number;
}

export interface ListAcknowledgementsParams {
  repository_id?: string;
  checksum_sha256?: string;
  advisory?: string;
  /** Include expired and revoked decisions. */
  include_inactive?: boolean;
  page?: number;
  per_page?: number;
}

export interface RevokeDecisionResponse {
  revoked: number;
  left_effective: number;
}

export interface ScanPolicy {
  id: string;
  name: string;
  repository_id: string | null;
  max_severity: string;
  block_unscanned: boolean;
  block_on_fail: boolean;
  is_enabled: boolean;
  /**
   * Conda and origin predicates (backend #4058/#4050). Undefined when the
   * backend predates them; the editor then never sends a document.
   */
  predicates?: PolicyPredicates;
  created_at: string;
  updated_at: string;
}

export interface ScanConfig {
  id: string;
  repository_id: string;
  scan_enabled: boolean;
  scan_on_upload: boolean;
  scan_on_proxy: boolean;
  block_on_policy_violation: boolean;
  severity_threshold: string;
  /**
   * `fail_open` | `fail_closed` | `record_only`, read-only here: the Security
   * tab uses it to explain the gate (#1255). `undefined` when not reported.
   */
  proxy_scan_action?: string;
  /**
   * The instance-admin lock on the proxy scan policy (artifact-keeper#4363).
   * `undefined` when the backend does not report it.
   */
  instance_locked?: boolean;
  created_at: string;
  updated_at: string;
}

export interface RepoSecurityInfo {
  config: ScanConfig | null;
  score: RepoSecurityScore | null;
}

export interface CreatePolicyRequest {
  name: string;
  repository_id?: string | null;
  max_severity: string;
  block_unscanned: boolean;
  block_on_fail: boolean;
  /** Omitted: no predicates. */
  predicates?: PolicyPredicates;
}

export interface UpdatePolicyRequest {
  name: string;
  max_severity: string;
  block_unscanned: boolean;
  block_on_fail: boolean;
  is_enabled: boolean;
  /** Omitted: the stored document is left untouched; sent: replaces it. */
  predicates?: PolicyPredicates;
}

export interface TriggerScanRequest {
  artifact_id?: string;
  repository_id?: string;
}

export interface TriggerScanResponse {
  message: string;
  artifacts_queued: number;
}

export interface UpsertScanConfigRequest {
  scan_enabled: boolean;
  scan_on_upload: boolean;
  scan_on_proxy: boolean;
  block_on_policy_violation: boolean;
  severity_threshold: string;
  /**
   * Instance administrators only: omitting it from an instance administrator's
   * PUT LOCKS the proxy scan policy, and a repository administrator sending it
   * gets 403 (#1185). Sent only when given.
   */
  instance_locked?: boolean;
}

export type SeverityLevel = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type GradeLevel = 'A' | 'B' | 'C' | 'D' | 'F';
