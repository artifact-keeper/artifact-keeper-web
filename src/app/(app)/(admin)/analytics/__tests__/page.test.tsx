// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import React from "react";

const mockUseAuth = vi.hoisted(() => vi.fn());
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => mockUseAuth(),
}));

const mockUseQuery = vi.hoisted(() => vi.fn());
const mockInvalidate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: any) => mockUseQuery(opts),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/lib/api/analytics", () => ({ analyticsApi: {} }));
vi.mock("@/lib/api/admin", () => ({ adminApi: {} }));

vi.mock("@/lib/utils", async (importOriginal) => ({
  localStorageBytes: (await importOriginal<typeof import("@/lib/utils")>())
    .localStorageBytes,
  formatBytes: (bytes: number) => `${bytes} B`,
  formatDate: (d: string) => d,
  cn: (...args: any[]) => args.filter(Boolean).join(" "),
}));

// Radix only mounts tooltip content on hover; render it inline so the
// local/remote breakdown is assertable.
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: any) => <span>{children}</span>,
  TooltipTrigger: ({ children }: any) => <>{children}</>,
  TooltipContent: ({ children }: any) => <span>{children}</span>,
  TooltipProvider: ({ children }: any) => <>{children}</>,
}));

// Render every tab's content so the breakdown and trend tables are both in the
// document; fixture numbers below are chosen not to collide.
vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: any) => <div>{children}</div>,
  TabsList: ({ children }: any) => <div>{children}</div>,
  TabsTrigger: ({ children }: any) => <button>{children}</button>,
  TabsContent: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("lucide-react", () => {
  const icon = () => null;
  return {
    BarChart3: icon,
    TrendingUp: icon,
    HardDrive: icon,
    Package: icon,
    Download: icon,
    Clock: icon,
    RefreshCw: icon,
    Camera: icon,
    Columns3: icon,
  };
});

const GROWTH = {
  period_start: "2026-04-01",
  period_end: "2026-05-01",
  storage_bytes_start: 1,
  storage_bytes_end: 2,
  storage_growth_bytes: 1,
  storage_growth_percent: 100,
  artifacts_start: 1,
  artifacts_end: 2,
  artifacts_added: 1,
  downloads_in_period: 5,
};

const STATS = {
  total_repositories: 9,
  total_artifacts: 200,
  total_storage_bytes: 1_000_000,
  total_users: 4,
  proxy_artifact_count: 50,
  proxy_storage_bytes: 500_000,
};

const BREAKDOWN = [
  {
    repository_id: "repo-a",
    repository_key: "maven-proxy",
    repository_name: "Maven Proxy",
    format: "maven",
    artifact_count: 25,
    storage_bytes: 100,
    download_count: 10,
    proxy_artifact_count: 5,
    proxy_storage_bytes: 20,
    proxy_download_count: 3,
    last_upload_at: null,
  },
];

const TREND = [
  {
    snapshot_date: "2026-05-01",
    total_repositories: 9,
    total_artifacts: 700,
    total_storage_bytes: 9_000,
    total_downloads: 400,
    total_users: 4,
    proxy_artifact_count: 60,
    proxy_storage_bytes: 800,
    proxy_download_count: 70,
  },
];

const DOWNLOADS = [
  { date: "2026-05-01", download_count: 1_000, proxy_download_count: 210 },
];

function queryData(key: string) {
  if (key === "analytics-growth") return GROWTH;
  if (key === "analytics-breakdown") return BREAKDOWN;
  if (key === "analytics-trend") return TREND;
  if (key === "analytics-downloads") return DOWNLOADS;
  if (key === "admin-stats") return STATS;
  return [];
}

async function renderPage() {
  const { default: AnalyticsPage } = await import("../page");
  render(<AnalyticsPage />);
}

