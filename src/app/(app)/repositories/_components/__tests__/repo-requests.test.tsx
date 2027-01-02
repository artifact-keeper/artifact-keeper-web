// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { NotificationsTabContent } from "../notifications-tab-content";
import { RepoSettingsTab } from "../repo-settings-tab";
import { RepositoriesContent } from "../repositories-content";
import { RoutingRulesSettings } from "../routing-rules-settings";
import RepositoryDetailPage from "../../[key]/page";

/** Made up for this run. */
const PASSWORD = crypto.randomUUID();

interface Sent {
  method: string;
  path: string;
  body: unknown;
}
/** Every request that changes something, in order. */
let sent: Sent[];
/** The repository the forms work on. */
let stored: Record<string, unknown>;
/** Further repositories in the list. */
let others: Record<string, unknown>[];
/** Its routing rules, or a server that cannot read them. */
let routingRules: { path_pattern: string; rewrite_to: string }[] | "fail";
/** The webhooks of the repository, or a server that cannot list them. */
let webhooks: Record<string, unknown>[] | "fail";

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
    const query = url.searchParams;
    const q = (query.get("q") ?? "").toLowerCase();
    const format = query.get("format");
    const found = [stored, ...others].filter(
      (r) => String(r.key).toLowerCase().includes(q) && (!format || r.format === format),
    );
    const page = Number(query.get("page") ?? 1);
    const perPage = Math.min(Number(query.get("per_page") ?? 20), 100);
    return json({
      items: found.slice((page - 1) * perPage, page * perPage),
      pagination: {
        page,
        per_page: perPage,
        total: found.length,
        total_pages: Math.ceil(found.length / perPage),
      },
    });
  }
  if (url.pathname === "/api/v1/repositories" && method === "POST") {
    return json({ ...stored, ...body, id: "new" }, 201);
  }
  if (url.pathname === own && method === "GET") return json(stored);
  if (url.pathname === own && method === "PATCH") {
    stored = { ...stored, ...body };
    return json(stored);
  }
  if (url.pathname === `${own}/upstream-auth`) {
    const authType = body?.auth_type;
    stored = {
      ...stored,
      upstream_auth_configured: authType !== "none",
      upstream_auth_type: authType === "none" ? undefined : authType,
    };
    return new Response(null, { status: 204 });
  }
  if (url.pathname === `${own}/cache-ttl`) {
    return json({ repository_key: stored.key, cache_ttl_seconds: 86400, ...body });
  }
  if (url.pathname === `${own}/routing-rules`) {
    if (routingRules === "fail") return json({ code: "INTERNAL", message: "Database is down" }, 500);
    if (method === "POST") routingRules = body?.rules as typeof routingRules;
    return json({ repository_key: stored.key, rules: routingRules });
  }
  if (url.pathname === "/api/v1/webhooks") {
    if (method === "POST") return json({ ...body, id: "w1", is_enabled: true }, 201);
    if (webhooks === "fail") return json({ code: "INTERNAL", message: "Database is down" }, 500);
    const page = Number(url.searchParams.get("page") ?? 1);
    const perPage = Math.min(Number(url.searchParams.get("per_page") ?? 20), 100);
    return json({
      items: webhooks.slice((page - 1) * perPage, page * perPage),
      total: webhooks.length,
    });
  }
  if (url.pathname.startsWith("/api/v1/webhooks/") && method === "DELETE" && webhooks !== "fail") {
    webhooks = webhooks.filter((w) => !url.pathname.endsWith(`/${w.id as string}`));
    return new Response(null, { status: 204 });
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
  others = [];
  webhooks = [];
  routingRules = [];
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

describe("npm scope policy (#1400)", () => {
  const unscoped = () => screen.getByRole("switch", { name: "Allow unscoped names" });
  const isOn = () => unscoped().getAttribute("aria-checked") === "true";
  const save = async () => {
    const before = sent.length;
    click("Save Changes");
    await waitFor(() => expect(sent).toHaveLength(before + 1));
    await waitFor(() => expect(screen.queryByText("You have unsaved changes")).toBeNull());
    return sent[before].body;
  };
  beforeEach(() => {
    Object.assign(stored, {
      format: "npm",
      repo_type: "remote",
      upstream_url: "https://registry.npmjs.org",
    });
  });

  it("shows what a repository without a policy allows, and never stores a choice nobody made", async () => {
    await openSettings();
    expect(isOn()).toBe(true);
    expect(screen.queryByText("You have unsaved changes")).toBeNull();

    // With a list and no stored choice the backend refuses unscoped names.
    type("Allowed scopes", "@acme");
    expect(isOn()).toBe(false);
    expect(await save()).toEqual({ npm_allowed_scopes: ["@acme"], npm_allowed_name_patterns: [] });

    type("Allowed scopes", "");
    expect(isOn()).toBe(true);
    expect(await save()).toEqual({ npm_allowed_scopes: [], npm_allowed_name_patterns: [] });
  });

  it("stores the switch once it was used", async () => {
    await openSettings();
    type("Allowed scopes", "@acme");
    fireEvent.click(unscoped());
    expect(await save()).toEqual({
      npm_allowed_scopes: ["@acme"],
      npm_allowed_name_patterns: [],
      npm_allow_unscoped: true,
    });
    fireEvent.click(unscoped());
    expect(await save()).toEqual({
      npm_allowed_scopes: ["@acme"],
      npm_allowed_name_patterns: [],
      npm_allow_unscoped: false,
    });
  });

  it("keeps a stored choice when a list is cleared", async () => {
    Object.assign(stored, { npm_allowed_scopes: ["@acme"], npm_allow_unscoped: true });
    await openSettings();
    expect(isOn()).toBe(true);
    type("Allowed scopes", "");
    expect(await save()).toEqual({
      npm_allowed_scopes: [],
      npm_allowed_name_patterns: [],
      npm_allow_unscoped: true,
    });
  });
});

describe("Debian settings (#1415)", () => {
  it("saves and clears the metadata of a hosted repository without the proxy filters", async () => {
    Object.assign(stored, { format: "debian", apt_origin: "acme", apt_label: "Acme" });
    await openSettings();
    expect(screen.queryByLabelText("Components")).toBeNull();
    type("Origin", "");
    type("Version", "12");
    click("Save Changes");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ apt_origin: "", apt_release_version: "12" });
  });

  it("saves the filters of a Remote without the metadata", async () => {
    Object.assign(stored, {
      format: "debian",
      repo_type: "remote",
      upstream_url: "https://deb.debian.org/debian",
    });
    await openSettings();
    expect(screen.queryByLabelText("Origin")).toBeNull();
    type("Components", "main, contrib");
    click("Save Changes");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({
      debian: { distribution_paths: [], components: ["main", "contrib"], architectures: [] },
    });
  });

  it("offers nothing for a Virtual", async () => {
    Object.assign(stored, { format: "debian", repo_type: "virtual" });
    await openSettings();
    expect(screen.queryByText("Debian / APT Configuration")).toBeNull();
  });
});

