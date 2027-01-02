// @vitest-environment jsdom
import type { ComponentType } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TooltipProvider } from "@/components/ui/tooltip";
import { SystemConfigProvider } from "@/providers/system-config-provider";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  usePathname: () => "/",
}));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "admin", is_admin: true },
    isAuthenticated: true,
    isLoading: false,
  }),
}));

/** What the server answers; everything unknown is an outage. */
let answers: Record<string, unknown> = {};
const NOT_FOUND = { code: "NOT_FOUND", message: "Repository not found" };
const fetchMock = vi.fn(async (input: Request | string | URL) => {
  const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost:3000");
  const body = answers[url.pathname];
  return new Response(JSON.stringify(body ?? { code: "INTERNAL_ERROR", message: "the backend broke" }), {
    status: body === undefined ? 500 : body === NOT_FOUND ? 404 : 200,
    headers: { "Content-Type": "application/json" },
  });
});

beforeAll(async () => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  // The real API clients; only `fetch` is replaced.
  vi.stubGlobal("fetch", fetchMock);
  const { client } = await import("@artifact-keeper/sdk/client");
  await import("@/lib/sdk-client");
  client.setConfig({ baseUrl: "http://localhost:3000", fetch: fetchMock as typeof fetch });
});
beforeEach(() => {
  answers = {};
});
afterEach(() => cleanup());

