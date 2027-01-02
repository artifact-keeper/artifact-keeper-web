// @vitest-environment jsdom
// The by-CVE path of the Security tab (backend artifact-keeper#5224): Reopen
// revokes decisions, and the answer can say that some stay in force.
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Artifact } from "@/types";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

afterEach(() => cleanup());

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const auth = vi.hoisted(() => ({ user: { is_admin: true } }));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => auth }));

const sbom = vi.hoisted(() => ({ getCveHistory: vi.fn(), updateCveStatus: vi.fn() }));
vi.mock("@/lib/api/sbom", () => ({ sbomApi: sbom }));

vi.mock("@/lib/api/security", () => ({
  securityApi: {
    listArtifactScans: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  },
}));

vi.mock("@/lib/api/dependency-track", () => ({
  dtApi: {
    getStatus: vi.fn().mockResolvedValue({ enabled: false, healthy: false }),
    listProjects: vi.fn(),
    getProjectMetrics: vi.fn(),
    getProjectFindings: vi.fn(),
    updateAnalysis: vi.fn(),
  },
}));

vi.mock("../artifact-scans-section", () => ({ ArtifactScansSection: () => null }));
vi.mock("../proxy-scan-panel", () => ({ ProxyScanPanel: () => null }));

// Flat menu: the items are what is under test, not Radix's portal.
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({
    children,
    onClick,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
  }) => <button onClick={onClick}>{children}</button>,
}));

import { SecurityTabContent } from "../security-tab-content";
import { dtApi } from "@/lib/api/dependency-track";

const ARTIFACT = {
  id: "a1",
  repository_key: "libs",
  name: "lib.jar",
  path: "lib.jar",
  version: "1.0",
  size_bytes: 1,
  checksum_sha256: "a".repeat(64),
  content_type: "application/java-archive",
  download_count: 0,
  created_at: "2026-11-01T00:00:00Z",
} as unknown as Artifact;

function cve(over: Record<string, unknown> = {}) {
  return {
    id: "synth-1",
    artifact_id: "a1",
    sbom_id: null,
    component_id: null,
    scan_result_id: null,
    cve_id: "CVE-2024-1",
    affected_component: "openssl",
    affected_version: "1.1",
    fixed_version: null,
    severity: "high",
    cvss_score: null,
    cve_published_at: null,
    first_detected_at: "2026-11-01T00:00:00Z",
    last_detected_at: "2026-11-01T00:00:00Z",
    status: "acknowledged",
    acknowledged_by: null,
    acknowledged_at: null,
    acknowledged_reason: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...over,
  };
}

function renderTab(
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
  return render(
    <QueryClientProvider client={client}>
      <SecurityTabContent artifact={ARTIFACT} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sbom.getCveHistory.mockResolvedValue([cve()]);
});

