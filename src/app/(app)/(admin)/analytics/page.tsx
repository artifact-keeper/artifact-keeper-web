"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BarChart3,
  TrendingUp,
  HardDrive,
  Package,
  Download,
  Clock,
  RefreshCw,
  Camera,
  Columns3,
} from "lucide-react";
import { useAuth } from "@/providers/auth-provider";
import { analyticsApi } from "@/lib/api/analytics";
import { adminApi } from "@/lib/api/admin";
import { mutationErrorToast } from "@/lib/error-utils";
import { formatBytes, formatDate, localStorageBytes } from "@/lib/utils";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { StatBreakdown } from "@/components/common/stat-breakdown";
import { EmptyState } from "@/components/common/empty-state";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertTitle } from "@/components/ui/alert";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ListError } from "@/components/common/list-error";

/** Toggles a card between one combined column and separate local/remote ones. */
function SplitToggle({
  split,
  onToggle,
}: Readonly<{ split: boolean; onToggle: () => void }>) {
  return (
    <Button
      variant={split ? "default" : "outline"}
      size="sm"
      aria-pressed={split}
      onClick={onToggle}
    >
      <Columns3 className="size-4 mr-1.5" />
      Split local/remote
    </Button>
  );
}

/** Column header: one combined column, or a local/remote pair. */
function SplitHeads({
  label,
  split,
}: Readonly<{ label: string; split: boolean }>) {
  if (!split) return <TableHead className="text-right">{label}</TableHead>;
  return (
    <>
      <TableHead className="text-right">{label} (Local)</TableHead>
      <TableHead className="text-right">{label} (Remote)</TableHead>
    </>
  );
}

const formatCount = (n: number) => n.toLocaleString();

/**
 * Hosted + proxy figures. Combined by default (the split on hover), or as two
 * columns when the card is toggled. Proxy-cached objects have no `artifacts`
 * row, so the backend counts them separately.
 */
function SplitCells({
  local,
  remote,
  split,
  format = formatCount,
}: Readonly<{
  local: number;
  remote: number;
  split: boolean;
  format?: (n: number) => string;
}>) {
  if (split) {
    return (
      <>
        <TableCell className="text-right tabular-nums">
          {format(local)}
        </TableCell>
        <TableCell className="text-right tabular-nums">
          {format(remote)}
        </TableCell>
      </>
    );
  }
  return (
    <TableCell className="text-right tabular-nums">
      <Tooltip>
        <TooltipTrigger asChild>
          <span>{format(local + remote)}</span>
        </TooltipTrigger>
        <TooltipContent>
          <StatBreakdown local={format(local)} remote={format(remote)} />
        </TooltipContent>
      </Tooltip>
    </TableCell>
  );
}

// The server returns the largest stale artifacts up to this limit, no total.
const STALE_LIMIT = 50;

