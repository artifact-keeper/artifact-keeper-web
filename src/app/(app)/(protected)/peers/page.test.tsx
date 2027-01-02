// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
  triggerSync: vi.fn(),
}));
vi.mock("@/lib/api/replication", () => ({ peersApi: api }));

const auth = vi.hoisted(() => ({ isAdmin: true }));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: auth.isAdmin } }),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value?: string; onValueChange?: (v: string) => void; children: React.ReactNode }) => (
    <select value={value} onChange={(e) => onValueChange?.(e.target.value)}>{children}</select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}));

import PeersPage from "./page";

const peer = (name: string, status: string) => ({
  id: name,
  name,
  endpoint_url: "https://peer.example.com",
  status,
  region: null,
  cache_size_bytes: 0,
  cache_used_bytes: 0,
  is_local: false,
  last_heartbeat_at: null,
  last_sync_at: null,
  created_at: "2026-01-01T00:00:00Z",
});
const PEERS = [peer("a", "online"), peer("b", "offline"), peer("c", "degraded")];

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PeersPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

/** The number on a summary card. */
const card = (label: string) => screen.getByText(label, { selector: "p" }).nextElementSibling;

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAdmin = true;
  api.list.mockImplementation(async ({ status }: { status?: string }) => {
    const items = PEERS.filter((p) => !status || p.status === status);
    return { items, total: items.length };
  });
});
afterEach(() => cleanup());

describe("PeersPage status filter (#1513)", () => {
  it("keeps the cards on all peers while the table is filtered", async () => {
    const user = renderPage();
    await screen.findByText("a");
    await user.selectOptions(screen.getByRole("combobox"), "offline");
    await screen.findByText("b");
    expect(screen.queryByText("a")).not.toBeInTheDocument();
    expect(card("Total Peers")).toHaveTextContent("3");
    expect(card("Online")).toHaveTextContent("1");
  });

  it("says that no peer has the status instead of asking to register one", async () => {
    const user = renderPage();
    await screen.findByText("a");
    await user.selectOptions(screen.getByRole("combobox"), "syncing");
    expect(await screen.findByText("No peers with this status.")).toBeInTheDocument();
    expect(screen.queryByText("No peers")).not.toBeInTheDocument();
  });
});

describe("Register Peer dialog", () => {
  it("forgets the typed values, the API key too, after Cancel (#1514)", async () => {
    const user = renderPage();
    await user.click(screen.getByRole("button", { name: "Register Peer" }));
    await user.type(screen.getByLabelText("Name"), "west");
    await user.type(screen.getByLabelText("API Key"), "typed-key");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Register Peer" }));
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(screen.getByLabelText("API Key")).toHaveValue("");
  });
});

it("tells a non-admin that peers are visible to administrators only (#1472)", () => {
  auth.isAdmin = false;
  renderPage();
  expect(screen.getByText("Peers are visible to administrators only")).toBeInTheDocument();
  expect(screen.queryByText("Total Peers")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Register Peer" })).not.toBeInTheDocument();
  expect(api.list).not.toHaveBeenCalled();
});
