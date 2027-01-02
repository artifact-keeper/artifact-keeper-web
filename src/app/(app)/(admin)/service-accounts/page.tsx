"use client";

import { useState, useCallback, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Plus,
  Trash2,
  Pencil,
  Key,
  ToggleLeft,
  ToggleRight,
} from "lucide-react";
import { toast } from "sonner";

import { serviceAccountsApi } from "@/lib/api/service-accounts";
import { projectsApi } from "@/lib/api/projects";
import {
  DEFAULT_ACCESS_GRANT,
  SERVICE_ACCOUNT_GRANTS_KEY,
  applyGrants,
  buildGrants,
  grantsByAccount,
  isAccessGrantComplete,
  listServiceAccountGrants,
  type AccessGrantValue,
  type FailedGrant,
} from "@/lib/service-account-access";
import { apiErrorMessage } from "@/lib/api/fetch";
import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import type {
  ServiceAccount,
  ServiceAccountToken,
  CreateServiceAccountRequest,
  ServiceAccountDetail,
  CreateTokenRequest,
  CreateTokenResponse,
  RepoSelector,
} from "@/lib/api/service-accounts";
import { useAuth } from "@/providers/auth-provider";
import { SCOPES } from "@/lib/constants/token";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Alert,
  AlertTitle,
  AlertDescription,
} from "@/components/ui/alert";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";

import { PageHeader } from "@/components/common/page-header";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { EmptyState } from "@/components/common/empty-state";
import { TokenCreatedAlert } from "@/components/common/token-created-alert";
import { TokenCreateForm } from "@/components/common/token-create-form";
import { TokenScopeBadges } from "@/components/common/token-scope-badges";
import {
  ACCESS_MODEL_COPY,
  AccountAccess,
  GrantFailures,
  NoAccessBadge,
  summarizeGrants,
} from "./_components/account-access";
import { AccessGrantForm } from "./_components/access-grant-form";
import { TokenAccessNotice } from "./_components/token-access-notice";

/** CI both pulls and pushes, so a new token starts with read and write. */
const SERVICE_ACCOUNT_TOKEN_SCOPES = ["read:artifacts", "write:artifacts"];

function renderRepoAccess(t: ServiceAccountToken) {
  if (t.repo_selector) {
    const parts: string[] = [];
    if (t.repo_selector.match_formats?.length) {
      parts.push(`${t.repo_selector.match_formats.length} format(s)`);
    }
    if (t.repo_selector.match_pattern) {
      parts.push(t.repo_selector.match_pattern);
    }
    const labelCount = Object.keys(t.repo_selector.match_labels ?? {}).length;
    if (labelCount > 0) {
      parts.push(`${labelCount} label(s)`);
    }
    return (
      <Badge variant="secondary" className="text-xs">
        {parts.join(", ") || "Selector"}
      </Badge>
    );
  }
  if (t.repository_ids?.length > 0) {
    return (
      <Badge variant="secondary" className="text-xs">
        {t.repository_ids.length} repo(s)
      </Badge>
    );
  }
  return (
    <span className="text-xs text-muted-foreground">All repos</span>
  );
}

