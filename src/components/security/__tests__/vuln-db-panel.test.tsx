// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within } from "@testing-library/react";

const mockUseQuery = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: unknown) => mockUseQuery(opts),
}));
vi.mock("@/lib/api/vuln-db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/vuln-db")>()),
  vulnDbApi: { getStatus: vi.fn() },
}));

import {
  VulnDbPanel,
  VulnDbStaleNotice,
  asVulnDbReport,
} from "../vuln-db-panel";
import type { VulnDbStatusReport } from "@/lib/api/vuln-db";

const DAY = 86_400;

const TRIVY_STALE = {
  engine: "trivy",
  scan_types: ["filesystem", "image"],
  version: "trivy-db-v2",
  published_at: "2026-10-24T12:00:00Z",
  age_seconds: 30 * DAY,
  next_update: "2026-10-25T12:00:00Z",
  offline: true,
  source: "adapter" as const,
  state: "stale" as const,
};
const GRYPE_OK = {
  engine: "grype",
  scan_types: ["grype"],
  version: "grype-db-v6.0.2",
  published_at: "2026-11-23T04:10:00Z",
  age_seconds: 8 * 3600,
  next_update: null,
  offline: null,
  source: "scanner" as const,
  state: "ok" as const,
};

function report(over: Partial<VulnDbStatusReport> = {}): VulnDbStatusReport {
  return {
    checked_at: "2026-11-23T12:00:00Z",
    max_age_seconds: 7 * DAY,
    any_stale: true,
    affects_verdicts: false,
    engines: [TRIVY_STALE, GRYPE_OK],
    ...over,
  };
}

function withData(data: unknown) {
  mockUseQuery.mockReturnValue({ data, isLoading: false });
}

beforeEach(() => mockUseQuery.mockReset());
afterEach(() => cleanup());

describe("VulnDbPanel", () => {
  it("asks the shared key once a minute at most, without retrying a refusal", () => {
    withData(undefined);
    render(<VulnDbPanel />);
    const opts = mockUseQuery.mock.calls[0][0];
    expect(opts.queryKey).toEqual(["security", "vuln-db"]);
    expect(opts.staleTime).toBe(60_000);
    expect(opts.retry).toBe(false);
  });

  it("lists each engine's database, build date, age, source and state", () => {
    withData(report());
    render(<VulnDbPanel />);
    const trivy = screen.getByTestId("vuln-db-row-trivy");
    expect(within(trivy).getByText("Trivy")).toBeInTheDocument();
    expect(within(trivy).getByText("offline")).toBeInTheDocument();
    expect(within(trivy).getByText("trivy-db-v2")).toBeInTheDocument();
    expect(within(trivy).getByText("30 days")).toBeInTheDocument();
    expect(within(trivy).getByText("scanner adapter")).toBeInTheDocument();
    expect(within(trivy).getByText("Stale")).toBeInTheDocument();
    expect(within(trivy).getByText("filesystem, image")).toBeInTheDocument();

    const grype = screen.getByTestId("vuln-db-row-grype");
    expect(within(grype).getByText("8 hours")).toBeInTheDocument();
    expect(within(grype).getByText("Current")).toBeInTheDocument();
    expect(within(grype).queryByText("offline")).not.toBeInTheDocument();
    expect(screen.getByTestId("vuln-db-limit")).toHaveTextContent("Limit: 7 days");
    expect(screen.getByTestId("vuln-db-checked-date")).toHaveAttribute(
      "dateTime",
      "2026-11-23T12:00:00Z",
    );
  });

  it("states a limit that is not whole days in hours, exactly", () => {
    withData(
      report({
        max_age_seconds: 36 * 3600,
        engines: [{ ...TRIVY_STALE, age_seconds: 36 * 3600 + 1800 }],
      }),
    );
    render(
      <>
        <VulnDbStaleNotice />
        <VulnDbPanel />
      </>,
    );
    expect(screen.getByTestId("vuln-db-limit")).toHaveTextContent("Limit: 36 hours");
    expect(screen.getByTestId("vuln-db-stale-banner")).toHaveTextContent(
      "Trivy (built 1 day 12 hours ago) is older than the 36-hour limit",
    );
  });

  it("shows a skeleton while loading, so the page does not shift", () => {
    mockUseQuery.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    render(<VulnDbPanel />);
    expect(screen.getByTestId("vuln-db-skeleton")).toHaveAttribute("aria-busy", "true");
  });

  it("says the status could not be loaded on a server failure", () => {
    mockUseQuery.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    render(<VulnDbPanel />);
    expect(screen.getByTestId("vuln-db-error")).toHaveTextContent(
      "Couldn't load the vulnerability database status",
    );
  });

  it("still shows ages with the check off, and says how to turn it on", () => {
    withData(
      report({
        max_age_seconds: null,
        any_stale: false,
        engines: [{ ...TRIVY_STALE, state: "ok" }],
      }),
    );
    render(<VulnDbPanel />);
    expect(screen.getByText("30 days")).toBeInTheDocument();
    expect(screen.getByTestId("vuln-db-limit")).toHaveTextContent("No age limit set");
    // `ok` without a limit says nothing about age: neutral, never "Current".
    expect(screen.getByText("No limit")).toBeInTheDocument();
    expect(screen.queryByText("Current")).not.toBeInTheDocument();
    expect(screen.getByText(/SCAN_VULN_DB_MAX_AGE_HOURS/)).toBeInTheDocument();
  });

  it("gives an unknown engine a neutral note, not a warning", () => {
    withData(
      report({
        any_stale: false,
        engines: [
          {
            ...GRYPE_OK,
            version: null,
            published_at: null,
            age_seconds: null,
            source: null,
            state: "unknown",
          },
        ],
      }),
    );
    render(<VulnDbPanel />);
    expect(screen.getByText("Unknown")).toBeInTheDocument();
    expect(screen.getByTestId("vuln-db-unknown-note")).toHaveTextContent(
      "No build date reported yet for Grype",
    );
  });

  it("renders nothing without a report: older backend, non-admin, no engines", () => {
    for (const data of [undefined, null, report({ engines: [] }), { id: "x" }]) {
      withData(data);
      const { container } = render(<VulnDbPanel />);
      expect(container).toBeEmptyDOMElement();
      cleanup();
    }
  });
});

