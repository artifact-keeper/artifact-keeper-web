// @vitest-environment jsdom
import { type ComponentProps, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { useRepositoryLookup } from "@/hooks/use-repositories";
import type { Repository } from "@/types";
import { RepositoryPicker } from "../repository-picker";

/** What the server holds, in its order (by name). */
let stored: { id: string; key: string; name: string; format: string; repo_type: string }[] = [];
let broken = false;
/** The query strings of the listing requests, in order. */
let asked: string[] = [];

/** Filters and pages as `GET /api/v1/repositories` does. */
const fetchMock = vi.fn(async (input: Request | string | URL) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const p = url.searchParams;
  asked.push(url.search.slice(1));
  if (broken) return Response.json({ code: "INTERNAL_ERROR", message: "the backend broke" }, { status: 500 });
  const q = p.get("q")?.toLowerCase() ?? "";
  const type = p.get("type") ?? p.get("repo_type");
  const matching = stored.filter(
    (r) =>
      (r.key.includes(q) || r.name.toLowerCase().includes(q)) &&
      (!p.get("format") || r.format === p.get("format")) &&
      (!type || r.repo_type === type),
  );
  const page = Number(p.get("page") ?? 1);
  const perPage = Math.min(Number(p.get("per_page") ?? 20), 100);
  return Response.json({
    items: matching.slice((page - 1) * perPage, page * perPage),
    pagination: {
      page,
      per_page: perPage,
      total: matching.length,
      total_pages: Math.ceil(matching.length / perPage),
    },
  });
});

