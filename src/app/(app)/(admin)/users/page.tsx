/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useState, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  Trash2,
  KeyRound,
  Key,
  ToggleLeft,
  ToggleRight,
  Copy,
  Users,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import { toast } from "sonner";

import "@/lib/sdk-client";
import {
  createUser as sdkCreateUser,
  updateUser as sdkUpdateUser,
  resetPassword as sdkResetPassword,
  deleteUser as sdkDeleteUser,
} from "@artifact-keeper/sdk";
import { adminApi } from "@/lib/api/admin";
import type { ApiKey } from "@/lib/api/profile";
import { apiErrorMessage } from "@/lib/api/fetch";
import { backendAtLeast, TOTP_RESET_MIN } from "@/lib/backend-version";
import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import { invalidateGroup } from "@/lib/query-keys";
import { useAuth } from "@/providers/auth-provider";
import type { User, CreateUserResponse } from "@/types";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";

import { PageHeader } from "@/components/common/page-header";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { StatusBadge } from "@/components/common/status-badge";
import { AuthSourceBadge, getAuthProviderLabel } from "@/components/common/auth-source-badge";
import { TokenExpiredBadge } from "@/components/common/token-expired-badge";
import { TokenScopeBadges } from "@/components/common/token-scope-badges";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/common/empty-state";
import { PasswordPolicyHint } from "@/components/common/password-policy-hint";
import { useSecurityReviewerColumn } from "@/components/common/security-reviewer-switch";
import { unwrap } from "@/lib/sdk-utils";

// -- helpers --

function generateRandomPassword(length = 16): string {
  const chars =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%&*";
  const array = new Uint32Array(length);
  crypto.getRandomValues(array);
  return Array.from(array, (n) => chars[n % chars.length]).join("");
}

// -- types --

interface CreateUserForm {
  username: string;
  email: string;
  display_name: string;
  password: string;
  auto_generate: boolean;
  is_admin: boolean;
}

interface EditUserForm {
  email: string;
  display_name: string;
  is_admin: boolean;
  is_active: boolean;
}

const EMPTY_CREATE: CreateUserForm = {
  username: "",
  email: "",
  display_name: "",
  password: "",
  auto_generate: true,
  is_admin: false,
};

// -- page --

/** The backend refuses a password reset for these: they have no local password. */
function isExternalAccount(u: User): boolean {
  return !!u.auth_provider && u.auth_provider !== "local";
}

