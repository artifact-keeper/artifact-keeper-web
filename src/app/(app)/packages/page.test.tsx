// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";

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
let total = 1;
let versions: Record<string, unknown>[] | undefined;

// Like Next.js, which feeds `history.replaceState` back into `useSearchParams`.
vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const query = React.useSyncExternalStore(
      (notify) => {
        const replaceState = window.history.replaceState;
        window.history.replaceState = function (...args) {
          replaceState.apply(window.history, args);
          notify();
        };
        return () => {
          window.history.replaceState = replaceState;
        };
      },
      () => window.location.search,
    );
    return React.useMemo(() => new URLSearchParams(query), [query]);
  },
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
        data: {
          items: Number(opts.queryKey[4]) <= Math.ceil(total / 24) ? [listed] : [],
          pagination: { total, total_pages: Math.ceil(total / 24) },
        },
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
    total = 1;
    window.history.replaceState(null, "", "/packages");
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

  const lastQuery = () => mockList.mock.lastCall?.[0];

  it("drops the filters when the sidebar link resets the URL (#1474)", () => {
    render(<PackagesPage />);
    const box = screen.getByPlaceholderText("Search packages...");
    for (const value of ["l", "lo", "lodash"]) fireEvent.change(box, { target: { value } });
    expect(box).toHaveValue("lodash");
    expect(window.location.search).toBe("?search=lodash");
    expect(lastQuery()).toMatchObject({ search: "lodash", page: 1 });

    act(() => window.history.replaceState(null, "", "/packages"));
    expect(box).toHaveValue("");
    expect(lastQuery()).toMatchObject({ search: undefined, page: 1 });
    expect(window.location.search).toBe("");
  });

  it("keeps the page number in the URL and starts on it (#1474)", () => {
    total = 60;
    render(<PackagesPage />);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(window.location.search).toBe("?page=2");
    expect(screen.getByText("2 / 3")).toBeInTheDocument();

    cleanup();
    render(<PackagesPage />);
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    expect(lastQuery()).toMatchObject({ page: 2 });

    fireEvent.change(screen.getByPlaceholderText("Search packages..."), { target: { value: "x" } });
    expect(window.location.search).toBe("?search=x");
    expect(lastQuery()).toMatchObject({ page: 1, search: "x" });
  });

  it.each([
    ["?page=9", 60, "?page=3"],
    ["?page=9", 0, ""],
    ["?page=abc", 60, "?page=abc"],
  ])("does not stay on a page that does not exist: %s of %i packages", (query, count, expected) => {
    total = count;
    window.history.replaceState(null, "", `/packages${query}`);
    render(<PackagesPage />);
    expect(window.location.search).toBe(expected);
  });
});
