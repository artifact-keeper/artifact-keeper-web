// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";

// The catalog listing reports the virtual key for packages served by a virtual
// repository, so every link out of it has to carry that key to the detail view
// (backend 1.10.0, artifact-keeper#3532).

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
let versions: Record<string, unknown>[] | undefined;

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/use-document-title", () => ({ useDocumentTitle: () => {} }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/use-repositories", () => ({
  useRepositories: () => ({ data: { items: [] } }),
}));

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

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { queryKey: unknown[]; queryFn: () => unknown; enabled?: boolean }) => {
    if (opts.enabled !== false) opts.queryFn();
    if (opts.queryKey[0] === "packages") {
      return {
        data: { items: [listed], pagination: { total: 1, total_pages: 1 } },
        isLoading: false,
      };
    }
    if (opts.queryKey[0] === "package-versions") return { data: versions, isLoading: false };
    return { data: undefined, isLoading: false };
  },
}));

import PackagesPage from "./page";

describe("PackagesPage virtual-repo context", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    listed = PACKAGE;
    versions = undefined;
  });

  it("links to the detail page with the row's repository key", () => {
    render(<PackagesPage />);

    const links = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"))
      .filter((href): href is string => !!href?.startsWith("/packages/pkg-1"));

    expect(links.length).toBeGreaterThan(0);
    for (const href of links) {
      expect(href).toBe("/packages/pkg-1?repository_key=npm-virtual");
    }
  });

  it("passes the selected row's repository key to the detail lookup", () => {
    render(<PackagesPage />);

    expect(mockGet).toHaveBeenCalledWith("pkg-1", {
      repository_key: "npm-virtual",
    });
  });

  it("shows hidden and bidi characters in a package description visibly (#1202)", () => {
    listed = { ...PACKAGE, description: "Utility \u202egnp.exe \u200bnote" };
    const { container } = render(<PackagesPage />);
    const shown = screen.getAllByText("Utility [U+202E]gnp.exe [U+200B]note");
    expect(shown.length).toBeGreaterThan(0);
    for (const el of shown) expect(el).toHaveAttribute("data-sanitized", "true");
    expect(container.textContent).not.toMatch(/[\u202e\u200b]/);
  });

  it("has a working action in every row of the Versions tab (#1453)", async () => {
    versions = ["4.17.21", "4.17.20"].map((version) => ({
      version,
      size_bytes: 1024,
      download_count: 1,
      created_at: "2026-01-01T00:00:00Z",
    }));
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    render(<PackagesPage />);
    // Not user-event: without a layout the resize handle swallows its pointer events.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Versions (2)" }));

    const row = screen.getByRole("row", { name: /4\.17\.20/ });
    fireEvent.click(within(row).getByRole("button", { name: "Copy install command" }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith("npm install lodash@4.17.20"));
    for (const button of within(screen.getByRole("table")).getAllByRole("button")) {
      expect(button).toHaveAccessibleName();
    }
  });
});
