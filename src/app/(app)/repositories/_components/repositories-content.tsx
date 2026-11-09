"use client";

import { useState, useCallback, useDeferredValue, useEffect, useMemo, useRef, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, RefreshCw, Package, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import {
  confirmCreatedUpstreamMode,
  repositoriesApi,
  type CreatedUpstreamModeOutcome,
  type UpstreamAuthPayload,
} from "@/lib/api/repositories";
import { upstreamModeKey } from "@/lib/upstream-mode";
import { searchApi } from "@/lib/api/search";
import { invalidateGroup } from "@/lib/query-keys";
import type { Repository, CreateRepositoryRequest } from "@/types";
import { useAuth } from "@/providers/auth-provider";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRepositories, useUnassignedRepositories } from "@/hooks/use-repositories";
import { useFormatHandlers, wasmPluginFormats } from "@/hooks/use-format-handlers";
import { repoFormatLabel } from "@/lib/repo-format";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { DELETION_REPORT_LOGOUT, reportRepositoryDeletion } from "./report-repository-deletion";
import { useUpstreamMode } from "@/hooks/use-upstream-mode";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  SelectGroup,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";

import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import { formatGroupsFor, TYPE_OPTIONS } from "../_lib/constants";
import { backendSupportsMcp } from "@/lib/mcp/format";
import { RepoListItem } from "./repo-list-item";
import { RepoDetailPanel } from "./repo-detail-panel";
import { RepoDialogs } from "./repo-dialogs";
import { useActiveProject } from "@/providers/project-provider";
import { SafeText } from "@/components/common/safe-text";
import { NAME_MAX_LENGTH, safeText } from "@/lib/untrusted-text";
import { canManageRepository, createAccess } from "@/lib/repo-permissions";

/**
 * A repository list row with its Remote's upstream mode (#1094). The list
 * response does not carry the mode, so each Remote shown reads its own for the
 * "Cache-only" badge; other types read nothing.
 */
function RepoListRow(props: ComponentProps<typeof RepoListItem>) {
  const { data: upstreamMode } = useUpstreamMode(props.repo);
  return <RepoListItem {...props} upstreamMode={upstreamMode} />;
}

