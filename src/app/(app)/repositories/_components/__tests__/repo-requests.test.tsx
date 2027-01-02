// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

/**
 * What the repository forms really send: the components, the API modules and
 * the SDK client are the real ones, only `fetch` is replaced. It answers from
 * one stored repository and keeps to the backend's rules for an update, so an
 * omitted field stays and `null` clears.
 */

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ key: "demo" }),
}));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { is_admin: true } }),
}));
vi.mock("@/providers/system-config-provider", () => ({
  useSystemConfig: () => ({ config: {} }),
  useFeatureFlags: () => ({ guestAccessEnabled: true }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => true }));
vi.mock("../repo-list-item", () => ({
  RepoListItem: ({ repo, onEdit }: { repo: Repository; onEdit?: (r: Repository) => void }) => (
    <button onClick={() => onEdit?.(repo)}>Edit {repo.key}</button>
  ),
}));
vi.mock("../repo-detail-panel", () => ({ RepoDetailPanel: () => null }));

// Radix Select as a native <select>.
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, disabled, children }: {
    value?: string;
    onValueChange?: (v: string) => void;
    disabled?: boolean;
    children: React.ReactNode;
  }) => (
    <select value={value} disabled={disabled} onChange={(e) => onValueChange?.(e.target.value)}>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectGroup: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

import { client } from "@artifact-keeper/sdk/client";
import "@/lib/sdk-client";
import { repositoriesApi } from "@/lib/api/repositories";
import type { Repository } from "@/types";
import { RepoSettingsTab } from "../repo-settings-tab";
import { RepositoriesContent } from "../repositories-content";
import RepositoryDetailPage from "../../[key]/page";

interface Sent {
  method: string;
  path: string;
  body: unknown;
}
/** Every request that changes something, in order. */
let sent: Sent[];
/** The one repository on the server. */
let stored: Record<string, unknown>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function server(input: Request | string | URL, init?: RequestInit): Promise<Response> {
  const isRequest = input instanceof Request;
  const url = new URL(isRequest ? input.url : String(input), "http://localhost:3000");
  const method = (isRequest ? input.method : init?.method) ?? "GET";
  const text = isRequest ? await input.text() : String(init?.body ?? "");
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
  if (method !== "GET") sent.push({ method, path: url.pathname, body });

  const own = `/api/v1/repositories/${stored.key as string}`;
  if (url.pathname === "/api/v1/repositories" && method === "GET") {
    return json({
      items: [stored],
      pagination: { page: 1, per_page: 50, total: 1, total_pages: 1 },
    });
  }
  if (url.pathname === own && method === "GET") return json(stored);
  if (url.pathname === own && method === "PATCH") {
    stored = { ...stored, ...body };
    return json(stored);
  }
  if (url.pathname === `${own}/cache-ttl`) {
    return json({ repository_key: stored.key, cache_ttl_seconds: 86400, ...body });
  }
  return json({ code: "NOT_FOUND", message: "Not found" }, 404);
}

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  client.setConfig({ baseUrl: "http://localhost:3000", fetch: server as typeof fetch });
});

