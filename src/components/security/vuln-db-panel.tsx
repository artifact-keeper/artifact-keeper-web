"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Database } from "lucide-react";

import {
  vulnDbApi,
  VULN_DB_QUERY_KEY,
  type VulnDbEngineStatus,
  type VulnDbStatusReport,
} from "@/lib/api/vuln-db";
import { engineLabel, formatDbAge, sourceLabel } from "@/lib/vuln-db";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Shared by the dashboard and the scan detail page, so both read one cached
 * report. Not retried: a 403 or 404 resolves to `null` and hides the panel.
 */
export function useVulnDbStatus() {
  return useQuery({
    queryKey: VULN_DB_QUERY_KEY,
    queryFn: vulnDbApi.getStatus,
    staleTime: 60_000,
    retry: false,
  });
}

/** A usable report, or null: guards against a partial or foreign shape. */
export function asVulnDbReport(data: unknown): VulnDbStatusReport | null {
  if (!data || typeof data !== "object") return null;
  const r = data as Partial<VulnDbStatusReport>;
  return Array.isArray(r.engines) ? (r as VulnDbStatusReport) : null;
}

const STATE_BADGE: Record<string, { label: string; className: string }> = {
  ok: {
    label: "Current",
    className:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400",
  },
  stale: {
    label: "Stale",
    className:
      "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300",
  },
  unknown: {
    label: "Unknown",
    className: "border-border bg-muted text-muted-foreground",
  },
};

function StateBadge({ state }: { state: string }) {
  const s = STATE_BADGE[state] ?? STATE_BADGE.unknown;
  return (
    <Badge variant="outline" className={s.className}>
      {s.label}
    </Badge>
  );
}

function staleSentence(e: VulnDbEngineStatus): string {
  return `${engineLabel(e.engine)} (built ${formatDbAge(e.age_seconds)} ago)`;
}

/**
 * The warning shown while any engine's database is past the limit. Report
 * only: the backend never changes a verdict or grade for it.
 */
export function VulnDbStaleBanner({ report }: { report: VulnDbStatusReport }) {
  const stale = report.engines.filter((e) => e.state === "stale");
  if (!report.any_stale || stale.length === 0) return null;
  const limit = formatDbAge(report.max_age_seconds);
  return (
    <div
      role="alert"
      data-testid="vuln-db-stale-banner"
      className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30"
    >
      <AlertTriangle className="size-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
      <div>
        <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
          Vulnerability database out of date
        </p>
        <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
          {stale.map(staleSentence).join(", ")}{" "}
          {stale.length === 1 ? "is" : "are"} older than the {limit} limit.
          Scans against {stale.length === 1 ? "it" : "them"} miss
          vulnerabilities published since the build, so a clean result can be
          out of date. Verdicts and grades are not changed. Check that
          the scanner can update its database, or on an air-gapped install
          import a fresh one.
        </p>
      </div>
    </div>
  );
}

/** The stale banner, reading the shared report itself. */
export function VulnDbStaleNotice() {
  const { data } = useVulnDbStatus();
  const report = asVulnDbReport(data);
  return report ? <VulnDbStaleBanner report={report} /> : null;
}

/**
 * Each scanner engine's vulnerability database: version, build date, age and
 * state (#1254, artifact-keeper#5177). Hidden when the backend has no report
 * for this user (older backend, or not an admin).
 */
export function VulnDbPanel() {
  const { data } = useVulnDbStatus();
  const report = asVulnDbReport(data);
  if (!report || report.engines.length === 0) return null;

  const unknown = report.engines.filter((e) => e.state === "unknown");

  return (
      <Card data-testid="vuln-db-panel">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-lg font-semibold tracking-tight">
            Vulnerability Databases
          </CardTitle>
          <div className="flex items-center gap-2">
            <Database className="size-4 text-muted-foreground" />
            <span
              className="text-sm text-muted-foreground"
              data-testid="vuln-db-limit"
            >
              {report.max_age_seconds != null && report.max_age_seconds > 0
                ? `Limit: ${formatDbAge(report.max_age_seconds)}`
                : "No age limit set"}
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Engine</th>
                  <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Database</th>
                  <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Built</th>
                  <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Age</th>
                  <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Source</th>
                  <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">State</th>
                </tr>
              </thead>
              <tbody>
                {report.engines.map((e) => (
                  <tr
                    key={e.engine}
                    data-testid={`vuln-db-row-${e.engine}`}
                    className="border-b last:border-b-0"
                  >
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-1.5 font-medium">
                        {engineLabel(e.engine)}
                        {e.offline && (
                          <Badge variant="outline" className="text-[11px] font-normal">
                            offline
                          </Badge>
                        )}
                      </span>
                      {e.scan_types.length > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          {e.scan_types.join(", ")}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {e.version ? (
                        <code className="text-xs">{e.version}</code>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    {/* "date" in the test ids: the visual mask hides both, they move daily. */}
                    <td
                      className="px-4 py-2.5 text-muted-foreground"
                      data-testid={`vuln-db-built-date-${e.engine}`}
                    >
                      {e.published_at
                        ? new Date(e.published_at).toLocaleString()
                        : "-"}
                    </td>
                    <td
                      className="px-4 py-2.5"
                      data-testid={`vuln-db-age-date-${e.engine}`}
                    >
                      {e.age_seconds != null ? formatDbAge(e.age_seconds) : "-"}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {sourceLabel(e.source)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StateBadge state={e.state} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {unknown.length > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="vuln-db-unknown-note">
              No build date reported yet for{" "}
              {unknown.map((e) => engineLabel(e.engine)).join(", ")}. It
              appears once the scanner answers its database probe or completes
              a scan.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Age is measured from when the database was built upstream to now.
            {report.max_age_seconds != null && report.max_age_seconds > 0
              ? " A database past the limit is reported only: verdicts and grades are unchanged."
              : " Set SCAN_VULN_DB_MAX_AGE_HOURS on the backend to warn when a database gets too old."}
          </p>
        </CardContent>
      </Card>
  );
}
