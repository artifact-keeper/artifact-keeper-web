import '@/lib/sdk-client';
import { client } from '@artifact-keeper/sdk/client';
import {
  listLifecyclePolicies as sdkListLifecyclePolicies,
  getLifecyclePolicy as sdkGetLifecyclePolicy,
  createLifecyclePolicy as sdkCreateLifecyclePolicy,
  updateLifecyclePolicy as sdkUpdateLifecyclePolicy,
  deleteLifecyclePolicy as sdkDeleteLifecyclePolicy,
  executePolicy as sdkExecutePolicy,
  previewPolicy as sdkPreviewPolicy,
  executeAllPolicies as sdkExecuteAllPolicies,
} from '@artifact-keeper/sdk';
import type {
  LifecyclePolicy as SdkLifecyclePolicy,
  PolicyExecutionResult as SdkPolicyExecutionResult,
  CreateLifecyclePolicyRequest as SdkCreateLifecyclePolicyRequest,
  UpdateLifecyclePolicyRequest as SdkUpdateLifecyclePolicyRequest,
} from '@artifact-keeper/sdk';
import type {
  LifecyclePolicy,
  CreateLifecyclePolicyRequest,
  UpdateLifecyclePolicyRequest,
  PolicyExclusions,
  PolicyExecutionResult,
  ProxyCacheResult,
  ListPoliciesQuery,
} from '@/types/lifecycle';
import { assertData } from '@/lib/api/fetch';
import { toUserMessage } from '@/lib/error-utils';
import { unwrap } from '@/lib/sdk-utils';

const LIFECYCLE_URL = '/api/v1/admin/lifecycle';

// The SDK requires the scope fields; a backend before 1.11.0 does not send them.
type WireLifecyclePolicy = Omit<SdkLifecyclePolicy, 'applies_to_all' | 'repository_ids'> & {
  applies_to_all?: unknown;
  repository_ids?: unknown;
};

function adaptScope(sdk: WireLifecyclePolicy): Pick<
  LifecyclePolicy, 'applies_to_all' | 'repository_ids' | 'scope_source'
> {
  // Only old responses with BOTH fields absent may use the legacy projection.
  // A partial/malformed explicit scope must never be displayed as global.
  if (!('applies_to_all' in sdk) && !('repository_ids' in sdk)) {
    return {
      applies_to_all: sdk.repository_id == null,
      repository_ids: sdk.repository_id ? [sdk.repository_id] : [],
      scope_source: 'legacy',
    };
  }
  if (
    !('applies_to_all' in sdk) || typeof sdk.applies_to_all !== 'boolean' ||
    !('repository_ids' in sdk) || !Array.isArray(sdk.repository_ids) ||
    !sdk.repository_ids.every((id: unknown) => typeof id === 'string') ||
    (sdk.applies_to_all && sdk.repository_ids.length > 0)
  ) {
    throw new Error('Invalid lifecycle policy repository scope');
  }
  return {
    applies_to_all: sdk.applies_to_all,
    repository_ids: sdk.repository_ids,
    scope_source: 'explicit',
  };
}

function assignmentSupportUnverified(status: number | string): Error {
  return new Error(
    `Cannot verify cleanup policy assignment support (HTTP ${status}). Upgrade the backend before creating or assigning policies.`,
  );
}

// Use the configured SDK transport for not-yet-generated endpoints so cookie
// auth, CSRF, token refresh and remote-instance routing remain unchanged.
// not in the generated SDK yet (backend 1.11.0, artifact-keeper#3943)
async function requireAssignmentSupport(): Promise<true> {
  const result = await client.get<{ 200: unknown }>({
    url: `${LIFECYCLE_URL}/capabilities`,
  });
  // Status first: the SDK client fills `error` on every non-2xx response
  // (`{}` or the text body), so an older backend's 400/404 would otherwise
  // surface as raw text such as "Invalid URL: UUID parsing failed".
  if (result.response && !result.response.ok) {
    const status = result.response.status;
    // 401/403 is a session or permission problem, not an old backend.
    if (status === 401 || status === 403) {
      throw new Error(`Not permitted to check cleanup policy assignment support (HTTP ${status}). Sign in again as an administrator.`);
    }
    throw assignmentSupportUnverified(status);
  }
  if (result.error) throw result.error;
  if (!result.response) throw assignmentSupportUnverified('unknown');
  const data = result.data;
  if (
    data === null || typeof data !== 'object' ||
    !('explicit_repository_assignment' in data) ||
    data.explicit_repository_assignment !== true
  ) {
    throw new Error('This backend does not confirm explicit cleanup policy assignment support. Upgrade the backend before creating or assigning policies.');
  }
  return true;
}

