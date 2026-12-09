/**
 * Helpers for the vulnerability-database age shown on the security pages
 * (#1254, artifact-keeper#5177).
 */

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * A database age in up to two units, the largest first: "7 days 5 hours",
 * "1 day", "3 hours 20 minutes", "12 minutes". The second unit is dropped
 * when it is zero, and the result is rounded down to it. `null`, a negative
 * value or NaN renders as "unknown".
 */
export function formatDbAge(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) {
    return "unknown";
  }
  const pair = (big: number, bigUnit: string, small: number, smallUnit: string) =>
    small > 0 ? `${plural(big, bigUnit)} ${plural(small, smallUnit)}` : plural(big, bigUnit);
  if (seconds >= DAY) {
    return pair(Math.floor(seconds / DAY), "day", Math.floor((seconds % DAY) / HOUR), "hour");
  }
  if (seconds >= HOUR) {
    return pair(
      Math.floor(seconds / HOUR),
      "hour",
      Math.floor((seconds % HOUR) / MINUTE),
      "minute",
    );
  }
  if (seconds >= MINUTE) return plural(Math.floor(seconds / MINUTE), "minute");
  return "under a minute";
}

/** True when the operator set an age limit (`max_age_seconds` > 0). */
export function hasDbLimit(maxAgeSeconds: number | null | undefined): maxAgeSeconds is number {
  return typeof maxAgeSeconds === "number" && Number.isFinite(maxAgeSeconds) && maxAgeSeconds > 0;
}

/**
 * The age limit, exact: in days when it is a whole number of days, else in
 * hours (the backend setting is whole hours), else as an age. `noun` gives
 * "7 days" / "36 hours"; `adjective` gives "7-day" / "36-hour", for "the
 * 7-day limit".
 */
export function formatDbLimit(
  seconds: number,
  form: "noun" | "adjective" = "noun",
): string {
  const as = (n: number, unit: string) =>
    form === "adjective" ? `${n}-${unit}` : plural(n, unit);
  if (seconds % DAY === 0) return as(seconds / DAY, "day");
  if (seconds % HOUR === 0) return as(seconds / HOUR, "hour");
  return formatDbAge(seconds);
}

/** The parts of a scan row the database age at scan time needs. */
export interface ScanDbFields {
  vuln_db_version?: string | null;
  vuln_db_published_at?: string | null;
  completed_at?: string | null;
  started_at?: string | null;
  created_at?: string | null;
}

/**
 * A live advisory feed (`live:osv`, `live:osv+ghsa`) records the query time
 * as its "published" date: there is no local database to age.
 */
export function isLiveFeed(version: string | null | undefined): boolean {
  return !!version && version.startsWith("live:");
}

/**
 * How old the scan's database was when the scan ran, in seconds: from
 * `vuln_db_published_at` to the scan's completion (or start, or creation).
 * `null` when the scan recorded no database date, used a live feed, or a date
 * does not parse.
 */
export function dbAgeAtScan(scan: ScanDbFields): number | null {
  if (!scan.vuln_db_published_at || isLiveFeed(scan.vuln_db_version)) {
    return null;
  }
  const built = Date.parse(scan.vuln_db_published_at);
  const ranIso = scan.completed_at ?? scan.started_at ?? scan.created_at;
  const ran = ranIso ? Date.parse(ranIso) : NaN;
  if (Number.isNaN(built) || Number.isNaN(ran)) return null;
  return Math.max(0, Math.floor((ran - built) / 1000));
}

/**
 * Whether the scan ran on a database older than the configured limit, using
 * the backend's rule (age strictly greater than the limit). Never true while
 * no limit is set (`maxAgeSeconds` null), so installs without
 * `SCAN_VULN_DB_MAX_AGE_HOURS` see no warning.
 */
export function wasDbStaleAtScan(
  scan: ScanDbFields,
  maxAgeSeconds: number | null | undefined,
): boolean {
  if (!hasDbLimit(maxAgeSeconds)) return false;
  const age = dbAgeAtScan(scan);
  return age != null && age > maxAgeSeconds;
}

/** Display names for the engines the backend reports. */
export function engineLabel(engine: string): string {
  switch (engine) {
    case "trivy":
      return "Trivy";
    case "grype":
      return "Grype";
    default:
      return engine;
  }
}

/** Display names for where the facts came from. */
export function sourceLabel(source: string | null | undefined): string {
  switch (source) {
    case "scanner":
      return "scanner probe";
    case "adapter":
      return "scanner adapter";
    case "scan_history":
      return "recent scans";
    default:
      return "none";
  }
}
