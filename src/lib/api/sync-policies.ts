import '@/lib/sdk-client';
import {
  listSyncPolicies,
  getSyncPolicy,
  createSyncPolicy,
  updateSyncPolicy,
  deleteSyncPolicy,
  togglePolicy,
} from '@artifact-keeper/sdk';
import type { SyncPolicyResponse } from '@artifact-keeper/sdk';
import { assertData } from '@/lib/api/fetch';
import { unwrap } from '@/lib/sdk-utils';

/**
 * A replication sync policy: declarative rule deciding which artifacts get
 * replicated to which peers, in what mode, at what priority.
 */
export interface SyncPolicy {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  /** Convenience glob (mirrors `artifact_filter.include_paths`), e.g. `*.tar.gz`. */
  filter: string;
  /** The stored filter as a whole; the form can only edit one include path. */
  artifact_filter: Record<string, unknown>;
  repo_selector: Record<string, unknown>;
  peer_selector: Record<string, unknown>;
  replication_mode: string;
  priority: number;
  precedence: number;
  created_at: string;
  updated_at: string;
}

export interface CreateSyncPolicyRequest {
  name: string;
  description?: string;
  filter?: string;
  replication_mode?: string;
  /** Lowest wins. The server stores `priority` but never reads it (#1428). */
  precedence?: number;
  enabled?: boolean;
}

/**
 * Update payload. Note the SDK's `UpdateSyncPolicyPayload` has **no `filter`
 * convenience field** (unlike create) — the glob only exists as the
 * `artifact_filter.include_paths` shorthand, which the backend mirrors back to
 * `filter` on read. So callers updating the filter must set `artifact_filter`,
 * not `filter`; this type omits `filter` to make that impossible to get wrong.
 */
export interface UpdateSyncPolicyRequest {
  name?: string;
  description?: string;
  enabled?: boolean;
  replication_mode?: string;
  /** Lowest wins. The server stores `priority` but never reads it (#1428). */
  precedence?: number;
  artifact_filter?: Record<string, unknown>;
}

/**
 * Put the single-glob shorthand into a stored `artifact_filter`. An update
 * replaces the whole filter, so its other conditions have to be sent back
 * (#1427).
 */
export function filterToArtifactFilter(
  glob: string,
  stored: Record<string, unknown>,
): Record<string, unknown> {
  const trimmed = glob.trim();
  return { ...stored, include_paths: trimmed ? [trimmed] : [] };
}

/** The include paths of a stored filter. The form can show only one of them. */
export function includePaths(policy: SyncPolicy): unknown[] {
  const paths = policy.artifact_filter.include_paths;
  return Array.isArray(paths) ? paths : [];
}

function isEmptySelector(selector: Record<string, unknown>): boolean {
  return Object.values(selector).every(
    (v) => !v || (typeof v === "object" && Object.keys(v).length === 0),
  );
}

/**
 * What a policy does not select. An empty selector matches nothing on the
 * server, not everything, so such a policy never replicates (#1426).
 */
export function missingTargets(policy: SyncPolicy): string[] {
  return [
    ...(isEmptySelector(policy.repo_selector) ? ["repositories"] : []),
    ...(isEmptySelector(policy.peer_selector) ? ["peers"] : []),
  ];
}

function adapt(sdk: SyncPolicyResponse): SyncPolicy {
  return {
    id: sdk.id,
    name: sdk.name,
    description: sdk.description ?? "",
    enabled: sdk.enabled,
    filter: sdk.filter ?? "",
    artifact_filter: sdk.artifact_filter ?? {},
    repo_selector: sdk.repo_selector ?? {},
    peer_selector: sdk.peer_selector ?? {},
    replication_mode: sdk.replication_mode,
    priority: sdk.priority,
    precedence: sdk.precedence,
    created_at: sdk.created_at,
    updated_at: sdk.updated_at,
  };
}

export const syncPoliciesApi = {
  list: async (): Promise<SyncPolicy[]> => {
    const data = await unwrap(listSyncPolicies());
    return assertData(data, 'syncPoliciesApi.list').items.map(adapt);
  },

  get: async (id: string): Promise<SyncPolicy> => {
    const data = await unwrap(getSyncPolicy({ path: { id } }));
    return adapt(assertData(data, 'syncPoliciesApi.get'));
  },

  create: async (req: CreateSyncPolicyRequest): Promise<SyncPolicy> => {
    const data = await unwrap(createSyncPolicy({ body: req }));
    return adapt(assertData(data, 'syncPoliciesApi.create'));
  },

  update: async (id: string, req: UpdateSyncPolicyRequest): Promise<SyncPolicy> => {
    const data = await unwrap(updateSyncPolicy({ path: { id }, body: req }));
    return adapt(assertData(data, 'syncPoliciesApi.update'));
  },

  remove: async (id: string): Promise<void> => {
    await unwrap(deleteSyncPolicy({ path: { id } }));
  },

  /** Set a policy's enabled state; returns the updated policy. */
  toggle: async (id: string, enabled: boolean): Promise<SyncPolicy> => {
    const data = await unwrap(togglePolicy({ path: { id }, body: { enabled } }));
    return adapt(assertData(data, 'syncPoliciesApi.toggle'));
  },
};

