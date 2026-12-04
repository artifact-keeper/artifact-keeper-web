// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";

// The Packages tab drills down in place, so the repository being browsed is
// the virtual-repo context for the detail lookup: a package listed under a
// virtual repository must keep reporting the virtual key, not the owning
// member's (backend 1.10.0, artifact-keeper#3532).

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const PACKAGE = {
  id: "pkg-1",
  repository_key: "npm-virtual",
  name: "lodash",
  version: "4.17.21",
  format: "npm",
  size_bytes: 1024,
  download_count: 7,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
};
let listed: Record<string, unknown> = PACKAGE;

const mockGet = vi.fn();
const mockList = vi.fn();
const mockGetVersions = vi.fn();
vi.mock("@/lib/api/packages", () => ({
  packagesApi: {
    list: (...a: unknown[]) => mockList(...a),
    get: (...a: unknown[]) => mockGet(...a),
    getVersions: (...a: unknown[]) => mockGetVersions(...a),
  },
}));

vi.mock("@/components/package/file-tree", () => ({
  FileTree: () => <div />,
  PackageFileTree: () => <div />,
}));
vi.mock("@/components/package/file-viewer", () => ({ FileViewer: () => <div /> }));
vi.mock("./mcp-server-gallery", () => ({
  McpServerGallery: (p: { repositoryKey: string; repositoryType?: string }) => (
    <div data-testid="mcp-gallery">
      {p.repositoryKey}:{p.repositoryType}
    </div>
  ),
}));

// The open package and its sub-tab are read from the URL (#1262); tests set
// `searchParams` to what a link, a reload or the browser's Back would leave.
let searchParams = new URLSearchParams();
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/repositories",
  useSearchParams: () => searchParams,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, className, onClick, replace }: React.ComponentProps<"a"> & { replace?: boolean }) => (
    <a href={href} className={className} onClick={onClick} data-replace={replace}>
      {children}
    </a>
  ),
}));

const queryKeys: unknown[][] = [];
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { queryKey: unknown[]; queryFn: () => unknown; enabled?: boolean }) => {
    queryKeys.push(opts.queryKey);
    if (opts.enabled !== false) opts.queryFn();
    if (opts.queryKey[0] === "repo-packages") {
      return { data: { items: [listed], pagination: { total: 1 } }, isLoading: false };
    }
    return { data: undefined, isLoading: false };
  },
}));

import { PackagesTabContent } from "./packages-tab-content";

describe("PackagesTabContent virtual-repo context", () => {
  beforeEach(() => {
    cleanup();
    queryKeys.length = 0;
    vi.clearAllMocks();
    searchParams = new URLSearchParams("package=pkg-1");
  });

  it("passes the browsed repository key to the package detail lookup", () => {
    render(
      <PackagesTabContent repositoryKey="npm-virtual" repositoryFormat="npm" />,
    );

    expect(mockGet).toHaveBeenCalledWith("pkg-1", {
      repository_key: "npm-virtual",
    });
    expect(queryKeys).toContainEqual([
      "package-detail",
      "pkg-1",
      "npm-virtual",
    ]);
  });

  it("shows hidden and bidi characters in a package description visibly (#1202)", () => {
    listed = { ...PACKAGE, description: "Utility \u202egnp.exe \u200bnote" };
    const { container } = render(
      <PackagesTabContent repositoryKey="npm-virtual" repositoryFormat="npm" />,
    );
    expect(screen.getByText("Utility [U+202E]gnp.exe [U+200B]note")).toHaveAttribute("data-sanitized", "true");
    expect(container.textContent).not.toMatch(/[\u202e\u200b]/);
    listed = PACKAGE;
  });
});

describe("PackagesTabContent deep links (#1262)", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  const renderTab = (query: string) => {
    searchParams = new URLSearchParams(query);
    return render(<PackagesTabContent repositoryKey="npm-virtual" repositoryFormat="npm" />);
  };

  it("links each package, keeping the other query params", () => {
    renderTab("selected=npm-virtual&tab=artifacts");
    const href = "/repositories?selected=npm-virtual&tab=packages&package=pkg-1";
    const link = screen.getByRole("link", { name: "lodash" });
    expect(link).toHaveAttribute("href", href);

    fireEvent.click(link.closest("tr")!);
    expect(router.push).toHaveBeenCalledWith(href, { scroll: false });
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("opens the package in the URL, and returns to the list when it is gone", () => {
    const { rerender } = renderTab("selected=npm-virtual&tab=packages&package=pkg-1&package_tab=files");
    expect(screen.getByRole("heading", { name: "lodash" })).toBeInTheDocument();
    const back = screen.getByRole("link", { name: /back/i });
    expect(back).toHaveAttribute("href", "/repositories?selected=npm-virtual&tab=packages");
    // Replaces the package entry, so browser Back does not reopen it.
    expect(back).toHaveAttribute("data-replace", "true");
    expect(screen.getByRole("link", { name: "Open package page" })).toHaveAttribute(
      "href",
      "/packages/pkg-1?repository_key=npm-virtual&package_tab=files",
    );

    // Browser Back to the list entry.
    searchParams = new URLSearchParams("selected=npm-virtual&tab=packages");
    rerender(<PackagesTabContent repositoryKey="npm-virtual" repositoryFormat="npm" />);
    expect(screen.queryByRole("heading", { name: "lodash" })).toBeNull();
    expect(screen.getByRole("link", { name: "lodash" })).toBeInTheDocument();
  });

  it("shows the list for a package that does not exist", () => {
    renderTab("package=missing");
    expect(mockGet).toHaveBeenCalledWith("missing", { repository_key: "npm-virtual" });
    expect(screen.queryByRole("heading", { name: "lodash" })).toBeNull();
    expect(screen.getByRole("link", { name: "lodash" })).toBeInTheDocument();
  });

  it("selects the sub-tab from the URL and writes it back", () => {
    renderTab("package=pkg-1&package_tab=metadata");
    const tabs = within(screen.getByRole("tablist"));
    expect(tabs.getByRole("tab", { name: /metadata/i })).toHaveAttribute("aria-selected", "true");
    // The standalone page has no Metadata tab, so it opens on Overview.
    expect(screen.getByRole("link", { name: "Open package page" })).toHaveAttribute(
      "href",
      "/packages/pkg-1?repository_key=npm-virtual",
    );

    fireEvent.mouseDown(tabs.getByRole("tab", { name: /versions/i }));
    expect(router.replace).toHaveBeenCalledWith(
      "/repositories?package=pkg-1&package_tab=versions",
      { scroll: false },
    );
  });

  it("falls back to Overview for an unknown sub-tab", () => {
    renderTab("package=pkg-1&package_tab=bogus");
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("PackagesTabContent for MCP repositories", () => {
  beforeEach(() => {
    cleanup();
    queryKeys.length = 0;
  });

  it("renders the Servers gallery instead of the package table", () => {
    render(
      <PackagesTabContent repositoryKey="mcp-local" repositoryFormat="mcp" repositoryType="local" />,
    );
    expect(screen.getByTestId("mcp-gallery")).toHaveTextContent("mcp-local:local");
    expect(queryKeys).toEqual([]);
  });
});