describe("SecurityTabContent reopen", () => {
  it("is a success when nothing stays in force", async () => {
    sbom.updateCveStatus.mockResolvedValue(
      cve({ status: "open", acknowledgements_left_effective: 0 }),
    );
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: /reopen/i }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("warns, and does not report success, when copies stay in force", async () => {
    sbom.updateCveStatus.mockResolvedValue(
      cve({ status: "open", acknowledgements_left_effective: 1 }),
    );
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: /reopen/i }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.warning.mock.calls[0][0]).toMatch(/remains accepted elsewhere/i);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("warns when the answer still reads as acknowledged", async () => {
    sbom.updateCveStatus.mockResolvedValue(
      cve({ status: "acknowledged", acknowledgements_left_effective: 0 }),
    );
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: /reopen/i }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("keeps the plain message for an acknowledge", async () => {
    sbom.getCveHistory.mockResolvedValue([cve({ status: "open" })]);
    sbom.updateCveStatus.mockResolvedValue(cve({ status: "acknowledged" }));
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: /^acknowledge$/i }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("CVE status updated"));
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

describe("SecurityTabContent CVE menu", () => {
  it("does not offer Mark Fixed, which the server refuses for scan findings (#1372)", async () => {
    sbom.getCveHistory.mockResolvedValue([cve({ status: "open" })]);
    renderTab();
    expect(await screen.findByRole("button", { name: /^acknowledge$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /mark fixed/i })).toBeNull();
  });
});

describe("SecurityTabContent paging (#1457)", () => {
  const next = () => fireEvent.click(screen.getByRole("button", { name: "Next page" }));

  it("shows ten CVEs per page and the rest on the following pages", async () => {
    sbom.getCveHistory.mockResolvedValue(
      Array.from({ length: 12 }, (_, i) =>
        cve({ id: `c${i}`, cve_id: `CVE-2024-${1000 + i}` }),
      ),
    );
    renderTab();
    expect(await screen.findByText("1-10 of 12")).toBeInTheDocument();
    expect(screen.getAllByText(/^CVE-2024-/)).toHaveLength(10);
    next();
    expect(screen.getByText("11-12 of 12")).toBeInTheDocument();
    expect(screen.getAllByText(/^CVE-2024-/).map((e) => e.textContent)).toEqual([
      "CVE-2024-1010",
      "CVE-2024-1011",
    ]);
  });

  it("pages the Dependency-Track findings the same way", async () => {
    sbom.getCveHistory.mockResolvedValue([]);
    vi.mocked(dtApi.getStatus).mockResolvedValueOnce({ enabled: true, healthy: true, url: null });
    vi.mocked(dtApi.listProjects).mockResolvedValue([
      { uuid: "p1", name: "lib.jar", version: "1.0" },
    ] as never);
    vi.mocked(dtApi.getProjectMetrics).mockResolvedValue(null as never);
    vi.mocked(dtApi.getProjectFindings).mockResolvedValue(
      Array.from({ length: 11 }, (_, i) => ({
        component: { uuid: `c${i}`, name: "openssl" },
        vulnerability: { uuid: `v${i}`, vulnId: `CVE-2023-${1000 + i}`, source: "NVD", severity: "HIGH" },
      })) as never,
    );
    renderTab();
    expect(await screen.findByText("1-10 of 11")).toBeInTheDocument();
    expect(screen.getAllByText(/^CVE-2023-/)).toHaveLength(10);
    next();
    expect(screen.getAllByText(/^CVE-2023-/).map((e) => e.textContent)).toEqual(["CVE-2023-1010"]);
  });
});

describe("SecurityTabContent without admin rights (#1465)", () => {
  afterEach(() => {
    auth.user.is_admin = true;
  });

  it("lists the CVEs but offers no status change", async () => {
    auth.user.is_admin = false;
    sbom.getCveHistory.mockResolvedValue([cve({ status: "open" })]);
    renderTab();
    expect(await screen.findByText("CVE-2024-1")).toBeInTheDocument();
    for (const name of [/acknowledge/i, /false positive/i, /reopen/i]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });
});

describe("SecurityTabContent and false positives (#1458)", () => {
  it("saves one as an acknowledgement with its reason", async () => {
    sbom.getCveHistory.mockResolvedValue([cve({ status: "open" })]);
    sbom.updateCveStatus.mockResolvedValue(cve({ status: "acknowledged" }));
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "Acknowledge as false positive" }));
    await waitFor(() => expect(sbom.updateCveStatus).toHaveBeenCalled());
    expect(sbom.updateCveStatus.mock.calls[0][1]).toEqual({
      status: "acknowledged",
      reason: "Marked as false positive",
    });
  });

  it("shows the reason of an acknowledgement", async () => {
    sbom.getCveHistory.mockResolvedValue([
      cve({ status: "acknowledged", acknowledged_reason: "Marked as false positive" }),
    ]);
    renderTab();
    expect(await screen.findByText("Marked as false positive")).toBeInTheDocument();
  });
});

describe("SecurityTabContent and the security dashboard (#1459)", () => {
  it("has the dashboard count again after a status change", async () => {
    sbom.getCveHistory.mockResolvedValue([cve({ status: "open" })]);
    sbom.updateCveStatus.mockResolvedValue(cve({ status: "acknowledged" }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["security", "dashboard"], {});
    renderTab(client);
    fireEvent.click(await screen.findByRole("button", { name: /^acknowledge$/i }));
    await waitFor(() =>
      expect(client.getQueryState(["security", "dashboard"])?.isInvalidated).toBe(true),
    );
  });
});

describe("SecurityTabContent without Dependency-Track (#1460)", () => {
  it.each([
    [false, "Not configured", /integration is not configured/i, /reconnect automatically/i],
    [true, "Unhealthy", /reconnect automatically/i, /integration is not configured/i],
  ])("with enabled=%s gives the right reason", async (enabled, badge, shown, hidden) => {
    vi.mocked(dtApi.getStatus).mockResolvedValueOnce({ enabled, healthy: false, url: null });
    renderTab();
    expect(await screen.findByText(badge)).toBeInTheDocument();
    expect(screen.getByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(hidden)).toBeNull();
  });
});
