// @vitest-environment jsdom
// A hosted SBOM says when its inventory is missing, incomplete or outdated (#1395).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Artifact } from "@/types";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  getComponentsPage: vi.fn(),
  getCveHistory: vi.fn(),
}));
vi.mock("@/lib/api/sbom", () => ({ sbomApi: api }));
const security = vi.hoisted(() => ({ listArtifactScans: vi.fn() }));
vi.mock("@/lib/api/security", () => ({ securityApi: security }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SbomTabContent } from "../sbom-tab-content";

function marked(value: string) {
  return {
    bomFormat: "CycloneDX",
    metadata: { properties: [{ name: "artifact-keeper:scan-completeness", value }] },
    components: [],
  };
}

function givenSbom(componentCount: number, content: unknown) {
  const sbom = {
    id: "b1",
    artifact_id: "a1",
    format: "cyclonedx",
    format_version: "1.5",
    component_count: componentCount,
    dependency_count: componentCount,
    license_count: 0,
    licenses: [],
    generated_at: "2026-05-01T12:00:00Z",
  };
  api.list.mockResolvedValue([sbom]);
  api.get.mockResolvedValue({ ...sbom, content });
}

function givenScan(status: string, completedAt: string) {
  security.listArtifactScans.mockResolvedValue({
    items: [{ id: "s1", scan_type: "grype", status, completed_at: completedAt }],
    total: 1,
  });
}

async function renderTab() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SbomTabContent artifact={{ id: "a1", name: "crate" } as Artifact} />
    </QueryClientProvider>,
  );
  await screen.findByText("View Raw JSON");
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getCveHistory.mockResolvedValue([]);
  api.getComponentsPage.mockResolvedValue({
    items: [],
    pagination: { page: 1, per_page: 10, total: 0, total_pages: 1 },
  });
  security.listArtifactScans.mockResolvedValue({ items: [], total: 0 });
});
afterEach(() => cleanup());

describe("SbomTabContent completeness (#1395)", () => {
  it("does not present the counts of an unscanned artifact as zero", async () => {
    givenSbom(0, marked("none"));
    await renderTab();
    expect(screen.getByTestId("sbom-incomplete")).toHaveTextContent(/unknown, not zero/i);
    expect(screen.getAllByText("Unknown")).toHaveLength(3);
    expect(screen.queryByText("0")).toBeNull();
  });

  it.each([
    ["partial", /missing components/i],
    ["declared", /only the dependencies the package declares/i],
  ])("says that a %s inventory is incomplete", async (value, text) => {
    givenSbom(3, marked(value));
    await renderTab();
    expect(screen.getByTestId("sbom-incomplete")).toHaveTextContent(text);
  });

  it("keeps the zeros of an SBOM that is not marked", async () => {
    givenSbom(0, { bomFormat: "CycloneDX", components: [] });
    await renderTab();
    expect(screen.queryByTestId("sbom-incomplete")).toBeNull();
    expect(screen.getAllByText("0")).toHaveLength(3);
  });

  it("says when a scan finished after the SBOM was generated", async () => {
    givenSbom(0, marked("none"));
    givenScan("completed", "2026-05-01T12:05:00Z");
    await renderTab();
    expect(await screen.findByTestId("sbom-outdated")).toBeInTheDocument();
  });

  it.each([
    ["completed", "2026-05-01T11:55:00Z"],
    ["failed", "2026-05-01T12:05:00Z"],
  ])("does not call it outdated for a %s scan at %s", async (status, completedAt) => {
    givenSbom(3, {});
    givenScan(status, completedAt);
    await renderTab();
    await waitFor(() => expect(security.listArtifactScans).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("sbom-outdated")).toBeNull();
  });
});
