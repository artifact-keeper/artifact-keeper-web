// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Mocks (hoisted before imports)
// ---------------------------------------------------------------------------

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mockUseAuth = vi.fn();
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => mockUseAuth(),
}));

const mockCanListFindings = vi.fn();
vi.mock("@/hooks/use-can-list-findings", () => ({
  useCanListFindings: () => mockCanListFindings(),
}));

const mockUseQuery = vi.fn();
const mockInvalidateQueries = vi.fn();
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: any) => mockUseQuery(opts),
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));

vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: vi.fn(), getStats: vi.fn() },
}));
const mockRepositoriesList = vi.fn();
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: { list: (...a: unknown[]) => mockRepositoriesList(...a) },
}));
vi.mock("@/lib/api/sbom", () => ({
  sbomApi: { getCveTrends: vi.fn() },
}));
const mockPendingSummary = vi.fn();
vi.mock("@/lib/api/mcp", () => ({
  mcpApi: { pendingSummary: (...a: unknown[]) => mockPendingSummary(...a) },
}));

vi.mock("@/lib/utils", async (importOriginal) => ({
  localStorageBytes: (await importOriginal<typeof import("@/lib/utils")>())
    .localStorageBytes,
  formatBytes: (bytes: number) => `${bytes} B`,
  cn: (...args: any[]) => args.filter(Boolean).join(" "),
}));

vi.mock("lucide-react", () => {
  const stub = (name: string) => {
    const Icon = (props: any) => <span data-testid={`icon-${name}`} {...props} />;
    Icon.displayName = name;
    return Icon;
  };
  return {
    Database: stub("Database"),
    FileBox: stub("FileBox"),
    Users: stub("Users"),
    HardDrive: stub("HardDrive"),
    CheckCircle2: stub("CheckCircle2"),
    XCircle: stub("XCircle"),
    AlertTriangle: stub("AlertTriangle"),
    RefreshCw: stub("RefreshCw"),
    AlertCircle: stub("AlertCircle"),
    RotateCcw: stub("RotateCcw"),
    Package: stub("Package"),
    ArrowRight: stub("ArrowRight"),
    Shield: stub("Shield"),
    ShieldAlert: stub("ShieldAlert"),
    ShieldX: stub("ShieldX"),
    ShieldCheck: stub("ShieldCheck"),
    Plug: stub("Plug"),
  };
});

vi.mock("@/components/common/page-header", () => ({
  PageHeader: ({ title, description, actions }: any) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      <p>{description}</p>
      {actions && <div data-testid="header-actions">{actions}</div>}
    </div>
  ),
}));
vi.mock("@/components/common/stat-card", () => ({
  StatCard: ({ label, value, href, tooltip }: any) => (
    <div data-testid={`stat-${label}`} data-href={href}>
      <span>{label}: {value}</span>
      {tooltip}
    </div>
  ),
}));
vi.mock("@/components/common/quota-usage-cards", () => ({
  QuotaUsageSection: () => <div data-testid="quota-usage-section" />,
}));
vi.mock("@/components/common/status-badge", () => ({
  StatusBadge: ({ status }: any) => <span>{status}</span>,
}));
vi.mock("@/components/common/empty-state", () => ({
  EmptyState: ({ title }: any) => <div>{title}</div>,
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) => (
    <button {...props}>{children}</button>
  ),
}));
vi.mock("@/components/ui/card", () => ({
  Card: ({ children }: any) => <div>{children}</div>,
  CardContent: ({ children }: any) => <div>{children}</div>,
  CardHeader: ({ children }: any) => <div>{children}</div>,
  CardTitle: ({ children }: any) => <h3>{children}</h3>,
  CardAction: ({ children }: any) => <div>{children}</div>,
}));
vi.mock("@/components/ui/table", () => ({
  Table: ({ children }: any) => <table>{children}</table>,
  TableBody: ({ children }: any) => <tbody>{children}</tbody>,
  TableCell: ({ children }: any) => <td>{children}</td>,
  TableHead: ({ children }: any) => <th>{children}</th>,
  TableHeader: ({ children }: any) => <thead>{children}</thead>,
  TableRow: ({ children }: any) => <tr>{children}</tr>,
}));
vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children }: any) => <span>{children}</span>,
}));
vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function setupUseQuery(overrides: Record<string, any> = {}) {
  mockUseQuery.mockImplementation((opts: any) => {
    const key = opts.queryKey[0];
    const defaults = { data: undefined, isLoading: false, isFetching: false };
    if (opts.queryFn && opts.enabled !== false) {
      try { opts.queryFn(); } catch { /* safe to ignore */ }
    }
    return { ...defaults, ...(overrides[key] || {}) };
  });
}

