"use client";

import { useState, useCallback, useDeferredValue } from "react";
import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  Trash2,
  Users2,
  UserPlus,
  UserMinus,
  Search,
} from "lucide-react";
import { toast } from "sonner";

import { groupsApi, type GroupSortKey } from "@/lib/api/groups";
import { adminApi } from "@/lib/api/admin";
import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import { backendAtLeast, LIST_SORT_MIN } from "@/lib/backend-version";
import { invalidateGroup } from "@/lib/query-keys";
import { useAuth } from "@/providers/auth-provider";
import type { Group, GroupMember } from "@/types/groups";
import type { User } from "@/types";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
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
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";

import { PageHeader } from "@/components/common/page-header";
import {
  DataTable,
  type DataTableColumn,
  type ServerSort,
  type ServerSortProps,
} from "@/components/common/data-table";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/common/empty-state";
import { ListTruncationNotice } from "@/components/common/list-truncation-notice";
import { useSecurityReviewerColumn } from "@/components/common/security-reviewer-switch";

// -- types --

interface GroupForm {
  name: string;
  description: string;
}

const EMPTY_FORM: GroupForm = { name: "", description: "" };

// SSO-synced groups (is_external) are owned by the IdP; the backend blocks edits (#2874).
const SSO_DISABLED_LABEL = "Editing not permitted (synced via SSO)";
const SSO_READONLY_LABEL = "Read-only, editing not permitted (synced via SSO)";

// -- page --

/** Table column to `sort_by` on `GET /api/v1/groups` (#5844) */
const GROUP_SORT_KEYS: Record<string, GroupSortKey> = {
  name: "name",
  member_count: "member_count",
  created_at: "created_at",
};

