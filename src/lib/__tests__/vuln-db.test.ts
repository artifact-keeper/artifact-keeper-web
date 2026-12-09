import { describe, it, expect } from "vitest";
import {
  dbAgeAtScan,
  engineLabel,
  formatDbAge,
  formatDbLimit,
  hasDbLimit,
  isLiveFeed,
  sourceLabel,
  wasDbStaleAtScan,
} from "../vuln-db";

const DAY = 86_400;

describe("formatDbAge", () => {
  it("gives two units, the largest first, and drops a zero second unit", () => {
    expect(formatDbAge(30 * DAY)).toBe("30 days");
    expect(formatDbAge(7 * DAY + 5 * 3600 + 59)).toBe("7 days 5 hours");
    expect(formatDbAge(36 * 3600)).toBe("1 day 12 hours");
    expect(formatDbAge(DAY)).toBe("1 day");
    expect(formatDbAge(DAY - 1)).toBe("23 hours 59 minutes");
    expect(formatDbAge(3600)).toBe("1 hour");
    expect(formatDbAge(5400)).toBe("1 hour 30 minutes");
    expect(formatDbAge(125)).toBe("2 minutes");
    expect(formatDbAge(59)).toBe("under a minute");
    expect(formatDbAge(0)).toBe("under a minute");
  });

  it("says unknown rather than inventing an age", () => {
    expect(formatDbAge(null)).toBe("unknown");
    expect(formatDbAge(undefined)).toBe("unknown");
    expect(formatDbAge(-5)).toBe("unknown");
    expect(formatDbAge(Number.NaN)).toBe("unknown");
  });
});

describe("formatDbLimit", () => {
  it("is exact: days when whole, else hours", () => {
    expect(formatDbLimit(7 * DAY)).toBe("7 days");
    expect(formatDbLimit(DAY)).toBe("1 day");
    expect(formatDbLimit(36 * 3600)).toBe("36 hours");
    expect(formatDbLimit(3600)).toBe("1 hour");
    expect(formatDbLimit(5400)).toBe("1 hour 30 minutes");
  });

  it("has an adjective form for 'the 7-day limit'", () => {
    expect(formatDbLimit(7 * DAY, "adjective")).toBe("7-day");
    expect(formatDbLimit(36 * 3600, "adjective")).toBe("36-hour");
  });
});

describe("hasDbLimit", () => {
  it("is true only for a positive number", () => {
    expect(hasDbLimit(3600)).toBe(true);
    expect(hasDbLimit(0)).toBe(false);
    expect(hasDbLimit(null)).toBe(false);
    expect(hasDbLimit(undefined)).toBe(false);
    expect(hasDbLimit(Number.NaN)).toBe(false);
  });
});

describe("dbAgeAtScan", () => {
  const scan = {
    vuln_db_version: "trivy-db-v2",
    vuln_db_published_at: "2026-10-01T00:00:00Z",
    started_at: "2026-10-30T23:00:00Z",
    completed_at: "2026-10-31T00:00:00Z",
    created_at: "2026-10-30T00:00:00Z",
  };

  it("measures from the build to the scan's completion", () => {
    expect(dbAgeAtScan(scan)).toBe(30 * DAY);
  });

  it("falls back to the start, then the creation, of an unfinished scan", () => {
    expect(dbAgeAtScan({ ...scan, completed_at: null })).toBe(30 * DAY - 3600);
    expect(
      dbAgeAtScan({ ...scan, completed_at: null, started_at: null }),
    ).toBe(29 * DAY);
  });

  it("has no age without a build date, for a live feed, or on a bad date", () => {
    expect(dbAgeAtScan({ ...scan, vuln_db_published_at: null })).toBeNull();
    expect(dbAgeAtScan({ ...scan, vuln_db_version: "live:osv" })).toBeNull();
    expect(dbAgeAtScan({ ...scan, vuln_db_published_at: "nope" })).toBeNull();
  });

  it("never goes negative when the clocks disagree", () => {
    expect(
      dbAgeAtScan({ ...scan, vuln_db_published_at: "2026-11-01T00:00:00Z" }),
    ).toBe(0);
  });
});

describe("wasDbStaleAtScan", () => {
  const scan = {
    vuln_db_version: "grype-db-v6.0.2",
    vuln_db_published_at: "2026-10-01T00:00:00Z",
    completed_at: "2026-10-08T00:00:00Z",
  };

  it("flags only an age strictly past the limit, as the backend does", () => {
    expect(wasDbStaleAtScan(scan, 7 * DAY)).toBe(false);
    expect(wasDbStaleAtScan(scan, 7 * DAY - 1)).toBe(true);
  });

  it("never flags while no limit is set", () => {
    expect(wasDbStaleAtScan(scan, null)).toBe(false);
    expect(wasDbStaleAtScan(scan, undefined)).toBe(false);
    expect(wasDbStaleAtScan(scan, 0)).toBe(false);
  });

  it("never flags a live feed", () => {
    expect(wasDbStaleAtScan({ ...scan, vuln_db_version: "live:osv+ghsa" }, 1)).toBe(false);
  });
});

describe("labels", () => {
  it("names the engines and sources", () => {
    expect(engineLabel("trivy")).toBe("Trivy");
    expect(engineLabel("grype")).toBe("Grype");
    expect(engineLabel("other")).toBe("other");
    expect(sourceLabel("adapter")).toBe("scanner adapter");
    expect(sourceLabel("scanner")).toBe("scanner probe");
    expect(sourceLabel("scan_history")).toBe("recent scans");
    expect(sourceLabel(null)).toBe("none");
    expect(isLiveFeed("live:osv")).toBe(true);
    expect(isLiveFeed("trivy-db-v2")).toBe(false);
    expect(isLiveFeed(null)).toBe(false);
  });
});