// not in the generated SDK yet (backend 1.11.0, artifact-keeper#3943)
async function changeAssignment(
  id: string, repositoryId: string, method: 'PUT' | 'DELETE'
): Promise<LifecyclePolicy> {
  // Recheck at write time, not just from a possibly stale UI capability cache.
  await requireAssignmentSupport();
  const result = await client.request<{ 200: SdkLifecyclePolicy }>({
    url: `${LIFECYCLE_URL}/${encodeURIComponent(id)}/repositories/${encodeURIComponent(repositoryId)}`,
    method,
  });
  if (result.error) throw result.error;
  if (!result.response?.ok) {
    throw new Error(`Cleanup policy assignment failed (HTTP ${result.response?.status ?? 'unknown'})`);
  }
  const policy = adaptLifecyclePolicy(assertData(result.data, 'lifecycleApi.assignment'));
  if (policy.scope_source !== 'explicit') {
    throw new Error('The backend returned a legacy policy after an assignment change. Refresh and verify the policy scope.');
  }
  return policy;
}

// SDK ⇄ local shape adapters. The SDK types declare optional+nullable
// (`?: string | null`) for fields the local types declare as
// required-but-nullable (`: string | null`); these adapters normalize
// undefined → null so callers see a stable shape (#206 / #359).

function adaptLifecyclePolicy(sdk: SdkLifecyclePolicy): LifecyclePolicy {
  return {
    id: sdk.id,
    repository_id: sdk.repository_id ?? null,
    ...adaptScope(sdk),
    name: sdk.name,
    description: sdk.description ?? null,
    enabled: sdk.enabled,
    policy_type: sdk.policy_type,
    config: sdk.config,
    priority: sdk.priority,
    cron_schedule: sdk.cron_schedule ?? null,
    last_run_at: sdk.last_run_at ?? null,
    last_run_items_removed: sdk.last_run_items_removed ?? null,
    created_at: sdk.created_at,
    updated_at: sdk.updated_at,
  };
}

/**
 * Read `bytes_matched` off an execution result.
 *
 * The field is not in the generated SDK yet (backend 1.10.0,
 * artifact-keeper#2024), so it is read through a narrowed cast rather than a
 * double-cast of the whole response — the rest of the shape stays typed. A
 * backend that predates the field yields `null`, not `0`: a dry run against
 * an older server genuinely does not know how much it would reclaim, and
 * rendering that as "0 B" would read as "nothing to clean up".
 */
