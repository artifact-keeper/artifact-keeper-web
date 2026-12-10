// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: any) => <a href={href}>{children}</a>,
}));

vi.mock("next/image", () => ({
  default: ({ alt, src, width, height, className }: any) => (
    <img
      alt={alt}
      src={src}
      width={width}
      height={height}
      className={className}
    />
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

const mockUseFeatureFlags = vi.fn();
vi.mock("@/providers/system-config-provider", () => ({
  useFeatureFlags: () => mockUseFeatureFlags(),
}));

const mockUseActiveProject = vi.fn();
vi.mock("@/providers/project-provider", () => ({
  useActiveProject: () => mockUseActiveProject(),
}));

const mockUseQuery = vi.fn();
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: any) => mockUseQuery(opts),
}));

// The MCP catalog entry is gated on the backend advertising the `mcp` format.
const mockFormatHandlers = vi.fn();
vi.mock("@/hooks/use-format-handlers", () => ({
  useFormatHandlers: () => ({ data: mockFormatHandlers() }),
}));

vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: vi.fn() },
}));

vi.mock("@/components/ui/sidebar", () => ({
  Sidebar: ({ children }: any) => <div data-testid="sidebar">{children}</div>,
  SidebarContent: ({ children }: any) => <div>{children}</div>,
  SidebarGroup: ({ children }: any) => <div>{children}</div>,
  SidebarGroupLabel: ({ children }: any) => <div>{children}</div>,
  SidebarHeader: ({ children }: any) => <div>{children}</div>,
  SidebarMenu: ({ children }: any) => <ul>{children}</ul>,
  SidebarMenuItem: ({ children }: any) => <li>{children}</li>,
  SidebarMenuButton: ({ children }: any) => <div>{children}</div>,
  SidebarFooter: () => <div />,
  SidebarRail: () => <div />,
}));

// Mock each lucide-react icon as a simple span component.
// The factory must be self-contained because vi.mock is hoisted.
vi.mock("lucide-react", () => {
  const icon = () => null;
  return {
    FolderKanban: icon,
    ChevronsUpDown: icon,
    Check: icon,
    LayoutDashboard: icon,
    HelpCircle: icon,
    ShieldAlert: icon,
    Database: icon,
    Boxes: icon,
    Hammer: icon,
    Globe: icon,
    RefreshCw: icon,
    Workflow: icon,
    Puzzle: icon,
    Blocks: icon,
    Webhook: icon,
    ArrowRightLeft: icon,
    Bot: icon,
    BookOpen: icon,
    GitPullRequestArrow: icon,
    Key: icon,
    PackageCheck: icon,
    FileSignature: icon,
    Shield: icon,
    ShieldCheck: icon,
    ShieldBan: icon,
    BadgeCheck: icon,
    ListChecks: icon,
    Search: icon,
    Bug: icon,
    Inbox: icon,
    FileCheck: icon,
    Lock: icon,
    Users: icon,
    UsersRound: icon,
    HardDrive: icon,
    KeyRound: icon,
    Settings: icon,
    BarChart3: icon,
    Recycle: icon,
    Radio: icon,
    Activity: icon,
    HeartPulse: icon,
    Scale: icon,
    FolderSearch: icon,
    ClipboardCheck: icon,
    Filter: icon,
    Gauge: icon,
    ScrollText: icon,
    Network: icon,
    Crosshair: icon,
    GitBranch: icon,
    Hourglass: icon,
    Plug: icon,
  };
});

// Feature flags drive scanner-dependent nav visibility (#271). Default to all
// scanners enabled so existing assertions about the Security group still hold.
const ALL_FLAGS_ON = {
  scanningEnabled: true,
  trivyEnabled: true,
  openscapEnabled: true,
  dependencyTrackEnabled: true,
  ssoEnabled: false,
  oidcEnabled: false,
  ldapEnabled: false,
  guestAccessEnabled: true,
  demoMode: false,
};

// ---------------------------------------------------------------------------
// Component under test
// ---------------------------------------------------------------------------