export default function ServiceAccountsPage() {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  // "What can this account reach?" (artifact-keeper#6944). "none" is an
  // explicit choice, never the silent default.
  const [createAccess, setCreateAccess] = useState<"grant" | "none">("grant");
  const [createGrant, setCreateGrant] = useState<AccessGrantValue>(DEFAULT_ACCESS_GRANT);
  // Set when the account was created but some grants were refused: the
  // account is kept and the failures are offered for retry.
  const [createdAccount, setCreatedAccount] = useState<ServiceAccountDetail | null>(null);
  const [createFailed, setCreateFailed] = useState<FailedGrant[]>([]);
  const [retryingGrants, setRetryingGrants] = useState(false);

  // Edit dialog
  const [editOpen, setEditOpen] = useState(false);
  const [editAccount, setEditAccount] = useState<ServiceAccount | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");

  // Delete dialog
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteAccount, setDeleteAccount] = useState<ServiceAccount | null>(
    null
  );

  // Token management dialog
  const [tokenAccount, setTokenAccount] = useState<ServiceAccount | null>(null);
  const [tokenDialogOpen, setTokenDialogOpen] = useState(false);
  const [createTokenOpen, setCreateTokenOpen] = useState(false);
  const [tokenName, setTokenName] = useState("");
  const [tokenExpiry, setTokenExpiry] = useState("90");
  const [tokenScopes, setTokenScopes] = useState<string[]>(SERVICE_ACCOUNT_TOKEN_SCOPES);
  // The whole create response, not just the secret: the reveal also reports
  // the expiry the server stamped and whether the instance policy set it
  // (backend artifact-keeper#3460, #854).
  const [newlyCreatedToken, setNewlyCreatedToken] =
    useState<CreateTokenResponse | null>(null);
  const [revokeTokenId, setRevokeTokenId] = useState<string | null>(null);
  const [tokenRepoSelector, setTokenRepoSelector] = useState<RepoSelector>({});
  // The list's "Add access" opens the account with the grant form showing.
  const [addAccessOnOpen, setAddAccessOnOpen] = useState(false);
  // `?account=<id>` opens that account, e.g. from a Permissions page link.
  const [linkedAccountId, setLinkedAccountId] = useState<string | null>(() =>
    globalThis.window === undefined
      ? null
      : new URLSearchParams(globalThis.window.location.search).get("account"),
  );

  // Queries
  const { data: accounts = [], isLoading, error, refetch } = useQuery({
    queryKey: ["service-accounts"],
    queryFn: () => serviceAccountsApi.list(),
    enabled: !!currentUser?.is_admin,
  });

  // What each account can reach (#6944): its permission rules, read in one
  // paged sweep and grouped by account. No API on backend 1.12.x lists a
  // principal's role assignments, and a new account has none, so grants are
  // the whole picture shown here.
  const {
    data: allGrants = [],
    isLoading: grantsLoading,
    isError: grantsError,
  } = useQuery({
    queryKey: SERVICE_ACCOUNT_GRANTS_KEY,
    queryFn: listServiceAccountGrants,
    enabled: !!currentUser?.is_admin,
  });
  const grantsFor = useMemo(() => grantsByAccount(allGrants), [allGrants]);

  // Optional: without it the grant form simply offers no project picker.
  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: () => projectsApi.list(),
    enabled: !!currentUser?.is_admin,
    retry: false,
  });

  const {
    data: tokens = [],
    isLoading: tokensLoading,
    error: tokensError,
    refetch: refetchTokens,
  } = useQuery({
    queryKey: ["service-account-tokens", tokenAccount?.id],
    queryFn: () =>
      tokenAccount ? serviceAccountsApi.listTokens(tokenAccount.id) : [],
    enabled: !!tokenAccount,
  });

  // Mutations
  const resetCreate = useCallback(() => {
    setCreateName("");
    setCreateDescription("");
    setCreateAccess("grant");
    setCreateGrant(DEFAULT_ACCESS_GRANT);
    setCreatedAccount(null);
    setCreateFailed([]);
  }, []);

  const createMutation = useMutation({
    mutationFn: async ({
      req,
      grant,
    }: {
      req: CreateServiceAccountRequest;
      grant: AccessGrantValue | null;
    }) => {
      const account = await serviceAccountsApi.create(req);
      // The account exists from here on. A refused grant is reported with a
      // retry, never rolled back by deleting the account.
      const failed = grant ? await applyGrants(buildGrants(account.id, grant)) : [];
      return { account, failed };
    },
    onSuccess: ({ account, failed }) => {
      queryClient.invalidateQueries({ queryKey: ["service-accounts"] });
      queryClient.invalidateQueries({ queryKey: SERVICE_ACCOUNT_GRANTS_KEY });
      if (failed.length > 0) {
        setCreatedAccount(account);
        setCreateFailed(failed);
        return;
      }
      setCreateOpen(false);
      resetCreate();
      toast.success("Service account created");
    },
    onError: mutationErrorToast("Failed to create service account"),
  });

  const retryCreateGrants = async () => {
    setRetryingGrants(true);
    try {
      const still = await applyGrants(createFailed);
      setCreateFailed(still);
      queryClient.invalidateQueries({ queryKey: SERVICE_ACCOUNT_GRANTS_KEY });
      if (still.length === 0) {
        toast.success("Access granted");
        setCreateOpen(false);
        resetCreate();
      }
    } finally {
      setRetryingGrants(false);
    }
  };

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      display_name,
      is_active,
    }: {
      id: string;
      display_name?: string;
      is_active?: boolean;
    }) => serviceAccountsApi.update(id, { display_name, is_active }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["service-accounts"] });
      setEditOpen(false);
      setEditAccount(null);
      toast.success("Service account updated");
    },
    onError: mutationErrorToast("Failed to update service account"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => serviceAccountsApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["service-accounts"] });
      setDeleteOpen(false);
      setDeleteAccount(null);
      toast.success("Service account deleted");
    },
    onError: mutationErrorToast("Failed to delete service account"),
  });

  // Every way out of the token form, so that the next one starts empty (#1378).
  const closeTokenForm = useCallback(() => {
    setCreateTokenOpen(false);
    setTokenName("");
    setTokenScopes(SERVICE_ACCOUNT_TOKEN_SCOPES);
    setTokenExpiry("90");
    setTokenRepoSelector({});
  }, []);

  const createTokenMutation = useMutation({
    mutationFn: ({ id, req }: { id: string; req: CreateTokenRequest }) =>
      serviceAccountsApi.createToken(id, req),
    onSuccess: (result: CreateTokenResponse) => {
      queryClient.invalidateQueries({
        queryKey: ["service-account-tokens", tokenAccount?.id],
      });
      queryClient.invalidateQueries({ queryKey: ["service-accounts"] });
      setNewlyCreatedToken(result);
      closeTokenForm();
      toast.success("Token created");
    },
    // Backend 1.10.0 refuses an out-of-range `expires_in_days` with a 400 whose
    // message names the range the instance policy permits
    // (artifact-keeper#3460, #854) — show that text, not the ApiError envelope.
    onError: (err: unknown) =>
      toast.error(apiErrorMessage(err) ?? toUserMessage(err, "Failed to create token")),
  });

  const revokeTokenMutation = useMutation({
    mutationFn: ({ accountId, tokenId }: { accountId: string; tokenId: string }) =>
      serviceAccountsApi.revokeToken(accountId, tokenId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["service-account-tokens", tokenAccount?.id],
      });
      queryClient.invalidateQueries({ queryKey: ["service-accounts"] });
      setRevokeTokenId(null);
      toast.success("Token revoked");
    },
    onError: mutationErrorToast("Failed to revoke token"),
  });

  // Handlers
  const handleEdit = useCallback((account: ServiceAccount) => {
    setEditAccount(account);
    setEditDisplayName(account.display_name ?? "");
    setEditOpen(true);
  }, []);

  const handleManageTokens = useCallback(
    (account: ServiceAccount, addAccess = false) => {
      setTokenAccount(account);
      setAddAccessOnOpen(addAccess);
      setTokenDialogOpen(true);
    },
    [],
  );

  // Back from the token form, the access panel opens closed.
  const openCreateToken = useCallback(() => {
    setAddAccessOnOpen(false);
    setCreateTokenOpen(true);
  }, []);

  // Open a linked account once the list has it. Adjusted during render,
  // React's pattern for state derived from loaded data.
  if (linkedAccountId && accounts.length > 0) {
    const linked = accounts.find((a) => a.id === linkedAccountId);
    setLinkedAccountId(null);
    if (linked) handleManageTokens(linked);
  }

  if (!currentUser?.is_admin) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Access Denied</AlertTitle>
        <AlertDescription>
          You need admin privileges to manage service accounts.
        </AlertDescription>
      </Alert>
    );
  }

  // Columns
  const columns: DataTableColumn<ServiceAccount>[] = [
    {
      id: "username",
      header: "Username",
      accessor: (a) => a.username,
      sortable: true,
      cell: (a) => (
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-muted-foreground" />
          <span className="font-medium text-sm">{a.username}</span>
        </div>
      ),
    },
    {
      id: "display_name",
      header: "Description",
      cell: (a) => (
        <span
          className="block max-w-xs truncate text-sm text-muted-foreground"
          title={a.display_name || undefined}
        >
          {a.display_name || "-"}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (a) => (
        <StatusBadge
          status={a.is_active ? "Active" : "Inactive"}
          color={a.is_active ? "green" : "red"}
        />
      ),
    },
    {
      id: "access",
      header: "Access",
      cell: (a) => {
        if (grantsLoading) {
          return <span className="text-xs text-muted-foreground">...</span>;
        }
        // Not "No access": the rules could not be read, so nothing is known.
        if (grantsError) {
          return <span className="text-xs text-muted-foreground">Unavailable</span>;
        }
        const grants = grantsFor.get(a.id) ?? [];
        if (grants.length > 0) {
          return <span className="text-sm">{summarizeGrants(grants)}</span>;
        }
        return (
          <div className="flex items-center gap-2">
            <NoAccessBadge />
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0 text-xs"
              onClick={() => handleManageTokens(a, true)}
            >
              Add access
            </Button>
          </div>
        );
      },
    },
    {
      id: "tokens",
      header: "Tokens",
      accessor: (a) => a.token_count,
      cell: (a) => (
        <Badge variant="secondary" className="text-xs">
          {a.token_count}
        </Badge>
      ),
    },
    {
      id: "created",
      header: "Created",
      accessor: (a) => a.created_at,
      sortable: true,
      cell: (a) => (
        <span className="text-sm text-muted-foreground">
          {new Date(a.created_at).toLocaleDateString()}
        </span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (a) => (
        <div className="flex items-center gap-1 justify-end">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => handleManageTokens(a)}
              >
                <Key className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Access and tokens</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => handleEdit(a)}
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
                onClick={() =>
                  updateMutation.mutate({
                    id: a.id,
                    is_active: !a.is_active,
                  })
                }
              >
                {a.is_active ? (
                  <ToggleRight className="size-3.5" />
                ) : (
                  <ToggleLeft className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {a.is_active ? "Deactivate" : "Activate"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  setDeleteAccount(a);
                  setDeleteOpen(true);
                }}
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

  // Token columns for the manage dialog
  const tokenColumns: DataTableColumn<ServiceAccountToken>[] = [
    {
      id: "name",
      header: "Name",
      accessor: (t) => t.name,
      cell: (t) => (
        <div className="flex items-center gap-2 min-w-0">
          <Key className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="font-medium text-sm truncate max-w-[18rem]" title={t.name}>
            {t.name}
          </span>
          {t.is_expired && (
            <Badge variant="destructive" className="text-xs">
              Expired
            </Badge>
          )}
        </div>
      ),
    },
    {
      id: "prefix",
      header: "Prefix",
      cell: (t) => (
        <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
          {t.token_prefix}...
        </code>
      ),
    },
    {
      id: "scopes",
      header: "Scopes",
      cell: (t) => <TokenScopeBadges scopes={t.scopes} />,
    },
    {
      id: "repo_access",
      header: "Repo Access",
      cell: renderRepoAccess,
    },
    {
      id: "last_used",
      header: "Last Used",
      cell: (t) =>
        t.last_used_at ? (
          <span className="text-sm text-muted-foreground">
            {new Date(t.last_used_at).toLocaleDateString()}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">Never</span>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: (t) => (
        <div className="flex justify-end">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="text-destructive hover:text-destructive"
                onClick={() => setRevokeTokenId(t.id)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Revoke</TooltipContent>
          </Tooltip>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service Accounts"
        description="Machine identities for CI/CD pipelines and automated systems. Each service account can have its own API tokens, independent of any human user."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            Create Service Account
          </Button>
        }
      />

      {accounts.length === 0 && !isLoading && !error ? (
        <EmptyState
          icon={Bot}
          title="No service accounts"
          description="Create a service account to give CI/CD pipelines and automated systems their own identity and API tokens."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              Create Service Account
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={accounts}
          loading={isLoading}
          error={error}
          onRetry={refetch}
          rowKey={(a) => a.id}
          emptyMessage="No service accounts found."
        />
      )}

      {/* Create Service Account Dialog */}
      <Dialog
        open={createOpen}
        onOpenChange={(o) => {
          setCreateOpen(o);
          if (!o) resetCreate();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Service Account</DialogTitle>
            <DialogDescription>
              Service accounts are machine identities. The username will be
              prefixed with &quot;svc-&quot; automatically.
            </DialogDescription>
          </DialogHeader>
          {createdAccount ? (
            <div className="space-y-4">
              <GrantFailures
                title={`${createdAccount.username} was created, but some access was not granted`}
                failed={createFailed}
                retrying={retryingGrants}
                onRetry={() => void retryCreateGrants()}
              />
              <p className="text-xs text-muted-foreground">
                The account is kept. You can also add access later from the account.
              </p>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setCreateOpen(false);
                    resetCreate();
                  }}
                >
                  Close
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate({
                  req: {
                    name: createName,
                    description: createDescription || undefined,
                  },
                  grant: createAccess === "grant" ? createGrant : null,
                });
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="svc-name">Name</Label>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">svc-</span>
                  <Input
                    id="svc-name"
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                    placeholder="deploy-pipeline"
                    required
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Alphanumeric characters and hyphens only.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="svc-description">Description</Label>
                <Input
                  id="svc-description"
                  value={createDescription}
                  onChange={(e) => setCreateDescription(e.target.value)}
                  placeholder="Production deployment pipeline"
                />
              </div>
              <fieldset className="space-y-3 border-t pt-4">
                <legend className="text-sm font-medium">What can this account reach?</legend>
                <p className="text-xs text-muted-foreground">{ACCESS_MODEL_COPY}</p>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="svc-access"
                      checked={createAccess === "grant"}
                      onChange={() => setCreateAccess("grant")}
                    />
                    Grant access now
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="svc-access"
                      checked={createAccess === "none"}
                      onChange={() => setCreateAccess("none")}
                    />
                    No access for now
                  </label>
                </div>
                {createAccess === "grant" ? (
                  <AccessGrantForm
                    value={createGrant}
                    onChange={setCreateGrant}
                    projects={projects}
                    idPrefix="create"
                  />
                ) : (
                  <Alert variant="destructive">
                    <AlertTitle>No access</AlertTitle>
                    <AlertDescription>
                      Tokens for this account will be refused everywhere until it is granted access.
                    </AlertDescription>
                  </Alert>
                )}
              </fieldset>
              <DialogFooter>
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => {
                    setCreateOpen(false);
                    resetCreate();
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    createMutation.isPending ||
                    !createName ||
                    (createAccess === "grant" && !isAccessGrantComplete(createGrant))
                  }
                >
                  {createMutation.isPending ? "Creating..." : "Create"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Service Account Dialog */}
      <Dialog
        open={editOpen}
        onOpenChange={(o) => {
          setEditOpen(o);
          if (!o) setEditAccount(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Edit: {editAccount?.username}
            </DialogTitle>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (editAccount) {
                updateMutation.mutate({
                  id: editAccount.id,
                  // Empty clears it; a missing field means "unchanged" (#1468).
                  display_name: editDisplayName,
                });
              }
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="edit-display-name">Description</Label>
              <Input
                id="edit-display-name"
                value={editDisplayName}
                onChange={(e) => setEditDisplayName(e.target.value)}
                placeholder="Description for this service account"
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={updateMutation.isPending}>
                {updateMutation.isPending ? "Saving..." : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Manage Tokens Dialog */}
      <Dialog
        open={tokenDialogOpen}
        onOpenChange={(o) => {
          setTokenDialogOpen(o);
          if (!o) {
            setTokenAccount(null);
            setNewlyCreatedToken(null);
            closeTokenForm();
          }
        }}
      >
        {/* Wide but capped (#900): the token table carries a name, a prefix,
            scope badges and a repo-access summary, which a fixed `sm:max-w-2xl`
            could not fit — the table spilled over the dialog's edge. Same idiom
            the other wide dialogs in this app use; past the cap the table
            scrolls horizontally inside the dialog. */}
        <DialogContent className="max-h-[90vh] w-[min(72rem,calc(100vw-2rem))] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-none">
          <DialogHeader>
            <DialogTitle>{tokenAccount?.username}</DialogTitle>
            <DialogDescription>
              What this service account can reach, and its API tokens.
            </DialogDescription>
          </DialogHeader>

          {newlyCreatedToken ? (
            <TokenCreatedAlert
              title="Token Created"
              description="Copy this token now. You will not be able to see it again."
              token={newlyCreatedToken.token}
              expiresAt={newlyCreatedToken.expires_at}
              policyApplied={newlyCreatedToken.policy_applied}
              onDone={() => setNewlyCreatedToken(null)}
            />
          ) : createTokenOpen ? (
            <TokenCreateForm
              title="Create Token"
              description="Generate a new API token for this service account."
              name={tokenName}
              onNameChange={setTokenName}
              namePlaceholder="e.g., production-deploy"
              expiry={tokenExpiry}
              onExpiryChange={setTokenExpiry}
              scopes={tokenScopes}
              onScopesChange={setTokenScopes}
              availableScopes={SCOPES}
              isPending={createTokenMutation.isPending}
              onSubmit={() => {
                if (tokenAccount) {
                  const hasSelector =
                    (tokenRepoSelector.match_formats?.length ?? 0) > 0 ||
                    Object.keys(tokenRepoSelector.match_labels ?? {}).length > 0 ||
                    !!tokenRepoSelector.match_pattern;
                  createTokenMutation.mutate({
                    id: tokenAccount.id,
                    req: {
                      name: tokenName,
                      scopes: tokenScopes,
                      expires_in_days:
                        tokenExpiry === "0" ? undefined : Number(tokenExpiry),
                      repo_selector: hasSelector ? tokenRepoSelector : undefined,
                    },
                  });
                }
              }}
              onCancel={closeTokenForm}
              submitLabel="Create Token"
              showRepoSelector
              repoSelector={tokenRepoSelector}
              onRepoSelectorChange={setTokenRepoSelector}
              repoSelectorPreview={serviceAccountsApi.previewRepoSelector}
              notice={
                tokenAccount && (
                  <TokenAccessNotice
                    account={tokenAccount}
                    grants={grantsFor.get(tokenAccount.id) ?? []}
                    grantsLoading={grantsLoading || grantsError}
                    selector={tokenRepoSelector}
                  />
                )
              }
            />
          ) : (
            <div className="space-y-4">
              {tokenAccount && (
                <AccountAccess
                  key={tokenAccount.id}
                  account={tokenAccount}
                  grants={grantsFor.get(tokenAccount.id) ?? []}
                  loading={grantsLoading}
                  error={grantsError}
                  projects={projects}
                  initialAdding={addAccessOnOpen}
                />
              )}
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">Tokens</h3>
                <Button
                  size="sm"
                  onClick={openCreateToken}
                >
                  <Plus className="size-4" />
                  Create Token
                </Button>
              </div>

              {tokens.length === 0 && !tokensLoading && !tokensError ? (
                <EmptyState
                  icon={Key}
                  title="No tokens"
                  description="Create a token for this service account."
                  action={
                    <Button
                      size="sm"
                      onClick={openCreateToken}
                    >
                      <Plus className="size-4" />
                      Create Token
                    </Button>
                  }
                />
              ) : (
                <DataTable
                  columns={tokenColumns}
                  data={tokens}
                  loading={tokensLoading}
                  error={tokensError}
                  onRetry={refetchTokens}
                  rowKey={(t) => t.id}
                  emptyMessage="No tokens found."
                />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Service Account Confirm */}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={(o) => {
          if (!o) {
            setDeleteOpen(false);
            setDeleteAccount(null);
          }
        }}
        title="Delete Service Account"
        description={`This will permanently delete "${deleteAccount?.username}" and revoke all its tokens. Any pipelines using those tokens will lose access immediately.`}
        confirmText="Delete"
        typeToConfirm={deleteAccount?.username}
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteAccount) deleteMutation.mutate(deleteAccount.id);
        }}
      />

      {/* Revoke Token Confirm */}
      <ConfirmDialog
        open={!!revokeTokenId}
        onOpenChange={(o) => {
          if (!o) setRevokeTokenId(null);
        }}
        title="Revoke Token"
        description="This will permanently invalidate this token. Any systems using it will lose access immediately."
        confirmText="Revoke"
        danger
        loading={revokeTokenMutation.isPending}
        onConfirm={() => {
          if (revokeTokenId && tokenAccount) {
            revokeTokenMutation.mutate({
              accountId: tokenAccount.id,
              tokenId: revokeTokenId,
            });
          }
        }}
      />
    </div>
  );
}
