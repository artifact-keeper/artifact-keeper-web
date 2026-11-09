"use client";

import { Suspense, useState, useCallback, useMemo, useDeferredValue } from "react";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Plus, Pencil, Trash2, Shield } from "lucide-react";
import { toast } from "sonner";

import { permissionsApi } from "@/lib/api/permissions";
import type {
  Permission,
  PermissionAction,
  PermissionPrincipalType,
  PermissionTargetType,
  CreatePermissionRequest,
} from "@/lib/api/permissions";
import { groupsApi } from "@/lib/api/groups";
import { useAllRepositories } from "@/hooks/use-repositories";
import { adminApi } from "@/lib/api/admin";
import { serviceAccountsApi } from "@/lib/api/service-accounts";
import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import { useAuth } from "@/providers/auth-provider";
import type { User, Repository } from "@/types";
import type { Group } from "@/types/groups";
import type { ServiceAccount } from "@/lib/api/service-accounts";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";

import { PageHeader } from "@/components/common/page-header";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/common/empty-state";
import { ListTruncationNotice } from "@/components/common/list-truncation-notice";
import { McpNamespaceGrants } from "./_components/mcp-namespace-grants";
import { PermissionFilterBar } from "./_components/permission-filter-bar";
import {
  EMPTY_PERMISSION_FILTERS,
  filterPermissions,
  filtersFromSearch,
  filtersToSearch,
  hasActiveFilters,
  type PermissionFilters,
} from "@/lib/permission-filters";
import { RepositoryMultiSelect } from "./_components/repository-multi-select";
import { runSequentially } from "@/lib/bulk-grant";
import { BACKEND_MAX_PAGE_SIZE, fetchAllPages } from "@/lib/fetch-all-pages";
import { useProjects } from "@/hooks/use-projects";

// -- constants --

// The backend clamps `per_page` to 100, so this is also the most one search returns.
const USER_PICKER_PAGE_SIZE = 100;

const ALL_ACTIONS: PermissionAction[] = ["read", "write", "delete", "admin"];

const ACTION_COLORS: Record<PermissionAction, string> = {
  read: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
  write: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  delete: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  admin: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400",
};

// -- form type --

interface PermissionForm {
  principal_type: PermissionPrincipalType;
  principal_id: string;
  target_type: PermissionTargetType;
  target_id: string;
  actions: PermissionAction[];
}

interface PrincipalOption {
  value: string;
  label: string;
  searchText?: string;
}

const EMPTY_FORM: PermissionForm = {
  principal_type: "user",
  principal_id: "",
  target_type: "repository",
  target_id: "",
  actions: ["read"],
};

const PRINCIPAL_TYPE_LABELS: Record<PermissionPrincipalType, string> = {
  user: "User",
  service_account: "Service Account",
  group: "Group",
};

/** Backend cap on `per_page` for the permissions listing */
const PERMISSIONS_MAX_PER_PAGE = 100;

// -- page --