// ---------------------------------------------------------------------------
// Import component under test
// ---------------------------------------------------------------------------

import { DashboardContent } from "../dashboard-content";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("DashboardContent", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockCanListFindings.mockReturnValue(true);
    mockRepositoriesList.mockResolvedValue({ items: [] });
    mockPendingSummary.mockResolvedValue(null);
    setupUseQuery({
      "recent-repositories": {
        data: { items: [] },
        isLoading: false,
        isFetching: false,
      },
    });
  });

  it("does not render System Health for unauthenticated users", () => {
    mockUseAuth.mockReturnValue({ user: null, isAuthenticated: false });
    render(<DashboardContent />);
    expect(screen.queryByText("System Health")).not.toBeInTheDocument();
    expect(screen.queryByTestId("quota-usage-section")).not.toBeInTheDocument();
  });

  it("shows the quota section to any signed-in user and refreshes it", () => {
    mockUseAuth.mockReturnValue({ user: { username: "user1" }, isAuthenticated: true });
    render(<DashboardContent />);
    expect(screen.getByTestId("quota-usage-section")).toBeInTheDocument();
    screen.getByText("Refresh").click();
    expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ["system-quota"] });
  });

  it("renders System Health section for authenticated users", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "user1" },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: {
        data: { status: "healthy", checks: {} },
        isLoading: false,
        isFetching: false,
      },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText("System Health")).toBeInTheDocument();
  });

  it("renders Statistics section for admin users", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "admin", display_name: "Admin", is_admin: true },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "admin-stats": {
        data: { total_repositories: 10, total_artifacts: 200, total_users: 5, total_storage_bytes: 1024000, proxy_artifact_count: 50, proxy_storage_bytes: 512000 },
        isLoading: false,
        isFetching: false,
      },
      "cve-trends": {
        data: { total_cves: 3, open_cves: 1, fixed_cves: 2, acknowledged_cves: 0, critical_count: 0, high_count: 1, medium_count: 1, low_count: 1, avg_days_to_fix: 4.5 },
        isLoading: false,
        isFetching: false,
      },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText("Statistics")).toBeInTheDocument();
    expect(screen.getByText("Security Overview")).toBeInTheDocument();
    // Artifact counts are disjoint; storage already includes the proxy cache.
    expect(screen.getByTestId("stat-Artifacts")).toHaveTextContent("250");
    // #822: the Repositories tile leads to the repositories page.
    expect(screen.getByTestId("stat-Repositories")).toHaveAttribute("data-href", "/repositories");
    expect(screen.getByTestId("stat-Storage Used")).toHaveTextContent(
      "Storage Used: 1024000 B"
    );
  });

  it.each([
    [1000, 400, 600],
    [1000, 0, 1000],
    [1000, 1000, 0],
    [0, 0, 0],
    // Proxy bytes above the total clamp the Local share at 0 (#1214).
    [400, 1000, 0],
  ])("shows storage total %i with proxy %i and local %i", (total, proxy, local) => {
    mockUseAuth.mockReturnValue({ user: { is_admin: true }, isAuthenticated: true });
    setupUseQuery({
      "admin-stats": {
        data: { total_repositories: 1, total_artifacts: 2, total_users: 1,
          total_storage_bytes: total, proxy_artifact_count: 1, proxy_storage_bytes: proxy },
      },
    });
    render(<DashboardContent />);
    const card = screen.getByTestId("stat-Storage Used");
    expect(within(card).getByText(`Storage Used: ${total} B`)).toBeInTheDocument();
    expect(within(within(card).getByText("Local").parentElement!).getByText(`${local} B`))
      .toBeInTheDocument();
    expect(within(within(card).getByText("Remote").parentElement!).getByText(`${proxy} B`))
      .toBeInTheDocument();
  });

  it("shows personalized greeting with display_name", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "admin", display_name: "Admin" },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText("Welcome back, Admin")).toBeInTheDocument();
  });

  it("falls back to username when display_name is absent", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "dev_user" },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText("Welcome back, dev_user")).toBeInTheDocument();
  });

  it('shows "Dashboard" title when no user', () => {
    mockUseAuth.mockReturnValue({ user: null, isAuthenticated: false });
    render(<DashboardContent />);
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });

  it("renders repository rows with format badges", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "user1" },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "recent-repositories": {
        data: {
          items: [
            { id: "1", key: "libs-maven", name: "Maven Libs", format: "maven", repo_type: "local", storage_used_bytes: 2048 },
            { id: "2", key: "npm-proxy", name: "NPM Proxy", format: "npm", repo_type: "remote", storage_used_bytes: 0 },
          ],
        },
        isLoading: false,
        isFetching: false,
      },
    });
    render(<DashboardContent />);
    expect(screen.getByText("Maven Libs")).toBeInTheDocument();
    expect(screen.getByText("maven")).toBeInTheDocument();
    expect(screen.getByText("NPM Proxy")).toBeInTheDocument();
    // The list is sorted by name, not by date (#1438).
    expect(screen.getByRole("heading", { name: "Repositories" })).toBeInTheDocument();
    expect(screen.queryByText(/recent/i)).toBeNull();
  });

  it("renders repo key when name is empty", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "user1" },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "recent-repositories": {
        data: {
          items: [
            { id: "1", key: "custom-repo", name: "", format: "unknown", repo_type: "virtual", storage_used_bytes: 512 },
          ],
        },
        isLoading: false,
        isFetching: false,
      },
    });
    render(<DashboardContent />);
    expect(screen.getByText("custom-repo")).toBeInTheDocument();
  });

  it("shows skeletons while data is loading", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "admin", is_admin: true },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: undefined, isLoading: true, isFetching: true },
      "admin-stats": { data: undefined, isLoading: true, isFetching: true },
      "cve-trends": { data: undefined, isLoading: true, isFetching: true },
      "recent-repositories": { data: undefined, isLoading: true, isFetching: true },
    });
    render(<DashboardContent />);
    const skeletons = screen.getAllByTestId("skeleton");
    expect(skeletons.length).toBeGreaterThan(0);
  });

  it("shows error message when admin stats fail to load", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "admin", is_admin: true },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "admin-stats": { data: undefined, isLoading: false, isFetching: false },
      "cve-trends": { data: undefined, isLoading: false, isFetching: false },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText("Failed to load admin statistics.")).toBeInTheDocument();
  });

  it("renders empty state for no repositories", () => {
    mockUseAuth.mockReturnValue({ user: null, isAuthenticated: false });
    setupUseQuery({
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText("No repositories yet")).toBeInTheDocument();
  });

  it("renders health cards with various status values", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "user1" },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: {
        data: {
          status: "degraded",
          checks: {
            database: { status: "healthy" },
            storage: { status: "unavailable" },
            security_scanner: { status: "unhealthy" },
            meilisearch: { status: "healthy" },
          },
        },
        isLoading: false,
        isFetching: false,
      },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText("degraded")).toBeInTheDocument();
    expect(screen.getByText("Database")).toBeInTheDocument();
    expect(screen.getByText("Storage")).toBeInTheDocument();
  });

  it('renders "Unknown" when health status is undefined', () => {
    mockUseAuth.mockReturnValue({
      user: { username: "user1" },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: {
        data: { status: undefined, checks: { database: { status: undefined } } },
        isLoading: false,
        isFetching: false,
      },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    const unknowns = screen.getAllByText("Unknown");
    expect(unknowns.length).toBeGreaterThanOrEqual(1);
  });

  it("renders severity breakdown with CVE trends data", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "admin", is_admin: true },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "admin-stats": {
        data: { total_repositories: 1, total_artifacts: 1, total_users: 1, total_storage_bytes: 0, proxy_artifact_count: 0, proxy_storage_bytes: 0 },
        isLoading: false,
        isFetching: false,
      },
      "cve-trends": {
        data: {
          total_cves: 10,
          open_cves: 4,
          fixed_cves: 5,
          acknowledged_cves: 1,
          critical_count: 2,
          high_count: 3,
          medium_count: 3,
          low_count: 2,
          avg_days_to_fix: 7,
        },
        isLoading: false,
        isFetching: false,
      },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText("critical")).toBeInTheDocument();
    expect(screen.getByText("high")).toBeInTheDocument();
    expect(screen.getByText("medium")).toBeInTheDocument();
    expect(screen.getByText("low")).toBeInTheDocument();
    expect(screen.getByText("7d")).toBeInTheDocument();

    // Every bar and the open/acknowledged counts drill into the findings list.
    // The counts are open-only, so every severity link carries state=open or
    // the list would be a strict superset of the number on screen.
    expect(
      screen.getByLabelText("View 2 open critical vulnerabilities")
    ).toHaveAttribute(
      "href",
      "/security/findings?severity=critical&state=open"
    );
    expect(
      screen.getByLabelText("View 3 open high vulnerabilities")
    ).toHaveAttribute("href", "/security/findings?severity=high&state=open");
    expect(screen.getByText("Open:").closest("a")).toHaveAttribute(
      "href",
      "/security/findings?state=open"
    );
    expect(screen.getByText("Acknowledged:").closest("a")).toHaveAttribute(
      "href",
      "/security/findings?state=acknowledged"
    );
    // Fixed is derived by diffing scans, so it has no row list and stays plain.
    expect(screen.getByText("Fixed:").closest("a")).toBeNull();
  });

  it("leaves a zero severity bar and a zero count inert", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "admin", is_admin: true },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "admin-stats": {
        data: { total_repositories: 1, total_artifacts: 1, total_users: 1, total_storage_bytes: 0, proxy_artifact_count: 0, proxy_storage_bytes: 0 },
        isLoading: false,
        isFetching: false,
      },
      "cve-trends": {
        data: {
          total_cves: 2,
          open_cves: 2,
          fixed_cves: 0,
          acknowledged_cves: 0,
          critical_count: 0,
          high_count: 2,
          medium_count: 0,
          low_count: 0,
          avg_days_to_fix: null,
        },
        isLoading: false,
        isFetching: false,
      },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);

    // No critical findings, so no link to an empty critical list.
    expect(screen.getByText("critical").closest("a")).toBeNull();
    expect(screen.getByText("high").closest("a")).toHaveAttribute(
      "href",
      "/security/findings?severity=high&state=open"
    );
    expect(screen.getByText("Acknowledged:").closest("a")).toBeNull();
    expect(screen.getByText("Open:").closest("a")).toHaveAttribute(
      "href",
      "/security/findings?state=open"
    );
  });

  it("links no count for an admin the drill-down refuses", () => {
    // A repository-scoped admin token (403) or an older backend (404).
    mockCanListFindings.mockReturnValue(false);
    mockUseAuth.mockReturnValue({
      user: { username: "admin", is_admin: true },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "admin-stats": {
        data: { total_repositories: 1, total_artifacts: 1, total_users: 1, total_storage_bytes: 0, proxy_artifact_count: 0, proxy_storage_bytes: 0 },
        isLoading: false,
        isFetching: false,
      },
      "cve-trends": {
        data: {
          total_cves: 3,
          open_cves: 2,
          fixed_cves: 0,
          acknowledged_cves: 1,
          critical_count: 1,
          high_count: 1,
          medium_count: 0,
          low_count: 0,
          avg_days_to_fix: null,
        },
        isLoading: false,
        isFetching: false,
      },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    const { container } = render(<DashboardContent />);

    expect(screen.getByText("critical")).toBeInTheDocument();
    expect(screen.getByText("Open:")).toBeInTheDocument();
    expect(container.querySelector('a[href^="/security/findings"]')).toBeNull();
  });

  it("shows no CVE data message when trends are undefined", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "admin", is_admin: true },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "admin-stats": {
        data: { total_repositories: 1, total_artifacts: 1, total_users: 1, total_storage_bytes: 0, proxy_artifact_count: 0, proxy_storage_bytes: 0 },
        isLoading: false,
        isFetching: false,
      },
      "cve-trends": { data: undefined, isLoading: false, isFetching: false },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    expect(screen.getByText(/No CVE data available yet/)).toBeInTheDocument();
  });

  it("does not render severity breakdown when total_cves is 0", () => {
    mockUseAuth.mockReturnValue({
      user: { username: "admin", is_admin: true },
      isAuthenticated: true,
    });
    setupUseQuery({
      health: { data: { status: "healthy", checks: {} }, isLoading: false, isFetching: false },
      "admin-stats": {
        data: { total_repositories: 1, total_artifacts: 1, total_users: 1, total_storage_bytes: 0, proxy_artifact_count: 0, proxy_storage_bytes: 0 },
        isLoading: false,
        isFetching: false,
      },
      "cve-trends": {
        data: {
          total_cves: 0,
          open_cves: 0,
          fixed_cves: 0,
          acknowledged_cves: 0,
          critical_count: 0,
          high_count: 0,
          medium_count: 0,
          low_count: 0,
          avg_days_to_fix: null,
        },
        isLoading: false,
        isFetching: false,
      },
      "recent-repositories": { data: { items: [] }, isLoading: false, isFetching: false },
    });
    render(<DashboardContent />);
    // Severity breakdown section should not render when total_cves = 0
    expect(screen.queryByText("Open CVEs by Severity")).not.toBeInTheDocument();
    // But Security Overview stats should still render
    expect(screen.getByText("Security Overview")).toBeInTheDocument();
  });

  describe("MCP servers awaiting approval tile", () => {
    const ADMIN = { user: { username: "admin", is_admin: true }, isAuthenticated: true };
    const TILE = "stat-MCP servers awaiting approval";

    it("shows the pending count to admins and links to curation", () => {
      mockUseAuth.mockReturnValue(ADMIN);
      setupUseQuery({ mcp: { data: 4 }, "recent-repositories": { data: { items: [] } } });
      render(<DashboardContent />);
      const tile = screen.getByTestId(TILE);
      expect(tile).toHaveTextContent("MCP servers awaiting approval: 4");
      expect(tile).toHaveAttribute("data-href", "/curation");
    });

    it("reads the total of GET /api/v1/mcp/pending-summary", async () => {
      mockUseAuth.mockReturnValue(ADMIN);
      mockPendingSummary.mockResolvedValue({ pending: 1, review: 1, drifted: 1, total: 3, repositories: [] });
      setupUseQuery({ "recent-repositories": { data: { items: [] } } });
      render(<DashboardContent />);
      const opts = mockUseQuery.mock.calls.map((c) => c[0]).find((o) => o.queryKey[1] === "pending-count");
      expect(opts.queryKey).toEqual(["mcp", "pending-count"]);
      expect(opts.enabled).toBe(true);
      await expect(opts.queryFn()).resolves.toBe(3);
      expect(mockRepositoriesList).not.toHaveBeenCalledWith(expect.objectContaining({ format: "mcp" }));
      mockPendingSummary.mockResolvedValue(null);
      await expect(opts.queryFn()).resolves.toBeNull();
    });

    it("hides the tile when nothing is queued", () => {
      mockUseAuth.mockReturnValue(ADMIN);
      setupUseQuery({ mcp: { data: 0 }, "recent-repositories": { data: { items: [] } } });
      render(<DashboardContent />);
      expect(screen.queryByTestId(TILE)).not.toBeInTheDocument();
    });

    it("hides the tile when the backend does not report MCP reviews", () => {
      mockUseAuth.mockReturnValue(ADMIN);
      setupUseQuery({ mcp: { data: null }, "recent-repositories": { data: { items: [] } } });
      render(<DashboardContent />);
      expect(screen.queryByTestId(TILE)).not.toBeInTheDocument();
    });

    it("never asks for or shows the count to non-admins", () => {
      mockUseAuth.mockReturnValue({ user: { username: "dev", is_admin: false }, isAuthenticated: true });
      setupUseQuery({ mcp: { data: 4 }, "recent-repositories": { data: { items: [] } } });
      render(<DashboardContent />);
      expect(screen.queryByTestId(TILE)).not.toBeInTheDocument();
      expect(mockPendingSummary).not.toHaveBeenCalled();
    });
  });
});
