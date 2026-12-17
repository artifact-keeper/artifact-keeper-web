"use client";

import { useDeferredValue } from "react";
import { useQuery } from "@tanstack/react-query";

import type { Permission } from "@/lib/api/permissions";
import { projectsApi } from "@/lib/api/projects";
import {
  serviceAccountsApi,
  type RepoSelector,
  type ServiceAccount,
} from "@/lib/api/service-accounts";
import { selectorHasFilters } from "@/components/common/repo-selector-form";
import { Alert, AlertDescription } from "@/components/ui/alert";

/** How many ungranted repositories to name before "and N more". */
const NAMED = 5;

interface TokenAccessNoticeProps {
  account: Pick<ServiceAccount, "id" | "username">;
  grants: readonly Permission[];
  /** Grants not loaded yet: say nothing about them rather than guess. */
  grantsLoading?: boolean;
  selector: RepoSelector;
}

/**
 * Shown in the service account token form: a token only narrows what the
 * account may do (artifact-keeper#6944), so say that, and flag a repository
 * limit that matches repositories the account has no rule on.
 */
export function TokenAccessNotice({
  account,
  grants,
  grantsLoading = false,
  selector,
}: TokenAccessNoticeProps) {
  const deferred = useDeferredValue(selector);
  const limited = selectorHasFilters(deferred);
  const check = limited && !grantsLoading && grants.length > 0;

  const { data: preview } = useQuery({
    queryKey: ["service-accounts", "repo-selector-preview", deferred],
    queryFn: () => serviceAccountsApi.previewRepoSelector(deferred),
    enabled: check,
    retry: false,
  });

  // A project rule covers the project's repositories, so resolve them.
  const projectIds = grants.filter((g) => g.target_type === "project").map((g) => g.target_id);
  const { data: projectRepoIds, isSuccess: projectReposLoaded } = useQuery({
    queryKey: ["projects", "repository-ids", projectIds],
    queryFn: async () =>
      (await Promise.all(projectIds.map((id) => projectsApi.listRepositoryIds(id)))).flat(),
    enabled: check && projectIds.length > 0,
    retry: false,
  });

  const covered = new Set([
    ...grants.filter((g) => g.target_type === "repository").map((g) => g.target_id),
    ...(projectRepoIds ?? []),
  ]);
  const ungranted =
    check && (projectIds.length === 0 || projectReposLoaded)
      ? (preview?.matched_repositories ?? []).filter((r) => !covered.has(r.id))
      : [];
  const named = ungranted.slice(0, NAMED).map((r) => r.key).join(", ");
  const more = ungranted.length - NAMED;

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Scopes and repository limits narrow what {account.username} can do. They never add access.
      </p>
      {!grantsLoading && grants.length === 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            {account.username} has no access yet, so this token will be refused everywhere until
            the account is granted access.
          </AlertDescription>
        </Alert>
      )}
      {ungranted.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            {account.username} has no grant on {named}
            {more > 0 ? ` and ${more} more` : ""}. This token cannot work there until the account
            is granted access.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
