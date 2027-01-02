// @vitest-environment jsdom
// A project whose metrics are not known must not read as clean (#1416).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const dt = vi.hoisted(() => ({
  getStatus: vi.fn(),
  listProjects: vi.fn(),
  getProjectMetrics: vi.fn(),
}));
vi.mock("@/lib/api/dependency-track", () => ({ dtApi: dt }));

import DtProjectsPage from "./page";

const project = (n: number) => ({
  uuid: `p${n}`,
  name: `project-${n}`,
  version: "1.0",
  description: null,
  lastBomImport: null,
});
const METRICS = { critical: 7, high: 0, medium: 0, low: 0, inheritedRiskScore: 70 };

function renderPage() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DtProjectsPage />
    </QueryClientProvider>,
  );
}

/** The severity and risk cells of a project's row. */
async function metricCells(name: string) {
  const row = (await screen.findByText(name)).closest("tr")!;
  return within(row).getAllByRole("cell").slice(3).map((c) => c.textContent);
}

beforeEach(() => {
  vi.clearAllMocks();
  dt.getStatus.mockResolvedValue({ enabled: true, healthy: true, url: null });
  dt.getProjectMetrics.mockResolvedValue(METRICS);
});
afterEach(() => cleanup());

describe("DtProjectsPage metrics (#1416)", () => {
  it("loads the metrics of every page it shows, and only of that page", async () => {
    dt.listProjects.mockResolvedValue(Array.from({ length: 45 }, (_, i) => project(i + 1)));
    renderPage();
    await screen.findByText("1-20 of 45");
    expect(dt.getProjectMetrics).toHaveBeenCalledTimes(20);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(async () =>
      expect(await metricCells("project-45")).toEqual(["7", "0", "0", "0", "70"]),
    );
    expect(dt.getProjectMetrics).toHaveBeenCalledWith("p45");
  });

  it("shows no zeros when the metrics of a project could not be loaded", async () => {
    dt.listProjects.mockResolvedValue([project(1)]);
    dt.getProjectMetrics.mockRejectedValue(new Error("boom"));
    renderPage();
    await waitFor(async () =>
      expect(await metricCells("project-1")).toEqual(["-", "-", "-", "-", "-"]),
    );
  });

  it("searches all projects and returns to the first page", async () => {
    dt.listProjects.mockResolvedValue(Array.from({ length: 45 }, (_, i) => project(i + 1)));
    renderPage();
    await screen.findByText("1-20 of 45");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    fireEvent.change(screen.getByPlaceholderText("Search projects..."), {
      target: { value: "project-45" },
    });
    expect(await screen.findByText("project-45")).toBeInTheDocument();
    expect(screen.getByText("1-1 of 1")).toBeInTheDocument();
  });
});

describe("DtProjectsPage without Dependency-Track (#1460)", () => {
  it.each([
    [false, /integration is not configured/i, /is unavailable/i],
    [true, /is unavailable/i, /integration is not configured/i],
  ])("with enabled=%s gives the right reason", async (enabled, shown, hidden) => {
    dt.getStatus.mockResolvedValue({ enabled, healthy: false, url: null });
    renderPage();
    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(hidden)).toBeNull();
  });
});
