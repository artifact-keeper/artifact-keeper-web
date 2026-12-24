"use client";

import { useDocumentTitle } from "@/hooks/use-document-title";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert, RefreshCw, AlertCircle } from "lucide-react";

import {
  holdsApi,
  HOLD_KINDS,
  DEFAULT_HOLD_KINDS,
  HOLD_SUMMARY_QUERY_KEY,
  QUARANTINE_HOLDS_QUERY_KEY,
  formatHoldRemaining,
  joinHoldKinds,
  quarantineHoldKey,
  type HoldKind,
  type QuarantineHold,
} from "@/lib/api/holds";
import { QUARANTINE_BADGE_LABELS } from "@/lib/quarantine";
import { toUserMessage } from "@/lib/error-utils";
import { useAuth } from "@/providers/auth-provider";
import { formatDate } from "@/lib/utils";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTablePagination } from "@/components/common/data-table-pagination";
import { HoldsNav } from "@/components/common/holds-nav";
import { HoldDecisionDialog, type HoldAction } from "./hold-decision-dialog";

const PAGE_SIZE = 100;

const KIND_BADGE_CLASS: Record<HoldKind, string> = {
  active:
    "border-amber-200 bg-amber-100 text-amber-700 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-400",
  expired: "text-muted-foreground",
  rejected:
    "border-red-200 bg-red-100 text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-400",
};