export default function GroupsPage() {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();

  // modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);

  const [selectedGroup, setSelectedGroup] = useState<Group | null>(null);
  const [form, setForm] = useState<GroupForm>(EMPTY_FORM);
  const [memberSearch, setMemberSearch] = useState("");
  const [addUserSearch, setAddUserSearch] = useState("");
  const [addUserId, setAddUserId] = useState<string>("");

  // The list is capped (see the truncation notice), so a sort is done by the
  // server over every group, not over the rows that came back (#5844)
  const [sort, setSort] = useState<ServerSort>({ column: null, dir: "asc" });

  // -- queries --
  // Older backends ignore sort_by and order by name, so the table keeps its
  // browser sort there
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
  });
  const serverSort = backendAtLeast(health?.version, LIST_SORT_MIN);
  const sortBy = serverSort && sort.column ? GROUP_SORT_KEYS[sort.column] : undefined;
  const sortProps: ServerSortProps = serverSort ? { sort, onSortChange: setSort } : {};

  const {
    data: groupsData,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
    isPlaceholderData,
  } = useQuery({
    queryKey: ["admin-groups", sort],
    queryFn: () =>
      groupsApi.list({
        per_page: 1000,
        ...(sortBy ? { sort_by: sortBy, sort_order: sort.dir } : {}),
      }),
    enabled: !!currentUser?.is_admin,
    // A new sort keeps the rows and headers on screen, so a focused sort
    // button stays mounted while the sorted rows load
    placeholderData: keepPreviousData,
  });

  const groups = groupsData?.items ?? [];

  const reviewerColumn = useSecurityReviewerColumn<Group>(
    "groups",
    !!currentUser?.is_admin,
    (g) => g.name,
  );

  // fetch group detail (with members) when members modal is open
  const { data: groupDetail, isLoading: membersLoading } = useQuery({
    queryKey: ["admin-group-detail", selectedGroup?.id],
    queryFn: () => groupsApi.getDetail(selectedGroup!.id),
    enabled: membersOpen && !!selectedGroup?.id,
  });

  // Users for the add member dropdown, filtered server-side so any user in
  // the instance is reachable even beyond the first page (#564). The backend
  // clamps per_page to 100, so a truncation notice covers the remainder.
  const deferredAddUserSearch = useDeferredValue(addUserSearch);
  const { data: pickerUsersData } = useQuery({
    queryKey: ["admin-users", "picker", deferredAddUserSearch],
    queryFn: () =>
      adminApi.listUsersPage({
        search: deferredAddUserSearch || undefined,
        perPage: 100,
      }),
    enabled: membersOpen && !!currentUser?.is_admin,
  });

  const allUsers = pickerUsersData?.items ?? [];
  const pickerTotal = pickerUsersData?.total ?? 0;

  // -- mutations --
  const createMutation = useMutation({
    mutationFn: (data: GroupForm) =>
      groupsApi.create({ name: data.name, description: data.description }),
    onSuccess: () => {
      toast.success("Group created successfully");
      invalidateGroup(queryClient, "groups");
      setCreateOpen(false);
      setForm(EMPTY_FORM);
    },
    onError: mutationErrorToast("Failed to create group"),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: GroupForm }) =>
      // PUT is a full replacement: backend requires `name`, so resend the
      // (unchanged, non-editable) name alongside the new description.
      groupsApi.update(id, { name: data.name, description: data.description }),
    onSuccess: () => {
      toast.success("Group updated successfully");
      invalidateGroup(queryClient, "groups");
      setEditOpen(false);
      setSelectedGroup(null);
    },
    onError: mutationErrorToast("Failed to update group"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => groupsApi.delete(id),
    onSuccess: () => {
      toast.success("Group deleted successfully");
      invalidateGroup(queryClient, "groups");
      setDeleteOpen(false);
      setSelectedGroup(null);
    },
    onError: mutationErrorToast("Failed to delete group"),
  });

  const addMemberMutation = useMutation({
    mutationFn: ({ groupId, userId }: { groupId: string; userId: string }) =>
      groupsApi.addMembers(groupId, [userId]),
    onSuccess: () => {
      toast.success("Member added");
      queryClient.invalidateQueries({
        queryKey: ["admin-group-detail", selectedGroup?.id],
      });
      invalidateGroup(queryClient, "groups");
      setAddUserId("");
    },
    onError: mutationErrorToast("Failed to add member"),
  });

  const removeMemberMutation = useMutation({
    mutationFn: ({ groupId, userId }: { groupId: string; userId: string }) =>
      groupsApi.removeMembers(groupId, [userId]),
    onSuccess: () => {
      toast.success("Member removed");
      queryClient.invalidateQueries({
        queryKey: ["admin-group-detail", selectedGroup?.id],
      });
      invalidateGroup(queryClient, "groups");
    },
    onError: mutationErrorToast("Failed to remove member"),
  });

  // -- handlers --
  const handleEdit = useCallback((g: Group) => {
    setSelectedGroup(g);
    setForm({ name: g.name, description: g.description ?? "" });
    setEditOpen(true);
  }, []);

  const handleDelete = useCallback((g: Group) => {
    setSelectedGroup(g);
    setDeleteOpen(true);
  }, []);

  const handleManageMembers = useCallback((g: Group) => {
    setSelectedGroup(g);
    setMemberSearch("");
    setAddUserSearch("");
    setAddUserId("");
    setMembersOpen(true);
  }, []);

  // SSO-synced groups: membership is read-only in the dialog (backend rejects edits).
  const selectedIsExternal = !!selectedGroup?.is_external;

  // Compute members with type safety
  const members: GroupMember[] = groupDetail?.members ?? [];

  const memberIds = new Set(members.map((m) => m.user_id));
  const availableUsers = allUsers.filter((u: User) => !memberIds.has(u.id));

  const filteredMembers = memberSearch
    ? members.filter(
        (m) =>
          m.username.toLowerCase().includes(memberSearch.toLowerCase()) ||
          (m.display_name ?? "")
            .toLowerCase()
            .includes(memberSearch.toLowerCase())
      )
    : members;

  // -- columns --
  const columns: DataTableColumn<Group>[] = [
    {
      id: "name",
      header: "Name",
      accessor: (g) => g.name,
      sortable: true,
      cell: (g) => <span className="text-sm font-medium">{g.name}</span>,
    },
    {
      id: "description",
      header: "Description",
      accessor: (g) => g.description ?? "",
      cell: (g) => (
        <span className="text-sm text-muted-foreground line-clamp-1">
          {g.description || "\u2014"}
        </span>
      ),
    },
    {
      id: "member_count",
      header: "Members",
      accessor: (g) => g.member_count,
      sortable: true,
      cell: (g) => (
        <Badge variant="secondary" className="text-xs">
          {g.member_count}
        </Badge>
      ),
    },
    {
      id: "created_at",
      header: "Created",
      accessor: (g) => g.created_at,
      sortable: true,
      cell: (g) => (
        <span className="text-sm text-muted-foreground">
          {new Date(g.created_at).toLocaleDateString()}
        </span>
      ),
    },
    ...reviewerColumn,
    {
      id: "actions",
      header: "",
      cell: (g) => (
        <div
          className="flex items-center gap-1 justify-end"
          onClick={(e) => e.stopPropagation()}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              {/* span wrapper: disabled Button has pointer-events-none, so the tooltip fires on the span. */}
              <span className="inline-flex">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={g.is_external}
                  onClick={() => handleEdit(g)}
                >
                  <Pencil className="size-3.5" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {g.is_external ? SSO_DISABLED_LABEL : "Edit"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => handleManageMembers(g)}
              >
                <Users2 className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {g.is_external ? SSO_READONLY_LABEL : "Manage Members"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="text-destructive hover:text-destructive"
                onClick={() => handleDelete(g)}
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
        <PageHeader title="Groups" />
        <p className="text-sm text-muted-foreground">
          You must be an administrator to view this page.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Groups"
        description="Organize users into groups for easier permission management."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            Create Group
          </Button>
        }
      />

      {isError ? (
        <Alert variant="destructive">
          <AlertTitle>Couldn&apos;t load groups</AlertTitle>
          <AlertDescription>
            <p>{toUserMessage(error, "The server could not be reached.")}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => refetch()}
              disabled={isFetching}
            >
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : !isLoading && groups.length === 0 ? (
        <EmptyState
          icon={Users2}
          title="No groups yet"
          description="Create a group to organize users and manage permissions collectively."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              Create Group
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={groups}
          {...sortProps}
          loading={isLoading}
          fetching={isPlaceholderData}
          emptyMessage="No groups found."
          rowKey={(g) => g.id}
        />
      )}
      <ListTruncationNotice
        shown={groups.length}
        total={groupsData?.pagination?.total ?? 0}
      />

      {/* Create Group Dialog */}
      <Dialog
        open={createOpen}
        onOpenChange={(o) => {
          setCreateOpen(o);
          if (!o) setForm(EMPTY_FORM);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Group</DialogTitle>
            <DialogDescription>
              Add a new group to organize users.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate(form);
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="group-name">Name</Label>
              <Input
                id="group-name"
                placeholder="engineering"
                value={form.name}
                onChange={(e) =>
                  setForm((f) => ({ ...f, name: e.target.value }))
                }
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="group-desc">Description</Label>
              <Textarea
                id="group-desc"
                placeholder="Optional description..."
                value={form.description}
                onChange={(e) =>
                  setForm((f) => ({ ...f, description: e.target.value }))
                }
                rows={3}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setForm(EMPTY_FORM);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Creating..." : "Create Group"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Group Dialog */}
      <Dialog
        open={editOpen}
        onOpenChange={(o) => {
          setEditOpen(o);
          if (!o) setSelectedGroup(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Group: {selectedGroup?.name}</DialogTitle>
            <DialogDescription>
              Update the group description.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (selectedGroup) {
                updateMutation.mutate({
                  id: selectedGroup.id,
                  data: { name: form.name, description: form.description },
                });
              }
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="edit-group-name">Name</Label>
              <Input id="edit-group-name" value={form.name} disabled />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-group-desc">Description</Label>
              <Textarea
                id="edit-group-desc"
                value={form.description}
                onChange={(e) =>
                  setForm((f) => ({ ...f, description: e.target.value }))
                }
                rows={3}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setEditOpen(false);
                  setSelectedGroup(null);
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

      {/* Manage Members Dialog */}
      <Dialog
        open={membersOpen}
        onOpenChange={(o) => {
          setMembersOpen(o);
          if (!o) {
            setSelectedGroup(null);
            setMemberSearch("");
            setAddUserSearch("");
            setAddUserId("");
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Manage Members: {selectedGroup?.name}
            </DialogTitle>
            <DialogDescription>
              {selectedIsExternal
                ? SSO_READONLY_LABEL
                : "Add or remove users from this group."}
            </DialogDescription>
          </DialogHeader>

          {/* Add member */}
          <div className="flex items-end gap-2">
            <div className="flex-1 space-y-2">
              <Label>Add Member</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                <Input
                  aria-label="Search users to add"
                  placeholder="Search users..."
                  className="pl-8"
                  value={addUserSearch}
                  disabled={selectedIsExternal}
                  onChange={(e) => {
                    setAddUserSearch(e.target.value);
                    setAddUserId("");
                  }}
                />
              </div>
              <Select
                value={addUserId}
                onValueChange={setAddUserId}
                disabled={selectedIsExternal}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a user..." />
                </SelectTrigger>
                <SelectContent>
                  {availableUsers.map((u: User) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.display_name || u.username} ({u.username})
                    </SelectItem>
                  ))}
                  {availableUsers.length === 0 && (
                    <div className="px-2 py-4 text-center text-sm text-muted-foreground">
                      {addUserSearch
                        ? "No users match your search"
                        : "No users available to add"}
                    </div>
                  )}
                </SelectContent>
              </Select>
              <ListTruncationNotice
                shown={allUsers.length}
                total={pickerTotal}
              />
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                {/* span wrapper so the tooltip fires on the disabled button */}
                <span className="inline-flex">
                  <Button
                    size="sm"
                    disabled={
                      selectedIsExternal ||
                      !addUserId ||
                      addMemberMutation.isPending
                    }
                    onClick={() => {
                      if (selectedGroup && addUserId) {
                        addMemberMutation.mutate({
                          groupId: selectedGroup.id,
                          userId: addUserId,
                        });
                      }
                    }}
                  >
                    <UserPlus className="size-3.5 mr-1" />
                    Add
                  </Button>
                </span>
              </TooltipTrigger>
              {selectedIsExternal && (
                <TooltipContent>{SSO_DISABLED_LABEL}</TooltipContent>
              )}
            </Tooltip>
          </div>

          <Separator />

          {/* Member list */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>
                Members ({members.length})
              </Label>
              {members.length > 5 && (
                <div className="relative w-48">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                  <Input
                    aria-label="Filter members"
                    placeholder="Filter members..."
                    className="pl-8 h-8 text-xs"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                  />
                </div>
              )}
            </div>
            <ScrollArea className="h-[240px] rounded-md border">
              {membersLoading ? (
                <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
                  Loading members...
                </div>
              ) : filteredMembers.length === 0 ? (
                <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
                  {members.length === 0
                    ? "No members in this group"
                    : "No members match your search"}
                </div>
              ) : (
                <div className="divide-y">
                  {filteredMembers.map((m) => (
                    <div
                      key={m.user_id}
                      className="flex items-center justify-between px-3 py-2"
                    >
                      <div>
                        <p className="text-sm font-medium">{m.username}</p>
                        {m.display_name && (
                          <p className="text-xs text-muted-foreground">
                            {m.display_name}
                          </p>
                        )}
                      </div>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex">
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              className="text-destructive hover:text-destructive"
                              onClick={() => {
                                if (selectedGroup) {
                                  removeMemberMutation.mutate({
                                    groupId: selectedGroup.id,
                                    userId: m.user_id,
                                  });
                                }
                              }}
                              disabled={
                                selectedIsExternal ||
                                removeMemberMutation.isPending
                              }
                            >
                              <UserMinus className="size-3.5" />
                            </Button>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          {selectedIsExternal ? SSO_DISABLED_LABEL : "Remove"}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  ))}
                </div>
              )}
            </ScrollArea>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setMembersOpen(false);
                setSelectedGroup(null);
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Group Confirm */}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={(o) => {
          setDeleteOpen(o);
          if (!o) setSelectedGroup(null);
        }}
        title="Delete Group"
        description={`Deleting "${selectedGroup?.name}" will remove all member associations. Members will lose any permissions granted through this group. This action cannot be undone.`}
        typeToConfirm={selectedGroup?.name}
        confirmText="Delete Group"
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (selectedGroup) deleteMutation.mutate(selectedGroup.id);
        }}
      />
    </div>
  );
}
