"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Target, Info } from "lucide-react";
import { toast } from "sonner";

import { repositoriesApi } from "@/lib/api/repositories";
import { mutationErrorToast } from "@/lib/error-utils";
import type { Repository } from "@/types";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
} from "@/components/ui/select";
import { RepositoryPicker } from "@/components/common/repository-picker";

const NONE_VALUE = "__none__";

interface ReleaseTargetSettingsProps {
  repository: Repository;
}

/**
 * Release target configuration for staging repositories (issue #260).
 *
 * A staging repository can be linked to a single local "release" repository of
 * the same package format. Promotions from the staging repo then default to the
 * linked release repo, and promotions to any other repository are rejected by
 * the backend.
 *
 * The picker seeds from the saved link so it survives a revisit. Eligible
 * targets are local repositories sharing the staging repo's format.
 */
export function ReleaseTargetSettings({ repository }: ReleaseTargetSettingsProps) {
  const queryClient = useQueryClient();

  // Only staging repositories support release-target linking.
  const isStaging = repository.repo_type === "staging";

  // The saved link, so the picker can show it.
  const { data: currentTarget, isLoading: targetLoading } = useQuery({
    queryKey: ["repository", repository.key, "release-target"],
    queryFn: () => repositoriesApi.getReleaseTarget(repository.key),
    enabled: isStaging,
  });

  const [selected, setSelected] = useState<string>(NONE_VALUE);
  // The value we seeded from. Save stays disabled while the selection still
  // matches it, so a stray click can't unlink an existing target (#462).
  const [synced, setSynced] = useState<string | null>(null);

  const serverValue = currentTarget?.release_repository_key ?? NONE_VALUE;
  const dirty = synced !== null && selected !== synced;

  // Seed from the server during render (same trick as routing-rules-settings),
  // resyncing on change unless the user has unsaved edits.
  if (currentTarget && serverValue !== synced && !dirty) {
    setSynced(serverValue);
    setSelected(serverValue);
  }

  const saveMutation = useMutation({
    mutationFn: (releaseKey: string) =>
      repositoriesApi.setReleaseTarget(repository.key, releaseKey),
    onSuccess: () => {
      // The saved value is the new baseline, so Save disables right away.
      setSynced(selected);
      queryClient.invalidateQueries({ queryKey: ["repository", repository.key] });
      queryClient.invalidateQueries({ queryKey: ["repositories"] });
      toast.success(
        selected === NONE_VALUE
          ? "Release target link removed"
          : "Release target saved"
      );
    },
    onError: mutationErrorToast("Failed to save release target"),
  });

  if (!isStaging) {
    return (
      <section aria-labelledby="settings-release-target-heading">
        <div className="flex items-center gap-2 mb-2">
          <Target className="size-4 text-muted-foreground" />
          <h3
            id="settings-release-target-heading"
            className="text-base font-semibold"
          >
            Release Target
          </h3>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Release-target promotion links artifacts from a staging repository to a
          release repository.
        </p>
        <Alert>
          <Info className="size-4" />
          <AlertDescription>
            Release targets are only available for staging repositories. This
            repository is a <span className="capitalize">{repository.repo_type}</span>{" "}
            repository.
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  const handleSave = () => {
    // An empty string tells the backend to remove the link.
    saveMutation.mutate(selected === NONE_VALUE ? "" : selected);
  };

  return (
    <section aria-labelledby="settings-release-target-heading">
      <div className="flex items-center gap-2 mb-2">
        <Target className="size-4 text-muted-foreground" />
        <h3
          id="settings-release-target-heading"
          className="text-base font-semibold"
        >
          Release Target
        </h3>
        <Badge variant="secondary" className="text-xs">
          Staging
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground mb-4">
        Link this staging repository to a release repository. Promotions from
        here default to the linked target, and promotions elsewhere are rejected.
        The target must be a local repository using the same{" "}
        <span className="font-medium uppercase">{repository.format}</span> format.
      </p>

      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="release-target-select">Release repository</Label>
          {targetLoading ? (
            <Skeleton className="h-10 w-full" />
          ) : (
            // Local repositories of this format, as the backend requires.
            <RepositoryPicker
              id="release-target-select"
              noneLabel="No release target (unlink)"
              placeholder="Select a release repository"
              value={selected === NONE_VALUE ? "" : selected}
              valueKind="key"
              scopes={[{ repo_type: "local", format: repository.format }]}
              getLabel={(r) => `${r.name} (${r.key})`}
              emptyMessage={`No eligible release repositories found. Create a local ${repository.format.toUpperCase()} repository to use as a release target.`}
              onSelect={(r) => setSelected(r?.key ?? NONE_VALUE)}
            />
          )}
        </div>

        <Button
          onClick={handleSave}
          disabled={saveMutation.isPending || !dirty}
          className="w-fit"
        >
          {saveMutation.isPending ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Saving...
            </>
          ) : (
            "Save release target"
          )}
        </Button>
      </div>
    </section>
  );
}
