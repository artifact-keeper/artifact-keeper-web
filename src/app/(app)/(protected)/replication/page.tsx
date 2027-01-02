"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  RefreshCw,
  Server,
  Wifi,
  Globe,
  Loader2,
  Info,
} from "lucide-react";
import { toast } from "sonner";

import { peersApi } from "@/lib/api/replication";
import type { PeerInstance, PeerConnection } from "@/lib/api/replication";
import { mutationErrorToast } from "@/lib/error-utils";
import { useAuth } from "@/providers/auth-provider";
import { formatBytes } from "@/lib/utils";
import { useRepositories } from "@/hooks/use-repositories";
import { refreshReplicationDashboard } from "./_lib/refresh";
import type { Repository } from "@/types";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/components/ui/tabs";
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

import { PageHeader } from "@/components/common/page-header";
import { DataTable, type DataTableColumn } from "@/components/common/data-table";
import { StatusBadge } from "@/components/common/status-badge";
import { EmptyState } from "@/components/common/empty-state";
import { ListTruncationNotice } from "@/components/common/list-truncation-notice";

// -- helpers --

function formatBandwidth(bps: number): string {
  if (bps === 0) return "0 bps";
  const k = 1000;
  const sizes = ["bps", "Kbps", "Mbps", "Gbps"];
  const i = Math.floor(Math.log(bps) / Math.log(k));
  return `${parseFloat((bps / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function cachePercent(peer: PeerInstance): number {
  if (peer.cache_size_bytes === 0) return 0;
  return Math.round(
    (peer.cache_used_bytes / peer.cache_size_bytes) * 100
  );
}

const STATUS_COLORS: Record<string, "green" | "red" | "blue" | "yellow" | "default"> = {
  online: "green",
  offline: "red",
  syncing: "blue",
  degraded: "yellow",
  connected: "green",
  disconnected: "red",
};

type ReplicationModeOption = "push" | "pull" | "mirror" | "none";

// -- page --

/**
 * The server answers the peer list with an empty one for everybody but an
 * administrator, so do not present that as "no peers" (#1472).
 */
export default function ReplicationPage() {
  const { user } = useAuth();
  if (!user?.is_admin) {
    return (
      <div className="space-y-6">
        <PageHeader title="Replication Dashboard" />
        <EmptyState
          icon={Server}
          title="Peers are visible to administrators only"
          description="Ask an administrator if you need to know which peers exist."
        />
      </div>
    );
  }
  return <ReplicationContent />;
}

function ReplicationContent() {
  const queryClient = useQueryClient();
  const [selectedPeerId, setSelectedPeerId] = useState<string>("__none__");
  const [topologyPeerId, setTopologyPeerId] = useState<string>("__none__");
  const [repoModes, setRepoModes] = useState<Record<string, ReplicationModeOption>>({});

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["peers"],
    queryFn: () => peersApi.list({ per_page: 100 }),
  });

  const peers = data?.items ?? [];
  const onlineCount = peers.filter((p) => p.status === "online").length;
  const syncingCount = peers.filter((p) => p.status === "syncing").length;
  const totalCacheUsed = peers.reduce((a, p) => a + p.cache_used_bytes, 0);
  const totalCacheSize = peers.reduce((a, p) => a + p.cache_size_bytes, 0);

  // Subscriptions tab queries
  const { data: reposData, error: reposError, refetch: refetchRepos } = useRepositories({ per_page: 200 });
  const repositories = reposData?.items ?? [];

  const {
    data: loadedSubs,
    isFetching: subsFetching,
    error: subsError,
    refetch: refetchSubs,
  } = useQuery({
    queryKey: ["peer-repos", selectedPeerId],
    queryFn: () => peersApi.getRepositories(selectedPeerId),
    enabled: selectedPeerId !== "__none__",
  });
  const assignedSubs = loadedSubs ?? [];
  // Without the subscriptions every repository would look unassigned.
  const subsMissing = !!subsError && !loadedSubs;

  // The endpoint lists every subscription row, sync on or off, so a repo counts
  // as "assigned" only while its sync is enabled. The mode is read from the API
  // (not guessed) so the displayed direction is the real one.
  const activeSubs = assignedSubs.filter((s) => s.sync_enabled);
  const assignedSet = new Set(activeSubs.map((s) => s.repository_id));
  const modeByRepo = new Map<string, ReplicationModeOption>(
    activeSubs.map((s) => [
      s.repository_id,
      (s.replication_mode ?? "none") as ReplicationModeOption,
    ]),
  );

  // Topology tab queries
  const {
    data: connections = [],
    isLoading: connectionsLoading,
    error: connectionsError,
    refetch: refetchConnections,
    isFetching: connectionsFetching,
  } = useQuery({
    queryKey: ["peer-connections", topologyPeerId],
    queryFn: () => peersApi.getConnections(topologyPeerId),
    enabled: topologyPeerId !== "__none__",
  });

  const peerMap = new Map(peers.map((p) => [p.id, p]));

  const assignMutation = useMutation({
    mutationFn: async ({
      peerId,
      repoId,
      mode,
    }: {
      peerId: string;
      repoId: string;
      mode: ReplicationModeOption;
    }) => {
      // Saving replaces the stored schedule and filter, which can be set only
      // over the API. Read them now and send them back. If that fails, the
      // save fails too instead of dropping them (#1433).
      const stored = (await peersApi.getRepositories(peerId)).find(
        (s) => s.repository_id === repoId,
      );
      await peersApi.assignRepository(peerId, {
        repository_id: repoId,
        sync_enabled: mode !== "none",
        replication_mode: mode,
        replication_schedule: stored?.replication_schedule ?? undefined,
        replication_filter: stored?.replication_filter ?? undefined,
      });
    },
    onSuccess: async (_data, { peerId, repoId, mode }) => {
      toast.success("Replication settings updated");
      await queryClient.invalidateQueries({ queryKey: ["peer-repos", peerId] });
      // The reloaded row shows the saved mode, so drop the local pick unless it
      // was changed again in the meantime (#1512).
      setRepoModes((prev) => {
        if (prev[repoId] !== mode) return prev;
        const next = { ...prev };
        delete next[repoId];
        return next;
      });
    },
    onError: mutationErrorToast("Failed to update replication settings"),
  });

  // -- subscription repo columns --
  const repoColumns: DataTableColumn<Repository>[] = [
    {
      id: "key",
      header: "Repository Key",
      accessor: (r) => r.key,
      sortable: true,
      cell: (r) => (
        <span className="text-sm font-medium">{r.key}</span>
      ),
    },
    {
      id: "format",
      header: "Format",
      cell: (r) => (
        <Badge variant="secondary" className="text-xs">
          {r.format}
        </Badge>
      ),
    },
    {
      id: "mode",
      header: (
        <span className="inline-flex items-center gap-1">
          Replication Mode
          <Tooltip>
            <TooltipTrigger asChild>
              <Info className="h-3.5 w-3.5 text-muted-foreground" />
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              Direction is relative to this instance. Push and Mirror = this
              instance sends each new artifact to the selected peer as it is
              uploaded. None = assigned, not replicated. Pull is not
              implemented.
            </TooltipContent>
          </Tooltip>
        </span>
      ),
      cell: (r) => {
        const currentMode = repoModes[r.id] ?? modeByRepo.get(r.id) ?? "none";
        return (
          <Select
            value={currentMode}
            onValueChange={(val) =>
              setRepoModes((prev) => ({
                ...prev,
                [r.id]: val as ReplicationModeOption,
              }))
            }
          >
            <SelectTrigger className="w-[120px] h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="push">Push</SelectItem>
              {/* artifact-keeper#5293: refused by the backend; shown only so a
                  subscription saved with it before then still renders. */}
              <SelectItem value="pull" disabled>
                Pull (not implemented)
              </SelectItem>
              <SelectItem value="mirror">Mirror</SelectItem>
              <SelectItem value="none">None</SelectItem>
            </SelectContent>
          </Select>
        );
      },
    },
    {
      id: "assigned",
      header: "Assigned",
      cell: (r) => (
        <Badge
          variant="secondary"
          className={
            assignedSet.has(r.id)
              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 text-xs"
              : "text-xs"
          }
        >
          {assignedSet.has(r.id) ? "Yes" : "No"}
        </Badge>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (r) => {
        const mode = repoModes[r.id];
        if (!mode) return null;
        return (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={assignMutation.isPending}
            onClick={() =>
              assignMutation.mutate({
                peerId: selectedPeerId,
                repoId: r.id,
                mode,
              })
            }
          >
            Save
          </Button>
        );
      },
    },
  ];

  // -- connection columns --
  const connectionColumns: DataTableColumn<PeerConnection>[] = [
    {
      id: "target",
      header: "Target Peer",
      cell: (c) => {
        const target = peerMap.get(c.target_peer_id);
        return (
          <span className="text-sm font-medium">
            {target?.name ?? c.target_peer_id.slice(0, 8)}
          </span>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      cell: (c) => (
        <StatusBadge
          status={c.status}
          color={STATUS_COLORS[c.status] ?? "default"}
        />
      ),
    },
    {
      id: "latency",
      header: "Latency",
      accessor: (c) => c.latency_ms,
      sortable: true,
      cell: (c) => (
        <span className="text-sm text-muted-foreground">{c.latency_ms} ms</span>
      ),
    },
    {
      id: "bandwidth",
      header: "Bandwidth",
      cell: (c) => (
        <span className="text-sm text-muted-foreground">
          {formatBandwidth(c.bandwidth_estimate_bps)}
        </span>
      ),
    },
    {
      id: "shared",
      header: "Shared Artifacts",
      cell: (c) => (
        <span className="text-sm text-muted-foreground">
          {c.shared_artifacts_count}
        </span>
      ),
    },
    {
      id: "transferred",
      header: "Bytes Transferred",
      cell: (c) => (
        <span className="text-sm text-muted-foreground">
          {formatBytes(c.bytes_transferred_total)}
        </span>
      ),
    },
    {
      id: "success_failure",
      header: "Success / Failure",
      cell: (c) => {
        const total = c.transfer_success_count + c.transfer_failure_count;
        if (total === 0)
          return <span className="text-sm text-muted-foreground">-</span>;
        return (
          <div className="flex items-center gap-1.5">
            <Badge
              variant="secondary"
              className="bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 text-xs"
            >
              {c.transfer_success_count}
            </Badge>
            <Badge
              variant="secondary"
              className={`text-xs ${c.transfer_failure_count > 0 ? "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400" : ""}`}
            >
              {c.transfer_failure_count}
            </Badge>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Replication Dashboard"
        description="Monitor peer replication status and topology."
        actions={
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label="Refresh"
                onClick={() => {
                  // Drop unsaved mode picks so the refreshed server values
                  // show, then re-read every tab's data (#841).
                  setRepoModes({});
                  void refreshReplicationDashboard(queryClient);
                }}
              >
                <RefreshCw
                  className={`size-4 ${
                    isFetching || subsFetching || connectionsFetching
                      ? "animate-spin"
                      : ""
                  }`}
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Refresh</TooltipContent>
          </Tooltip>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card className="py-4">
          <CardContent className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Total Peers</p>
              <p className="text-2xl font-semibold">{data ? peers.length : "-"}</p>
            </div>
            <Server className="size-8 text-muted-foreground/30" />
          </CardContent>
        </Card>
        <Card className="py-4">
          <CardContent className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Online</p>
              <p className="text-2xl font-semibold text-emerald-600">
                {data ? onlineCount : "-"}
              </p>
            </div>
            <Wifi className="size-8 text-emerald-200" />
          </CardContent>
        </Card>
        <Card className="py-4">
          <CardContent className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Syncing</p>
              <p className="text-2xl font-semibold text-blue-600">
                {data ? syncingCount : "-"}
              </p>
            </div>
            <Loader2 className="size-8 text-blue-200" />
          </CardContent>
        </Card>
        <Card className="py-4">
          <CardContent>
            <p className="text-sm text-muted-foreground">Cache Usage</p>
            <p className="text-2xl font-semibold">
              {totalCacheSize > 0
                ? `${formatBytes(totalCacheUsed)} / ${formatBytes(totalCacheSize)}`
                : "N/A"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="subscriptions">Subscriptions</TabsTrigger>
          <TabsTrigger value="topology">Topology</TabsTrigger>
        </TabsList>

        {/* -- Overview Tab -- */}
        <TabsContent value="overview" className="mt-6">
          {isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Card key={i} className="animate-pulse">
                  <CardContent className="h-40" />
                </Card>
              ))}
            </div>
          ) : peers.length === 0 ? (
            <EmptyState
              icon={Server}
              title="No peers"
              description="Register peers from the Peers page to see them here."
              error={error}
              onRetry={refetch}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {peers.map((peer) => {
                const pct = cachePercent(peer);
                return (
                  <Card key={peer.id}>
                    <CardHeader className="pb-3">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-sm">{peer.name}</CardTitle>
                        <StatusBadge
                          status={peer.status}
                          color={STATUS_COLORS[peer.status] ?? "default"}
                        />
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {peer.region && (
                        <p className="text-xs text-muted-foreground">
                          Region: {peer.region}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground truncate">
                        {peer.endpoint_url}
                      </p>
                      <div>
                        <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                          <span>Cache Usage</span>
                          <span>
                            {formatBytes(peer.cache_used_bytes)} /{" "}
                            {formatBytes(peer.cache_size_bytes)}
                          </span>
                        </div>
                        <Progress
                          value={pct}
                          className={`h-1.5 ${pct > 90 ? "[&>[data-slot=progress-indicator]]:bg-red-500" : ""}`}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                        <div>
                          <p className="font-medium text-foreground">
                            Last Sync
                          </p>
                          <p>
                            {peer.last_sync_at
                              ? new Date(peer.last_sync_at).toLocaleString()
                              : "Never"}
                          </p>
                        </div>
                        <div>
                          <p className="font-medium text-foreground">
                            Heartbeat
                          </p>
                          <p>
                            {peer.last_heartbeat_at
                              ? new Date(
                                  peer.last_heartbeat_at
                                ).toLocaleString()
                              : "Never"}
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
          <ListTruncationNotice
            className="mt-4"
            shown={peers.length}
            total={data?.total ?? 0}
          />
        </TabsContent>

        {/* -- Subscriptions Tab -- */}
        <TabsContent value="subscriptions" className="mt-6 space-y-4">
          <div>
            <Select
              value={selectedPeerId}
              onValueChange={(val) => {
                setSelectedPeerId(val);
                setRepoModes({});
              }}
            >
              <SelectTrigger className="w-[300px]">
                <SelectValue placeholder="Select a peer" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Select a peer...</SelectItem>
                {peers.map((peer) => (
                  <SelectItem key={peer.id} value={peer.id}>
                    {peer.name} ({peer.status})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {selectedPeerId === "__none__" ? (
            <EmptyState
              icon={Server}
              title="Select a peer"
              description="Choose a peer above to manage repository subscriptions."
            />
          ) : (
            <DataTable
              columns={repoColumns}
              data={subsMissing ? [] : repositories}
              loading={isLoading}
              error={subsError ?? reposError}
              onRetry={subsError ? refetchSubs : refetchRepos}
              rowKey={(r) => r.id}
              emptyMessage="No repositories found."
            />
          )}
          <ListTruncationNotice
            shown={repositories.length}
            total={reposData?.pagination?.total ?? 0}
          />
        </TabsContent>

        {/* -- Topology Tab -- */}
        <TabsContent value="topology" className="mt-6 space-y-4">
          <div>
            <Select
              value={topologyPeerId}
              onValueChange={setTopologyPeerId}
            >
              <SelectTrigger className="w-[300px]">
                <SelectValue placeholder="Select a peer to view connections" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">
                  Select a peer...
                </SelectItem>
                {peers.map((peer) => (
                  <SelectItem key={peer.id} value={peer.id}>
                    {peer.name} ({peer.status})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {topologyPeerId === "__none__" ? (
            <EmptyState
              icon={Globe}
              title="Select a peer"
              description="Choose a peer above to view its connections."
            />
          ) : (
            <DataTable
              columns={connectionColumns}
              data={connections}
              loading={connectionsLoading}
              error={connectionsError}
              onRetry={refetchConnections}
              rowKey={(c) => c.id}
              emptyMessage="No connections found for this peer."
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
