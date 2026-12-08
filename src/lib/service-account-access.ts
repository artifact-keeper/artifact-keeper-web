import {
  permissionsApi,
  type CreatePermissionRequest,
  type Permission,
  type PermissionAction,
} from "@/lib/api/permissions";
import { toUserMessage } from "@/lib/error-utils";

/**
 * A service account starts with no roles and no grants (backend
 * artifact-keeper#6944): its tokens are refused until an admin grants the
 * account access. These helpers read and write those grants through the
 * permissions API, the same rows the Permissions page edits.
 */

/** Under the "admin-permissions" prefix, so every permission mutation refreshes it. */
export const SERVICE_ACCOUNT_GRANTS_KEY = ["admin-permissions", "service-account-grants"] as const;

/** The backend caps `per_page` at 100. */
const PAGE_SIZE = 100;

/** Every rule whose principal is a service account, across all pages. */
export async function listServiceAccountGrants(): Promise<Permission[]> {
  const all: Permission[] = [];
  for (let page = 1; ; page++) {
    const res = await permissionsApi.list({
      principal_type: "service_account",
      page,
      per_page: PAGE_SIZE,
    });
    all.push(...res.items);
    const totalPages = res.pagination?.total_pages ?? 1;
    if (page >= totalPages || res.items.length === 0) return all;
  }
}

export function grantsByAccount(grants: readonly Permission[]): Map<string, Permission[]> {
  const map = new Map<string, Permission[]>();
  for (const g of grants) {
    const list = map.get(g.principal_id);
    if (list) list.push(g);
    else map.set(g.principal_id, [g]);
  }
  return map;
}

/** The actions an access form offers. `admin` stays on the Permissions page. */
export const GRANT_ACTIONS: readonly PermissionAction[] = ["read", "write", "delete"];

/** A chosen target with the name to show for it. */
export interface GrantTarget {
  id: string;
  label: string;
}

export interface AccessGrantValue {
  repositories: GrantTarget[];
  project: GrantTarget | null;
  actions: PermissionAction[];
}

/** CI both pulls and pushes, so a new grant starts with read and write. */
export const DEFAULT_ACCESS_GRANT: AccessGrantValue = {
  repositories: [],
  project: null,
  actions: ["read", "write"],
};

export function isAccessGrantComplete(value: AccessGrantValue): boolean {
  return (value.repositories.length > 0 || !!value.project) && value.actions.length > 0;
}

export interface PendingGrant {
  request: CreatePermissionRequest;
  /** What the admin picked, for the failure list. */
  label: string;
}

export interface FailedGrant extends PendingGrant {
  error: string;
}

/** One permission rule per chosen repository, plus one for the project. */
export function buildGrants(accountId: string, value: AccessGrantValue): PendingGrant[] {
  const targets = [
    ...value.repositories.map((t) => ({ type: "repository" as const, ...t })),
    ...(value.project ? [{ type: "project" as const, ...value.project }] : []),
  ];
  return targets.map(({ type, id, label }) => ({
    label,
    request: {
      principal_type: "service_account",
      principal_id: accountId,
      target_type: type,
      target_id: id,
      actions: [...value.actions],
    },
  }));
}

/**
 * Create each rule independently and return the ones that failed. One
 * refusal does not stop the others, and nothing is rolled back: the caller
 * shows the failures and offers a retry.
 */
export async function applyGrants(grants: readonly PendingGrant[]): Promise<FailedGrant[]> {
  const results = await Promise.allSettled(grants.map((g) => permissionsApi.create(g.request)));
  const failed: FailedGrant[] = [];
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      failed.push({ ...grants[i], error: toUserMessage(r.reason, "Request failed") });
    }
  });
  return failed;
}