describe("routing rules (#1500)", () => {
  const a = { path_pattern: "a/(.+)", rewrite_to: "x/$1" };
  const b = { path_pattern: "b/(.+)", rewrite_to: "y/$1" };
  const c = { path_pattern: "c/(.+)", rewrite_to: "z/$1" };
  const edited = { ...a, rewrite_to: "typo/$1" };
  const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

  it("stores unsaved edits only with Save changes, never with Add or Remove", async () => {
    routingRules = [a, b];
    renderWithClient(<RoutingRulesSettings repository={stored as unknown as Repository} />);
    await screen.findByLabelText("Rule 2 path pattern");
    type("Path pattern", c.path_pattern);
    type("Rewrite to", c.rewrite_to);
    expect(button("Add rule").disabled).toBe(false);

    type("Rule 1 rewrite to", edited.rewrite_to);
    expect(screen.getByText(/Save or discard these changes/)).toBeTruthy();
    expect(button("Add rule").disabled).toBe(true);
    expect(button("Remove rule 2").disabled).toBe(true);

    click("Discard");
    expect(screen.getByLabelText("Rule 1 rewrite to")).toHaveProperty("value", a.rewrite_to);
    click("Add rule");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ rules: [a, b, c] });

    await waitFor(() => expect(button("Remove rule 2").disabled).toBe(false));
    click("Remove rule 2");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body).toEqual({ rules: [a, c] });

    await waitFor(() => expect(screen.queryByLabelText("Rule 3 rewrite to")).toBeNull());
    type("Rule 1 rewrite to", edited.rewrite_to);
    click("Save changes");
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2].body).toEqual({ rules: [edited, c] });
    await waitFor(() => expect(screen.queryByText("Discard")).toBeNull());
  });

  it("does not replace rules that could not be read", async () => {
    routingRules = "fail";
    renderWithClient(<RoutingRulesSettings repository={stored as unknown as Repository} />);
    await screen.findByText("Add rule");
    type("Path pattern", c.path_pattern);
    type("Rewrite to", c.rewrite_to);
    expect(button("Add rule").disabled).toBe(true);
  });
});

