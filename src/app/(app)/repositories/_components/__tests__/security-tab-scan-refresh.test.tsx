// @vitest-environment jsdom
// A scan started from the dialog reaches the open Security tab (#1373).
import React, { act } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Artifact } from "@/types";
import { artifactScansKey } from "@/lib/query-keys";

vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: true } }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const sbom = vi.hoisted(() => ({ getCveHistory: vi.fn(), updateCveStatus: vi.fn() }));
vi.mock("@/lib/api/sbom", () => ({ sbomApi: sbom }));
const security = vi.hoisted(() => ({ listArtifactScans: vi.fn() }));
vi.mock("@/lib/api/security", () => ({ securityApi: security }));
vi.mock("@/lib/api/dependency-track", () => ({
  dtApi: { getStatus: vi.fn().mockResolvedValue(null), listProjects: vi.fn() },
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

import { SecurityTabContent } from "../security-tab-content";

const ARTIFACT = {
  id: "a1",
  repository_key: "libs",
  name: "minimist",
  path: "minimist-0.0.8.tgz",
  version: "0.0.8",
  created_at: "2026-11-01T00:00:00Z",
} as unknown as Artifact;

function scans(...statuses: string[]) {
  const items = statuses.map((status, i) => ({
    id: `s${i}`,
    artifact_id: "a1",
    repository_id: "r1",
    scan_type: ["grype", "dependency"][i],
    status,
    findings_count: 0,
    critical_count: 0,
    high_count: 0,
    created_at: "2026-11-01T00:00:00Z",
  }));
  return { items, total: items.length };
}

const CVE = {
  id: "c1",
  artifact_id: "a1",
  cve_id: "CVE-2021-44906",
  severity: "critical",
  status: "open",
  first_detected_at: "2026-11-01T00:00:00Z",
};

let client: QueryClient;
let visibility: DocumentVisibilityState;

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const open = async () => {
  const view = render(
    <QueryClientProvider client={client}>
      <SecurityTabContent artifact={ARTIFACT} />
    </QueryClientProvider>,
  );
  await wait(10);
  return view;
};
/** What the Scan button does once the server has accepted the request. */
const startScan = async () => {
  security.listArtifactScans.mockResolvedValue(scans("running", "running"));
  client.invalidateQueries({ queryKey: artifactScansKey("a1") });
  await wait(10);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 120_000 } },
  });
  security.listArtifactScans.mockResolvedValue(scans());
  sbom.getCveHistory.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("SecurityTabContent after a scan was started (#1373)", () => {
  it("shows the findings once the scan has finished, then stops asking", async () => {
    await open();
    expect(screen.getByTestId("vulns-not-assessed")).toBeInTheDocument();
    await startScan();
    expect(screen.getByTestId("vulns-scan-running")).toBeInTheDocument();

    security.listArtifactScans.mockResolvedValue(scans("completed", "completed"));
    sbom.getCveHistory.mockResolvedValue([CVE]);
    await wait(5_100);
    expect(screen.getByText("CVE-2021-44906")).toBeInTheDocument();

    const asked = security.listArtifactScans.mock.calls.length;
    await wait(60_000);
    expect(security.listArtifactScans).toHaveBeenCalledTimes(asked);
  });

  it("does not ask at all while no scan is unfinished", async () => {
    security.listArtifactScans.mockResolvedValue(scans("completed", "not_applicable"));
    await open();
    await wait(60_000);
    expect(security.listArtifactScans).toHaveBeenCalledTimes(1);
  });

  it("pauses while the browser tab is hidden", async () => {
    await open();
    await startScan();
    visibility = "hidden";
    const asked = security.listArtifactScans.mock.calls.length;
    await wait(60_000);
    expect(security.listArtifactScans).toHaveBeenCalledTimes(asked);
    visibility = "visible";
    await wait(5_100);
    expect(security.listArtifactScans).toHaveBeenCalledTimes(asked + 1);
  });

  it("gives up after ten minutes on a scan that never finishes", async () => {
    await open();
    await startScan();
    await wait(11 * 60_000);
    const asked = security.listArtifactScans.mock.calls.length;
    await wait(10 * 60_000);
    expect(security.listArtifactScans).toHaveBeenCalledTimes(asked);
  });

  it("does not take a CVE list from before the scan for a clean result", async () => {
    const view = await open();
    view.unmount();
    // The scan runs and finishes while another tab of the dialog is open.
    security.listArtifactScans.mockResolvedValue(scans("completed", "completed"));
    client.invalidateQueries({ queryKey: artifactScansKey("a1") });
    let answer = (_: unknown[]) => {};
    sbom.getCveHistory.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    expect(screen.queryByTestId("vulns-none-found")).toBeNull();
    answer([CVE]);
    await wait(10);
    expect(screen.getByText("CVE-2021-44906")).toBeInTheDocument();
  });

  it("does not show a clean result when the CVE list cannot be loaded", async () => {
    security.listArtifactScans.mockResolvedValue(scans("completed", "completed"));
    sbom.getCveHistory.mockRejectedValue(new Error("boom"));
    await open();
    expect(screen.getByTestId("vulns-not-loaded")).toBeInTheDocument();
    expect(screen.queryByTestId("vulns-none-found")).toBeNull();
  });
});