function renderPage(Page: ComponentType) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  render(
    <QueryClientProvider client={queryClient}>
      <SystemConfigProvider>
        <TooltipProvider>
          <Page />
        </TooltipProvider>
      </SystemConfigProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

type Loader = () => Promise<{ default: ComponentType }>;

/** Each page with the text it showed when its request had failed. */
const PAGES: [string, Loader, RegExp][] = [
  ["Dashboard", async () => ({ default: (await import("../_components/dashboard-content")).DashboardContent }), /no repositories yet|no cve data/i],
  ["Users", () => import("../(admin)/users/page"), /no users/i],
  ["Groups", () => import("../(admin)/groups/page"), /no groups/i],
  ["Permissions", () => import("../(admin)/permissions/page"), /no permissions/i],
  ["Service Accounts", () => import("../(admin)/service-accounts/page"), /no service accounts/i],
  ["Backups", () => import("../(admin)/backups/page"), /no backups|never/i],
  ["Approval Queue", () => import("../(admin)/approvals/page"), /no pending|have been reviewed/i],
  ["Security", () => import("../(admin)/security/page"), /no security scores/i],
  ["Security policies", () => import("../(admin)/security/policies/page"), /no security policies/i],
  ["DT projects", () => import("../(admin)/security/dt-projects/page"), /no dependency-track projects/i],
  ["Scan results", () => import("../(admin)/security/scans/page"), /no scan results/i],
  ["Scan queue", () => import("../(admin)/security/queue/page"), /queue is empty/i],
  ["Vulnerabilities", () => import("../(admin)/security/findings/page"), /nothing matches/i],
  ["Acknowledgements", () => import("../(admin)/security/acknowledgements/page"), /no decision/i],
  ["Proxy blocked", () => import("../(admin)/security/proxy-blocked/page"), /no proxied file/i],
  ["License policies", () => import("../(admin)/license-policies/page"), /no license policies/i],
  ["Quality gates", () => import("../(admin)/quality-gates/page"), /no quality gates/i],
  ["Quality checks", () => import("../(admin)/quality-checks/page"), /no quality-check results/i],
  ["Health dashboard", () => import("../(admin)/system-health/page"), /no repositories have/i],
  ["Monitoring", () => import("../(admin)/monitoring/page"), /no alert data|no health log/i],
  ["Telemetry", () => import("../(admin)/telemetry/page"), /no crash|disabled/i],
  ["Migration", () => import("../(admin)/migration/page"), /no connections/i],
  ["SSO", () => import("../(admin)/settings/sso/page"), /no oidc providers/i],
  ["CI OIDC", () => import("../(admin)/settings/sso/ci/page"), /no ci oidc/i],
  ["Signing keys", () => import("../(admin)/signing/page"), /no signing keys/i],
  ["Lifecycle", () => import("../(admin)/lifecycle/page"), /no lifecycle policies|never/i],
  ["Promotion rules", () => import("../(admin)/promotion-rules/page"), /no promotion rules/i],
  ["Sync policies", () => import("../(admin)/sync-policies/page"), /no sync policies/i],
  ["Age gate", () => import("../(admin)/age-gate/page"), /no .*releases in/i],
  ["Format handlers", () => import("../(admin)/format-handlers/page"), /no format handlers/i],
  ["Rate limits", () => import("../(admin)/rate-limits/page"), /no rate-limit exemptions/i],
  ["Audit log", () => import("../(admin)/audit/page"), /no audit events/i],
  ["Downloads", () => import("../(admin)/downloads/page"), /no downloads/i],
  ["Peers", () => import("../(protected)/peers/page"), /^no peers/i],
  ["Replication", () => import("../(protected)/replication/page"), /^no peers/i],
  ["Webhooks", () => import("../(protected)/webhooks/page"), /no webhooks/i],
  ["Plugins", () => import("../(protected)/plugins/page"), /no plugins/i],
  ["Access tokens", () => import("../(protected)/access-tokens/page"), /no access tokens/i],
  ["MCP servers", () => import("../mcp-servers/page"), /no mcp registries/i],
  ["Staging", () => import("../staging/page"), /no staging repositories/i],
  ["Packages", () => import("../packages/page"), /no packages found/i],
  ["Builds", () => import("../builds/page"), /no builds found|0 builds/i],
  ["Analytics", () => import("../(admin)/analytics/page"), /no data yet/i],
  ["Setup Guide", () => import("../setup/page"), /no repositories available/i],
];

describe("a page whose list request failed (#1384)", () => {
  it.each(PAGES)("%s shows an error with a retry", async (_name, load, empty) => {
    const { default: Page } = await load();
    renderPage(Page);

    const retry = await screen.findAllByRole("button", { name: "Retry" }, { timeout: 5000 });
    expect(retry.length).toBeGreaterThan(0);
    expect(screen.queryByText(empty)).not.toBeInTheDocument();
  }, 20_000);

  it("keeps the rows when only a refresh failed", async () => {
    const user = {
      is_active: true,
      is_admin: false,
      is_service_account: false,
      must_change_password: false,
      auth_provider: "local",
      created_at: "2026-01-01T00:00:00Z",
    };
    answers["/api/v1/users"] = {
      items: [{ ...user, id: "u2", username: "kept-user", email: "kept@example.com" }],
      pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
    };
    const { default: Page } = await import("../(admin)/users/page");
    const queryClient = renderPage(Page);
    await screen.findByText("kept-user");

    answers = {};
    await act(() => queryClient.invalidateQueries({ queryKey: ["admin-users"] }));

    expect(await screen.findByText(/couldn't refresh/i)).toBeInTheDocument();
    expect(screen.getByText("kept-user")).toBeInTheDocument();

    answers["/api/v1/users"] = {
      items: [{ ...user, id: "u3", username: "fresh-user", email: "fresh@example.com" }],
      pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
    };
    act(() => screen.getByRole("button", { name: "Retry" }).click());
    await screen.findByText("fresh-user");
    await waitFor(() => expect(screen.queryByText(/couldn't refresh/i)).not.toBeInTheDocument());
  });

  it.each([
    [
      "repository",
      async () => (await import("../repositories/_components/repo-detail-content")).RepoDetailContent,
      /^repository not found/i,
    ],
    [
      "staging repository",
      async () => (await import("../staging/_components/staging-detail-content")).StagingDetailContent,
      /^staging repository not found/i,
    ],
  ])("calls a %s missing only when the server says so", async (_name, load, missing) => {
    const Detail = await load();
    const Page = () => <Detail repoKey="libs" />;
    renderPage(Page);
    await screen.findByRole("button", { name: "Retry" }, { timeout: 5000 });
    expect(screen.queryByText(missing)).not.toBeInTheDocument();
    cleanup();

    answers["/api/v1/repositories/libs"] = NOT_FOUND;
    renderPage(Page);
    expect(await screen.findByText(missing, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  }, 20_000);
});
