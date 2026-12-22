// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import type { PeerInstance } from "@/lib/api/replication";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const READ_AT = new Date("2026-12-13T12:00:00Z").getTime();
let peers: PeerInstance[] = [];

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: { items: peers, pagination: { total: peers.length } },
    isLoading: false,
    isFetching: false,
    dataUpdatedAt: READ_AT,
  }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("@/lib/api/replication", () => ({
  peersApi: { list: vi.fn() },
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => <div>{children}</div>,
  SelectTrigger: ({ children }: any) => <div>{children}</div>,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => <div>{children}</div>,
  SelectItem: ({ children }: any) => <div>{children}</div>,
}));

import PeersPage from "../page";

const BASE: PeerInstance = {
  id: "p1",
  name: "zur",
  endpoint_url: "https://zur.example.com",
  status: "online",
  region: null,
  cache_size_bytes: 0,
  cache_used_bytes: 0,
  is_local: false,
  last_heartbeat_at: null,
  last_sync_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

function row(name: string) {
  return within(screen.getByText(name).closest("tr")!);
}

describe("PeersPage peer failure signals (#1289)", () => {
  beforeEach(() => {
    peers = [];
  });
  afterEach(cleanup);

  it("marks only the failing peer in the table", () => {
    const until = "2026-12-13T13:00:00Z";
    peers = [
      { ...BASE, consecutive_failures: 0, backoff_until: null, transfer_failures_total: 0 },
      {
        ...BASE,
        id: "p2",
        name: "osl",
        consecutive_failures: 4,
        backoff_until: until,
        transfer_failures_total: 4,
      },
    ];
    render(<PeersPage />);
    expect(row("zur").queryByTestId("peer-failures")).toBeNull();
    expect(row("zur").queryByTestId("peer-backoff")).toBeNull();
    expect(row("osl").getByTestId("peer-failures")).toHaveTextContent("4 failures in a row");
    expect(row("osl").getByTestId("peer-backoff")).toHaveTextContent(
      `Backing off until ${new Date(until).toLocaleString()}`,
    );
  });

  it("an older backend without the fields shows only the status", () => {
    peers = [BASE];
    render(<PeersPage />);
    expect(row("zur").queryByTestId("peer-failures")).toBeNull();
    expect(row("zur").queryByTestId("peer-backoff")).toBeNull();
  });
});
