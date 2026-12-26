"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { toast } from "sonner";

import { adminApi } from "@/lib/api/admin";
import { repositoriesApi } from "@/lib/api/repositories";
import { backendAtLeast, COMPOSER_UPSTREAM_SEARCH_MIN } from "@/lib/backend-version";
import { mutationErrorToast } from "@/lib/error-utils";
import type { Repository } from "@/types";

import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";

/**
 * Whether the switch applies: a Composer Remote on a backend from 1.13.0, or
 * one whose response already carries the setting (a build whose version
 * cannot be compared).
 */
export function supportsComposerUpstreamSearch(
  repository: Repository,
  backendVersion: string | null | undefined
): boolean {
  if (repository.repo_type !== "remote" || repository.format !== "composer") return false;
  return (
    backendAtLeast(backendVersion, COMPOSER_UPSTREAM_SEARCH_MIN) ||
    typeof repository.composer_upstream_search === "boolean"
  );
}

interface ComposerUpstreamSearchSettingsProps {
  repository: Repository;
  /** The backend requires `write:repositories` and repository administration. */
  canEdit: boolean;
}

/**
 * Upstream search of a Composer Remote (#1288, artifact-keeper#6332): whether
 * `search.json` is forwarded to the upstream and its hits merged after the
 * cached ones. Renders nothing where the setting does not apply.
 */
export function ComposerUpstreamSearchSettings({
  repository,
  canEdit,
}: ComposerUpstreamSearchSettingsProps) {
  const queryClient = useQueryClient();
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
  });

  const mutation = useMutation({
    mutationFn: (enabled: boolean) =>
      repositoriesApi.setComposerUpstreamSearch(repository.key, enabled),
    onSuccess: (updated) => {
      queryClient.setQueryData(["repository", repository.key], updated);
      queryClient.invalidateQueries({ queryKey: ["repositories"] });
      toast.success(
        updated.composer_upstream_search
          ? "Package search is forwarded to the upstream"
          : "Package search stays on this instance"
      );
    },
    onError: mutationErrorToast("Failed to change upstream search"),
  });

  if (!supportsComposerUpstreamSearch(repository, health?.version)) return null;

  const checked = mutation.isPending
    ? mutation.variables
    : repository.composer_upstream_search ?? false;

  // The fragment's separator closes this section in the settings column.
  return (
    <>
      <section aria-labelledby="settings-composer-search-heading">
        <div className="flex items-center gap-2 mb-4">
          <Search className="size-4 text-muted-foreground" />
          <h3 id="settings-composer-search-heading" className="text-base font-semibold">
            Package Search
          </h3>
        </div>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="settings-composer-upstream-search">
                Forward package search to the upstream
              </Label>
              <p
                id="settings-composer-upstream-search-help"
                className="text-xs text-muted-foreground"
              >
                When on, a Composer search on this Remote, or on a Virtual it
                belongs to, also sends the search term to the upstream and lists
                its hits after the cached ones. Terms can name internal
                packages, so it is off by default. The upstream gets{" "}
                <code>AK_COMPOSER_UPSTREAM_SEARCH_TIMEOUT_SECS</code> (5 seconds
                by default) to answer, and a slow or failing upstream adds
                nothing.
              </p>
            </div>
            <Switch
              id="settings-composer-upstream-search"
              aria-describedby="settings-composer-upstream-search-help"
              checked={checked}
              disabled={!canEdit || mutation.isPending}
              onCheckedChange={(next) => mutation.mutate(next)}
            />
          </div>
          {!canEdit && (
            <p className="text-xs text-muted-foreground">
              Only an instance administrator can change upstream search here.
            </p>
          )}
        </div>
      </section>
      <Separator />
    </>
  );
}