function readBytesMatched(sdk: SdkPolicyExecutionResult): number | null {
  const { bytes_matched: raw } = sdk as SdkPolicyExecutionResult & {
    bytes_matched?: unknown;
  };
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

function adaptPolicyExecutionResult(
  sdk: SdkPolicyExecutionResult
): PolicyExecutionResult {
  return {
    policy_id: sdk.policy_id,
    policy_name: sdk.policy_name,
    dry_run: sdk.dry_run,
    artifacts_matched: sdk.artifacts_matched,
    artifacts_removed: sdk.artifacts_removed,
    bytes_matched: readBytesMatched(sdk),
    bytes_freed: sdk.bytes_freed,
    errors: sdk.errors,
    // Not in the generated SDK yet (artifact-keeper#3734).
    proxy_cache: (sdk as { proxy_cache?: ProxyCacheResult }).proxy_cache,
  };
}

// SDK 1.5.0 (#359) split the lifecycle request schemas out from the *security
// policies* schemas (block_on_fail, max_severity, …): `createLifecyclePolicy` /
// `updateLifecyclePolicy` now correctly declare their bodies as
// `CreateLifecyclePolicyRequest` / `UpdateLifecyclePolicyRequest`, so the old
// double-cast-through-`unknown` workaround is gone. Fields are still forwarded
// explicitly (typed as the local request shape) so adding a local field forces
// an adapter update rather than silently drifting. Scope fields extend SDK 1.7
// until it is generated from the explicit-assignment OpenAPI schema.
function adaptCreateRequest(
  req: CreateLifecyclePolicyRequest,
): SdkCreateLifecyclePolicyRequest & Pick<CreateLifecyclePolicyRequest, 'applies_to_all' | 'repository_ids'> {
  return {
    name: req.name,
    policy_type: req.policy_type,
    config: req.config,
    applies_to_all: req.applies_to_all,
    repository_ids: req.repository_ids,
    description: req.description,
    priority: req.priority,
    cron_schedule: req.cron_schedule,
  };
}
function adaptUpdateRequest(
  req: UpdateLifecyclePolicyRequest,
): SdkUpdateLifecyclePolicyRequest & Pick<UpdateLifecyclePolicyRequest, 'applies_to_all' | 'repository_ids'> {
  return {
    name: req.name,
    description: req.description,
    enabled: req.enabled,
    config: req.config,
    priority: req.priority,
    cron_schedule: req.cron_schedule,
    applies_to_all: req.applies_to_all,
    repository_ids: req.repository_ids,
  };
}

/**
 * Top-level `config` key carrying a policy's exclusion ("keep") list
 * (backend 1.10.0, artifact-keeper#2024). Accepted by every policy type.
 */
const EXCLUDE_CONFIG_KEY = 'exclude';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Merge exclusion lists into a policy `config` for the wire.
 *
 * Empty lists are omitted, and when both are empty the config is returned
 * untouched — so a policy with no exclusions posts exactly the config it
 * posted before this feature (the backend treats an absent block and empty
 * arrays identically), and an `exclude` block typed by hand into the raw
 * config survives. When the editor does hold entries it is authoritative for
 * the two lists it covers: they replace `versions` and `version_patterns` in
 * any `exclude` already in the config. Every other key of that block, such as
 * `labels` (artifact-keeper#7223), is kept, or saving a version would drop the
 * labels and the next run would delete what they protect. A non-object config
 * is passed through for the backend to refuse with its own message.
 */
export function withExclusions(
  config: Record<string, unknown>,
  exclusions: PolicyExclusions
): Record<string, unknown> {
  if (exclusions.versions.length === 0 && exclusions.version_patterns.length === 0) {
    return config;
  }
  if (!isPlainObject(config)) return config;
  const existing = config[EXCLUDE_CONFIG_KEY];
  const exclude: Record<string, unknown> = isPlainObject(existing) ? { ...existing } : {};
  delete exclude.versions;
  delete exclude.version_patterns;
  if (exclusions.versions.length > 0) exclude.versions = exclusions.versions;
  if (exclusions.version_patterns.length > 0) {
    exclude.version_patterns = exclusions.version_patterns;
  }
  return { ...config, [EXCLUDE_CONFIG_KEY]: exclude };
}

/** Which control a rejected `config` key belongs to. */
export type LifecycleConfigErrorField =
  | 'config'
  | 'exclude_versions'
  | 'exclude_version_patterns';

export interface LifecycleConfigError {
  /** The key the backend named, e.g. `excludes` or `exclude.version_patterns`. */
  key: string;
  /** The form control the message should be rendered under. */
  field: LifecycleConfigErrorField;
  /** The backend's own message text. */
  message: string;
}

// `unknown config key '<k>' for policy_type '<t>'` (a bad top-level key) and
// `unknown key 'exclude.<k>'` (a bad key inside the exclude block) — the two
// shapes `validate_policy_config` / `parse_exclusions` reject with.
const UNKNOWN_KEY_PATTERNS = [
  /unknown config key '([^']+)'/i,
  /unknown key '([^']+)'/i,
];

// Errors that name an exclusion list without quoting it: a bad element type,
// an empty entry, or a regex the backend's engine rejected.
const EXCLUDE_FIELD_KEYS: ReadonlyArray<[string, LifecycleConfigErrorField]> = [
  ['exclude.version_patterns', 'exclude_version_patterns'],
  ['exclude.versions', 'exclude_versions'],
];