const repo = (key: string, repo_type = "local", format = "npm") => ({
  id: `id-${key}`,
  key,
  name: key,
  format,
  repo_type,
  is_public: true,
  visibility: "public",
  allow_anonymous_access: false,
  allow_public_with_upstream_credentials: false,
  public_with_upstream_credentials: false,
  upstream_auth_configured: false,
  upstream_url_has_credentials: false,
  curation_enabled: false,
  curation_default_action: "allow",
  has_trusted_gpg_key: false,
  promotion_only: false,
  repodata_depth: 0,
  repodata_depth_editable: false,
  storage_backend: "filesystem",
  storage_used_bytes: 0,
  versioning_enabled: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

beforeAll(async () => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
  // The real API client; only `fetch` is replaced.
  vi.stubGlobal("fetch", fetchMock);
  const { client } = await import("@artifact-keeper/sdk/client");
  await import("@/lib/sdk-client");
  client.setConfig({ baseUrl: "http://localhost:3000", fetch: fetchMock as typeof fetch });
});
beforeEach(() => {
  asked = [];
  broken = false;
  stored = Array.from({ length: 250 }, (_, i) => repo(`repo-${String(i).padStart(3, "0")}`));
});
afterEach(() => cleanup());

const wrap = (children: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

/** The picker with the state a page would hold. */
function show(props: Partial<ComponentProps<typeof RepositoryPicker>> = {}) {
  const onSelect = vi.fn();
  function Page() {
    const [value, setValue] = useState(props.value ?? "");
    return (
      <RepositoryPicker
        aria-label="Repository"
        {...props}
        value={value}
        onSelect={(r: Repository | null) => {
          onSelect(r);
          if (typeof value === "string") setValue(r?.[props.valueKind ?? "id"] ?? "");
          else if (r) setValue(new Set([...value, r.id]));
        }}
      />
    );
  }
  render(wrap(<Page />));
  return onSelect;
}

const trigger = () => screen.getByRole("combobox", { name: "Repository", hidden: true });
const searchBox = () => screen.findByRole("combobox", { name: "Search repositories" });

describe("RepositoryPicker (#1331)", () => {
  it("finds a repository past the first 100 with a debounced search on the server", async () => {
    const user = userEvent.setup();
    const onSelect = show();
    expect(asked).toEqual([]);

    await user.click(trigger());
    await screen.findByRole("option", { name: "repo-000" });
    expect(screen.queryByRole("option", { name: "repo-249" })).toBeNull();

    await user.type(await searchBox(), "repo-249");
    await user.click(await screen.findByRole("option", { name: "repo-249" }));
    expect(onSelect.mock.calls[0][0]).toMatchObject({ id: "id-repo-249", key: "repo-249" });
    expect(trigger()).toHaveTextContent("repo-249");
    // One request for the list and one for the finished word.
    expect(asked).toEqual(["page=1&per_page=100", "q=repo-249&page=1&per_page=100"]);

    // Still named when it is opened again and the list does not hold it.
    await user.click(trigger());
    await screen.findByRole("option", { name: "repo-000" });
    expect(trigger()).toHaveTextContent("repo-249");
  });

  it("reaches every repository without a search too, with the keyboard alone", async () => {
    const user = userEvent.setup();
    show();
    trigger().focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("option", { name: "repo-000" });
    await user.keyboard("{End}{Enter}");
    await screen.findByRole("option", { name: "repo-199" });
    await user.keyboard("{End}{Enter}");
    await screen.findByRole("option", { name: "repo-249" });
    expect(screen.queryByRole("option", { name: "Load more" })).toBeNull();
    await user.keyboard("{End}{Enter}");
    expect(trigger()).toHaveTextContent("repo-249");
    expect(screen.queryByRole("option", { hidden: true })).toBeNull();
  });

  it("asks once for each scope and shows the results together", async () => {
    stored = [repo("a", "local"), repo("b", "remote"), repo("c", "staging"), repo("d", "local", "pypi")];
    const user = userEvent.setup();
    show({
      scopes: [
        { format: "npm", repo_type: "local" },
        { format: "npm", repo_type: "staging" },
      ],
      filter: (r) => r.key !== "c",
    });
    await user.click(trigger());
    await screen.findByRole("option", { name: "a" });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["a"]);
    expect(asked).toHaveLength(2);
    expect(asked[0]).toMatch(/format=npm/);
    expect(asked[0]).toMatch(/type=local/);
    expect(asked[1]).toMatch(/type=staging/);
  });

  it("names a saved choice it has not loaded, and the choice of none", async () => {
    const user = userEvent.setup();
    const onSelect = show({ value: "id-old", valueLabel: "old-releases", noneLabel: "All repositories" });
    expect(trigger()).toHaveTextContent("old-releases");
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: "All repositories" }));
    expect(onSelect).toHaveBeenCalledWith(null);
    expect(trigger()).toHaveTextContent("All repositories");
  });

  it("stays open for several choices and counts them", async () => {
    const user = userEvent.setup();
    show({ value: new Set<string>() });
    await user.click(trigger());
    await user.click(await screen.findByRole("option", { name: "repo-001" }));
    await user.click(screen.getByRole("option", { name: "repo-002" }));
    expect(trigger()).toHaveTextContent("2 selected");
  });

  it("says that nothing matches, and that a request failed, with a retry", async () => {
    const user = userEvent.setup();
    show();
    broken = true;
    await user.click(trigger());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the repositories");
    expect(screen.queryByText("No repositories match.")).toBeNull();
    broken = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("option", { name: "repo-000" });

    await user.type(await searchBox(), "nothing-like-it");
    expect(await screen.findByText("No repositories match.")).toBeInTheDocument();
  });

  it("does not open while disabled", async () => {
    const user = userEvent.setup();
    show({ disabled: true });
    expect(trigger()).toBeDisabled();
    await user.click(trigger());
    expect(asked).toEqual([]);
  });
});

describe("useRepositoryLookup (#1331)", () => {
  function Names({ ids }: { ids: (string | null)[] }) {
    const repos = useRepositoryLookup(ids);
    return <p>{ids.map((id) => (id && repos.get(id)?.key) ?? "?").join(",")}</p>;
  }

  it("reads on until every id has its repository, and no further", async () => {
    render(wrap(<Names ids={["id-repo-003", null, "id-repo-150"]} />));
    expect(await screen.findByText("repo-003,?,repo-150")).toBeInTheDocument();
    expect(asked).toEqual(["page=1&per_page=100", "page=2&per_page=100"]);
  });

  it("stops at the last page for an id that is gone, and asks nothing without ids", async () => {
    render(wrap(<Names ids={["id-gone", "id-repo-001"]} />));
    await screen.findByText("?,repo-001");
    expect(asked).toHaveLength(3);
    cleanup();
    asked = [];
    render(wrap(<Names ids={[null]} />));
    await waitFor(() => expect(screen.getByText("?")).toBeInTheDocument());
    expect(asked).toEqual([]);
  });
});