function useNowTick(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function holdActionLabel(hold: QuarantineHold, action: "Release" | "Reject"): string {
  return `${action} ${hold.name}${hold.version ? `@${hold.version}` : ""} in ${hold.repositoryKey}`;
}

function holdSourceLabel(hold: QuarantineHold): string | null {
  if (!hold.holdSource) return null;
  if (hold.holdSource === "scan_policy") return QUARANTINE_BADGE_LABELS.policy_refused;
  if (hold.holdSource === "upload") return "Upload";
  if (hold.holdSource === "admin") return "Admin";
  return hold.holdSource;
}

export default function QuarantineHoldsPage() {
  useDocumentTitle("Quarantine");
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [kinds, setKinds] = useState<HoldKind[]>([...DEFAULT_HOLD_KINDS]);
  const [repositoryKey, setRepositoryKey] = useState("");
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<HoldAction | null>(null);

  const kindsKey = [...kinds].sort().join(",");
  const repositoryFilter = repositoryKey.trim();
  const {
    data: holdPage,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
    dataUpdatedAt,
  } = useQuery({
    queryKey: [...QUARANTINE_HOLDS_QUERY_KEY, kindsKey, repositoryFilter, page],
    queryFn: () => holdsApi.listQuarantine({
      kinds,
      page,
      perPage: PAGE_SIZE,
      ...(repositoryFilter ? { repositoryKey: repositoryFilter } : {}),
    }),
    enabled: !!user?.is_admin && kinds.length > 0,
  });

  const rows = holdPage?.items ?? [];
  const total = holdPage?.total ?? 0;
  const now = useNowTick();
  const elapsed = Math.max(0, Math.floor((now - (dataUpdatedAt || now)) / 1000));

  const toggleKind = (kind: HoldKind, checked: boolean) => {
    setPage(1);
    setKinds((current) =>
      checked
        ? HOLD_KINDS.filter((k) => k === kind || current.includes(k))
        : current.filter((k) => k !== kind),
    );
  };

  const refreshQueue = () => {
    queryClient.invalidateQueries({ queryKey: HOLD_SUMMARY_QUERY_KEY });
    void refetch();
  };

  if (!user?.is_admin) {
    return (
      <div className="p-8 text-center text-muted-foreground" role="alert">
        <ShieldAlert className="mx-auto mb-2 size-8 opacity-50" />
        <p className="text-sm">The quarantine queue requires administrator access.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-2">
        <ShieldAlert className="size-6" />
        <div>
          <h1 className="text-xl font-semibold">Quarantine</h1>
          <p className="text-sm text-muted-foreground">
            Hosted packages held after upload, plus proxy-cache holds. Release and Reject
            in this table apply to hosted artifacts.
          </p>
        </div>
      </div>

      <HoldsNav />

      <div className="flex flex-wrap items-center gap-4">
        <fieldset className="flex flex-wrap items-center gap-4">
          <legend className="sr-only">Filter by hold kind</legend>
          {HOLD_KINDS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm capitalize">
              <Checkbox
                checked={kinds.includes(k)}
                onCheckedChange={(checked) => toggleKind(k, checked === true)}
                aria-label={`Show ${k}`}
              />
              {k}
            </label>
          ))}
        </fieldset>

        <Input
          value={repositoryKey}
          onChange={(event) => {
            setRepositoryKey(event.target.value);
            setPage(1);
          }}
          placeholder="Repository key"
          aria-label="Filter by repository"
          className="w-48"
        />

        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={isFetching || kinds.length === 0}
          onClick={refreshQueue}
        >
          <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {kinds.length === 0 && (
        <div className="rounded-md border border-dashed py-12 text-center text-sm text-muted-foreground">
          Select at least one kind to list quarantined packages.
        </div>
      )}

      {kinds.length > 0 && isLoading && (
        <div className="space-y-2" role="status" aria-busy="true">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      )}

      {kinds.length > 0 && !isLoading && isError && (
        <div className="flex flex-col items-center justify-center py-12 text-center" role="alert">
          <AlertCircle className="size-8 mb-2 text-destructive opacity-80" />
          <p className="text-sm font-medium">Couldn&apos;t load the quarantine queue</p>
          <p className="mt-1 text-xs text-muted-foreground">{toUserMessage(error, "Unknown error")}</p>
          <Button variant="outline" size="sm" className="mt-4" onClick={refreshQueue} disabled={isFetching}>
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
            Retry
          </Button>
        </div>
      )}

      {kinds.length > 0 && !isLoading && !isError && rows.length === 0 && (
        <div className="rounded-md border border-dashed py-12 text-center text-sm text-muted-foreground">
          {kinds.length === HOLD_KINDS.length
            ? "No packages in quarantine."
            : `No ${joinHoldKinds(kinds)} packages in quarantine.`}
        </div>
      )}

      {kinds.length > 0 && !isLoading && !isError && rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="px-3 py-2 font-medium">Package</th>
                <th className="px-3 py-2 font-medium">Version</th>
                <th className="px-3 py-2 font-medium">Repository</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 font-medium">Remaining</th>
                <th className="px-3 py-2 font-medium">Uploaded</th>
                <th className="px-3 py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((hold) => {
                const { artifactId } = hold;
                const sourceLabel = holdSourceLabel(hold);
                return (
                  <tr key={quarantineHoldKey(hold)}>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant="outline">{hold.source}</Badge>
                        {sourceLabel && <Badge variant="outline">{sourceLabel}</Badge>}
                      </div>
                    </td>
                    <td className="px-3 py-2 font-medium">
                      {hold.name}
                      {hold.path && (
                        <div className="mt-0.5 max-w-xs truncate font-mono text-xs text-muted-foreground" title={hold.path}>
                          {hold.path}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{hold.version ?? "—"}</td>
                    <td className="px-3 py-2">
                      <Link
                        href={`/repositories/${encodeURIComponent(hold.repositoryKey)}`}
                        title={`Open ${hold.repositoryKey}`}
                      >
                        <Badge variant="outline">{hold.repositoryKey}</Badge>
                      </Link>
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant="outline" className={`capitalize ${KIND_BADGE_CLASS[hold.kind]}`}>
                        {hold.kind}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      <div title={hold.quarantineUntil ?? undefined}>
                        {formatHoldRemaining(hold, elapsed)}
                      </div>
                      {hold.quarantineReason && (
                        <div className="mt-0.5 max-w-xs italic">&ldquo;{hold.quarantineReason}&rdquo;</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{formatDate(hold.createdAt)}</td>
                    <td className="px-3 py-2">
                      {hold.source === "proxy-cache" ? (
                        <span className="text-xs text-muted-foreground">
                          Listed only. Release it with POST /api/v1/quarantine/proxy-cache/{"{repo}"}/release; Reject is hosted-only.
                        </span>
                      ) : !artifactId || hold.source !== "hosted" ? (
                        <span className="text-xs text-muted-foreground">Unavailable</span>
                      ) : hold.kind === "rejected" ? (
                        <span className="text-xs text-muted-foreground/60">Terminal</span>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={holdActionLabel(hold, "Release")}
                            onClick={() => setAction({ hold, artifactId, target: "release" })}
                          >
                            Release
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={holdActionLabel(hold, "Reject")}
                            onClick={() => setAction({ hold, artifactId, target: "reject" })}
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {kinds.length > 0 && !isLoading && !isError && total > 0 && (
        <DataTablePagination
          total={total}
          page={page}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          itemLabel="holds"
        />
      )}

      {action && <HoldDecisionDialog action={action} onClose={() => setAction(null)} />}
    </div>
  );
}
