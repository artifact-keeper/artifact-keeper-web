// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { url, replace, advancedSearch, checksumSearch } = vi.hoisted(() => {
  const url = { params: new URLSearchParams(), listeners: new Set<() => void>() };
  return {
    url,
    replace: vi.fn((href: string) => {
      url.params = new URL(href, "http://localhost").searchParams;
      url.listeners.forEach((notify) => notify());
    }),
    advancedSearch: vi.fn(),
    checksumSearch: vi.fn(),
  };
});
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useRouter: () => ({ push: vi.fn(), replace }),
    useSearchParams: () =>
      useSyncExternalStore(
        (notify) => {
          url.listeners.add(notify);
          return () => url.listeners.delete(notify);
        },
        () => url.params
      ),
  };
});
vi.mock("@/lib/api/search", () => ({ searchApi: { advancedSearch, checksumSearch } }));
vi.mock("@/lib/api/artifacts", () => ({ artifactsApi: {} }));
vi.mock("@/components/common/repository-picker");
vi.mock("@/hooks/use-repositories", () => ({
  useRepositoryLookup: () =>
    new Map([["files", { id: "1", key: "files", name: "Files", format: "generic" }]]),
}));
vi.mock("@/hooks/use-format-handlers", () => ({ useFormatHandlers: () => ({ data: [] }) }));

import { SearchContent } from "./search-content";

function open(search: string) {
  url.params = new URLSearchParams(search);
  const queryClient = new QueryClient({
    // The stale time of the app.
    defaultOptions: { queries: { retry: false, staleTime: 2 * 60 * 1000 } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <SearchContent />
    </QueryClientProvider>
  );
}

/** What the browser's Back or a link from elsewhere does. */
function navigate(search: string) {
  act(() => {
    url.params = new URLSearchParams(search);
    url.listeners.forEach((notify) => notify());
  });
}

const lastSearch = () => advancedSearch.mock.lastCall?.[0];
const mainSearchButton = () => screen.getByRole("button", { name: "Search" });

describe("the search page follows its URL (#1383)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    advancedSearch.mockImplementation(async ({ query, page }) => ({
      items: [
        {
          id: "a1",
          type: "artifact",
          name: `hit for ${query}`,
          repository_key: "files",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      pagination: { page, per_page: 20, total: 50, total_pages: 3 },
      facets: { formats: [{ value: "generic", count: 9 }], repositories: [], content_types: [] },
    }));
  });
  afterEach(cleanup);

  it("runs the search of a link and fills in the form", async () => {
    open(
      "tab=package&q=demo&version=1.0.0&repository=files&format=npm" +
        "&facet_format=generic&sort=size_bytes&order=asc&page=2"
    );

    expect(await screen.findByText("hit for demo")).toBeInTheDocument();
    expect(advancedSearch).toHaveBeenCalledTimes(1);
    expect(lastSearch()).toEqual({
      query: "demo",
      version: "1.0.0",
      repository_key: "files",
      format: "generic",
      sort_by: "size_bytes",
      sort_order: "asc",
      page: 2,
      per_page: 20,
    });
    expect(screen.getByLabelText("Package Name")).toHaveValue("demo");
    expect(screen.getByLabelText("Version")).toHaveValue("1.0.0");
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows only the form without a search in the URL, and for the removed Property tab", () => {
    open("");
    expect(screen.queryByText("Results")).not.toBeInTheDocument();
    cleanup();
    open("tab=property");
    expect(screen.queryByText("Results")).not.toBeInTheDocument();
    expect(advancedSearch).not.toHaveBeenCalled();
  });

  it("sends nothing and leaves the URL alone while typing", async () => {
    const user = userEvent.setup();
    open("tab=package&q=demo");
    await screen.findByText("hit for demo");

    await user.type(screen.getByLabelText("Package Name"), "-tools");
    expect(advancedSearch).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");
    expect(await screen.findByText("hit for demo-tools")).toBeInTheDocument();
    expect(advancedSearch).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/search?tab=package&q=demo-tools", { scroll: false });
  });

  it("keeps paging, order and chips in the URL", async () => {
    const user = userEvent.setup();
    open("tab=package&q=demo&sort=name");
    await screen.findByText("hit for demo");

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(url.params.toString()).toBe("tab=package&q=demo&sort=name&page=2");
    await user.click(await screen.findByRole("button", { name: "generic" }));
    expect(url.params.toString()).toBe("tab=package&q=demo&facet_format=generic&sort=name");
    await user.click(
      await screen.findByRole("button", { name: "Sort descending, switch to ascending" })
    );
    expect(url.params.toString()).toBe(
      "tab=package&q=demo&facet_format=generic&sort=name&order=asc"
    );
    await waitFor(() =>
      expect(lastSearch()).toMatchObject({ format: "generic", sort_order: "asc", page: 1 })
    );
    expect(replace).toHaveBeenCalledTimes(3);
  });

  it("follows Back and links to another search while it is open", async () => {
    const user = userEvent.setup();
    open("tab=package&q=demo");
    await screen.findByText("hit for demo");
    await user.type(screen.getByLabelText("Package Name"), "-draft");

    navigate("tab=gavc&group=com.example&artifact=lib");
    await waitFor(() => expect(lastSearch()).toMatchObject({ path: "com/example/lib" }));
    expect(screen.getByLabelText("Group ID")).toHaveValue("com.example");

    navigate("q=other");
    expect(await screen.findByText("hit for other")).toBeInTheDocument();
    expect(screen.getByLabelText("Package Name")).toHaveValue("other");
    expect(replace).not.toHaveBeenCalled();
  });

  it("runs a checksum search from the URL", async () => {
    checksumSearch.mockResolvedValue([]);
    open("tab=checksum&checksum=abc&algorithm=md5");
    await waitFor(() =>
      expect(checksumSearch).toHaveBeenCalledWith({ checksum: "abc", algorithm: "md5" })
    );
  });

  it("asks the server again when Search is pressed, also for a search it has an answer for", async () => {
    const user = userEvent.setup();
    open("tab=package&q=demo");
    await screen.findByText("hit for demo");

    await user.click(mainSearchButton());
    await waitFor(() => expect(advancedSearch).toHaveBeenCalledTimes(2));
    expect(replace).not.toHaveBeenCalled();

    const name = await screen.findByLabelText("Package Name");
    await user.type(name, "2{Enter}");
    await screen.findByText("hit for demo2");
    await user.type(name, "{Backspace}{Enter}");
    await screen.findByText("hit for demo");
    expect(advancedSearch).toHaveBeenCalledTimes(4);
  });

  it("leads back from a page that does not exist", async () => {
    const user = userEvent.setup();
    advancedSearch.mockResolvedValue({
      items: [],
      pagination: { page: 9, per_page: 20, total: 3, total_pages: 1 },
      facets: { formats: [], repositories: [], content_types: [] },
    });
    open("tab=package&q=demo&page=9");

    expect(await screen.findByText("There are no results on this page.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(url.params.toString()).toBe("tab=package&q=demo");
  });
});