export default function PermissionsPage() {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();

  // modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selectedPermission, setSelectedPermission] = useState<Permission | null>(null);

  // Permissions are paged on the server (#1181); changing a filter returns to page 1.
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PERMISSIONS_MAX_PER_PAGE);

  // Filters live in the query string so a filtered view can be shared or
  // bookmarked (#1096). Read once on mount; written with replaceState so
  // typing does not fill the history.
  const [filters, setFiltersState] = useState<PermissionFilters>(() =>
    globalThis.window === undefined
      ? EMPTY_PERMISSION_FILTERS
      : filtersFromSearch(globalThis.window.location.search),
  );
  const setFilters = useCallback((next: PermissionFilters) => {
    setFiltersState(next);
    setPage(1);
    const url = new URL(globalThis.window.location.href);
    url.search = filtersToSearch(next, url.search);
    globalThis.window.history.replaceState(null, "", url);
  }, []);

  // `?service_account=<id>` comes from a service account's "Manage access"
  // (artifact-keeper#6944): the list shows that account's rules only, and a
  // new rule starts with it as the principal.
  const [scopedAccountId, setScopedAccountId] = useState<string | null>(() =>
    globalThis.window === undefined
      ? null
      : new URLSearchParams(globalThis.window.location.search).get("service_account"),
  );
  const clearScopedAccount = useCallback(() => {
    setScopedAccountId(null);
    setPage(1);
    const url = new URL(globalThis.window.location.href);
    url.searchParams.delete("service_account");
    globalThis.window.history.replaceState(null, "", url);
  }, []);
  const newForm = useCallback(
    (): PermissionForm =>
      scopedAccountId
        ? { ...EMPTY_FORM, principal_type: "service_account", principal_id: scopedAccountId }
        : EMPTY_FORM,
    [scopedAccountId],
  );

  const [form, setForm] = useState<PermissionForm>(EMPTY_FORM);
  const [principalPickerOpen, setPrincipalPickerOpen] = useState(false);
  const [principalSearch, setPrincipalSearch] = useState("");
  // A searched-for user can drop out of the result list when the query
  // changes, so the chosen principal's label is kept here rather than looked up.
  const [chosenPrincipal, setChosenPrincipal] = useState<{ id: string; label: string } | null>(null);
  // Create mode grants one rule per selected repository (#959). The backend
  // takes a single target per request, so these are sent one after another.
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkFailures, setBulkFailures] = useState<{ id: string; label: string; message: string }[]>([]);

  // -- queries --
  // Paged on the server: the backend caps per_page at 100, so one big request stopped there (#1181).
  // The type filters are answered by the server too (#1096). Name and action have no
  // API parameter, so those apply to the loaded page below. The key stays under the
  // "admin-permissions" prefix that mutations invalidate.
  const {
    data: permissionsData,
    isLoading: permissionsLoading,
    isPlaceholderData: permissionsPageLoading,
  } = useQuery({
    queryKey: ["admin-permissions", page, pageSize, filters.principalType, filters.targetType, scopedAccountId],
    queryFn: () =>
      permissionsApi.list({
        page,
        per_page: pageSize,
        // By id only: a service account granted before backend #2499 has
        // rules typed `user` that are still enforced, and they belong here.
        ...(scopedAccountId
          ? { principal_id: scopedAccountId }
          : { principal_type: filters.principalType || undefined }),
        target_type: filters.targetType || undefined,
      }),
    enabled: !!currentUser?.is_admin,
    placeholderData: (prev) => prev,
  });

  // People only (#823, backend artifact-keeper#3634). Service accounts are
  // rows in `users`, but the API accepts them only as `principal_type:
  // "service_account"`, so offering them under "User" was a guaranteed 400.
  // The filter is server-side so every fetched row is a person, and the key
  // is distinct from the audit page's unfiltered ["admin-users"] entry (its
  // actor filter must still list service accounts) while staying under that
  // prefix for invalidation. perPage 100 is the backend maximum: users past
  // the first 100 cannot be picked without searching, so the picker queries
  // the server as the admin types (#892). The search term is part of the key,
  // which stays under the "admin-users" prefix.
  const userSearch = useDeferredValue(principalSearch).trim();
  const { data: usersData } = useQuery({
    queryKey: ["admin-users", "principal-picker", userSearch],
    queryFn: () =>
      adminApi.listUsersPage({
        isServiceAccount: false,
        perPage: USER_PICKER_PAGE_SIZE,
        search: userSearch || undefined,
      }),
    enabled: !!currentUser?.is_admin,
    // Keep the previous results on screen while the next search loads.
    placeholderData: keepPreviousData,
  });

  const { data: groupsData } = useQuery({
    queryKey: ["admin-groups"],
    queryFn: () =>
      fetchAllPages((page) => groupsApi.list({ page, per_page: BACKEND_MAX_PAGE_SIZE }), {
        maxPages: 10,
      }),
    enabled: !!currentUser?.is_admin,
  });

  // Read page by page: the backend returns at most 100 per request, so one
  // request for 1000 only offered the first 100 repositories (#959 review).
  const { data: repositoriesData } = useAllRepositories({ enabled: !!currentUser?.is_admin });

  const { data: serviceAccountsData, isLoading: serviceAccountsLoading } = useQuery({
    queryKey: ["service-accounts"],
    queryFn: () => serviceAccountsApi.list(),
    enabled: !!currentUser?.is_admin,
  });

  const { data: projectsData } = useProjects({ enabled: !!currentUser?.is_admin });

  const allPermissions = useMemo(() => permissionsData?.items ?? [], [permissionsData]);
  const permissionsTotal = permissionsData?.pagination?.total ?? 0;

  // Deleting the last rule on the last page leaves that page empty; step back
  // to the new last page instead of showing an empty table under a pager that
  // says "Page 3 of 2". Adjusted during render, React's pattern for state
  // derived from a previous render.
  const lastPage = Math.max(1, Math.ceil(permissionsTotal / pageSize));
  if (permissionsData && page > lastPage) setPage(lastPage);
  const users = usersData?.items ?? [];
  const total = usersData?.total ?? 0;
  const groups = groupsData?.items ?? [];
  const repositories = repositoriesData?.items ?? [];

  // principal options based on selected type
  const principalOptions = useMemo(() => {
    switch (form.principal_type) {
      case "user":
        return users.map((u: User): PrincipalOption => ({
          value: u.id,
          label: u.display_name || u.username,
        }));
      case "service_account":
        return (serviceAccountsData ?? []).map((account: ServiceAccount): PrincipalOption => ({
          value: account.id,
          label: account.display_name || account.username,
          // Display names often contain a description, while tokens and API
          // clients refer to the account by its stable svc-* username.
          searchText: account.username,
        }));
      case "group":
        return groups.map((g: Group): PrincipalOption => ({
          value: g.id,
          label: g.name,
        }));
    }
  }, [form.principal_type, users, serviceAccountsData, groups]);

  const selectedPrincipal = useMemo(
    () => principalOptions.find((principal) => principal.value === form.principal_id),
    [form.principal_id, principalOptions]
  );

  const serviceAccountNames = useMemo(
    () => new Map(
      (serviceAccountsData ?? []).map((account: ServiceAccount) => [
        account.id,
        account.display_name || account.username,
      ])
    ),
    [serviceAccountsData]
  );

  const getPrincipalLabel = useCallback(
    (permission: Permission) =>
      permission.principal_name ??
      (permission.principal_type === "service_account"
        ? serviceAccountNames.get(permission.principal_id)
        : undefined) ??
      permission.principal_id,
    [serviceAccountNames]
  );

  const permissions = useMemo(
    () =>
      filterPermissions(allPermissions, filters, {
        principalLabel: getPrincipalLabel,
        targetLabel: (p) => p.target_name ?? p.target_id,
      }),
    [allPermissions, filters, getPrincipalLabel],
  );
  const filtersActive = hasActiveFilters(filters);

  const filteredPrincipalOptions = useMemo(() => {
    const search = principalSearch.trim().toLowerCase();
    // Users are already filtered by the server (it also matches username and
    // email, which the label does not show), so do not filter them again.
    if (!search || form.principal_type === "user") return principalOptions;

    return principalOptions.filter((principal) =>
      principal.label.toLowerCase().includes(search) ||
      principal.searchText?.toLowerCase().includes(search) ||
      principal.value.toLowerCase().startsWith(search)
    );
  }, [principalOptions, principalSearch, form.principal_type]);

  const repositoryOptions = useMemo(() =>
    repositories.map((r: Repository) => ({
      value: r.id,
      label: `${r.key}${r.name ? ` — ${r.name}` : ""}`,
    })),
  [repositories]);

  const targetOptions = useMemo(() => {
    switch (form.target_type) {
      case "repository":
        return repositoryOptions;
      case "group":
        return groups.map((g: Group) => ({ value: g.id, label: g.name }));
      case "project":
        return (projectsData ?? []).map((p) => ({ value: p.id, label: `${p.name} (${p.key})` }));
      default:
        return [];
    }
  }, [form.target_type, repositoryOptions, groups, projectsData]);

  // -- mutations --
  const createMutation = useMutation({
    mutationFn: (data: CreatePermissionRequest) => permissionsApi.create(data),
    onSuccess: () => {
      toast.success("Permission created successfully");
      queryClient.invalidateQueries({ queryKey: ["admin-permissions"] });
      setCreateOpen(false);
      setForm(EMPTY_FORM);
    },
    onError: mutationErrorToast("Failed to create permission"),
  });

  const resetBulk = useCallback(() => {
    setSelectedRepoIds([]);
    setBulkProgress(null);
    setBulkFailures([]);
  }, []);

  const bulkCreateMutation = useMutation({
    mutationFn: async (input: {
      base: Omit<CreatePermissionRequest, "target_id" | "target_type">;
      repoIds: string[];
    }) => {
      setBulkFailures([]);
      setBulkProgress({ done: 0, total: input.repoIds.length });
      return runSequentially(
        input.repoIds,
        (id) =>
          permissionsApi.create({ ...input.base, target_type: "repository", target_id: id }),
        (done, total) => setBulkProgress({ done, total }),
      );
    },
    onSuccess: (results) => {
      queryClient.invalidateQueries({ queryKey: ["admin-permissions"] });
      const failed = results.filter((r) => !r.ok);
      const created = results.length - failed.length;
      if (failed.length === 0) {
        toast.success(
          created === 1 ? "Permission created successfully" : `${created} permissions created`,
        );
        setCreateOpen(false);
        setForm(EMPTY_FORM);
        resetBulk();
        return;
      }
      // Keep the successful grants; leave only the failed repositories selected
      // so a retry does not hit "already exists" on the ones that worked.
      const label = (id: string) =>
        repositoryOptions.find((o) => o.value === id)?.label ?? id;
      setBulkFailures(
        failed.map((r) => ({
          id: r.item,
          label: label(r.item),
          message: toUserMessage(r.error, "Failed to create permission"),
        })),
      );
      setSelectedRepoIds(failed.map((r) => r.item));
      if (created > 0) toast.success(`${created} of ${results.length} permissions created`);
      toast.error(`${failed.length} failed. See the list in the dialog.`);
    },
    onSettled: () => setBulkProgress(null),
    onError: mutationErrorToast("Failed to create permissions"),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: CreatePermissionRequest;
    }) => permissionsApi.update(id, data),
    onSuccess: () => {
      toast.success("Permission updated successfully");
      queryClient.invalidateQueries({ queryKey: ["admin-permissions"] });
      setEditOpen(false);
      setSelectedPermission(null);
    },
    onError: mutationErrorToast("Failed to update permission"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => permissionsApi.delete(id),
    onSuccess: () => {
      toast.success("Permission deleted successfully");
      queryClient.invalidateQueries({ queryKey: ["admin-permissions"] });
      setDeleteOpen(false);
      setSelectedPermission(null);
    },
    onError: mutationErrorToast("Failed to delete permission"),
  });

  // -- handlers --
  const handleEdit = useCallback(
    (p: Permission) => {
      setSelectedPermission(p);
      setForm({
        principal_type: p.principal_type,
        principal_id: p.principal_id,
        target_type: p.target_type,
        target_id: p.target_id,
        actions: [...p.actions],
      });
      setEditOpen(true);
    },
    []
  );

  const handleDelete = useCallback((p: Permission) => {
    setSelectedPermission(p);
    setDeleteOpen(true);
  }, []);

  const toggleAction = useCallback((action: PermissionAction) => {
    setForm((f) => ({
      ...f,
      actions: f.actions.includes(action)
        ? f.actions.filter((a) => a !== action)
        : [...f.actions, action],
    }));
  }, []);

  // -- columns --
  const columns: DataTableColumn<Permission>[] = [
    {
      id: "principal",
      header: "Principal",
      accessor: getPrincipalLabel,
      sortable: true,
      cell: (p) => (
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-xs">
            {PRINCIPAL_TYPE_LABELS[p.principal_type]}
          </Badge>
          {p.principal_type === "service_account" ? (
            // Back to the account, which shows its access next to its tokens.
            <Link
              href={`/service-accounts?account=${encodeURIComponent(p.principal_id)}`}
              className="text-sm font-medium underline-offset-2 hover:underline"
            >
              {getPrincipalLabel(p)}
            </Link>
          ) : (
            <span className="text-sm font-medium">
              {getPrincipalLabel(p)}
            </span>
          )}
        </div>
      ),
    },
    {
      id: "target",
      header: "Target",
      accessor: (p) => p.target_name ?? p.target_id,
      sortable: true,
      cell: (p) => (
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="text-xs capitalize">
            {p.target_type}
          </Badge>
          <span className="text-sm text-muted-foreground">
            {p.target_name ?? p.target_id}
          </span>
        </div>
      ),
    },
    {
      id: "actions_list",
      header: "Actions",
      cell: (p) => (
        <div className="flex items-center gap-1 flex-wrap">
          {p.actions.map((a) => (
            <span
              key={a}
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${ACTION_COLORS[a] ?? ""}`}
            >
              {a}
            </span>
          ))}
        </div>
      ),
    },
    {
      id: "created_at",
      header: "Created",
      accessor: (p) => p.created_at,
      sortable: true,
      cell: (p) => (
        <span className="text-sm text-muted-foreground">
          {new Date(p.created_at).toLocaleDateString()}
        </span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (p) => (
        <div
          className="flex items-center gap-1 justify-end"
          onClick={(e) => e.stopPropagation()}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => handleEdit(p)}
              >
                <Pencil className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Edit</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="text-destructive hover:text-destructive"
                onClick={() => handleDelete(p)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Delete</TooltipContent>
          </Tooltip>
        </div>
      ),
    },
  ];

  // -- shared form fields --
  const renderFormFields = () => (
    <>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Principal Type</Label>
          <Select
            value={form.principal_type}
            onValueChange={(v) => {
              setForm((f) => ({
                ...f,
                principal_type: v as PermissionPrincipalType,
                principal_id: "",
              }));
              setPrincipalPickerOpen(false);
              setPrincipalSearch("");
            }}
            disabled={editOpen}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="user">User</SelectItem>
              <SelectItem value="service_account">Service Account</SelectItem>
              <SelectItem value="group">Group</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>Principal</Label>
          <Popover
            open={principalPickerOpen}
            onOpenChange={(open) => {
              setPrincipalPickerOpen(open);
              if (!open) setPrincipalSearch("");
            }}
          >
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                role="combobox"
                aria-label="Principal"
                aria-expanded={principalPickerOpen}
                className="w-full justify-between font-normal"
                disabled={
                  editOpen ||
                  (form.principal_type === "service_account" && serviceAccountsLoading)
                }
              >
                {/* #900: a long principal name has to truncate inside the
                    button, not widen it. */}
                <span className="truncate">
                  {form.principal_type === "service_account" && serviceAccountsLoading
                    ? "Loading service accounts..."
                    : selectedPrincipal?.label ??
                      (chosenPrincipal?.id === form.principal_id ? chosenPrincipal.label : undefined) ??
                      (editOpen && selectedPermission
                        ? getPrincipalLabel(selectedPermission)
                        : "Select...")}
                </span>
                <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="w-[var(--radix-popover-trigger-width)] p-0"
              align="start"
            >
              <Command shouldFilter={false}>
                <CommandInput
                  aria-label="Search principals"
                  placeholder="Search principals..."
                  value={principalSearch}
                  onValueChange={setPrincipalSearch}
                />
                <CommandList>
                  {filteredPrincipalOptions.length === 0 && (
                    <CommandEmpty>
                      {principalSearch
                        ? "No principals match your search."
                        : "No principals are available."}
                    </CommandEmpty>
                  )}
                  {form.principal_type === "user" && (
                    <ListTruncationNotice
                      shown={users.length}
                      total={total}
                      className="px-3 py-2 text-xs"
                    />
                  )}
                  {filteredPrincipalOptions.length > 0 && (
                    <CommandGroup heading="Principals">
                      {filteredPrincipalOptions.map((principal) => (
                        <CommandItem
                          key={principal.value}
                          value={principal.value}
                          onSelect={() => {
                            setForm((f) => ({ ...f, principal_id: principal.value }));
                            setChosenPrincipal({ id: principal.value, label: principal.label });
                            setPrincipalPickerOpen(false);
                            setPrincipalSearch("");
                          }}
                        >
                          <Check
                            className={`size-4 ${
                              form.principal_id === principal.value
                                ? "opacity-100"
                                : "opacity-0"
                            }`}
                          />
                          <span className="min-w-0 flex-1 truncate">{principal.label}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Target Type</Label>
          <Select
            value={form.target_type}
            onValueChange={(v) =>
              setForm((f) => ({
                ...f,
                target_type: v as PermissionTargetType,
                target_id: "",
              }))
            }
            disabled={editOpen}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="repository">Repository</SelectItem>
              <SelectItem value="project">Project</SelectItem>
              <SelectItem value="group">Group</SelectItem>
              <SelectItem value="artifact">Artifact</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>{
            form.target_type === "repository"
              ? createOpen ? "Repositories" : "Repository"
              : form.target_type === "project"
                ? "Project"
                : form.target_type === "group"
                  ? "Group (view / manage access)"
                  : "Artifact ID"
          }</Label>
          {form.target_type === "repository" && createOpen ? (
            <RepositoryMultiSelect
              options={repositoryOptions}
              note={
                repositoriesData?.truncated
                  ? `Showing the first ${repositories.length} of ${repositoriesData.total} repositories. To grant on the rest, use a project target.`
                  : undefined
              }
              selected={selectedRepoIds}
              onChange={setSelectedRepoIds}
              disabled={bulkCreateMutation.isPending}
            />
          ) : form.target_type === "artifact" ? (
            <Input
              placeholder="Artifact UUID"
              value={form.target_id}
              onChange={(e) =>
                setForm((f) => ({ ...f, target_id: e.target.value.trim() }))
              }
              disabled={editOpen}
            />
          ) : (
            <Select
              value={form.target_id}
              onValueChange={(v) =>
                setForm((f) => ({ ...f, target_id: v }))
              }
              disabled={editOpen}
            >
              {/* #900: `SelectTrigger` is `w-fit whitespace-nowrap`, so a long
                  repository key grew the trigger past the dialog. Full width
                  bounds it and the value truncates; the dropdown is capped and
                  its items truncate too. */}
              <SelectTrigger className="w-full">
                <SelectValue placeholder={`Select ${form.target_type}...`} />
              </SelectTrigger>
              <SelectContent className="max-w-[min(90vw,32rem)]">
                {targetOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value} title={o.label}>
                    <span className="truncate">{o.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {form.target_type === "project" && (
            <p className="text-xs text-muted-foreground">
              A grant on a project applies to every repository in it, including
              repositories added later. To manage who belongs to a project, use
              its{" "}
              <Link href="/projects" className="underline underline-offset-2">
                Members tab
              </Link>
              .
            </p>
          )}
          {bulkProgress && (
            <p className="text-xs text-muted-foreground" role="status">
              Creating {bulkProgress.done} of {bulkProgress.total}...
            </p>
          )}
          {bulkFailures.length > 0 && (
            <div className="rounded-md border border-destructive/40 p-2 text-xs" role="alert">
              <p className="mb-1 font-medium text-destructive">
                {bulkFailures.length} not created (the rest were):
              </p>
              <ul className="space-y-0.5">
                {bulkFailures.map((f) => (
                  <li key={f.id}>
                    <span className="font-medium">{f.label}</span>: {f.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {form.target_type === "group" && (
            // #4653: a group-target rule grants read/admin on the group
            // object, not membership and not the group's repository access.
            // A user read "Target Group" as "add this account to the group".
            <p className="text-xs text-muted-foreground">
              This controls who can view or manage the group itself. To give
              this principal the group&apos;s repository access, add it as a
              member on the{" "}
              <Link href="/groups" className="underline underline-offset-2">
                Groups page
              </Link>
              .
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label>Actions</Label>
        <div className="flex items-center gap-4">
          {ALL_ACTIONS.map((action) => (
            <div key={action} className="flex items-center gap-2">
              <Checkbox
                id={`action-${action}`}
                checked={form.actions.includes(action)}
                onCheckedChange={() => toggleAction(action)}
              />
              <Label
                htmlFor={`action-${action}`}
                className="text-sm capitalize cursor-pointer"
              >
                {action}
              </Label>
            </div>
          ))}
        </div>
      </div>
    </>
  );

  // -- render --
  if (!currentUser?.is_admin) {
    return (
      <div className="space-y-6">
        <PageHeader title="Permissions" />
        <p className="text-sm text-muted-foreground">
          You must be an administrator to view this page.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Permissions"
        description="Control access to repositories and resources."
        actions={
          <Button
            onClick={() => {
              setForm(newForm());
              resetBulk();
              setCreateOpen(true);
            }}
          >
            <Plus className="size-4" />
            Create Permission
          </Button>
        }
      />

      {scopedAccountId && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <span>
            Showing rules for service account{" "}
            <Link
              href={`/service-accounts?account=${encodeURIComponent(scopedAccountId)}`}
              className="font-medium underline underline-offset-2"
            >
              {serviceAccountNames.get(scopedAccountId) ?? scopedAccountId}
            </Link>
            .
          </span>
          <Button variant="ghost" size="sm" onClick={clearScopedAccount}>
            Show all rules
          </Button>
        </div>
      )}

      {(permissionsTotal > 0 || filtersActive) && (
        <PermissionFilterBar
          filters={filters}
          onChange={setFilters}
          shown={permissions.length}
          total={allPermissions.length}
        />
      )}

      {!permissionsLoading && permissionsTotal === 0 && !filtersActive && !scopedAccountId ? (
        <EmptyState
          icon={Shield}
          title="No permissions configured"
          description="Create a permission rule to control access to repositories and resources."
          action={
            <Button
              onClick={() => {
                setForm(newForm());
                resetBulk();
                setCreateOpen(true);
              }}
            >
              <Plus className="size-4" />
              Create Permission
            </Button>
          }
        />
      ) : (
        <div className="space-y-2">
          {/* The backend lists rules newest first and takes no sort parameter,
              so a column sort can only order the page on screen (#1187) */}
          {permissionsTotal > pageSize && (
            <p className="text-xs text-muted-foreground">
              Sorting by a column, and filtering by name or action, applies to the rules on this page only.
            </p>
          )}
          <DataTable
            columns={columns}
            data={permissions}
            total={permissionsTotal}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            pageSizeOptions={[20, 50, PERMISSIONS_MAX_PER_PAGE]}
            loading={permissionsLoading}
            // the previous page stays up as placeholder data until the next arrives (#1188)
            fetching={permissionsPageLoading}
            emptyMessage={
              filtersActive
                ? "No permissions match these filters."
                : scopedAccountId
                  ? "This service account has no rules, so its tokens are refused everywhere. Create a permission to grant it access."
                  : "No permissions found."
            }
            rowKey={(p) => p.id}
          />
        </div>
      )}

      {/* MCP namespace grants (Phase 3); renders nothing without a hosted MCP
          repository or on a backend that does not serve the grants API.
          useSearchParams() inside needs a Suspense boundary. */}
      <Suspense fallback={null}>
        <McpNamespaceGrants repositories={repositories} />
      </Suspense>

      {/* Create Permission Dialog */}
      <Dialog
        open={createOpen}
        onOpenChange={(o) => {
          setCreateOpen(o);
          if (!o) {
            setForm(EMPTY_FORM);
            resetBulk();
            setPrincipalPickerOpen(false);
            setPrincipalSearch("");
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Permission</DialogTitle>
            <DialogDescription>
              Grant a user, service account, or group access to a target resource.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (form.target_type === "repository") {
                if (!form.principal_id || selectedRepoIds.length === 0 || form.actions.length === 0) {
                  toast.error("Please fill in all required fields");
                  return;
                }
                bulkCreateMutation.mutate({
                  base: {
                    principal_type: form.principal_type,
                    principal_id: form.principal_id,
                    actions: form.actions,
                  },
                  repoIds: selectedRepoIds,
                });
                return;
              }
              if (!form.principal_id || !form.target_id || form.actions.length === 0) {
                toast.error("Please fill in all required fields");
                return;
              }
              createMutation.mutate({
                principal_type: form.principal_type,
                principal_id: form.principal_id,
                target_type: form.target_type,
                target_id: form.target_id,
                actions: form.actions,
              });
            }}
          >
            {renderFormFields()}
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setForm(EMPTY_FORM);
                  resetBulk();
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={createMutation.isPending || bulkCreateMutation.isPending}
              >
                {createMutation.isPending || bulkCreateMutation.isPending
                  ? "Creating..."
                  : form.target_type === "repository" && selectedRepoIds.length > 1
                    ? `Create ${selectedRepoIds.length} Permissions`
                    : "Create Permission"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Permission Dialog */}
      <Dialog
        open={editOpen}
        onOpenChange={(o) => {
          setEditOpen(o);
          if (!o) {
            setSelectedPermission(null);
            setForm(EMPTY_FORM);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Permission</DialogTitle>
            <DialogDescription>
              Update the granted actions for this permission.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (selectedPermission && form.principal_id && form.target_id && form.actions.length > 0) {
                updateMutation.mutate({
                  id: selectedPermission.id,
                  data: {
                    principal_type: form.principal_type,
                    principal_id: form.principal_id,
                    target_type: form.target_type,
                    target_id: form.target_id,
                    actions: form.actions,
                  },
                });
              }
            }}
          >
            {renderFormFields()}
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setEditOpen(false);
                  setSelectedPermission(null);
                  setForm(EMPTY_FORM);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={updateMutation.isPending}>
                {updateMutation.isPending ? "Saving..." : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Permission Confirm */}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={(o) => {
          setDeleteOpen(o);
          if (!o) setSelectedPermission(null);
        }}
        title="Delete Permission"
        description="Deleting this permission will revoke the associated access. Users, service accounts, or groups will lose the granted actions on the target resource. This action cannot be undone."
        confirmText="Delete Permission"
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (selectedPermission) deleteMutation.mutate(selectedPermission.id);
        }}
      />
    </div>
  );
}