export default function AnalyticsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const refreshAll = () => {
    for (const key of [
      "analytics-growth",
      "analytics-breakdown",
      "analytics-stale",
      "analytics-trend",
      "analytics-downloads",
      "admin-stats",
    ]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const [staleDays, setStaleDays] = useState(90);
  const [split, setSplit] = useState(false);

  const { data: growth, isLoading: growthLoading, error: growthError, refetch: refetchGrowth } = useQuery({
    queryKey: ["analytics-growth"],
    queryFn: () => analyticsApi.getGrowthSummary(),
    enabled: !!user?.is_admin,
  });

  const { data: breakdown, isLoading: breakdownLoading, error: breakdownError, refetch: refetchBreakdown } = useQuery({
    queryKey: ["analytics-breakdown"],
    queryFn: () => analyticsApi.getStorageBreakdown(),
    enabled: !!user?.is_admin,
  });

  const { data: staleArtifacts, isLoading: staleLoading, error: staleError, refetch: refetchStale } = useQuery({
    queryKey: ["analytics-stale", staleDays],
    queryFn: () => analyticsApi.getStaleArtifacts({ days: staleDays, limit: STALE_LIMIT }),
    enabled: !!user?.is_admin,
  });
  const staleCapped = (staleArtifacts?.length ?? 0) >= STALE_LIMIT;

  const { data: storageTrend, isLoading: trendLoading, error: trendError, refetch: refetchTrend } = useQuery({
    queryKey: ["analytics-trend"],
    queryFn: () => analyticsApi.getStorageTrend(),
    enabled: !!user?.is_admin,
  });

  const { data: downloadTrend, isLoading: downloadsLoading, error: downloadsError, refetch: refetchDownloads } = useQuery({
    queryKey: ["analytics-downloads"],
    queryFn: () => analyticsApi.getDownloadTrends(),
    enabled: !!user?.is_admin,
  });

  // Prefer live instance totals over daily snapshots. Storage totals already
  // include the proxy cache; artifact counts are separate and must be added.
  const { data: stats } = useQuery({
    queryKey: ["admin-stats"],
    queryFn: () => adminApi.getStats(),
    enabled: !!user?.is_admin,
  });

  const snapshotMutation = useMutation({
    mutationFn: () => analyticsApi.captureSnapshot(),
    onSuccess: () => {
      toast.success("Snapshot captured successfully");
      refreshAll();
    },
    onError: mutationErrorToast("Failed to capture snapshot"),
  });

  if (!user?.is_admin) {
    return (
      <div className="space-y-6">
        <PageHeader title="Analytics" />
        <Alert variant="destructive">
          <AlertTitle>Access Denied</AlertTitle>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Storage Analytics"
        description="Storage growth, repository breakdown, and artifact usage insights."
        actions={
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={refreshAll}
            >
              <RefreshCw className="size-4 mr-1.5" />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => snapshotMutation.mutate()}
              disabled={snapshotMutation.isPending}
            >
              <Camera className="size-4 mr-1.5" />
              Capture Snapshot
            </Button>
          </div>
        }
      />

      {/* Growth Summary Stats */}
      {growthLoading ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : growth ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard
            icon={HardDrive}
            label="Total Storage"
            value={formatBytes(
              stats?.total_storage_bytes ?? growth.storage_bytes_end,
            )}
            color="blue"
            tooltip={
              stats && (
                <StatBreakdown
                  local={formatBytes(
                      localStorageBytes(stats.total_storage_bytes, stats.proxy_storage_bytes),
                    )}
                  remote={formatBytes(stats.proxy_storage_bytes)}
                />
              )
            }
          />
          <StatCard
            icon={TrendingUp}
            label="Growth"
            value={
              growth.storage_growth_percent >= 0
                ? `+${growth.storage_growth_percent.toFixed(1)}%`
                : `${growth.storage_growth_percent.toFixed(1)}%`
            }
            color={growth.storage_growth_percent > 20 ? "yellow" : "green"}
            description={
              <>
                Since{" "}
                <time dateTime={growth.period_start}>{formatDate(growth.period_start)}</time>
              </>
            }
          />
          <StatCard
            icon={Package}
            label="Artifacts"
            value={(
              (stats?.total_artifacts ?? growth.artifacts_end) +
              (stats?.proxy_artifact_count ?? 0)
            ).toLocaleString()}
            color="purple"
            tooltip={
              stats && (
                <StatBreakdown
                  local={stats.total_artifacts.toLocaleString()}
                  remote={stats.proxy_artifact_count.toLocaleString()}
                />
              )
            }
          />
          <StatCard
            icon={Clock}
            label="Stale Artifacts"
            value={staleCapped ? `${STALE_LIMIT}+` : (staleArtifacts?.length ?? "...")}
            unavailable={!!staleError && !staleArtifacts}
            color={
              (staleArtifacts?.length ?? 0) > 10 ? "yellow" : "green"
            }
          />
        </div>
      ) : growthError ? (
        <ListError
          className="rounded-md border"
          title="Couldn't load the storage summary"
          error={growthError}
          onRetry={refetchGrowth}
        />
      ) : null}

      <Tabs defaultValue="breakdown">
        <TabsList>
          <TabsTrigger value="breakdown">
            <BarChart3 className="size-4 mr-1.5" />
            Breakdown
          </TabsTrigger>
          <TabsTrigger value="trend">
            <TrendingUp className="size-4 mr-1.5" />
            Storage Trend
          </TabsTrigger>
          <TabsTrigger value="downloads">
            <Download className="size-4 mr-1.5" />
            Downloads
          </TabsTrigger>
          <TabsTrigger value="stale">
            <Clock className="size-4 mr-1.5" />
            Stale Artifacts
          </TabsTrigger>
        </TabsList>

        {/* Repository Breakdown */}
        <TabsContent value="breakdown" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base">
                    Storage by Repository
                  </CardTitle>
                  <CardDescription>
                    Storage usage breakdown across all repositories.
                  </CardDescription>
                </div>
                <SplitToggle split={split} onToggle={() => setSplit(!split)} />
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {breakdownLoading ? (
                <div className="space-y-2 px-6">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-10" />
                  ))}
                </div>
              ) : !breakdown?.length ? (
                <div className="px-6 pb-4">
                  <EmptyState
                    icon={BarChart3}
                    title="No data yet"
                    error={breakdownError}
                    onRetry={refetchBreakdown}
                    description="Storage breakdown will appear after artifacts are uploaded."
                  />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Repository</TableHead>
                      <TableHead>Format</TableHead>
                      <SplitHeads label="Artifacts" split={split} />
                      <SplitHeads label="Storage" split={split} />
                      <SplitHeads label="Downloads" split={split} />
                      <TableHead>Last Upload</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {breakdown.map((row) => (
                      <TableRow key={row.repository_id}>
                        <TableCell className="font-medium">
                          {row.repository_key}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{row.format}</Badge>
                        </TableCell>
                        <SplitCells
                          local={row.artifact_count}
                          remote={row.proxy_artifact_count}
                          split={split}
                        />
                        <SplitCells
                          local={row.storage_bytes}
                          remote={row.proxy_storage_bytes}
                          split={split}
                          format={formatBytes}
                        />
                        <SplitCells
                          local={row.download_count}
                          remote={row.proxy_download_count}
                          split={split}
                        />
                        <TableCell className="text-muted-foreground">
                          {row.last_upload_at
                            ? formatDate(row.last_upload_at)
                            : "Never"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Storage Trend */}
        <TabsContent value="trend" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base">
                    Storage Over Time
                  </CardTitle>
                  <CardDescription>
                    Daily snapshots of total storage usage in the last 30 days. Remote figures for
                    snapshots predating proxy accounting are reconstructed from
                    cache timestamps, so they read as lower bounds.
                  </CardDescription>
                </div>
                <SplitToggle split={split} onToggle={() => setSplit(!split)} />
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {trendLoading ? (
                <div className="space-y-2 px-6">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-10" />
                  ))}
                </div>
              ) : !storageTrend?.length ? (
                <div className="px-6 pb-4">
                  <EmptyState
                    icon={TrendingUp}
                    title="No trend data yet"
                    error={trendError}
                    onRetry={refetchTrend}
                    description="Snapshots are captured daily. Data will appear within 24 hours."
                  />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">Repos</TableHead>
                      <SplitHeads label="Artifacts" split={split} />
                      <SplitHeads label="Storage" split={split} />
                      <SplitHeads label="Downloads" split={split} />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {storageTrend.map((row) => (
                      <TableRow key={row.snapshot_date}>
                        <TableCell className="font-medium">
                          {formatDate(row.snapshot_date)}
                        </TableCell>
                        <TableCell className="text-right">
                          {row.total_repositories}
                        </TableCell>
                        <SplitCells
                          local={row.total_artifacts}
                          remote={row.proxy_artifact_count}
                          split={split}
                        />
                        <SplitCells
                          local={localStorageBytes(row.total_storage_bytes, row.proxy_storage_bytes)}
                          remote={row.proxy_storage_bytes}
                          split={split}
                          format={formatBytes}
                        />
                        <SplitCells
                          local={row.total_downloads}
                          remote={row.proxy_download_count}
                          split={split}
                        />
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Download Trends */}
        <TabsContent value="downloads" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base">Download Trends</CardTitle>
                  <CardDescription>
                    Daily download counts in the last 30 days.
                  </CardDescription>
                </div>
                <SplitToggle split={split} onToggle={() => setSplit(!split)} />
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {downloadsLoading ? (
                <div className="space-y-2 px-6">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-10" />
                  ))}
                </div>
              ) : !downloadTrend?.length ? (
                <div className="px-6 pb-4">
                  <EmptyState
                    icon={Download}
                    title="No download data yet"
                    error={downloadsError}
                    onRetry={refetchDownloads}
                    description="Download trends will appear as artifacts are downloaded."
                  />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <SplitHeads label="Downloads" split={split} />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {downloadTrend.map((row) => (
                      <TableRow key={row.date}>
                        <TableCell className="font-medium">
                          {formatDate(row.date)}
                        </TableCell>
                        <SplitCells
                          local={row.download_count}
                          remote={row.proxy_download_count}
                          split={split}
                        />
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Stale Artifacts */}
        <TabsContent value="stale" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base">Stale Artifacts</CardTitle>
                  <CardDescription>
                    Artifacts not downloaded in {staleDays}+ days.
                    {staleCapped && ` The list shows the ${STALE_LIMIT} largest.`}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {[30, 90, 180, 365].map((d) => (
                    <Button
                      key={d}
                      variant={staleDays === d ? "default" : "outline"}
                      size="sm"
                      onClick={() => setStaleDays(d)}
                    >
                      {d}d
                    </Button>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {staleLoading ? (
                <div className="space-y-2 px-6">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-10" />
                  ))}
                </div>
              ) : !staleArtifacts?.length ? (
                <div className="px-6 pb-4">
                  <EmptyState
                    icon={Clock}
                    title="No stale artifacts"
                    error={staleError}
                    onRetry={refetchStale}
                    description={`No artifact has gone ${staleDays} days without a download. Newer artifacts that were never downloaded are not listed.`}
                  />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Repository</TableHead>
                      <TableHead className="text-right">Size</TableHead>
                      <TableHead className="text-right">Days Stale</TableHead>
                      <TableHead className="text-right">Downloads</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {staleArtifacts.map((artifact) => (
                      <TableRow key={artifact.artifact_id}>
                        <TableCell
                          className="font-medium max-w-[200px] truncate"
                          title={artifact.path}
                        >
                          {artifact.name}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">
                            {artifact.repository_key}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {formatBytes(artifact.size_bytes)}
                        </TableCell>
                        <TableCell className="text-right">
                          <span
                            className={
                              artifact.days_since_download > 180
                                ? "text-destructive font-medium"
                                : artifact.days_since_download > 90
                                  ? "text-amber-600"
                                  : ""
                            }
                          >
                            {artifact.days_since_download}
                          </span>
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {artifact.download_count}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