import { AppSidebar } from "../app-sidebar";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function authState({
  isAuthenticated = false,
  isAdmin = false,
  capabilities,
}: {
  isAuthenticated?: boolean;
  isAdmin?: boolean;
  capabilities?: string[];
} = {}) {
  mockUseAuth.mockReturnValue({
    isAuthenticated,
    user: isAuthenticated ? { is_admin: isAdmin, capabilities } : null,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("AppSidebar", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_APP_VERSION = "1.1.0";
    delete process.env.NEXT_PUBLIC_BUILD_REF;
    mockUseQuery.mockReturnValue({ data: undefined });
    mockCanListFindings.mockReturnValue(true);
    mockUseFeatureFlags.mockReturnValue(ALL_FLAGS_ON);
    mockFormatHandlers.mockReturnValue(undefined);
    mockUseActiveProject.mockReturnValue({ projects: [], activeProject: null, setActiveProjectId: vi.fn(), projectsLoaded: true, requestProjects: vi.fn() });
  });

  it("shows MCP Servers only when the backend registers the mcp format", () => {
    authState({ isAuthenticated: true });
    render(<AppSidebar />);
    expect(screen.queryByText("MCP Servers")).toBeNull();
    cleanup();

    mockFormatHandlers.mockReturnValue([{ format_key: "npm", is_enabled: true }]);
    render(<AppSidebar />);
    expect(screen.queryByText("MCP Servers")).toBeNull();
    cleanup();

    mockFormatHandlers.mockReturnValue([{ format_key: "mcp", is_enabled: true }]);
    render(<AppSidebar />);
    expect(screen.getByText("MCP Servers").closest("a")?.getAttribute("href")).toBe("/mcp-servers");
  });

  it("shows the commit hash instead of the version for a build that is not a release tag", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "1.1.0";
    process.env.NEXT_PUBLIC_GIT_SHA = "cf1b0d2abc1234567890";
    process.env.NEXT_PUBLIC_BUILD_REF = "main";
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({ data: { version: "1.1.0" } });

    render(<AppSidebar />);

    const versionEl = screen.getByText(/Web cf1b0d2/);
    expect(versionEl.textContent).not.toContain("1.1.0 /");
    expect(versionEl.textContent).toContain("/ Server 1.1.0");
    expect(versionEl.getAttribute("title")).toContain("main build cf1b0d2abc1234567890");
  });

  it("shows the version for a build made from a release tag", () => {
    process.env.NEXT_PUBLIC_GIT_SHA = "cf1b0d2abc1234567890";
    process.env.NEXT_PUBLIC_BUILD_REF = "v1.1.0";
    authState({ isAuthenticated: true });

    render(<AppSidebar />);

    const versionEl = screen.getByText(/Web 1\.1\.0/);
    expect(versionEl.textContent).not.toContain("cf1b0d2");
  });

  it("marks the version line with the app-version testid the visual mask hides (#786)", () => {
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({ data: { version: "1.11.2" } });

    render(<AppSidebar />);

    const versionEl = screen.getByTestId("app-version");
    expect(versionEl.textContent).toContain("Web 1.1.0");
    expect(versionEl.textContent).toContain("Server 1.11.2");
  });

  it("shows web version only when health data is not available", () => {
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({ data: undefined });

    render(<AppSidebar />);

    expect(screen.getByText(/Web 1\.1\.0/)).toBeDefined();
    expect(screen.queryByText(/Server/)).toBeNull();
  });

  it("shows both web and server version when health data is available", () => {
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({ data: { version: "1.1.0-rc.8" } });

    render(<AppSidebar />);

    const versionEl = screen.getByText(/Web 1\.1\.0/);
    expect(versionEl.textContent).toContain("/ Server 1.1.0-rc.8");
  });

  it("shows web git SHA for prerelease versions", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "1.1.0-rc.8";
    process.env.NEXT_PUBLIC_GIT_SHA = "cf1b0d2abc1234567890";
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({ data: undefined });

    render(<AppSidebar />);

    const versionEl = screen.getByText(/Web 1\.1\.0-rc\.8/);
    expect(versionEl.textContent).toContain("(cf1b0d2)");
  });

  it("hides web git SHA for stable versions", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "1.1.0";
    process.env.NEXT_PUBLIC_GIT_SHA = "cf1b0d2abc1234567890";
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({ data: undefined });

    render(<AppSidebar />);

    const versionEl = screen.getByText(/Web 1\.1\.0/);
    expect(versionEl.textContent).not.toContain("(cf1b0d2)");
  });

  it("hides web git SHA when SHA is unknown", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "1.1.0-rc.8";
    process.env.NEXT_PUBLIC_GIT_SHA = "unknown";
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({ data: undefined });

    render(<AppSidebar />);

    const versionEl = screen.getByText(/Web 1\.1\.0-rc\.8/);
    expect(versionEl.textContent).not.toContain("(unknown)");
  });

  it("shows server commit hash when dirty", () => {
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({
      data: { version: "1.1.0-rc.5", dirty: true, commit: "abc1234567890def" },
    });

    render(<AppSidebar />);

    const versionEl = screen.getByText(/Server 1\.1\.0-rc\.5/);
    expect(versionEl.textContent).toContain("(abc1234)");
  });

  it("hides server commit hash when not dirty", () => {
    authState({ isAuthenticated: true });
    mockUseQuery.mockReturnValue({
      data: { version: "1.1.0-rc.5", dirty: false, commit: "abc1234567890def" },
    });

    render(<AppSidebar />);

    const versionEl = screen.getByText(/Server 1\.1\.0-rc\.5/);
    expect(versionEl.textContent).not.toContain("(abc1234)");
  });

  it("does not fetch health when unauthenticated", () => {
    authState({ isAuthenticated: false });

    render(<AppSidebar />);

    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );
  });

  it("shows integration items for authenticated users", () => {
    authState({ isAuthenticated: true });

    render(<AppSidebar />);

    expect(screen.getByText("Integration")).toBeDefined();
  });

  it("hides admin sections for non-admin users", () => {
    authState({ isAuthenticated: true, isAdmin: false });

    render(<AppSidebar />);

    expect(screen.queryByText("Security")).toBeNull();
    expect(screen.queryByText("Operations")).toBeNull();
    expect(screen.queryByText("Administration")).toBeNull();
  });

  it("shows all sections for admin users", () => {
    authState({ isAuthenticated: true, isAdmin: true });

    render(<AppSidebar />);

    expect(screen.getByText("Security")).toBeDefined();
    expect(screen.getByText("Operations")).toBeDefined();
    expect(screen.getByText("Administration")).toBeDefined();
  });

  describe("package exceptions", () => {
    // The queue needs backend 1.14.0 (EXCEPTIONS_MIN); the gate tests below
    // override this.
    beforeEach(() => {
      mockUseQuery.mockReturnValue({ data: { version: "1.14.0" } });
    });

    it.each([
      ["1.12.1", { version: "1.12.1" }],
      ["1.13.0", { version: "1.13.0" }],
      ["a pre-release of 1.14.0", { version: "1.14.0-rc.1" }],
      ["an unknown version", undefined],
    ])("hides every exception entry on backend %s", (_label, health) => {
      mockUseQuery.mockReturnValue({ data: health });
      authState({
        isAuthenticated: true,
        isAdmin: true,
        capabilities: ["security_review"],
      });
      render(<AppSidebar />);
      expect(screen.queryByText("Request Exception")).toBeNull();
      expect(screen.queryByText("Exceptions")).toBeNull();
      // The rest of the admin Security group is unaffected.
      expect(screen.getByText("Age Gate")).toBeDefined();
    });

    it("hides the non-admin reviewer's Security group on backend 1.12.1", () => {
      mockUseQuery.mockReturnValue({ data: { version: "1.12.1" } });
      authState({
        isAuthenticated: true,
        isAdmin: false,
        capabilities: ["security_review"],
      });
      render(<AppSidebar />);
      expect(screen.queryByText("Security")).toBeNull();
      expect(screen.queryByText("Exceptions")).toBeNull();
      expect(screen.queryByText("Request Exception")).toBeNull();
    });

    it("offers the request form to every signed-in user, admin or not", () => {
      // Anyone can be blocked by a gate, so anyone can ask. The backend is
      // what bounds the write, not this entry.
      authState({ isAuthenticated: true, isAdmin: false });
      render(<AppSidebar />);
      expect(screen.getByText("Request Exception")).toBeDefined();
    });

    it("puts the queue in the admin Security group", () => {
      authState({ isAuthenticated: true, isAdmin: true });
      render(<AppSidebar />);
      expect(screen.getByText("Security")).toBeDefined();
      expect(screen.getByText("Exceptions")).toBeDefined();
    });

    it("gives a non-admin security reviewer a Security group of their own", () => {
      // The Security group is admin-only, so without this the one page a
      // reviewer exists to use would have no way in.
      authState({
        isAuthenticated: true,
        isAdmin: false,
        capabilities: ["security_review"],
      });
      render(<AppSidebar />);
      expect(screen.getByText("Security")).toBeDefined();
      expect(screen.getByText("Exceptions")).toBeDefined();
      // Still not an admin: none of the rest of the group comes with it.
      expect(screen.queryByText("Permissions")).toBeNull();
      expect(screen.queryByText("Signing")).toBeNull();
      expect(screen.queryByText("Administration")).toBeNull();
    });

    it("shows the queue once, not twice, to an admin who also holds the capability", () => {
      authState({
        isAuthenticated: true,
        isAdmin: true,
        capabilities: ["security_review"],
      });
      render(<AppSidebar />);
      expect(screen.getAllByText("Exceptions")).toHaveLength(1);
    });

    it("hides the queue from a user with neither admin nor the capability", () => {
      authState({ isAuthenticated: true, isAdmin: false });
      render(<AppSidebar />);
      expect(screen.queryByText("Exceptions")).toBeNull();
    });

    it("keeps the Age Gate entry, which is still the admin view of that queue", () => {
      authState({ isAuthenticated: true, isAdmin: true });
      render(<AppSidebar />);
      expect(screen.getByText("Age Gate")).toBeDefined();
    });
  });

  describe("Projects entry (#988)", () => {
    const project = { id: "p1", key: "alpha", name: "Alpha" };

    it("shows Projects to a global admin even with no projects, once", () => {
      authState({ isAuthenticated: true, isAdmin: true });
      mockUseActiveProject.mockReturnValue({ projects: [], activeProject: null, setActiveProjectId: vi.fn(), projectsLoaded: true, requestProjects: vi.fn() });
      render(<AppSidebar />);
      expect(screen.getAllByText("Projects")).toHaveLength(1);
    });

    it("lists Projects under Administration for a global admin, not Overview", () => {
      authState({ isAuthenticated: true, isAdmin: true });
      mockUseActiveProject.mockReturnValue({ projects: [project], activeProject: null, setActiveProjectId: vi.fn(), projectsLoaded: true, requestProjects: vi.fn() });
      render(<AppSidebar />);
      const entry = screen.getByText("Projects");
      const labels = screen.getAllByText(/^(Overview|Administration)$/);
      const position = (el: Element) => el.compareDocumentPosition(entry);
      const admin = labels.find((l) => l.textContent === "Administration")!;
      const overview = labels.find((l) => l.textContent === "Overview")!;
      // Projects comes after the Administration label, and not just after Overview's.
      expect(position(admin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(position(overview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByText("Groups").compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    });

    it("shows Projects under Overview to a non-admin who has a project", () => {
      authState({ isAuthenticated: true, isAdmin: false });
      mockUseActiveProject.mockReturnValue({ projects: [project], activeProject: null, setActiveProjectId: vi.fn(), projectsLoaded: true, requestProjects: vi.fn() });
      render(<AppSidebar />);
      expect(screen.getByText("Projects")).toBeDefined();
    });

    it("keeps Projects for a non-admin until the list is known, so a project admin can reach it without the layout paying for the discovery (#988 review)", () => {
      authState({ isAuthenticated: true, isAdmin: false });
      mockUseActiveProject.mockReturnValue({ projects: [], activeProject: null, setActiveProjectId: vi.fn(), projectsLoaded: false, requestProjects: vi.fn() });
      render(<AppSidebar />);
      expect(screen.getByText("Projects")).toBeDefined();
    });

    it("hides Projects from a non-admin without any project", () => {
      authState({ isAuthenticated: true, isAdmin: false });
      mockUseActiveProject.mockReturnValue({ projects: [], activeProject: null, setActiveProjectId: vi.fn(), projectsLoaded: true, requestProjects: vi.fn() });
      render(<AppSidebar />);
      expect(screen.queryByText("Projects")).toBeNull();
    });
  });

  it("hides Scan Results and DT Projects when no scanner is configured (#271)", () => {
    authState({ isAuthenticated: true, isAdmin: true });
    mockUseFeatureFlags.mockReturnValue({
      ...ALL_FLAGS_ON,
      scanningEnabled: false,
      trivyEnabled: false,
      openscapEnabled: false,
      dependencyTrackEnabled: false,
    });

    render(<AppSidebar />);

    // The Security group still renders (policies, permissions, quality gates),
    // but the scanner-dependent entries are gone.
    expect(screen.getByText("Security")).toBeDefined();
    expect(screen.queryByText("Scan Results")).toBeNull();
    expect(screen.queryByText("DT Projects")).toBeNull();
    // Findings outlive the scanner that found them, so the list is ungated,
    // like the Security dashboard entry next to it.
    expect(screen.getByText("Vulnerabilities")).toBeDefined();
    // The page says when the queue is off, so the entry is not scanner-gated.
    expect(screen.getByText("Scan Queue")).toBeDefined();
    expect(screen.getByText("Quality Gates")).toBeDefined();
  });

  it("hides Vulnerabilities from an admin the endpoint refuses", () => {
    // A repository-scoped admin token (403) or an older backend (404).
    authState({ isAuthenticated: true, isAdmin: true });
    mockCanListFindings.mockReturnValue(false);

    render(<AppSidebar />);

    expect(screen.queryByText("Vulnerabilities")).toBeNull();
    expect(screen.getByText("Proxy Blocked")).toBeDefined();
  });

  it("keeps Vulnerabilities out of a non-admin sidebar", () => {
    authState({ isAuthenticated: true, isAdmin: false });
    mockCanListFindings.mockReturnValue(false);

    render(<AppSidebar />);

    expect(screen.queryByText("Vulnerabilities")).toBeNull();
  });

  it("keeps Scan Queue out of a non-admin sidebar", () => {
    authState({ isAuthenticated: true, isAdmin: false });

    render(<AppSidebar />);

    expect(screen.queryByText("Scan Queue")).toBeNull();
  });

  it("shows DT Projects only when Dependency-Track is enabled (#271)", () => {
    authState({ isAuthenticated: true, isAdmin: true });
    mockUseFeatureFlags.mockReturnValue({
      ...ALL_FLAGS_ON,
      trivyEnabled: false,
      openscapEnabled: false,
      dependencyTrackEnabled: true,
    });

    render(<AppSidebar />);

    expect(screen.getByText("DT Projects")).toBeDefined();
    expect(screen.queryByText("Scan Results")).toBeNull();
  });

  it("renders the Rate Limits admin entry (#270)", () => {
    authState({ isAuthenticated: true, isAdmin: true });

    render(<AppSidebar />);

    expect(screen.getByText("Rate Limits")).toBeDefined();
  });

  it("renders the Audit Log admin entry (#568)", () => {
    authState({ isAuthenticated: true, isAdmin: true });

    render(<AppSidebar />);

    expect(screen.getByText("Audit Log")).toBeDefined();
  });

  it("renders the Downloads operations entry (#569)", () => {
    authState({ isAuthenticated: true, isAdmin: true });

    render(<AppSidebar />);

    expect(screen.getByText("Downloads")).toBeDefined();
  });

  it("renders the Blast Radius security entry (#570)", () => {
    authState({ isAuthenticated: true, isAdmin: true });

    render(<AppSidebar />);

    expect(screen.getByText("Blast Radius")).toBeDefined();
  });
});