describe("AnalyticsPage local/remote accounting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({ user: { is_admin: true } });
    mockUseQuery.mockImplementation(({ queryKey }: any) => ({
      data: queryData(queryKey[0]),
      isLoading: false,
    }));
  });

  afterEach(cleanup);

  it("names the start of the growth period (artifact-keeper#7703)", async () => {
    await renderPage();
    const card = screen.getByText("Growth").closest("[data-slot=card]")!;
    expect(card.textContent).toContain("Since 2026-04-01");
  });

  it("reloads every query of the page with Refresh (#1436)", async () => {
    await renderPage();
    const used = new Set(mockUseQuery.mock.calls.map(([opts]) => opts.queryKey[0]));
    fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
    expect(new Set(mockInvalidate.mock.calls.map(([arg]) => arg.queryKey[0]))).toEqual(used);
  });

  it("counts proxy storage once in the stat card and its breakdown", async () => {
    await renderPage();

    expect(screen.getByText("250")).toBeDefined();
    const card = screen.getByText("Total Storage").closest("[data-slot=card]")!;
    expect(within(card as HTMLElement).getByText("1000000 B")).toBeDefined();
    expect(screen.queryByText("1500000 B")).toBeNull();
    expect(screen.getByText("200")).toBeDefined();
    expect(screen.getByText("50")).toBeDefined();
    expect(screen.getAllByText("500000 B")).toHaveLength(2);
  });

  it("falls back to snapshot storage when live stats are unavailable", async () => {
    mockUseQuery.mockImplementation(({ queryKey }: any) => ({
      data: queryKey[0] === "admin-stats" ? undefined : queryData(queryKey[0]),
      isLoading: false,
    }));
    await renderPage();
    expect(screen.getByText("2 B")).toBeDefined();
  });

  it("keeps a live zero total instead of falling back to snapshot storage", async () => {
    mockUseQuery.mockImplementation(({ queryKey }: any) => ({
      data: queryKey[0] === "admin-stats"
        ? { ...STATS, total_storage_bytes: 0, proxy_storage_bytes: 0 }
        : queryData(queryKey[0]),
      isLoading: false,
    }));
    await renderPage();
    const card = screen.getByText("Total Storage").closest("[data-slot=card]")!;
    expect(within(card as HTMLElement).getByText("0 B")).toBeDefined();
  });

  it("clamps the Local share at 0 when proxy bytes exceed the total (#1214)", async () => {
    // An old snapshot can carry a hosted-only total next to backfilled proxy
    // bytes; the live stats can disagree the same way.
    mockUseQuery.mockImplementation(({ queryKey }: any) => ({
      data:
        queryKey[0] === "admin-stats"
          ? { ...STATS, total_storage_bytes: 300, proxy_storage_bytes: 500 }
          : queryKey[0] === "analytics-trend"
            ? [{ ...TREND[0], total_storage_bytes: 500, proxy_storage_bytes: 800 }]
            : queryData(queryKey[0]),
      isLoading: false,
    }));
    await renderPage();

    // The stat card's and the trend row's Local halves both read 0 B.
    expect(screen.getAllByText("0 B").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/^-\d+ B$/)).toBeNull();

    fireEvent.click(
      screen.getAllByRole("button", { name: /Split local\/remote/ })[0],
    );
    expect(screen.getAllByText("0 B").length).toBeGreaterThan(0);
    expect(screen.queryByText(/^-\d+ B$/)).toBeNull();
  });

  it("sums artifacts, storage and downloads per repository", async () => {
    await renderPage();

    // 25 + 5 artifacts, 100 + 20 bytes, 10 + 3 downloads.
    expect(screen.getByText("30")).toBeDefined();
    expect(screen.getByText("120 B")).toBeDefined();
    expect(screen.getByText("13")).toBeDefined();
    // Hover halves.
    expect(screen.getByText("25")).toBeDefined();
    expect(screen.getByText("5")).toBeDefined();
    expect(screen.getByText("100 B")).toBeDefined();
    expect(screen.getByText("20 B")).toBeDefined();
  });

  it("counts snapshot proxy storage once while adding disjoint artifact and download counts", async () => {
    await renderPage();

    // Snapshot storage already includes its 800 proxy bytes; counts are disjoint.
    expect(screen.getByText("760")).toBeDefined();
    expect(screen.getByText("9000 B")).toBeDefined();
    expect(screen.getByText("8200 B")).toBeDefined();
    expect(screen.queryByText("9800 B")).toBeNull();
    expect(screen.getByText("470")).toBeDefined();
    // Download trend: 1000 + 210.
    expect(screen.getByText("1,210")).toBeDefined();
  });

  it("splits every metric into local and remote columns when toggled", async () => {
    await renderPage();

    fireEvent.click(
      screen.getAllByRole("button", { name: /Split local\/remote/ })[0],
    );

    // Breakdown + storage trend both carry all three metrics; download trends
    // carries downloads only.
    expect(screen.getAllByRole("columnheader", { name: "Artifacts (Local)" }))
      .toHaveLength(2);
    expect(screen.getAllByRole("columnheader", { name: "Storage (Remote)" }))
      .toHaveLength(2);
    expect(screen.getAllByRole("columnheader", { name: "Downloads (Remote)" }))
      .toHaveLength(3);
    // Combined totals are gone; the halves are the cells now.
    expect(screen.queryByText("30")).toBeNull();
    expect(screen.queryByText("13")).toBeNull();
    expect(screen.queryByText("760")).toBeNull();
    expect(screen.getByText("70")).toBeDefined();
    expect(screen.getByText("800 B")).toBeDefined();
    expect(screen.getByText("8200 B")).toBeDefined();
    expect(screen.queryByText("9000 B")).toBeNull();
  });

  it("hides analytics from non-admins", async () => {
    mockUseAuth.mockReturnValue({ user: { is_admin: false } });
    await renderPage();

    expect(screen.getByText("Access Denied")).toBeDefined();
  });

  it("names the 30 days that the server returns by default (#1437)", async () => {
    await renderPage();
    expect(screen.getByText(/Daily snapshots of total storage usage in the last 30 days\./)).toBeTruthy();
    expect(screen.getByText("Daily download counts in the last 30 days.")).toBeTruthy();
    expect(screen.queryByText(/selected period/)).toBeNull();
  });

  describe("stale artifacts", () => {
    function withStale(count: number) {
      const stale = Array.from({ length: count }, (_, i) => ({
        artifact_id: `a${i}`,
        repository_key: "libs",
        name: `old-${i}.jar`,
        path: `old-${i}.jar`,
        size_bytes: 1,
        created_at: "2025-01-01",
        last_downloaded_at: null,
        days_since_download: 400,
        download_count: 0,
      }));
      mockUseQuery.mockImplementation(({ queryKey }: any) => ({
        data: queryKey[0] === "analytics-stale" ? stale : queryData(queryKey[0]),
        isLoading: false,
      }));
    }

    it("does not claim that every artifact was downloaded when the list is empty (#1435)", async () => {
      withStale(0);
      await renderPage();
      expect(screen.getByText(/No artifact has gone 90 days without a download\./)).toBeTruthy();
      expect(screen.queryByText(/have been downloaded/)).toBeNull();
    });

    it("does not present the row limit as the number of stale artifacts (#1362)", async () => {
      withStale(50);
      await renderPage();
      expect(screen.getByText("50+")).toBeTruthy();
      expect(screen.getByText(/The list shows the 50 largest\./)).toBeTruthy();
    });

    it("shows the exact number below the limit (#1362)", async () => {
      withStale(49);
      await renderPage();
      expect(screen.getByText("49")).toBeTruthy();
      expect(screen.queryByText(/50 largest/)).toBeNull();
    });
  });
});
