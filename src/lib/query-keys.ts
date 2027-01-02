import type { QueryClient } from "@tanstack/react-query";

/**
 * Central registry of TanStack Query keys used across the app.
 * Single source of truth for cache invalidation - used by mutations,
 * the SSE event stream hook, and the global MutationCache handler.
 */

// ---------------------------------------------------------------------------
// Query key constants
// ---------------------------------------------------------------------------

export const QUERY_KEYS = {
  ADMIN_STATS: ["admin-stats"],
  RECENT_REPOS: ["recent-repositories"],
  // Root of the single repository-list key family. All repository-list
  // queries use param-scoped keys `["repositories", params]` (see
  // repositoryListKey in src/hooks/use-repositories.ts), so prefix
  // invalidation on this key catches every variant (#669).
  REPOSITORIES: ["repositories"],
  QUALITY_HEALTH: ["quality-health-dashboard"],
  QUALITY_GATES: ["quality-gates"],
  ADMIN_USERS: ["admin-users"],
  ADMIN_GROUPS: ["admin-groups"],
  ADMIN_PERMISSIONS: ["admin-permissions"],
  SERVICE_ACCOUNTS: ["service-accounts"],
  WEBHOOKS: ["webhooks"],
  WEBHOOK_DELIVERIES: ["webhook-deliveries"],
  BACKUPS: ["backups"],
  // Single root key — TanStack invalidates by prefix, so any cache entry
  // whose key starts with ["security", ...] (dashboard, scores, scans,
  // findings, policies, scan-configs) gets invalidated. See #213.
  SECURITY: ["security"],
  PLUGINS: ["plugins"],
  CI_OIDC: ["ci-oidc"],
  CI_OIDC_MAPPINGS: ["ci-oidc-mappings"],
  RPM_REPODATA_CAPABILITIES: ["rpm-repodata-capabilities"],
  // The package pages and the Packages tab of a repository (#1480).
  PACKAGES: ["packages"],
  REPO_PACKAGES: ["repo-packages"],
  PACKAGE_DETAIL: ["package-detail"],
  PACKAGE_VERSIONS: ["package-versions"],
  // Root of every MCP registry view (`mcpKeys` in src/lib/mcp/query-keys.ts).
  MCP: ["mcp"],
} as const;

/**
 * Per-artifact package-analysis query (vendored components + install
 * scripts). Lives under the ["security", ...] prefix on purpose: the analysis
 * is refreshed by a scan, so the existing `scan.completed` SSE invalidation
 * of QUERY_KEYS.SECURITY reaches it without a new event mapping.
 */
export function packageAnalysisKey(artifactId: string) {
  return ["security", "package-analysis", artifactId] as const;
}

/** Rows per page of an artifact's scan list. */
export const ARTIFACT_SCANS_PER_PAGE = 20;

/**
 * One page of an artifact's scan list, newest first. Without `page` it is the
 * prefix of every page, for invalidation.
 */
export function artifactScansKey(artifactId: string, page?: number) {
  return ["security", "artifact-scans", artifactId, ...(page ? [page] : [])] as const;
}

/**
 * One artifact by id (`GET /api/v1/artifacts/{id}`), read by the artifact
 * detail dialog for the fields listings do not carry, such as `origin` (#914).
 */
export function artifactDetailKey(artifactId: string) {
  return ["artifact", artifactId] as const;
}

// ---------------------------------------------------------------------------
// Invalidation groups - which keys to invalidate per domain
// ---------------------------------------------------------------------------

