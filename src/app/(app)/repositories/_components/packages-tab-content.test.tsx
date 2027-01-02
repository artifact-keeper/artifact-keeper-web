// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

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
vi.mock("@/hooks/use-format-handlers", () => ({ useFormatHandlers: () => ({ data: undefined }) }));
vi.mock("./mcp-server-gallery", () => ({
  McpServerGallery: (p: { repositoryKey: string; repositoryType?: string }) => (
    <div data-testid="mcp-gallery">
      {p.repositoryKey}:{p.repositoryType}
    </div>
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
    listed = PACKAGE;
    vi.clearAllMocks();
  });

  it("passes the browsed repository key to the package detail lookup", () => {
    render(
      <PackagesTabContent repositoryKey="npm-virtual" repositoryFormat="npm" />,
    );

    // No package selected yet: only the listing has been fetched.
    expect(mockGet).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole("button", { name: "lodash" })[0]);

    expect(mockGet).toHaveBeenCalledWith("pkg-1", {
      repository_key: "npm-virtual",
    });
    expect(queryKeys).toContainEqual([
      "package-detail",
      "pkg-1",
      "npm-virtual",
    ]);
  });

  function openOverview(homepage_url: unknown) {
    listed = { ...PACKAGE, metadata: { homepage_url, license: "MIT", author: "Example" } };
    render(<PackagesTabContent repositoryKey="npm-virtual" repositoryFormat="npm" />);
    fireEvent.click(screen.getAllByRole("button", { name: "lodash" })[0]);
  }

  it.each(["https://example.org/docs", "http://example.org/project"])(
    "links to the project homepage %s from the overview",
    (homepage) => {
      openOverview(homepage);
      const link = screen.getByRole("link", { name: "Homepage" });
      expect(link).toHaveAttribute("href", homepage);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(screen.getByText("MIT")).toBeInTheDocument();
      expect(screen.getByText("Example")).toBeInTheDocument();
    },
  );

  it.each([
    "javascript:alert(1)",
    "data:text/html,test",
    "//example.org",
    "/relative",
    "https://",
    "https://user:secret@example.org",
    { url: "https://example.org" },
    null,
  ])("omits an unusable or unsafe homepage %j", (homepage) => {
    openOverview(homepage);
    expect(screen.queryByRole("link", { name: "Homepage" })).not.toBeInTheDocument();
    expect(screen.getByText("Details")).toBeInTheDocument();
  });

  it("shows hidden and bidi characters in a package description visibly (#1202)", () => {
    listed = { ...PACKAGE, description: "Utility \u202egnp.exe \u200bnote" };
    const { container } = render(
      <PackagesTabContent repositoryKey="npm-virtual" repositoryFormat="npm" />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "lodash" })[0]);
    expect(screen.getByText("Utility [U+202E]gnp.exe [U+200B]note")).toHaveAttribute("data-sanitized", "true");
    expect(container.textContent).not.toMatch(/[\u202e\u200b]/);
    listed = PACKAGE;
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
