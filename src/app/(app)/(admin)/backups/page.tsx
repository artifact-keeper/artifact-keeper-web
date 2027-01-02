/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useState, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Trash2,
  RefreshCw,
  Download,
  Play,
  StopCircle,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Archive,
  HardDrive,
  CalendarDays,
} from "lucide-react";
import { toast } from "sonner";

import "@/lib/sdk-client";
import {
  listBackups,
  createBackup,
  executeBackup,
  cancelBackup,
  restoreBackup,
  deleteBackup,
} from "@artifact-keeper/sdk";
import { useAuth } from "@/providers/auth-provider";
import { mutationErrorToast } from "@/lib/error-utils";
import { formatBytes } from "@/lib/utils";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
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
import { StatCard } from "@/components/common/stat-card";
import { StatusBadge } from "@/components/common/status-badge";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/common/empty-state";
import { ListTruncationNotice } from "@/components/common/list-truncation-notice";
import { unwrap } from "@/lib/sdk-utils";

// -- types --

interface Backup {
  id: string;
  type: "full" | "incremental" | "metadata";
  status: "pending" | "in_progress" | "completed" | "failed" | "cancelled";
  storage_path?: string;
  size_bytes: number;
  artifact_count: number;
  started_at?: string;
  completed_at?: string;
  error_message?: string;
  created_by?: string;
  created_at: string;
}

interface BackupsResponse {
  items: Backup[];
  total: number;
}

interface RestoreResult {
  errors?: string[];
  /** Missing on backends that predate artifact-keeper#5654. */
  status?: string;
}

// -- helpers --