export const INVALIDATION_GROUPS: Record<string, readonly (readonly string[])[]> = {
  dashboard: [QUERY_KEYS.ADMIN_STATS, QUERY_KEYS.RECENT_REPOS],
  repositories: [
    QUERY_KEYS.REPOSITORIES,
    QUERY_KEYS.RECENT_REPOS,
    QUERY_KEYS.QUALITY_HEALTH,
  ],
  // Artifact CRUD: repository counts plus the MCP views, since an MCP server
  // version is an artifact. Events carry no format, so this cannot be scoped
  // to MCP repositories; only mounted MCP queries refetch (#5253).
  artifacts: [
    QUERY_KEYS.REPOSITORIES,
    QUERY_KEYS.RECENT_REPOS,
    QUERY_KEYS.QUALITY_HEALTH,
    QUERY_KEYS.PACKAGES,
    QUERY_KEYS.REPO_PACKAGES,
    QUERY_KEYS.PACKAGE_DETAIL,
    QUERY_KEYS.PACKAGE_VERSIONS,
    QUERY_KEYS.MCP,
  ],
  users: [QUERY_KEYS.ADMIN_USERS, QUERY_KEYS.ADMIN_GROUPS],
  groups: [QUERY_KEYS.ADMIN_GROUPS, QUERY_KEYS.ADMIN_PERMISSIONS],
  serviceAccounts: [QUERY_KEYS.SERVICE_ACCOUNTS],
  permissions: [QUERY_KEYS.ADMIN_PERMISSIONS],
  qualityGates: [QUERY_KEYS.QUALITY_GATES, QUERY_KEYS.QUALITY_HEALTH],
  webhooks: [QUERY_KEYS.WEBHOOKS, QUERY_KEYS.WEBHOOK_DELIVERIES],
  backups: [QUERY_KEYS.BACKUPS],
  security: [QUERY_KEYS.SECURITY],
  plugins: [QUERY_KEYS.PLUGINS],
};

// ---------------------------------------------------------------------------
// SSE event type → invalidation group mapping
// ---------------------------------------------------------------------------

export const EVENT_TYPE_MAP: Record<string, string> = {
  "user.created": "users",
  "user.updated": "users",
  "user.deleted": "users",
  "group.created": "groups",
  "group.updated": "groups",
  "group.deleted": "groups",
  "group.member_added": "groups",
  "group.member_removed": "groups",
  "repository.created": "repositories",
  "repository.updated": "repositories",
  "repository.deleted": "repositories",
  "service_account.created": "serviceAccounts",
  "service_account.updated": "serviceAccounts",
  "service_account.deleted": "serviceAccounts",
  "permission.created": "permissions",
  "permission.updated": "permissions",
  "permission.deleted": "permissions",
  "quality_gate.created": "qualityGates",
  "quality_gate.updated": "qualityGates",
  "quality_gate.deleted": "qualityGates",
  // Webhooks — list view + per-delivery panel both stale on these (#213)
  "webhook.created": "webhooks",
  "webhook.updated": "webhooks",
  "webhook.deleted": "webhooks",
  "webhook.delivery": "webhooks",
  // Artifact CRUD bumps the artifact_count shown on repo cards/lists (#213)
  // and changes the MCP registry views (#5253): the artifacts group is the
  // repositories group plus ["mcp"].
  "artifact.uploaded": "artifacts",
  "artifact.deleted": "artifacts",
  // Scans + finding triage — security dashboard, scan list, per-scan
  // findings all live under the ["security", ...] prefix (#213)
  "scan.started": "security",
  "scan.completed": "security",
  "scan.failed": "security",
  "finding.acknowledged": "security",
  "finding.acknowledgment_revoked": "security",
  // Backups (#213)
  "backup.created": "backups",
  "backup.completed": "backups",
  "backup.failed": "backups",
  "backup.restored": "backups",
  // Plugins (#213)
  "plugin.installed": "plugins",
  "plugin.uninstalled": "plugins",
  "plugin.enabled": "plugins",
  "plugin.disabled": "plugins",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Get the query keys to invalidate for a given SSE event type. */
export function getKeysForEvent(
  eventType: string,
): readonly (readonly string[])[] {
  const group = EVENT_TYPE_MAP[eventType];
  if (!group) return [];
  return INVALIDATION_GROUPS[group] ?? [];
}

/** Invalidate all query keys in a named group. */
export function invalidateGroup(
  queryClient: QueryClient,
  groupName: string,
): void {
  const keys = INVALIDATION_GROUPS[groupName];
  if (!keys) return;
  for (const key of keys) {
    queryClient.invalidateQueries({ queryKey: [...key] });
  }
}