describe("the webhook list of a repository (#1518)", () => {
  it("counts and pages all webhooks, and leaves a page that became empty", async () => {
    webhooks = Array.from({ length: 21 }, (_, i) => ({
      id: `w${i + 1}`,
      name: `hook-${i + 1}`,
      url: "https://example.com",
      events: ["artifact_uploaded"],
      is_enabled: true,
      repository_id: "r1",
      created_at: "2026-01-01T00:00:00Z",
    }));
    renderWithClient(<NotificationsTabContent repositoryId="r1" />);
    expect(await screen.findByText("21 configured")).toBeTruthy();
    expect(screen.queryByText("hook-21")).toBeNull();

    click("Next page");
    expect(await screen.findByText("hook-21")).toBeTruthy();
    expect(screen.queryByText("hook-1")).toBeNull();
    expect(screen.getByText("21 configured")).toBeTruthy();

    click("Delete webhook");
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete Webhook" }),
    );
    expect(await screen.findByText("hook-1")).toBeTruthy();
    expect(screen.getByText("20 configured")).toBeTruthy();
  });

  it("does not call a failed request an empty list", async () => {
    webhooks = "fail";
    renderWithClient(<NotificationsTabContent repositoryId="r1" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Database is down");
    expect(screen.queryByText("No webhooks configured for this repository.")).toBeNull();

    webhooks = [];
    click("Retry");
    expect(await screen.findByText("No webhooks configured for this repository.")).toBeTruthy();
  });
});

describe("the Add Webhook dialog (#1496)", () => {
  it.each([
    ["Escape", () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })],
    ["the X", () => click("Close")],
  ])("forgets a typed secret when closed with %s", async (_name, close) => {
    renderWithClient(<NotificationsTabContent repositoryId="r1" />);
    await screen.findByText("No webhooks configured for this repository.");
    click("Add Webhook");
    type("Name", "first");
    type("Payload URL", "https://one.example.com");
    type(/^Secret/, PASSWORD);
    fireEvent.click(screen.getByLabelText("User Created"));
    close();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    click("Add Webhook");
    type("Name", "second");
    type("Payload URL", "https://two.example.com");
    fireEvent.click(screen.getByLabelText("Artifact Uploaded"));
    click("Create Webhook");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({
      name: "second",
      url: "https://two.example.com",
      events: ["artifact_uploaded"],
      repository_id: "r1",
    });
  });
});

describe("saving upstream credentials in the Edit dialog (#1443)", () => {
  it("shows them as configured and does not send them again", async () => {
    stored.repo_type = "remote";
    stored.upstream_url = "https://example.com";
    await openEditDialog();
    type("Description", "Changed");
    click("Configure");
    pick("basic", within(screen.getByRole("dialog")).getAllByRole("combobox"));
    type("Username", "alice");
    type("Password", PASSWORD);
    click("Save Authentication");

    expect(await screen.findByText("Authentication configured (Basic Auth)")).toBeTruthy();
    expect(screen.getByText("Upstream authentication updated")).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();

    click("Save Changes");
    await waitFor(() => expect(sent).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([
      {
        method: "PUT",
        path: "/api/v1/repositories/demo/upstream-auth",
        body: { auth_type: "basic", username: "alice", password: PASSWORD },
      },
      {
        method: "PATCH",
        path: "/api/v1/repositories/demo",
        body: { name: "Demo", description: "Changed" },
      },
    ]);
  });

  it("shows that they were removed", async () => {
    Object.assign(stored, {
      repo_type: "remote",
      upstream_url: "https://example.com",
      upstream_auth_configured: true,
      upstream_auth_type: "bearer",
    });
    await openEditDialog();
    click("Remove");
    click("Confirm Remove");
    expect(await screen.findByText("No authentication configured")).toBeTruthy();
    expect(sent.map((r) => r.body)).toEqual([{ auth_type: "none" }]);
  });
});

describe("creating a repository while the list shows something else (#1442)", () => {
  async function openCreateDialog() {
    renderWithClient(<RepositoriesContent />);
    await screen.findByRole("button", { name: "Edit demo" });
    click("Create Repository");
    return within(await screen.findByRole("dialog"));
  }

  it("offers members from every page and sends the chosen one", async () => {
    others = Array.from({ length: 120 }, (_, i) => {
      const key = `npm-${String(i).padStart(3, "0")}`;
      return { ...stored, id: key, key, name: key, format: "npm" };
    });
    const dialog = await openCreateDialog();
    const selects = dialog.getAllByRole("combobox");
    pick("npm", selects);
    pick("virtual", selects);
    fireEvent.click(await dialog.findByLabelText(/npm-119/));
    expect(dialog.getAllByRole("checkbox", { name: /npm-/ })).toHaveLength(120);

    type("Key", "npm-all");
    type("Name", "All of npm");
    fireEvent.click(dialog.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({
      format: "npm",
      repo_type: "virtual",
      member_repos: [{ repo_key: "npm-119", priority: 1 }],
    });
  });

  it("says that a key is taken although its repository is not on the page", async () => {
    others = Array.from({ length: 120 }, (_, i) => {
      const key = `repo-${String(i).padStart(3, "0")}`;
      return { ...stored, id: key, key, name: key };
    });
    const dialog = await openCreateDialog();
    type("Key", "Repo-119");
    expect(await dialog.findByText(/already taken/)).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Create" })).toHaveProperty("disabled", true);

    type("Key", "repo-1199");
    expect(dialog.queryByText(/already taken/)).toBeNull();
  });
});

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