beforeEach(() => {
  router.replace.mockClear();
  vi.stubGlobal("fetch", server);
  sent = [];
  stored = {
    id: "r1",
    key: "demo",
    name: "Demo",
    description: "A repository",
    format: "generic",
    repo_type: "local",
    visibility: "private",
    is_public: false,
    storage_used_bytes: 0,
    quota_bytes: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderWithClient(ui: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

/** The Settings tab over the fetched repository, as the detail page shows it. */
function Settings() {
  const { data } = useQuery({
    queryKey: ["repository", "demo"],
    queryFn: () => repositoriesApi.get("demo"),
  });
  return data ? <RepoSettingsTab repository={data} /> : null;
}

async function openSettings() {
  renderWithClient(<Settings />);
  await screen.findByLabelText("Repository Key");
}

async function openEditDialog() {
  renderWithClient(<RepositoriesContent />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit demo" }));
  await screen.findByRole("dialog");
}

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
/** The `select` that offers `option`. */
const pick = (option: string, from = screen.getAllByRole("combobox")) => {
  const select = from.find((s) =>
    Array.from((s as HTMLSelectElement).options).some((o) => o.value === option),
  );
  fireEvent.change(select!, { target: { value: option } });
};

describe("renaming a repository in Settings (#1402)", () => {
  it("moves the page to the new key", async () => {
    renderWithClient(<RepositoryDetailPage />);
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Settings" }), { button: 0 });
    type("Repository Key", "demo-new");
    click("Save Changes");

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/repositories/demo-new"));
    expect(sent).toEqual([
      { method: "PATCH", path: "/api/v1/repositories/demo", body: { key: "demo-new" } },
    ]);
    expect(screen.queryByText("Repository not found")).toBeNull();
  });

  it("saves the cache TTL under the old key before the rename", async () => {
    stored.repo_type = "remote";
    stored.upstream_url = "https://example.com";
    await openSettings();
    await waitFor(() => expect(screen.getByLabelText(/Cache TTL/)).toHaveProperty("value", "86400"));
    type(/Cache TTL/, "3600");
    type("Repository Key", "demo-new");
    click("Save Changes");

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((r) => r.path)).toEqual([
      "/api/v1/repositories/demo/cache-ttl",
      "/api/v1/repositories/demo",
    ]);
  });
});

describe("package age policy (#1497)", () => {
  async function saveWithSwitchToggled() {
    const before = sent.length;
    fireEvent.click(screen.getByLabelText("Enable age policy"));
    click("Save Age Policy");
    await waitFor(() => expect(sent).toHaveLength(before + 1));
    // The form is settled again on the refetched repository.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save Age Policy" })).toHaveProperty("disabled", true),
    );
    return sent[before];
  }

  it.each([90, 20, 1441])("keeps a stored duration of %i minutes when switched off and on", async (minutes) => {
    stored.quarantine_enabled = true;
    stored.quarantine_duration_minutes = minutes;
    await openSettings();
    expect(screen.getByLabelText("Cooldown period")).toHaveProperty("value", String(minutes));

    const path = "/api/v1/repositories/demo";
    expect(await saveWithSwitchToggled()).toEqual({
      method: "PATCH",
      path,
      body: { quarantine_enabled: false, quarantine_duration_minutes: minutes },
    });
    expect(await saveWithSwitchToggled()).toEqual({
      method: "PATCH",
      path,
      body: { quarantine_enabled: true, quarantine_duration_minutes: minutes },
    });
  });

  it("does not store an emptied duration, and none where none was stored", async () => {
    stored.quarantine_enabled = true;
    stored.quarantine_duration_minutes = 90;
    await openSettings();
    type("Cooldown period", "");
    expect((await saveWithSwitchToggled()).body).toEqual({
      quarantine_enabled: false,
      quarantine_duration_minutes: 90,
    });

    cleanup();
    stored.quarantine_enabled = true;
    delete stored.quarantine_duration_minutes;
    await openSettings();
    expect((await saveWithSwitchToggled()).body).toEqual({ quarantine_enabled: false });
  });

  it("asks for a duration instead of turning a stored 0 into 3 days", async () => {
    stored.quarantine_enabled = false;
    stored.quarantine_duration_minutes = 0;
    await openSettings();
    fireEvent.click(screen.getByLabelText("Enable age policy"));
    expect(screen.getByText("Enter a cooldown period of at least one day.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save Age Policy" })).toHaveProperty("disabled", true);
  });
});

describe("storage quota", () => {
  const GB = 1024 ** 3;

  it("Settings removes a cleared quota (#1401)", async () => {
    stored.quota_bytes = 5 * GB;
    await openSettings();
    type("Storage Quota", "");
    click("Save Changes");

    await screen.findByText(/no quota set/);
    expect(sent).toEqual([
      { method: "PATCH", path: "/api/v1/repositories/demo", body: { quota_bytes: null } },
    ]);
    expect(screen.queryByText("You have unsaved changes")).toBeNull();
  });

  it("Settings does not take an invalid number for an empty field (#1401)", async () => {
    stored.quota_bytes = 5 * GB;
    await openSettings();
    type("Storage Quota", "-5");

    expect(screen.getByText(/Enter a positive number/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save Changes" })).toHaveProperty("disabled", true);
    expect(sent).toEqual([]);
  });

  it("the Edit dialog removes a cleared quota (#1401)", async () => {
    stored.quota_bytes = 5 * GB;
    await openEditDialog();
    type("Storage Quota", "");
    click("Save Changes");

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      method: "PATCH",
      path: "/api/v1/repositories/demo",
      body: { name: "Demo", description: "A repository", quota_bytes: null },
    });
  });

  it("the Edit dialog sends a new quota in bytes, and none when it was not changed (#1401)", async () => {
    stored.quota_bytes = 5 * GB;
    await openEditDialog();
    type("Storage Quota", "20");
    click("Save Changes");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toHaveProperty("quota_bytes", 20 * GB);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    cleanup();
    await openEditDialog();
    type("Name", "Renamed");
    click("Save Changes");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body).toEqual({ name: "Renamed", description: "A repository" });
  });

  it("an unrelated save leaves a quota that is not a whole number of MB alone (#1482)", async () => {
    stored.quota_bytes = 1_500_000_000;
    await openSettings();
    expect(screen.queryByText("You have unsaved changes")).toBeNull();
    type("Name", "Renamed");
    click("Save Changes");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ name: "Renamed" });

    cleanup();
    await openEditDialog();
    type("Description", "Changed");
    click("Save Changes");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body).toEqual({ name: "Renamed", description: "Changed" });
    expect(stored.quota_bytes).toBe(1_500_000_000);
  });
});