export default function UsersPage() {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();

  // modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [tokensOpen, setTokensOpen] = useState(false);
  const [revokeTokenId, setRevokeTokenId] = useState<string | null>(null);
  const [resetTotpUser, setResetTotpUser] = useState<User | null>(null);

  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [generatedPassword, setGeneratedPassword] = useState<string | null>(null);
  const [passwordUsername, setPasswordUsername] = useState<string | null>(null);

  // forms
  const [createForm, setCreateForm] = useState<CreateUserForm>(EMPTY_CREATE);
  const [editForm, setEditForm] = useState<EditUserForm>({
    email: "",
    display_name: "",
    is_admin: false,
    is_active: true,
  });

  // server-side pagination (#564)
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // -- queries --
  // People only (#825). Service accounts are rows in the `users` table, so an
  // unfiltered listing renders them here with person-only actions -- Edit,
  // Reset password, Force password change -- none of which apply to an
  // identity that authenticates with API tokens, and all of which are already
  // offered in their applicable form on the Service Accounts page. The filter
  // has to be server-side: this listing is paginated (#564), so dropping rows
  // from a page in the browser would leave `total` counting rows the page no
  // longer shows.
  const { data: usersData, isLoading, error, refetch } = useQuery({
    queryKey: ["admin-users", page, pageSize],
    queryFn: () =>
      adminApi.listUsersPage({ page, perPage: pageSize, isServiceAccount: false }),
    enabled: !!currentUser?.is_admin,
  });

  const users = usersData?.items;
  const totalUsers = usersData?.total ?? 0;

  const reviewerColumn = useSecurityReviewerColumn<User>(
    "users",
    !!currentUser?.is_admin,
    (u) => u.username,
  );

  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
  });
  const canResetTotp = backendAtLeast(health?.version, TOTP_RESET_MIN);

  // -- mutations --
  const createMutation = useMutation({
    mutationFn: async (form: CreateUserForm) => {
      const payload: Record<string, unknown> = {
        username: form.username,
        email: form.email,
        display_name: form.display_name,
        is_admin: form.is_admin,
      };
      if (!form.auto_generate && form.password) {
        payload.password = form.password;
      }
      const data = await unwrap(sdkCreateUser({
        body: payload as any,
      }));
      return data as any as CreateUserResponse;
    },
    onSuccess: (data) => {
      invalidateGroup(queryClient, "users");
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);

      if (data.generated_password) {
        setGeneratedPassword(data.generated_password);
        setPasswordUsername(data.user.username);
        setPasswordOpen(true);
      } else {
        toast.success("User created successfully");
      }
    },
    onError: mutationErrorToast("Failed to create user"),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data: formData }: { id: string; data: EditUserForm }) => {
      const data = await unwrap(sdkUpdateUser({
        path: { id },
        body: {
          email: formData.email,
          display_name: formData.display_name,
          is_admin: formData.is_admin,
          is_active: formData.is_active,
        },
      }));
      return data;
    },
    onSuccess: () => {
      toast.success("User updated successfully");
      invalidateGroup(queryClient, "users");
      setEditOpen(false);
      setSelectedUser(null);
    },
    onError: mutationErrorToast("Failed to update user"),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      await unwrap(sdkUpdateUser({
        path: { id },
        body: { is_active },
      }));
    },
    onSuccess: (_, vars) => {
      toast.success(`User ${vars.is_active ? "enabled" : "disabled"} successfully`);
      invalidateGroup(queryClient, "users");
    },
    onError: mutationErrorToast("Failed to update user status"),
  });

  const resetPasswordMutation = useMutation({
    mutationFn: async (id: string) => {
      const data = await unwrap(sdkResetPassword({
        path: { id },
      }));
      return data as any as { temporary_password: string };
    },
    onSuccess: (data, userId) => {
      const u = users?.find((x) => x.id === userId);
      setGeneratedPassword(data.temporary_password);
      setPasswordUsername(u?.username ?? "User");
      setPasswordOpen(true);
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    },
    onError: mutationErrorToast("Failed to reset password"),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await unwrap(sdkDeleteUser({ path: { id } }));
    },
    onSuccess: () => {
      toast.success("User deleted successfully");
      invalidateGroup(queryClient, "users");
      setDeleteOpen(false);
      setSelectedUser(null);
    },
    onError: mutationErrorToast("Failed to delete user"),
  });

  // -- user tokens query (for the selected user) --
  const {
    data: userTokens,
    isLoading: tokensLoading,
    error: tokensError,
    refetch: refetchTokens,
  } = useQuery({
    queryKey: ["admin-user-tokens", selectedUser?.id],
    queryFn: () => adminApi.listUserTokens(selectedUser!.id),
    enabled: tokensOpen && !!selectedUser,
  });

  const revokeTokenMutation = useMutation({
    mutationFn: async ({ userId, tokenId }: { userId: string; tokenId: string }) => {
      await adminApi.revokeUserToken(userId, tokenId);
    },
    onSuccess: () => {
      toast.success("Token revoked");
      queryClient.invalidateQueries({
        queryKey: ["admin-user-tokens", selectedUser?.id],
      });
      setRevokeTokenId(null);
    },
    onError: mutationErrorToast("Failed to revoke token"),
  });

  const resetTotpMutation = useMutation({
    mutationFn: (id: string) => adminApi.resetUserTotp(id),
    onSuccess: () => {
      toast.success("Two-factor authentication turned off");
      setResetTotpUser(null);
    },
    onError: (err: unknown) => {
      toast.error(
        apiErrorMessage(err) ?? toUserMessage(err, "Failed to reset two-factor authentication")
      );
    },
  });

  // -- handlers --
  const isSelf = useCallback(
    (u: User) => u.id === currentUser?.id,
    [currentUser]
  );

  const handleEdit = useCallback((u: User) => {
    setSelectedUser(u);
    setEditForm({
      email: u.email,
      display_name: u.display_name ?? "",
      is_admin: u.is_admin,
      is_active: u.is_active ?? true,
    });
    setEditOpen(true);
  }, []);

  const handleDelete = useCallback(
    (u: User) => {
      if (isSelf(u)) {
        toast.error("You cannot delete your own account");
        return;
      }
      setSelectedUser(u);
      setDeleteOpen(true);
    },
    [isSelf]
  );

  const handleResetPassword = useCallback(
    (u: User) => {
      if (isSelf(u)) {
        toast.error("You cannot reset your own password from here");
        return;
      }
      resetPasswordMutation.mutate(u.id);
    },
    [isSelf, resetPasswordMutation]
  );

  const handleViewTokens = useCallback((u: User) => {
    setSelectedUser(u);
    setTokensOpen(true);
  }, []);

  const handleToggleStatus = useCallback(
    (u: User) => {
      if (isSelf(u)) {
        toast.error("You cannot disable your own account");
        return;
      }
      toggleStatusMutation.mutate({
        id: u.id,
        is_active: !(u.is_active ?? true),
      });
    },
    [isSelf, toggleStatusMutation]
  );

  const copyPassword = useCallback(() => {
    if (generatedPassword) {
      navigator.clipboard.writeText(generatedPassword);
      toast.success("Password copied to clipboard");
    }
  }, [generatedPassword]);

  // -- columns --
  const columns: DataTableColumn<User>[] = [
    {
      id: "username",
      header: "Username",
      accessor: (u) => u.username,
      sortable: true,
      cell: (u) => (
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{u.username}</span>
          {u.is_admin && (
            <Badge variant="secondary" className="text-xs">
              <ShieldCheck className="size-3 mr-1" />
              Admin
            </Badge>
          )}
        </div>
      ),
    },
    {
      id: "email",
      header: "Email",
      accessor: (u) => u.email,
      sortable: true,
      cell: (u) => <span className="text-sm text-muted-foreground">{u.email}</span>,
    },
    {
      id: "display_name",
      header: "Display Name",
      accessor: (u) => u.display_name ?? "",
      sortable: true,
      cell: (u) => (
        <span className="text-sm">{u.display_name || "\u2014"}</span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessor: (u) => (u.is_active !== false ? "Active" : "Inactive"),
      cell: (u) => (
        <StatusBadge
          status={u.is_active !== false ? "Active" : "Inactive"}
          color={u.is_active !== false ? "green" : "red"}
        />
      ),
    },
    {
      id: "auth_source",
      header: "Auth Source",
      accessor: (u) => getAuthProviderLabel(u.auth_provider),
      sortable: true,
      cell: (u) => <AuthSourceBadge provider={u.auth_provider} />,
    },
    ...reviewerColumn,
    {
      id: "actions",
      header: "",
      cell: (u) => (
        <div
          className="flex items-center gap-1 justify-end"
          onClick={(e) => e.stopPropagation()}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={`View tokens for ${u.username}`} onClick={() => handleViewTokens(u)}>
                <Key className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>View Tokens</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={`Edit user ${u.username}`} onClick={() => handleEdit(u)}>
                <Pencil className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Edit</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              {/* span wrapper so the tooltip also shows on the disabled button */}
              <span className="inline-flex">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Reset password for ${u.username}`}
                  onClick={() => handleResetPassword(u)}
                  disabled={isSelf(u) || isExternalAccount(u)}
                >
                  <KeyRound className="size-3.5" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {isExternalAccount(u)
                ? "The password is managed by the identity provider"
                : "Reset Password"}
            </TooltipContent>
          </Tooltip>
          {canResetTotp && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Reset 2FA for ${u.username}`}
                  onClick={() => setResetTotpUser(u)}
                  disabled={isSelf(u)}
                >
                  <ShieldOff className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Reset 2FA</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`${u.is_active !== false ? "Disable" : "Enable"} user ${u.username}`}
                onClick={() => handleToggleStatus(u)}
                disabled={isSelf(u)}
              >
                {u.is_active !== false ? (
                  <ToggleRight className="size-3.5" />
                ) : (
                  <ToggleLeft className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {u.is_active !== false ? "Disable" : "Enable"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Delete user ${u.username}`}
                className="text-destructive hover:text-destructive"
                onClick={() => handleDelete(u)}
                disabled={isSelf(u)}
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

  // -- render --
  if (!currentUser?.is_admin) {
    return (
      <div className="space-y-6">
        <PageHeader title="Users" />
        <Alert variant="destructive">
          <AlertTitle>Access Denied</AlertTitle>
          <AlertDescription>
            You must be an administrator to view this page.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        description="Manage user accounts, roles, and access."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            Create User
          </Button>
        }
      />

      {!isLoading && !error && totalUsers === 0 ? (
        <EmptyState
          icon={Users}
          title="No users yet"
          description="Create your first user to get started."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              Create User
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={users ?? []}
          total={totalUsers}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => {
            setPageSize(s);
            setPage(1);
          }}
          pageSizeOptions={[20, 50, 100]}
          loading={isLoading}
          error={error}
          onRetry={refetch}
          emptyMessage="No users found."
          rowKey={(u) => u.id}
        />
      )}

      {/* Create User Dialog */}
      <Dialog
        open={createOpen}
        onOpenChange={(o) => {
          setCreateOpen(o);
          if (!o) setCreateForm(EMPTY_CREATE);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create User</DialogTitle>
            <DialogDescription>
              Add a new user account. A temporary password will be generated if
              auto-generate is enabled.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate(createForm);
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="create-username">Username</Label>
              <Input
                id="create-username"
                placeholder="jdoe"
                value={createForm.username}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, username: e.target.value }))
                }
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-email">Email</Label>
              <Input
                id="create-email"
                type="email"
                placeholder="jdoe@example.com"
                value={createForm.email}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, email: e.target.value }))
                }
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-display">Display Name</Label>
              <Input
                id="create-display"
                placeholder="John Doe"
                value={createForm.display_name}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, display_name: e.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="create-password">Password</Label>
                <div className="flex items-center gap-2">
                  <Label
                    htmlFor="auto-generate"
                    className="text-xs text-muted-foreground"
                  >
                    Auto-generate
                  </Label>
                  <Switch
                    id="auto-generate"
                    checked={createForm.auto_generate}
                    onCheckedChange={(v) =>
                      setCreateForm((f) => ({
                        ...f,
                        auto_generate: v,
                        password: v ? "" : f.password,
                      }))
                    }
                  />
                </div>
              </div>
              {!createForm.auto_generate && (
                <>
                  <div className="flex gap-2">
                    <Input
                      id="create-password"
                      type="text"
                      placeholder="Enter password"
                      value={createForm.password}
                      onChange={(e) =>
                        setCreateForm((f) => ({ ...f, password: e.target.value }))
                      }
                      required
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setCreateForm((f) => ({
                          ...f,
                          password: generateRandomPassword(),
                        }))
                      }
                    >
                      Generate
                    </Button>
                  </div>
                  <PasswordPolicyHint password={createForm.password} />
                </>
              )}
            </div>
            <div className="flex items-center gap-3">
              <Switch
                id="create-admin"
                checked={createForm.is_admin}
                onCheckedChange={(v) =>
                  setCreateForm((f) => ({ ...f, is_admin: v }))
                }
              />
              <Label htmlFor="create-admin">Administrator</Label>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setCreateForm(EMPTY_CREATE);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Creating..." : "Create User"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog
        open={editOpen}
        onOpenChange={(o) => {
          setEditOpen(o);
          if (!o) setSelectedUser(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit User: {selectedUser?.username}</DialogTitle>
            <DialogDescription>
              Update user details and access level.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (selectedUser) {
                updateMutation.mutate({ id: selectedUser.id, data: editForm });
              }
            }}
          >
            <div className="space-y-2">
              <Label>Auth Source</Label>
              <div data-testid="edit-auth-source">
                <AuthSourceBadge provider={selectedUser?.auth_provider} />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-email">Email</Label>
              <Input
                id="edit-email"
                type="email"
                value={editForm.email}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, email: e.target.value }))
                }
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-display">Display Name</Label>
              <Input
                id="edit-display"
                value={editForm.display_name}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, display_name: e.target.value }))
                }
              />
            </div>
            <div className="flex items-center gap-3">
              <Switch
                id="edit-admin"
                checked={editForm.is_admin}
                onCheckedChange={(v) =>
                  setEditForm((f) => ({ ...f, is_admin: v }))
                }
                disabled={selectedUser ? isSelf(selectedUser) : false}
              />
              <Label htmlFor="edit-admin">Administrator</Label>
            </div>
            <div className="flex items-center gap-3">
              <Switch
                id="edit-active"
                checked={editForm.is_active}
                onCheckedChange={(v) =>
                  setEditForm((f) => ({ ...f, is_active: v }))
                }
                disabled={selectedUser ? isSelf(selectedUser) : false}
              />
              <Label htmlFor="edit-active">Active</Label>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setEditOpen(false);
                  setSelectedUser(null);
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

      {/* Temporary Password Dialog */}
      <Dialog
        open={passwordOpen}
        onOpenChange={(o) => {
          if (!o) {
            setPasswordOpen(false);
            setGeneratedPassword(null);
            setPasswordUsername(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Temporary Password</DialogTitle>
            <DialogDescription>
              This password will only be shown once. Save it and share it securely.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Alert>
              <AlertTitle>Save this password!</AlertTitle>
              <AlertDescription>
                The user will be required to change this password on next login.
              </AlertDescription>
            </Alert>
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Username</p>
              <code className="block rounded bg-muted px-3 py-2 text-sm font-mono">
                {passwordUsername}
              </code>
            </div>
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Temporary Password</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 rounded bg-muted px-3 py-2 text-sm font-mono break-all">
                  {generatedPassword}
                </code>
                <Button variant="outline" size="sm" onClick={copyPassword}>
                  <Copy className="size-3.5 mr-1" />
                  Copy
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                setPasswordOpen(false);
                setGeneratedPassword(null);
                setPasswordUsername(null);
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete User Confirm */}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={(o) => {
          setDeleteOpen(o);
          if (!o) setSelectedUser(null);
        }}
        title="Delete User"
        description={`Deleting "${selectedUser?.username}" will permanently remove their account and revoke all access. This cannot be undone.`}
        typeToConfirm={selectedUser?.username}
        confirmText="Delete User"
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (selectedUser) deleteMutation.mutate(selectedUser.id);
        }}
      />

      {/* Reset 2FA Confirm */}
      <ConfirmDialog
        open={!!resetTotpUser}
        onOpenChange={(o) => {
          if (!o) setResetTotpUser(null);
        }}
        title="Reset Two-Factor Authentication"
        description={`This turns off two-factor authentication for "${resetTotpUser?.username}", deletes the backup codes and signs the user out everywhere. The user can set it up again after the next sign-in.`}
        confirmText="Reset 2FA"
        danger
        loading={resetTotpMutation.isPending}
        onConfirm={() => {
          if (resetTotpUser) resetTotpMutation.mutate(resetTotpUser.id);
        }}
      />

      {/* User Tokens Dialog */}
      <Dialog
        open={tokensOpen}
        onOpenChange={(o) => {
          setTokensOpen(o);
          if (!o) {
            setSelectedUser(null);
            setRevokeTokenId(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              API Tokens: {selectedUser?.username}
            </DialogTitle>
            <DialogDescription>
              View and revoke API tokens for this user.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 max-h-96 overflow-y-auto">
            {tokensLoading ? (
              <p className="text-sm text-muted-foreground py-4 text-center">
                Loading tokens...
              </p>
            ) : (userTokens ?? []).length === 0 ? (
              <EmptyState
                icon={Key}
                title="No tokens"
                description="This user has no API tokens."
                error={tokensError}
                onRetry={refetchTokens}
              />
            ) : (
              <div className="divide-y">
                {(userTokens ?? []).map((token: ApiKey) => (
                  <div
                    key={token.id}
                    className="flex items-center justify-between py-3 first:pt-0 last:pb-0"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium truncate">
                          {token.name}
                        </span>
                        <code className="rounded bg-muted px-1.5 py-0.5 text-xs shrink-0">
                          {token.key_prefix}...
                        </code>
                        <TokenExpiredBadge expiresAt={token.expires_at} />
                      </div>
                      <TokenScopeBadges scopes={token.scopes} />
                      <div className="flex gap-4 text-xs text-muted-foreground">
                        <span>
                          Created{" "}
                          {token.created_at
                            ? new Date(token.created_at).toLocaleDateString()
                            : "N/A"}
                        </span>
                        {token.expires_at && (
                          <span>
                            Expires{" "}
                            {new Date(token.expires_at).toLocaleDateString()}
                          </span>
                        )}
                        <span>
                          Last used{" "}
                          {token.last_used_at
                            ? new Date(token.last_used_at).toLocaleDateString()
                            : "Never"}
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive shrink-0 ml-2"
                      onClick={() => setRevokeTokenId(token.id)}
                    >
                      <Trash2 className="size-3.5 mr-1" />
                      Revoke
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setTokensOpen(false);
                setSelectedUser(null);
                setRevokeTokenId(null);
              }}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke User Token Confirm */}
      <ConfirmDialog
        open={!!revokeTokenId}
        onOpenChange={(o) => {
          if (!o) setRevokeTokenId(null);
        }}
        title="Revoke Token"
        description="This will permanently invalidate this API token. Any applications using it will lose access immediately."
        confirmText="Revoke Token"
        danger
        loading={revokeTokenMutation.isPending}
        onConfirm={() => {
          if (revokeTokenId && selectedUser) {
            revokeTokenMutation.mutate({
              userId: selectedUser.id,
              tokenId: revokeTokenId,
            });
          }
        }}
      />
    </div>
  );
}