/** Local time in the format of a datetime-local input, rounded down to the second. */
function toDateTimeLocal(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

function formatDuration(start: string, end?: string): string {
  if (!end) return "In progress...";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
  return `${seconds}s`;
}

const STATUS_COLORS: Record<string, "green" | "yellow" | "red" | "blue" | "default"> =
  {
    pending: "default",
    in_progress: "blue",
    completed: "green",
    failed: "red",
    cancelled: "yellow",
  };

const STATUS_ICONS: Record<string, React.ReactNode> = {
  pending: <Clock className="size-3.5" />,
  in_progress: <Loader2 className="size-3.5 animate-spin" />,
  completed: <CheckCircle2 className="size-3.5 text-emerald-600" />,
  failed: <XCircle className="size-3.5 text-red-600" />,
  cancelled: <StopCircle className="size-3.5 text-amber-600" />,
};

const TYPE_COLORS: Record<string, string> = {
  full: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  incremental:
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
  metadata:
    "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
};

// -- page --

export default function BackupsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selectedBackup, setSelectedBackup] = useState<Backup | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("__all__");
  const [backupType, setBackupType] = useState<string>("full");
  const [since, setSince] = useState("");
  // null unless the last restore was only partial
  const [restoreErrors, setRestoreErrors] = useState<string[] | null>(null);

  // -- queries --
  const backupsQuery = (status: string) => ({
    queryKey: ["backups", status],
    queryFn: async () => {
      const data = await unwrap(listBackups({
        query: {
          per_page: 100,
          status: status !== "__all__" ? status : undefined,
        },
      }));
      return data as any as BackupsResponse;
    },
    enabled: !!user?.is_admin,
    refetchInterval: 10000,
  });
  const { data, isLoading, isFetching, error, refetch } = useQuery(backupsQuery(statusFilter));
  // Whatever the table is filtered by. Without a filter it is the same cache entry.
  const { data: allData } = useQuery(backupsQuery("__all__"));

  const backups = data?.items ?? [];
  const allBackups = allData?.items ?? [];

  // -- computed stats --
  // over all backups, not only those the table is filtered by (#1485)
  const completedBackups = allBackups.filter((b) => b.status === "completed").length;
  const inProgressBackups = allBackups.filter(
    (b) => b.status === "in_progress"
  ).length;
  const totalSize = allBackups
    .filter((b) => b.status === "completed")
    .reduce((acc, b) => acc + b.size_bytes, 0);
  const lastBackup = allBackups.find((b) => b.status === "completed");

  /**
   * The server takes the changes of an incremental backup from a date it has to
   * be given (#1406). Offer the start of the newest backup with artifacts:
   * whatever changed while it ran is then in one of the two.
   */
  const changeBackupType = (type: string) => {
    setBackupType(type);
    const base = allBackups.find((b) => b.status === "completed" && b.type !== "metadata");
    setSince(type === "incremental" && base ? toDateTimeLocal(base.started_at ?? base.created_at) : "");
  };

  // -- mutations --
  const createMutation = useMutation({
    mutationFn: async (body: { type: string; since?: string }) => {
      const data = await unwrap(createBackup({ body }));
      return data as any as Backup;
    },
    onSuccess: () => {
      toast.success("Backup created, not started. Click Execute in its row to run it.");
      queryClient.invalidateQueries({ queryKey: ["backups"] });
      setCreateOpen(false);
      changeBackupType("full");
    },
    onError: mutationErrorToast("Failed to create backup"),
  });

  const executeMutation = useMutation({
    mutationFn: async (id: string) => {
      const data = await unwrap(executeBackup({ path: { id } }));
      return data as any as Backup;
    },
    // The call answers when the run is over, and a failed run is a 200 too (#1357).
    onSuccess: (backup) => {
      if (backup.status === "completed") {
        toast.success("Backup completed");
      } else {
        toast.error(
          `Backup ${backup.status}${backup.error_message ? `: ${backup.error_message}` : ""}`
        );
      }
      queryClient.invalidateQueries({ queryKey: ["backups"] });
    },
    onError: mutationErrorToast("Failed to run backup"),
  });

  const cancelMutation = useMutation({
    mutationFn: async (id: string) => {
      await unwrap(cancelBackup({ path: { id } }));
    },
    onSuccess: () => {
      toast.success("Backup cancelled");
      queryClient.invalidateQueries({ queryKey: ["backups"] });
    },
    onError: mutationErrorToast("Failed to cancel backup"),
  });

  const restoreMutation = useMutation({
    mutationFn: async (id: string) => {
      const data = await unwrap(restoreBackup({
        path: { id },
        body: {} as any,
      }));
      return data as any as RestoreResult;
    },
    onSuccess: ({ status = "completed", errors = [] }) => {
      if (status === "completed" && errors.length === 0) {
        setRestoreErrors(null);
        toast.success("Restore completed");
      } else {
        setRestoreErrors(errors);
        toast.warning("Restore only partly completed");
      }
      queryClient.invalidateQueries({ queryKey: ["backups"] });
      setRestoreOpen(false);
      setSelectedBackup(null);
    },
    onError: mutationErrorToast("Failed to restore backup"),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await unwrap(deleteBackup({ path: { id } }));
    },
    onSuccess: () => {
      toast.success("Backup deleted");
      queryClient.invalidateQueries({ queryKey: ["backups"] });
      setDeleteOpen(false);
      setSelectedBackup(null);
    },
    onError: mutationErrorToast("Failed to delete backup"),
  });

  // -- handlers --
  const handleRestore = useCallback((b: Backup) => {
    setSelectedBackup(b);
    setRestoreOpen(true);
  }, []);

  const handleDelete = useCallback((b: Backup) => {
    setSelectedBackup(b);
    setDeleteOpen(true);
  }, []);

  // -- columns --
  const columns: DataTableColumn<Backup>[] = [
    {
      id: "type",
      header: "Type",
      accessor: (b) => b.type,
      cell: (b) => (
        <span
          className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${TYPE_COLORS[b.type] ?? ""}`}
        >
          {b.type.toUpperCase()}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessor: (b) => b.status,
      cell: (b) => (
        <div className="flex items-center gap-1.5">
          {STATUS_ICONS[b.status]}
          <StatusBadge
            status={b.status.replace("_", " ")}
            color={STATUS_COLORS[b.status] ?? "default"}
          />
        </div>
      ),
    },
    {
      id: "size",
      header: "Size",
      accessor: (b) => b.size_bytes,
      sortable: true,
      cell: (b) => (
        <span className="text-sm text-muted-foreground">
          {formatBytes(b.size_bytes)}
        </span>
      ),
    },
    {
      id: "artifacts",
      header: "Artifacts",
      accessor: (b) => b.artifact_count,
      sortable: true,
      cell: (b) => (
        <span className="text-sm text-muted-foreground">
          {b.artifact_count.toLocaleString()}
        </span>
      ),
    },
    {
      id: "duration",
      header: "Duration",
      cell: (b) => (
        <span className="text-sm text-muted-foreground">
          {b.started_at ? formatDuration(b.started_at, b.completed_at) : "\u2014"}
        </span>
      ),
    },
    {
      id: "created_at",
      header: "Created",
      accessor: (b) => b.created_at,
      sortable: true,
      cell: (b) => (
        <span className="text-sm text-muted-foreground">
          {new Date(b.created_at).toLocaleString()}
        </span>
      ),
    },
    {
      id: "error",
      header: "Error",
      cell: (b) =>
        b.error_message ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-sm text-destructive truncate max-w-[200px] block">
                {b.error_message}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-sm">
              {b.error_message}
            </TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-sm text-muted-foreground">{"\u2014"}</span>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: (b) => (
        <div
          className="flex items-center gap-1 justify-end"
          onClick={(e) => e.stopPropagation()}
        >
          {b.status === "pending" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => executeMutation.mutate(b.id)}
                  disabled={executeMutation.isPending}
                >
                  <Play className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Execute</TooltipContent>
            </Tooltip>
          )}
          {b.status === "in_progress" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => cancelMutation.mutate(b.id)}
                  disabled={cancelMutation.isPending}
                >
                  <StopCircle className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Cancel</TooltipContent>
            </Tooltip>
          )}
          {b.status === "completed" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => handleRestore(b)}
                >
                  <Download className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Restore</TooltipContent>
            </Tooltip>
          )}
          {(b.status === "pending" ||
            b.status === "completed" ||
            b.status === "failed" ||
            b.status === "cancelled") && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="text-destructive hover:text-destructive"
                  onClick={() => handleDelete(b)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Delete</TooltipContent>
            </Tooltip>
          )}
        </div>
      ),
    },
  ];

  // -- render --
  if (!user?.is_admin) {
    return (
      <div className="space-y-6">
        <PageHeader title="Backups" />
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
        title="Backups"
        description="Create, manage, and restore system backups."
        actions={
          <div className="flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() =>
                    queryClient.invalidateQueries({ queryKey: ["backups"] })
                  }
                >
                  <RefreshCw
                    className={`size-4 ${isFetching ? "animate-spin" : ""}`}
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Refresh</TooltipContent>
            </Tooltip>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              Create Backup
            </Button>
          </div>
        }
      />

      {/* In-progress alert */}
      {inProgressBackups > 0 && (
        <Alert>
          <Loader2 className="size-4 animate-spin" />
          <AlertTitle>Backup in progress</AlertTitle>
          <AlertDescription>
            {inProgressBackups} backup(s) currently running. This page auto-refreshes
            every 10 seconds.
          </AlertDescription>
        </Alert>
      )}

      {/* Partial restore: stays until dismissed or the next complete restore */}
      {restoreErrors && (
        <Alert variant="destructive">
          <XCircle className="size-4" />
          <AlertTitle>Restore only partly completed</AlertTitle>
          <AlertDescription>
            <p>Some data was not restored:</p>
            <ul className="max-h-60 list-disc overflow-y-auto pl-5">
              {restoreErrors.map((error, i) => (
                <li key={i} className="break-words">{error}</li>
              ))}
            </ul>
            <Button variant="outline" size="sm" onClick={() => setRestoreErrors(null)}>
              Dismiss
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Stats */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={Archive}
          label="Total Backups"
          value={allData?.total ?? 0}
          color="blue"
          unavailable={!allData}
        />
        <StatCard
          icon={CheckCircle2}
          label="Completed"
          value={completedBackups}
          color="green"
          unavailable={!allData}
        />
        <StatCard
          icon={HardDrive}
          label="Total Backup Size"
          value={formatBytes(totalSize)}
          color="purple"
          unavailable={!allData}
        />
        <StatCard
          icon={CalendarDays}
          label="Last Backup"
          unavailable={!allData}
          value={
            lastBackup
              ? new Date(lastBackup.created_at).toLocaleDateString()
              : "Never"
          }
          color="default"
        />
      </div>

      {/* Filter */}
      <div className="flex items-center gap-3">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[160px]">
            <SelectValue placeholder="Filter by status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All statuses</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="in_progress">In Progress</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
        {statusFilter !== "__all__" && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setStatusFilter("__all__")}
          >
            Clear filter
          </Button>
        )}
      </div>

      {/* Table */}
      {!isLoading && !error && backups.length === 0 && statusFilter === "__all__" ? (
        <EmptyState
          icon={Archive}
          title="No backups yet"
          description="Create a backup to protect your data."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              Create Backup
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={backups}
          loading={isLoading}
          error={error}
          onRetry={refetch}
          emptyMessage="No backups with this status."
          rowKey={(b) => b.id}
        />
      )}
      <ListTruncationNotice shown={backups.length} total={data?.total ?? 0} />

      {/* Create Backup Dialog */}
      <Dialog
        open={createOpen}
        onOpenChange={(o) => {
          setCreateOpen(o);
          if (!o) changeBackupType("full");
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Backup</DialogTitle>
            <DialogDescription>
              Choose a backup type. The new backup does not start by itself: click
              Execute in its row to run it.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate({
                type: backupType,
                ...(backupType === "incremental" && { since: new Date(since).toISOString() }),
              });
            }}
          >
            <div className="space-y-2">
              <Label>Backup Type</Label>
              <Select value={backupType} onValueChange={changeBackupType}>
                <SelectTrigger aria-label="Backup Type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="full">
                    Full - Complete backup of all data and artifacts
                  </SelectItem>
                  <SelectItem value="incremental">
                    Incremental - Only changes since a date
                  </SelectItem>
                  <SelectItem value="metadata">
                    Metadata - Database only, no artifacts
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {backupType === "incremental" && (
              <div className="space-y-2">
                <Label htmlFor="backup-since">Changes since</Label>
                <Input
                  id="backup-since"
                  type="datetime-local"
                  step={1}
                  value={since}
                  onChange={(e) => setSince(e.target.value)}
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Starts with the time of the last completed backup that has
                  artifacts, if there is one.
                </p>
              </div>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  changeBackupType("full");
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Creating..." : "Create Backup"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Restore Confirm */}
      <ConfirmDialog
        open={restoreOpen}
        onOpenChange={(o) => {
          setRestoreOpen(o);
          if (!o) setSelectedBackup(null);
        }}
        title="Restore from Backup"
        description={`This will restore all data from the backup created on ${selectedBackup ? new Date(selectedBackup.created_at).toLocaleString() : ""}. This operation may overwrite current data. Are you sure?`}
        confirmText="Yes, Restore"
        danger
        loading={restoreMutation.isPending}
        onConfirm={() => {
          if (selectedBackup) restoreMutation.mutate(selectedBackup.id);
        }}
      />

      {/* Delete Confirm */}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={(o) => {
          setDeleteOpen(o);
          if (!o) setSelectedBackup(null);
        }}
        title="Delete Backup"
        description="This will permanently delete the backup file. This action cannot be undone."
        confirmText="Delete Backup"
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (selectedBackup) deleteMutation.mutate(selectedBackup.id);
        }}
      />
    </div>
  );
}