describe("VulnDbStaleNotice", () => {
  it("warns about the stale engines only, with their age and the limit", () => {
    withData(report());
    render(<VulnDbStaleNotice />);
    const banner = screen.getByTestId("vuln-db-stale-banner");
    expect(banner).toHaveAttribute("role", "alert");
    expect(banner).toHaveTextContent("Vulnerability database out of date");
    expect(banner).toHaveTextContent(
      "Trivy (built 30 days ago) is older than the 7-day limit",
    );
    expect(banner).not.toHaveTextContent("Grype");
    expect(banner).toHaveTextContent("Verdicts and grades are not changed");
    expect(screen.getByTestId("vuln-db-import-hint")).toHaveTextContent(
      "PUT /api/v1/vulndb",
    );
  });

  it("offers the adapter import only when Trivy is stale", () => {
    withData(
      report({
        engines: [{ ...TRIVY_STALE, state: "ok" }, { ...GRYPE_OK, state: "stale", age_seconds: 9 * DAY }],
      }),
    );
    render(<VulnDbStaleNotice />);
    expect(screen.getByTestId("vuln-db-stale-banner")).toHaveTextContent("Grype (built 9 days ago)");
    expect(screen.queryByTestId("vuln-db-import-hint")).not.toBeInTheDocument();
  });

  it("names every stale engine", () => {
    withData(report({ engines: [TRIVY_STALE, { ...GRYPE_OK, state: "stale", age_seconds: 9 * DAY }] }));
    render(<VulnDbStaleNotice />);
    expect(screen.getByTestId("vuln-db-stale-banner")).toHaveTextContent(
      "Trivy (built 30 days ago), Grype (built 9 days ago) are older",
    );
  });

  it("shows nothing while every database is within the limit or the check is off", () => {
    withData(report({ any_stale: false, engines: [GRYPE_OK] }));
    const { container } = render(<VulnDbStaleNotice />);
    expect(container).toBeEmptyDOMElement();
    cleanup();
    withData(null);
    const second = render(<VulnDbStaleNotice />);
    expect(second.container).toBeEmptyDOMElement();
  });
});

describe("asVulnDbReport", () => {
  it("accepts a report and rejects anything else", () => {
    const r = report();
    expect(asVulnDbReport(r)).toBe(r);
    expect(asVulnDbReport(null)).toBeNull();
    expect(asVulnDbReport("x")).toBeNull();
    expect(asVulnDbReport({ engines: "x" })).toBeNull();
  });
});
