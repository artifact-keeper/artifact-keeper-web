// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Artifact } from "@/types";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  getComponentsPage: vi.fn(),
  getCveHistory: vi.fn(),
  generate: vi.fn(),
}));
vi.mock("@/lib/api/sbom", () => ({ sbomApi: api }));
vi.mock("@/lib/error-utils", () => ({ mutationErrorToast: () => () => {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SbomTabContent } from "../sbom-tab-content";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

const TOTAL = 55;

function sbom(id: string, format: string) {
  return {
    id,
    artifact_id: "a1",
    repository_id: "r1",
    format,
    format_version: "1.5",
    spec_version: "1.5",
    component_count: TOTAL,
    dependency_count: 0,
    license_count: 0,
    licenses: [],
    content_hash: "h",
    generator: "syft",
    generator_version: "1",
    generated_at: "2026-05-01T00:00:00Z",
    created_at: "2026-05-01T00:00:00Z",
  };
}

function pageOf(prefix: string, page: number, perPage: number) {
  const start = (page - 1) * perPage;
  const count = Math.max(0, Math.min(perPage, TOTAL - start));
  return {
    items: Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-${start + i + 1}`,
      sbom_id: prefix,
      name: `${prefix}-lib-${String(start + i + 1).padStart(2, "0")}`,
      version: "1.0.0",
      purl: null,
      cpe: null,
      component_type: null,
      licenses: [],
      sha256: null,
      sha1: null,
      md5: null,
      supplier: null,
      author: null,
    })),
    pagination: {
      page,
      per_page: perPage,
      total: TOTAL,
      total_pages: Math.ceil(TOTAL / perPage),
    },
  };
}

const ARTIFACT: Artifact = {
  id: "a1",
  repository_key: "maven-local",
  path: "lib/app.jar",
  name: "app.jar",
  size_bytes: 1,
  checksum_sha256: "x",
  content_type: "application/java-archive",
  download_count: 0,
  created_at: "2026-06-01T10:00:00Z",
  analyzable: true,
};

function renderTab() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SbomTabContent artifact={ARTIFACT} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([sbom("cdx", "cyclonedx"), sbom("spdx", "spdx")]);
  api.get.mockResolvedValue({ ...sbom("cdx", "cyclonedx"), content: {} });
  api.getCveHistory.mockResolvedValue([]);
  api.getComponentsPage.mockImplementation(
    async (id: string, { page, perPage }: { page: number; perPage: number }) =>
      pageOf(id, page, perPage),
  );
});
afterEach(() => cleanup());

describe("SbomTabContent — server-side component paging", () => {
  it("renders one page, requests page 2 on Next, and resets on format switch", async () => {
    renderTab();

    expect(await screen.findByText("cdx-lib-01")).toBeInTheDocument();
    expect(screen.getByText("cdx-lib-10")).toBeInTheDocument();
    expect(screen.queryByText("cdx-lib-11")).toBeNull();
    expect(screen.getByText("1-10 of 55")).toBeInTheDocument();
    expect(screen.getByText("Components (55)")).toBeInTheDocument();
    expect(api.getComponentsPage).toHaveBeenCalledWith("cdx", {
      page: 1,
      perPage: 10,
    });
    // header row + 10 body rows
    expect(screen.getAllByRole("row")).toHaveLength(11);

    await userEvent.click(screen.getByRole("button", { name: /next page/i }));

    expect(await screen.findByText("cdx-lib-11")).toBeInTheDocument();
    expect(screen.queryByText("cdx-lib-01")).toBeNull();
    expect(screen.getByText("11-20 of 55")).toBeInTheDocument();
    expect(api.getComponentsPage).toHaveBeenCalledWith("cdx", {
      page: 2,
      perPage: 10,
    });

    await userEvent.click(screen.getAllByRole("combobox")[0]);
    await userEvent.click(screen.getByRole("option", { name: "SPDX" }));

    expect(await screen.findByText("spdx-lib-01")).toBeInTheDocument();
    expect(screen.getByText("1-10 of 55")).toBeInTheDocument();
    expect(api.getComponentsPage).toHaveBeenLastCalledWith("spdx", {
      page: 1,
      perPage: 10,
    });
  });

  it("requests page 1 with the new size when the page size changes", async () => {
    renderTab();
    await screen.findByText("cdx-lib-01");
    await userEvent.click(screen.getByRole("button", { name: /next page/i }));
    await screen.findByText("cdx-lib-11");

    await userEvent.click(screen.getAllByRole("combobox")[1]);
    await userEvent.click(screen.getByRole("option", { name: "20" }));

    await waitFor(() =>
      expect(api.getComponentsPage).toHaveBeenLastCalledWith("cdx", {
        page: 1,
        perPage: 20,
      }),
    );
    expect(await screen.findByText("1-20 of 55")).toBeInTheDocument();
  });
});
