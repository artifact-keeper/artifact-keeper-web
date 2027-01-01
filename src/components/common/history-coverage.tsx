import type { BlastRadiusResponse } from "@/lib/api/blast-radius";
import type { MigrationHistoryCoverage } from "@/types/migration";

type HistoryCoverageProps =
  | { context: "migration"; coverage?: MigrationHistoryCoverage }
  | { context: "blast-radius"; coverage?: BlastRadiusResponse["history_coverage"] };

function historyStatus(status: string | undefined) {
  return status === "not_imported" ? "Not imported" : "Unknown";
}

function recordedDate(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Unknown";
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

export function HistoryCoverage({ context, coverage }: HistoryCoverageProps) {
  const migration = context === "migration" ? coverage : undefined;
  const first = context === "blast-radius" ? coverage?.first_recorded_download : undefined;

  return (
    <section aria-label="Pre-cutover history" className="space-y-2 rounded-lg border p-3 text-sm">
      <h3 className="font-semibold">Pre-cutover history</h3>
      <dl className="grid gap-2 sm:grid-cols-3">
        <div>
          <dt>Download events</dt>
          <dd className="text-muted-foreground">{historyStatus(coverage?.download_events)}</dd>
        </div>
        <div>
          <dt>{migration?.source_type === "artifactory" ? "Xray findings and exceptions" : "Security history"}</dt>
          <dd className="text-muted-foreground">{historyStatus(coverage?.security_history)}</dd>
        </div>
        <div>
          <dt>Start of reliable coverage</dt>
          <dd className="text-muted-foreground">{recordedDate(coverage?.earliest_reliable_at)}</dd>
        </div>
      </dl>
      {context === "migration" && !coverage && (
        <p>This report did not record historical coverage.</p>
      )}
      {migration?.source_type === "nexus" && migration.nexus_last_download_marker_requested && (
        <p>
          The job requested Nexus last-download markers. A marker can supply one
          date per artifact without identifying a user or the number of downloads.
        </p>
      )}
      {context === "blast-radius" && (
        <p className="text-muted-foreground">
          {first && <>The first retained hosted download record in this window dates to {recordedDate(first)}. </>}
          Counts cover retained hosted records and may include anonymous Nexus
          last-download markers. Zero recorded downloads cannot rule out earlier
          exposure. Local scans cannot reconstruct prior Xray decisions.
        </p>
      )}
    </section>
  );
}