export function RepositoriesContent() {
  useDocumentTitle("Repositories");
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isAuthenticated, user } = useAuth();
  const isMobile = useIsMobile();

  const { projects, projectsLoaded, activeProject, setActiveProjectId, requestProjects } = useActiveProject();
  // The project filter, badges and create dialog need the list, which a user
  // who is not a global admin only fetches once a page asks for it.
  useEffect(() => {
    requestProjects?.();
  }, [requestProjects]);
  // `?new=1&project=<id>` (from a project page) opens the create dialog preselected.
  const [urlProjectId] = useState<string | undefined>(() => {
    if (globalThis.window === undefined) return undefined;
    const params = new URL(globalThis.window.location.href).searchParams;
    return params.get("new") === "1" ? (params.get("project") ?? undefined) : undefined;
  });

  // filter state
  const [formatFilter, setFormatFilter] = useState("__all__");
  const [typeFilter, setTypeFilter] = useState("__all__");
  // "__all__" follows the header project switcher; picking one here overrides it.
  const [projectOverride, setProjectOverride] = useState<string | null>(null);
  const projectFilter = projectOverride ?? activeProject?.id ?? "__all__";
  const [searchQuery, setSearchQuery] = useState("");
  // Defer the search value so the backend list query (`q`) and artifact search
  // don't refetch on every keystroke.
  const deferredSearch = useDeferredValue(searchQuery);

  // pagination
  const [page, setPage] = useState(1);
  const pageSize = 50;

  // selection — initialize from URL if present
  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    if (globalThis.window === undefined) return null;
    return new URL(globalThis.window.location.href).searchParams.get("selected");
  });

  // dialog state
  const [createOpen, setCreateOpen] = useState(
    () =>
      globalThis.window !== undefined &&
      new URL(globalThis.window.location.href).searchParams.get("new") === "1",
  );
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [dialogRepo, setDialogRepo] = useState<Repository | null>(null);

  // #410: outcome of the most recent upstream-auth save, mirrored into a live
  // region inside the edit dialog so screen-reader users hear success/failure.
  const [upstreamAuthStatus, setUpstreamAuthStatus] = useState<{
    state: "idle" | "success" | "error";
    message?: string;
  }>({ state: "idle" });

  // --- query ---
  const listFilters = {
    format: formatFilter === "__all__" ? undefined : formatFilter,
    repo_type: typeFilter === "__all__" ? undefined : typeFilter,
    // Server-side name/key search so matches on other pages are found, not just
    // the ones already loaded on the current page (#pagination-search).
    q: deferredSearch || undefined,
  };
  // The backend can only filter *to* a project, not to "none", so that one
  // choice is answered by a separate paged scan (see useUnassignedRepositories).
  const unassignedMode = projectFilter === "__none__";
  const listQuery = useRepositories(
    {
      per_page: pageSize,
      page,
      ...listFilters,
      project: unassignedMode || projectFilter === "__all__" ? undefined : projectFilter,
    },
    { enabled: !unassignedMode },
  );
  const unassigned = useUnassignedRepositories(listFilters, page, pageSize, {
    enabled: unassignedMode,
  });
  const { data, isLoading, isFetching, isError, error, refetch } = unassignedMode
    ? unassigned
    : listQuery;

  // Installed format handlers — drives the create dialog's custom WASM
  // plugin layouts (#591) and the plugin layout labels in the list (#592).
  const { data: formatHandlers } = useFormatHandlers();
  const pluginFormats = useMemo(() => wasmPluginFormats(formatHandlers), [formatHandlers]);
  const formatGroups = formatGroupsFor(backendSupportsMcp(formatHandlers));

  // --- mutations ---

  const invalidateAllRepoQueries = () => invalidateGroup(queryClient, "repositories");

  const createMutation = useMutation({
    mutationFn: async (d: CreateRepositoryRequest) => {
      const repository = await repositoriesApi.create(d);
      // #1094: an older backend drops `upstream_mode` without a word, so a
      // Remote asked for cache-only is read back before the UI says it is.
      let upstreamMode: CreatedUpstreamModeOutcome | "unverified" | null = null;
      if (d.repo_type === "remote" && d.upstream_mode === "cache_only") {
        try {
          upstreamMode = await confirmCreatedUpstreamMode(repository.key, d.upstream_mode);
        } catch {
          upstreamMode = "unverified";
        }
      }
      return { repository, upstreamMode };
    },
    onSuccess: ({ upstreamMode }, variables) => {
      invalidateAllRepoQueries();
      queryClient.invalidateQueries({ queryKey: upstreamModeKey(variables.key) });
      setCreateOpen(false);
      if (upstreamMode === "unsupported") {
        toast.warning("Repository created online", {
          description:
            "This backend does not support cache-only mode, so the repository contacts its upstream. Upgrade the backend to use cache-only Remotes.",
        });
      } else if (upstreamMode === "unverified") {
        toast.warning("Repository created", {
          description:
            "Its cache-only mode could not be confirmed. Check the upstream mode in the repository settings.",
        });
      } else if (variables.repo_type === "staging") {
        toast.success("Repository created", {
          description: "Configure promotion rules to start promoting artifacts.",
          action: {
            label: "Go to Staging",
            onClick: () => router.push("/staging"),
          },
        });
      } else {
        toast.success("Repository created");
      }
    },
    onError: mutationErrorToast("Failed to create repository"),
  });

  const updateMutation = useMutation({
    mutationFn: ({ key, data: d }: { key: string; data: Partial<CreateRepositoryRequest> }) =>
      repositoriesApi.update(key, d),
    onSuccess: (updatedRepo, { key: originalKey }) => {
      invalidateAllRepoQueries();
      setEditOpen(false);
      setDialogRepo(null);
      // If the key was renamed, update the selected key and URL
      if (updatedRepo.key !== originalKey && selectedKey === originalKey) {
        setSelectedKey(updatedRepo.key);
        const url = new URL(globalThis.window.location.href);
        url.searchParams.set("selected", updatedRepo.key);
        globalThis.window.history.replaceState(null, "", url.toString());
      }
      toast.success("Repository updated");
    },
    onError: mutationErrorToast("Failed to update repository"),
  });

  // Delete-job pollers (#1190): stopped when the page unmounts or the user
  // signs out, so no status reads outlive the page or the session. A poller
  // that starts after that (a DELETE still in flight, or Retry on a failed
  // toast) gets a signal that is already aborted (#1228).
  const deletionPolls = useRef<AbortController | null>(null);
  const deletionPollsStopped = useRef<string | null>(null);
  const deletionPollSignal = () => {
    if (deletionPollsStopped.current) return AbortSignal.abort(deletionPollsStopped.current);
    if (!deletionPolls.current || deletionPolls.current.signal.aborted) {
      deletionPolls.current = new AbortController();
    }
    return deletionPolls.current.signal;
  };
  const stopDeletionPolls = (reason: string) => {
    deletionPollsStopped.current = reason;
    deletionPolls.current?.abort(reason);
  };
  // Declared first so a remount (React Strict Mode) clears the stop before the
  // sign-in check below runs again.
  useEffect(() => {
    deletionPollsStopped.current = null;
    return () => stopDeletionPolls(deletionPollsStopped.current ?? "unmount");
  }, []);
  useEffect(() => {
    if (!isAuthenticated) stopDeletionPolls(DELETION_REPORT_LOGOUT);
    else if (deletionPollsStopped.current === DELETION_REPORT_LOGOUT) deletionPollsStopped.current = null;
  }, [isAuthenticated]);

  const deleteMutation = useMutation({
    mutationFn: (key: string) => repositoriesApi.delete(key),
    onSuccess: (job, deletedKey) => {
      invalidateAllRepoQueries();
      setDeleteOpen(false);
      setDialogRepo(null);
      if (selectedKey === deletedKey) setSelectedKey(null);
      // 1.12.0 answers 202 with a background job (#1048): report that the
      // deletion has started, then its outcome.
      void reportRepositoryDeletion(deletedKey, job, {
        onCompleted: invalidateAllRepoQueries,
        onRetry: (key) => deleteMutation.mutate(key),
        signal: deletionPollSignal(),
      });
    },
    onError: mutationErrorToast("Failed to delete repository"),
  });

  const upstreamAuthMutation = useMutation({
    mutationFn: ({ key, payload }: { key: string; payload: UpstreamAuthPayload }) =>
      repositoriesApi.updateUpstreamAuth(key, payload),
    onMutate: () => {
      // Clear any previous outcome so the live region re-announces a repeat
      // result (e.g. two consecutive successes).
      setUpstreamAuthStatus({ state: "idle" });
    },
    onSuccess: () => {
      invalidateAllRepoQueries();
      const message = "Upstream authentication updated";
      toast.success(message);
      setUpstreamAuthStatus({ state: "success", message });
    },
    onError: (err: unknown) => {
      const message = toUserMessage(err, "Failed to update upstream authentication");
      toast.error(message);
      setUpstreamAuthStatus({ state: "error", message });
    },
  });

  // --- handlers ---
  const handleSelect = useCallback(
    (repo: Repository) => {
      if (isMobile) {
        router.push(`/repositories/${repo.key}`);
      } else {
        setSelectedKey(repo.key);
        // Sync to URL without navigation
        const url = new URL(globalThis.window.location.href);
        url.searchParams.set("selected", repo.key);
        globalThis.window.history.replaceState(null, "", url.toString());
      }
    },
    [isMobile, router]
  );

  const handleEdit = useCallback((repo: Repository) => {
    setDialogRepo(repo);
    setEditOpen(true);
  }, []);

  const handleDelete = useCallback((repo: Repository) => {
    setDialogRepo(repo);
    setDeleteOpen(true);
  }, []);

  // Search artifacts via backend when query is non-empty
  const { data: artifactSearchResults } = useQuery({
    queryKey: ["repo-artifact-search", deferredSearch],
    queryFn: () => searchApi.quickSearch({ query: deferredSearch, limit: 50 }),
    enabled: deferredSearch.length >= 2,
    staleTime: 30_000,
  });

  // Build a map of repo keys -> artifact match count from search results
  const artifactMatchMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!artifactSearchResults) return map;
    for (const result of artifactSearchResults) {
      if (result.repository_key) {
        map.set(result.repository_key, (map.get(result.repository_key) ?? 0) + 1);
      }
    }
    return map;
  }, [artifactSearchResults]);

  // Fetch full repo data for artifact-matched repos not on the current page
  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const projectNames = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const currentPageKeys = useMemo(() => new Set(items.map((r) => r.key)), [items]);
  const missingRepoKeys = useMemo(() => {
    if (!searchQuery) return [];
    return [...artifactMatchMap.keys()].filter((key) => !currentPageKeys.has(key));
  }, [searchQuery, artifactMatchMap, currentPageKeys]);

  const { data: extraRepos } = useQuery({
    queryKey: ["repo-artifact-extras", missingRepoKeys],
    queryFn: () => Promise.all(missingRepoKeys.map((key) => repositoriesApi.get(key))),
    enabled: missingRepoKeys.length > 0,
    staleTime: 30_000,
  });

  // Filter and sort: artifact-matched repos first, then name-matched repos
  const filtered = useMemo(() => {
    if (!searchQuery) return items;
    const q = searchQuery.toLowerCase();

    // Repos from current page that match by name/key or artifact
    const nameMatched = items.filter(
      (r) =>
        r.key.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q)
    );
    const artifactOnlyMatched = items.filter(
      (r) =>
        artifactMatchMap.has(r.key) &&
        !r.key.toLowerCase().includes(q) &&
        !r.name.toLowerCase().includes(q)
    );

    // Extra repos fetched from other pages (only artifact-matched)
    const extras = extraRepos ?? [];

    // Artifact-matched repos first, then name-matched
    return [...artifactOnlyMatched, ...extras, ...nameMatched];
  }, [searchQuery, items, artifactMatchMap, extraRepos]);

  // Auto-select first repo on desktop when none selected
  const autoSelectedKey = !isMobile && !selectedKey && filtered.length > 0 && !isLoading
    ? filtered[0].key
    : null;
  const effectiveSelectedKey = selectedKey ?? autoSelectedKey;

  // Project admins manage the repositories in their project; plain members
  // cannot create or change any (#1043). The backend enforces the same rules.
  const administeredProjectIds = useMemo(() => new Set(projects.map((p) => p.id)), [projects]);
  const create = createAccess(!!user?.is_admin, administeredProjectIds, projectsLoaded);
  const canCreate = isAuthenticated && create !== "denied";
  const canManage = (repo: Repository) =>
    isAuthenticated && canManageRepository(!!user?.is_admin, repo.project_id, administeredProjectIds);
  const totalPages = data?.pagination?.total_pages ?? 1;

  // --- render ---
  const masterContent = (
    <div className="flex flex-col h-full">
      {/* Filters */}
      <div className="p-3 space-y-2 border-b">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            placeholder="Search..."
            className="pl-8 h-8 text-sm"
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
          />
        </div>
        <div className="flex gap-2">
          <Select
            value={formatFilter}
            onValueChange={(v) => { setFormatFilter(v); setPage(1); }}
          >
            <SelectTrigger className="h-7 text-xs flex-1" aria-label="Filter by format">
              <SelectValue placeholder="Format" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All formats</SelectItem>
              {formatGroups.map(([group, options]) => (
                <SelectGroup key={group}>
                  <span className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">
                    {group}
                  </span>
                  {options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={typeFilter}
            onValueChange={(v) => { setTypeFilter(v); setPage(1); }}
          >
            <SelectTrigger className="h-7 text-xs w-auto min-w-[110px]" aria-label="Filter by type">
              <SelectValue placeholder="Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All types</SelectItem>
              {TYPE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {projects.length > 0 && (
          <Select
            value={projectFilter}
            onValueChange={(v) => { setProjectOverride(v); setPage(1); }}
          >
            <SelectTrigger className="h-7 text-xs w-full" aria-label="Filter by project">
              <SelectValue placeholder="Project" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All projects</SelectItem>
              <SelectItem value="__none__">No project</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {safeText(p.name, { max: NAME_MAX_LENGTH })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {/* The sidebar scope filters this list; say so, so it is never a surprise (#988 review). */}
        {activeProject && projectOverride === null && (
          <div
            className="flex items-center justify-between gap-2 rounded-md bg-muted px-2 py-1 text-xs"
            role="status"
          >
            <span className="truncate">
              Showing only <SafeText as="strong" max={NAME_MAX_LENGTH} value={activeProject.name} />
            </span>
            <button
              type="button"
              className="shrink-0 underline underline-offset-2 hover:no-underline"
              onClick={() => { setActiveProjectId(null); setPage(1); }}
            >
              Show all
            </button>
          </div>
        )}
      </div>

      {/* Repository list */}
      <ScrollArea className="flex-1">
        {isLoading && (
          <div className="p-3 space-y-2" role="status" aria-live="polite" aria-busy="true">
            {["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => (
              <div key={id} className="space-y-1.5 px-3 py-2.5">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        )}
        {/* #478: a failed list request must be visually distinct from a
            genuinely empty install, otherwise a transient backend outage reads
            as "all repositories were deleted". */}
        {!isLoading && isError && filtered.length === 0 && (
          <div
            className="flex flex-col items-center justify-center py-12 px-6 text-center text-muted-foreground"
            role="alert"
          >
            <AlertCircle className="size-8 mb-2 text-destructive opacity-80" />
            <p className="text-sm font-medium text-foreground">Couldn&apos;t load repositories</p>
            <p className="mt-1 text-xs max-w-sm">
              {toUserMessage(error, "The server could not be reached. Your repositories are safe.")}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={() => refetch()}
              disabled={isFetching}
            >
              <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
              Retry
            </Button>
          </div>
        )}
        {!isLoading && !isError && filtered.length === 0 && (
          <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
            <Package className="size-8 mb-2 opacity-50" />
            <p className="text-sm">No repositories found.</p>
          </div>
        )}
        {!isLoading && filtered.length > 0 && (
          <div className="divide-y">
            {filtered.map((repo) => (
              <RepoListRow
                key={repo.id}
                repo={repo}
                isSelected={effectiveSelectedKey === repo.key}
                onSelect={handleSelect}
                onEdit={canManage(repo) ? handleEdit : undefined}
                onDelete={canManage(repo) ? handleDelete : undefined}
                artifactMatchCount={searchQuery ? artifactMatchMap.get(repo.key) : undefined}
                formatLabel={repoFormatLabel(repo, formatHandlers)}
                projectName={repo.project_id ? projectNames.get(repo.project_id) : undefined}
              />
            ))}
          </div>
        )}
      </ScrollArea>

      {/* Pagination — total_pages reflects the (searched) result set, so it
          auto-hides when a filter narrows results to a single page. */}
      {unassignedMode && unassigned.truncated && (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground" role="status">
          Checked the first {unassigned.scanned} of {unassigned.total} repositories. Search or
          filter to narrow the list.
        </p>
      )}
      {totalPages > 1 && (
        <div className="border-t px-3 py-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
              aria-label="Previous page"
            >
              &lt;
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
              aria-label="Next page"
            >
              &gt;
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Page header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Repositories</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage artifact repositories across all formats.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                onClick={() =>
                  queryClient.invalidateQueries({ queryKey: ["repositories"] })
                }
                aria-label="Refresh repositories"
              >
                <RefreshCw
                  className={`size-4 ${isFetching ? "animate-spin" : ""}`}
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Refresh</TooltipContent>
          </Tooltip>
          {isAuthenticated && canCreate && (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              Create Repository
            </Button>
          )}
          {isAuthenticated && !canCreate && (
            // A disabled button gets no pointer events, so the tooltip hangs off
            // a focusable wrapper that keyboard users can reach too.
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="inline-flex" data-testid="create-repository-disabled">
                  <Button disabled>
                    <Plus className="size-4" />
                    Create Repository
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                You can create repositories in a project you administer, or with an
                instance administrator&apos;s approval. This page does not see one for
                your account, so contact an administrator if you need to create one.
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Master-detail layout */}
      {isMobile ? (
        // Mobile: just the list, clicking navigates to detail page
        <div className="border rounded-lg overflow-hidden">{masterContent}</div>
      ) : (
        <ResizablePanelGroup
          orientation="horizontal"
          className="border rounded-lg overflow-hidden"
          style={{ height: "calc(100vh - 10rem)" }}
        >
          <ResizablePanel defaultSize="30%" minSize="20%" maxSize="45%">
            {masterContent}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="70%" minSize="55%">
            {effectiveSelectedKey ? (
              <RepoDetailPanel repoKey={effectiveSelectedKey} />
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                <Package className="size-12 mb-3 opacity-30" />
                <p className="text-sm font-medium">Select a repository</p>
                <p className="text-xs mt-1">
                  Choose a repository from the list to view its contents.
                </p>
              </div>
            )}
          </ResizablePanel>
        </ResizablePanelGroup>
      )}

      {/* Dialogs */}
      <RepoDialogs
        createOpen={createOpen && canCreate}
        onCreateOpenChange={setCreateOpen}
        onCreateSubmit={(d) => createMutation.mutate(d)}
        createPending={createMutation.isPending}
        editOpen={editOpen}
        onEditOpenChange={(o) => {
          setEditOpen(o);
          if (!o) {
            setDialogRepo(null);
            setUpstreamAuthStatus({ state: "idle" });
          }
        }}
        editRepo={dialogRepo}
        onEditSubmit={(key, d) => updateMutation.mutate({ key, data: d })}
        editPending={updateMutation.isPending}
        onUpstreamAuthUpdate={(key, payload) => upstreamAuthMutation.mutate({ key, payload })}
        upstreamAuthPending={upstreamAuthMutation.isPending}
        upstreamAuthStatus={upstreamAuthStatus}
        deleteOpen={deleteOpen}
        onDeleteOpenChange={(o) => {
          setDeleteOpen(o);
          if (!o) setDialogRepo(null);
        }}
        deleteRepo={dialogRepo}
        onDeleteConfirm={(key) => deleteMutation.mutate(key)}
        deletePending={deleteMutation.isPending}
        availableRepos={items}
        pluginFormats={pluginFormats}
        // Only a project the user can see: the id comes from the address bar.
        initialProjectId={urlProjectId && projects.some((p) => p.id === urlProjectId) ? urlProjectId : undefined}
      />
    </div>
  );
}