/**
 * Turn a rejected create/update into a field-level error.
 *
 * Backend 1.10.0 stopped ignoring unrecognised `config` keys and now refuses
 * the write naming the offending key (artifact-keeper#2024) — a misspelt
 * `excludes` used to validate cleanly and then delete the releases it was
 * written to protect. Matching on the named key lets the form point at the
 * control that produced it instead of only toasting the sentence.
 *
 * Returns `null` for anything else, so callers keep their generic handling.
 */
export function parseLifecycleConfigError(error: unknown): LifecycleConfigError | null {
  const message = toUserMessage(error, '');
  if (!message) return null;

  for (const pattern of UNKNOWN_KEY_PATTERNS) {
    const key = pattern.exec(message)?.[1];
    if (key) {
      const match = EXCLUDE_FIELD_KEYS.find(([name]) => name === key);
      return { key, field: match ? match[1] : 'config', message };
    }
  }

  for (const [key, field] of EXCLUDE_FIELD_KEYS) {
    if (message.includes(key)) return { key, field, message };
  }

  return null;
}

export const lifecycleApi = {
  assignmentSupport: requireAssignmentSupport,
  attach: (id: string, repositoryId: string) => changeAssignment(id, repositoryId, 'PUT'),
  detach: (id: string, repositoryId: string) => changeAssignment(id, repositoryId, 'DELETE'),

  list: async (params?: ListPoliciesQuery): Promise<LifecyclePolicy[]> => {
    const data = await unwrap(sdkListLifecyclePolicies({ query: params }));
    return assertData(data, 'lifecycleApi.list').map(adaptLifecyclePolicy);
  },

  get: async (id: string): Promise<LifecyclePolicy> => {
    const data = await unwrap(sdkGetLifecyclePolicy({ path: { id } }));
    return adaptLifecyclePolicy(assertData(data, 'lifecycleApi.get'));
  },

  create: async (req: CreateLifecyclePolicyRequest): Promise<LifecyclePolicy> => {
    await requireAssignmentSupport();
    const data = await unwrap(sdkCreateLifecyclePolicy({
      body: adaptCreateRequest(req),
    }));
    const policy = adaptLifecyclePolicy(assertData(data, 'lifecycleApi.create'));
    if (policy.scope_source !== 'explicit') {
      throw new Error('The backend returned a legacy policy after creation. Verify its scope in Lifecycle administration before continuing.');
    }
    return policy;
  },

  update: async (
    id: string,
    req: UpdateLifecyclePolicyRequest
  ): Promise<LifecyclePolicy> => {
    const changesScope = req.applies_to_all !== undefined || req.repository_ids !== undefined;
    if (changesScope) {
      await requireAssignmentSupport();
    }
    const data = await unwrap(sdkUpdateLifecyclePolicy({
      path: { id },
      body: adaptUpdateRequest(req),
    }));
    const policy = adaptLifecyclePolicy(assertData(data, 'lifecycleApi.update'));
    if (changesScope && policy.scope_source !== 'explicit') {
      throw new Error('The backend returned a legacy policy after a scope change. Refresh and verify the policy scope.');
    }
    return policy;
  },

  delete: async (id: string): Promise<void> => {
    await unwrap(sdkDeleteLifecyclePolicy({ path: { id } }));
  },

  execute: async (id: string): Promise<PolicyExecutionResult> => {
    const data = await unwrap(sdkExecutePolicy({ path: { id } }));
    return adaptPolicyExecutionResult(assertData(data, 'lifecycleApi.execute'));
  },

  preview: async (id: string): Promise<PolicyExecutionResult> => {
    const data = await unwrap(sdkPreviewPolicy({ path: { id } }));
    return adaptPolicyExecutionResult(assertData(data, 'lifecycleApi.preview'));
  },

  executeAll: async (): Promise<PolicyExecutionResult[]> => {
    const data = await unwrap(sdkExecuteAllPolicies());
    return assertData(data, 'lifecycleApi.executeAll').map(adaptPolicyExecutionResult);
  },
};
