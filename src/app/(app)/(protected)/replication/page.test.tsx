// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  getRepositories: vi.fn(),
  assignRepository: vi.fn(),
  getConnections: vi.fn(),
}));
vi.mock("@/lib/api/replication", () => ({ peersApi: api }));

vi.mock("@/hooks/use-repositories", () => ({
  useRepositories: () => ({
    data: { items: [{ id: "r1", key: "libs", format: "generic" }], pagination: { total: 1 } },
  }),
}));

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

import ReplicationPage from "./page";

const PEER = {
  id: "p1",
  name: "peer-a",
  endpoint_url: "https://peer.example.com",
  status: "online",
  region: null,
  cache_size_bytes: 0,
  cache_used_bytes: 0,
  is_local: false,
  last_heartbeat_at: null,
  last_sync_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

const SUB = {
  repository_id: "r1",
  replication_mode: "push",
  sync_enabled: true,
  replication_schedule: "0 0 3 * * *",
  replication_filter: { exclude_patterns: ["secret/*"] },
};

async function openSubscriptions() {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReplicationPage />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole("tab", { name: "Subscriptions" }));
  await screen.findByRole("option", { name: /peer-a/ });
  await user.selectOptions(screen.getByRole("combobox"), "p1");
  const row = (await screen.findByText("libs")).closest("tr")!;
  return { user, row };
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAdmin = true;
  api.list.mockResolvedValue({ items: [PEER], total: 1 });
  api.getRepositories.mockResolvedValue([SUB]);
  api.assignRepository.mockResolvedValue(undefined);
});
afterEach(() => cleanup());

describe("ReplicationPage subscriptions", () => {
  it("keeps the stored schedule and filter when the mode changes (#1433)", async () => {
    const { user, row } = await openSubscriptions();
    await user.selectOptions(within(row).getByRole("combobox"), "mirror");
    await user.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.assignRepository).toHaveBeenCalledWith("p1", {
        repository_id: "r1",
        sync_enabled: true,
        replication_mode: "mirror",
        replication_schedule: "0 0 3 * * *",
        replication_filter: { exclude_patterns: ["secret/*"] },
      }),
    );
  });

  it("does not save when the stored settings cannot be read (#1433)", async () => {
    api.getRepositories.mockResolvedValueOnce([SUB]).mockRejectedValue(new Error("unavailable"));
    const { user, row } = await openSubscriptions();
    await user.selectOptions(within(row).getByRole("combobox"), "mirror");
    await user.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("unavailable"));
    expect(api.assignRepository).not.toHaveBeenCalled();
  });

  it("does not show repositories as unassigned when the subscriptions did not load (#1384)", async () => {
    api.getRepositories.mockRejectedValueOnce(new Error("unavailable"));
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ReplicationPage />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("tab", { name: "Subscriptions" }));
    await screen.findByRole("option", { name: /peer-a/ });
    await user.selectOptions(screen.getByRole("combobox"), "p1");

    expect(await screen.findByText("unavailable")).toBeInTheDocument();
    expect(screen.queryByText("libs")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("libs")).toBeInTheDocument();
  });

  it("drops the Save button and shows the server value after a save (#1512)", async () => {
    const { user, row } = await openSubscriptions();
    api.assignRepository.mockImplementation(async () => {
      api.getRepositories.mockResolvedValue([{ ...SUB, replication_mode: "mirror" }]);
    });
    await user.selectOptions(within(row).getByRole("combobox"), "mirror");
    await user.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(row).queryByRole("button", { name: "Save" })).not.toBeInTheDocument());
    expect(within(row).getByRole("combobox")).toHaveValue("mirror");
  });

  it("keeps the Save button when the save fails (#1512)", async () => {
    api.assignRepository.mockRejectedValue(new Error("refused"));
    const { user, row } = await openSubscriptions();
    await user.selectOptions(within(row).getByRole("combobox"), "mirror");
    await user.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("refused"));
    expect(within(row).getByRole("button", { name: "Save" })).toBeInTheDocument();
  });
});

it("tells a non-admin that peers are visible to administrators only (#1472)", () => {
  auth.isAdmin = false;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReplicationPage />
    </QueryClientProvider>,
  );
  expect(screen.getByText("Peers are visible to administrators only")).toBeInTheDocument();
  expect(screen.queryByText("Total Peers")).not.toBeInTheDocument();
  expect(api.list).not.toHaveBeenCalled();
});
