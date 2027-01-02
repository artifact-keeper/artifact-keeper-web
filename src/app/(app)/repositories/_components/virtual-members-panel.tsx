"use client";

import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, ChevronUp, ChevronDown, Loader2, ShieldCheck } from "lucide-react";

import { useRepositories } from "@/hooks/use-repositories";
import { repositoriesApi } from "@/lib/api/repositories";
import { useAuth } from "@/providers/auth-provider";
import { mutationErrorToast } from "@/lib/error-utils";
import type { Repository, VirtualRepoMember } from "@/types";
import { REPO_TYPE_COLORS } from "@/lib/utils";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { ListTruncationNotice } from "@/components/common/list-truncation-notice";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { ListError } from "@/components/common/list-error";

interface VirtualMembersPanelProps {
  repository: Repository;
}

/**
 * Member type as a reader of a channel thinks of it: a `local` repository is
 * where packages are published, so it is "hosted"; the rest keep their names.
 */
export function memberTypeLabel(repoType: string): string {
  return repoType === "local" ? "hosted" : repoType;
}

export function VirtualMembersPanel({ repository }: VirtualMembersPanelProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  // Conda virtual channels exclude remote versions of a name any hosted member
  // publishes (backend 1.11.0, dependency-confusion guard); say so where the
  // member order is managed, because priority alone does not explain it.
  const isConda =
    repository.format === "conda" || repository.format === "conda_native";
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [removeDialogOpen, setRemoveDialogOpen] = useState(false);
  const [memberToRemove, setMemberToRemove] = useState<VirtualRepoMember | null>(null);

  // Fetch members for this virtual repo
  const { data: membersData, isLoading: membersLoading, error: membersError, refetch: refetchMembers } = useQuery({
    queryKey: ["virtual-members", repository.key],
    queryFn: () => repositoriesApi.listMembers(repository.key),
    enabled: repository.repo_type === "virtual",
  });

  // Fetch all repositories to find eligible members
  const { data: allReposData, isLoading: reposLoading } = useRepositories(
    { per_page: 1000 },
    { enabled: addDialogOpen },
  );

  const members = useMemo(() => membersData?.members ?? [], [membersData?.members]);
  const sortedMembers = useMemo(
    () => [...members].sort((a, b) => a.priority - b.priority),
    [members]
  );

  // Filter eligible repos: same format, local or remote only, not already a member
  const eligibleRepos = useMemo(() => {
    const items = allReposData?.items;
    if (!items) return [];
    const memberKeys = new Set(members.map((m) => m.member_repo_key));
    return items.filter(
      (r) =>
        (r.repo_type === "local" || r.repo_type === "remote") &&
        r.format === repository.format &&
        !memberKeys.has(r.key) &&
        r.key !== repository.key
    );
  }, [allReposData, members, repository.format, repository.key]);

  // Mutations
  const addMemberMutation = useMutation({
    mutationFn: (memberKey: string) =>
      repositoriesApi.addMember(repository.key, memberKey),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["virtual-members", repository.key] });
      queryClient.invalidateQueries({ queryKey: ["repository", repository.key] });
      toast.success("Member added");
    },
    onError: mutationErrorToast("Failed to add member"),
  });

  const removeMemberMutation = useMutation({
    mutationFn: (memberKey: string) =>
      repositoriesApi.removeMember(repository.key, memberKey),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["virtual-members", repository.key] });
      queryClient.invalidateQueries({ queryKey: ["repository", repository.key] });
      setRemoveDialogOpen(false);
      setMemberToRemove(null);
      toast.success("Member removed");
    },
    onError: mutationErrorToast("Failed to remove member"),
  });

  const reorderMutation = useMutation({
    mutationFn: (newOrder: { member_key: string; priority: number }[]) =>
      repositoriesApi.reorderMembers(repository.key, newOrder),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["virtual-members", repository.key] });
      queryClient.invalidateQueries({ queryKey: ["repository", repository.key] });
    },
    onError: mutationErrorToast("Failed to reorder members"),
  });

  const handleMoveUp = (index: number) => {
    if (index === 0) return;
    const newOrder = [...sortedMembers];
    [newOrder[index - 1], newOrder[index]] = [newOrder[index], newOrder[index - 1]];
    reorderMutation.mutate(
      newOrder.map((m, i) => ({ member_key: m.member_repo_key, priority: i + 1 }))
    );
  };

  const handleMoveDown = (index: number) => {
    if (index === sortedMembers.length - 1) return;
    const newOrder = [...sortedMembers];
    [newOrder[index], newOrder[index + 1]] = [newOrder[index + 1], newOrder[index]];
    reorderMutation.mutate(
      newOrder.map((m, i) => ({ member_key: m.member_repo_key, priority: i + 1 }))
    );
  };

  const handleRemoveClick = (member: VirtualRepoMember) => {
    setMemberToRemove(member);
    setRemoveDialogOpen(true);
  };

  const handleAddMember = (memberKey: string) => {
    addMemberMutation.mutate(memberKey);
    setAddDialogOpen(false);
  };

  if (membersLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium">Member Repositories</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Members are resolved in priority order (lower number = higher priority)
          </p>
          {!user?.is_admin && (
            <p className="text-xs text-muted-foreground mt-0.5">
              Adding, removing and reordering members needs the admin permission on {repository.key}.
            </p>
          )}
        </div>
        <Button size="sm" onClick={() => setAddDialogOpen(true)}>
          <Plus className="size-4" />
          Add Member
        </Button>
      </div>

      {isConda && (
        <div
          className="flex items-start gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground"
          data-testid="conda-name-ownership-note"
        >
          <ShieldCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <p>
            <span className="font-medium text-foreground">
              Hosted members own their package names.
            </span>{" "}
            When a hosted member publishes a package name, versions of that
            name from remote members are left out of this channel&apos;s
            repodata, so a public package cannot shadow an internal one. This
            holds even when the channel&apos;s allowlist leaves the hosted
            package out. Other names are merged in priority order. (Backend
            1.11.0 and later.)
          </p>
        </div>
      )}

      {membersError && !membersData ? (
        <ListError
          className="rounded-lg border"
          error={membersError}
          onRetry={refetchMembers}
        />
      ) : sortedMembers.length === 0 ? (
        <div className="border rounded-lg p-6 text-center text-muted-foreground">
          {membersData?.notice ? (
            <p className="text-sm">{membersData.notice}</p>
          ) : (
            <>
              <p className="text-sm">No member repositories configured.</p>
              <p className="text-xs mt-1">
                Add local or remote repositories to aggregate their artifacts.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="border rounded-lg divide-y">
          {sortedMembers.map((member, index) => (
            <div
              key={member.id}
              className="flex items-center gap-3 p-3 hover:bg-muted/50"
            >
              <div className="flex flex-col gap-0.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => handleMoveUp(index)}
                      disabled={index === 0 || reorderMutation.isPending}
                    >
                      <ChevronUp className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Move up (higher priority)</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => handleMoveDown(index)}
                      disabled={index === sortedMembers.length - 1 || reorderMutation.isPending}
                    >
                      <ChevronDown className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Move down (lower priority)</TooltipContent>
                </Tooltip>
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm truncate">
                    {member.member_repo_key}
                  </span>
                  <Badge variant="outline" className="text-xs shrink-0">
                    Priority {member.priority}
                  </Badge>
                  {member.member_repo_type && (
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                        REPO_TYPE_COLORS[member.member_repo_type] ??
                        "bg-muted text-muted-foreground"
                      }`}
                    >
                      {memberTypeLabel(member.member_repo_type)}
                    </span>
                  )}
                </div>
                {member.member_repo_name &&
                  member.member_repo_name !== member.member_repo_key && (
                    <p className="text-xs text-muted-foreground truncate">
                      {member.member_repo_name}
                    </p>
                  )}
              </div>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="text-destructive hover:text-destructive"
                    onClick={() => handleRemoveClick(member)}
                    disabled={removeMemberMutation.isPending}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Remove member</TooltipContent>
              </Tooltip>
            </div>
          ))}
        </div>
      )}

      {/* Add Member Dialog */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Member Repository</DialogTitle>
            <DialogDescription>
              Select a {repository.format.toUpperCase()} repository to add as a member.
              Only local and remote repositories are eligible.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            {reposLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="size-6 animate-spin text-muted-foreground" />
              </div>
            ) : eligibleRepos.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <p className="text-sm">No eligible repositories available.</p>
                <p className="text-xs mt-1">
                  Create a local or remote {repository.format.toUpperCase()} repository first.
                </p>
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-1">
                {eligibleRepos.map((repo) => (
                  <button
                    key={repo.key}
                    className="flex items-center gap-3 w-full p-2 rounded-md hover:bg-muted text-left"
                    onClick={() => handleAddMember(repo.key)}
                    disabled={addMemberMutation.isPending}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm truncate">{repo.name}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        {repo.key}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                        REPO_TYPE_COLORS[repo.repo_type] ?? ""
                      }`}
                    >
                      {repo.repo_type}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <ListTruncationNotice
              className="mt-3"
              shown={allReposData?.items.length ?? 0}
              total={allReposData?.pagination?.total ?? 0}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddDialogOpen(false)}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove Confirmation Dialog */}
      <ConfirmDialog
        open={removeDialogOpen}
        onOpenChange={setRemoveDialogOpen}
        title="Remove Member"
        description={`Are you sure you want to remove "${memberToRemove?.member_repo_key}" from this virtual repository? Artifacts from this repository will no longer be resolved through the virtual repository.`}
        confirmText="Remove"
        danger
        loading={removeMemberMutation.isPending}
        onConfirm={() => {
          if (memberToRemove) {
            removeMemberMutation.mutate(memberToRemove.member_repo_key);
          }
        }}
      />
    </div>
  );
}
