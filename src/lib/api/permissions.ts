import '@/lib/sdk-client';
import {
  listPermissions,
  getPermission,
  createPermission,
  updatePermission,
  deletePermission,
} from '@artifact-keeper/sdk';
import type {
  PermissionResponse,
  PermissionListResponse,
  CreatedPermissionRow,
  CreatePermissionRequest as SdkCreatePermissionRequest,
} from '@artifact-keeper/sdk';
import type { PaginatedResponse } from '@/types';
import { assertData, narrowEnum } from '@/lib/api/fetch';
import { unwrap } from '@/lib/sdk-utils';

export type PermissionAction = 'read' | 'write' | 'delete' | 'admin';
// 'project' rules (backend migration 155) grant every repository in the
// project; the backend lists them like any other rule.
export type PermissionTargetType = 'repository' | 'group' | 'artifact' | 'project';
// 'anonymous' (artifact-keeper#1849) is everyone who is not signed in. Such a
// rule has a nil principal_id and can only grant read.
export type PermissionPrincipalType = 'user' | 'service_account' | 'group' | 'anonymous';

/** What limits a rule, e.g. `allowed_cidrs` or `mcp_namespaces`; `{}` when nothing does. */
export type PermissionConditions = Record<string, unknown>;

export interface Permission {
  id: string;
  principal_type: PermissionPrincipalType;
  principal_id: string;
  principal_name?: string;
  target_type: PermissionTargetType;
  target_id: string;
  target_name?: string;
  actions: PermissionAction[];
  conditions?: PermissionConditions;
  created_at: string;
  updated_at: string;
}

export interface CreatePermissionRequest {
  principal_type: PermissionPrincipalType;
  principal_id: string;
  target_type: PermissionTargetType;
  target_id: string;
  actions: PermissionAction[];
  /** An update replaces the whole rule: left out, the stored conditions are removed (#1355). */
  conditions?: PermissionConditions;
}

export interface ListPermissionsParams {
  page?: number;
  per_page?: number;
  principal_type?: PermissionPrincipalType;
  principal_id?: string;
  target_type?: PermissionTargetType;
  target_id?: string;
}

const PRINCIPAL_TYPES = new Set<PermissionPrincipalType>([
  'user',
  'service_account',
  'group',
  'anonymous',
]);
const TARGET_TYPES = new Set<PermissionTargetType>(['repository', 'group', 'artifact', 'project']);
const ACTIONS = new Set<PermissionAction>(['read', 'write', 'delete', 'admin']);

// A new backend principal_type variant would otherwise silently flatten to
// 'user' and show up under the wrong ACL row — warn so the regression is
// observable.
function narrowPrincipal(v: string): PermissionPrincipalType {
  return narrowEnum(
    v,
    PRINCIPAL_TYPES,
    'user',
    `permissionsApi: unknown principal_type "${v}" — defaulting to 'user'. ` +
      `This likely means the backend introduced a new principal kind the web hasn't picked up yet.`,
  );
}
function narrowTarget(v: string): PermissionTargetType {
  return narrowEnum(
    v,
    TARGET_TYPES,
    'repository',
    `permissionsApi: unknown target_type "${v}" — defaulting to 'repository'. ` +
      `This likely means the backend introduced a new permission target kind.`,
  );
}
function narrowActions(actions: string[]): PermissionAction[] {
  const narrowed = actions.filter((a): a is PermissionAction =>
    ACTIONS.has(a as PermissionAction)
  );
  if (narrowed.length !== actions.length) {
    const dropped = actions.filter((a) => !ACTIONS.has(a as PermissionAction));
    console.warn(
      `permissionsApi: dropping unknown action(s) ${JSON.stringify(dropped)} — ` +
        `the backend may have added a new permission action.`
    );
  }
  return narrowed;
}

function adaptPermission(sdk: PermissionResponse | CreatedPermissionRow): Permission {
  const created_at = sdk.created_at;
  // CreatedPermissionRow lacks updated_at and *_name fields; default updated_at
  // to created_at and leave name fields undefined.
  const updated_at = 'updated_at' in sdk ? sdk.updated_at : created_at;
  const principal_name = 'principal_name' in sdk ? (sdk.principal_name ?? undefined) : undefined;
  const target_name = 'target_name' in sdk ? (sdk.target_name ?? undefined) : undefined;
  return {
    id: sdk.id,
    principal_type: narrowPrincipal(sdk.principal_type),
    principal_id: sdk.principal_id,
    principal_name,
    target_type: narrowTarget(sdk.target_type),
    target_id: sdk.target_id,
    target_name,
    actions: narrowActions(sdk.actions),
    // Not in the generated SDK yet (artifact-keeper#1849).
    conditions: (sdk as { conditions?: PermissionConditions }).conditions,
    created_at,
    updated_at,
  };
}

function adaptPermissionList(sdk: PermissionListResponse): PaginatedResponse<Permission> {
  return {
    items: sdk.items.map(adaptPermission),
    pagination: sdk.pagination,
  };
}

function toSdkRequest(
  req: CreatePermissionRequest
): SdkCreatePermissionRequest & { conditions?: PermissionConditions } {
  return {
    principal_type: req.principal_type,
    principal_id: req.principal_id,
    target_type: req.target_type,
    target_id: req.target_id,
    actions: req.actions,
    conditions: req.conditions,
  };
}

export const permissionsApi = {
  list: async (params: ListPermissionsParams = {}): Promise<PaginatedResponse<Permission>> => {
    const data = await unwrap(listPermissions({ query: params }));
    return adaptPermissionList(assertData(data, 'permissionsApi.list'));
  },

  get: async (permissionId: string): Promise<Permission> => {
    const data = await unwrap(getPermission({ path: { id: permissionId } }));
    return adaptPermission(assertData(data, 'permissionsApi.get'));
  },

  create: async (input: CreatePermissionRequest): Promise<Permission> => {
    const data = await unwrap(createPermission({ body: toSdkRequest(input) }));
    return adaptPermission(assertData(data, 'permissionsApi.create'));
  },

  update: async (
    permissionId: string,
    input: CreatePermissionRequest
  ): Promise<Permission> => {
    const data = await unwrap(updatePermission({
      path: { id: permissionId },
      body: toSdkRequest(input),
    }));
    return adaptPermission(assertData(data, 'permissionsApi.update'));
  },

  delete: async (permissionId: string): Promise<void> => {
    await unwrap(deletePermission({ path: { id: permissionId } }));
  },
};

