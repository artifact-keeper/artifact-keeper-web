// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import type { PeerInstance } from "@/lib/api/replication";

vi.mock("lucide-react", () => {
  const stub = (name: string) => {
    const Icon = (props: any) => <span data-testid={`icon-${name}`} {...props} />;
    Icon.displayName = name;
    return Icon;
  };
  return {
    RefreshCw: stub("RefreshCw"),
    Server: stub("Server"),
    Wifi: stub("Wifi"),
    Globe: stub("Globe"),
    Loader2: stub("Loader2"),
    Info: stub("Info"),
    AlertTriangle: stub("AlertTriangle"),
  };
});

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const READ_AT = new Date("2026-12-13T12:00:00Z").getTime();
let peers: PeerInstance[] = [];

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: any) => {
    if (opts.queryKey[0] === "peers") {
      return {
        data: { items: peers, total: peers.length },
        isLoading: false,
        isFetching: false,
        dataUpdatedAt: READ_AT,
      };
    }
    return { data: [], isLoading: false, isFetching: false };
  },
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("@/hooks/use-repositories", () => ({
  useRepositories: () => ({ data: { items: [], pagination: { total: 0 } } }),
}));

vi.mock("@/lib/api/replication", () => ({
  peersApi: {
    list: vi.fn(),
    getRepositories: vi.fn(),
    getConnections: vi.fn(),
    assignRepository: vi.fn(),
    unassignRepository: vi.fn(),
  },
}));

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: any) => <div>{children}</div>,
  TooltipTrigger: ({ children }: any) => <div>{children}</div>,
  TooltipContent: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: any) => <div>{children}</div>,
  TabsList: ({ children }: any) => <div>{children}</div>,
  TabsTrigger: ({ children }: any) => <button>{children}</button>,
  TabsContent: ({ children, value }: any) =>
    value === "overview" ? <div>{children}</div> : null,
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => <div>{children}</div>,
  SelectTrigger: ({ children }: any) => <div>{children}</div>,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => <div>{children}</div>,
  SelectItem: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("@/components/ui/progress", () => ({
  Progress: () => <div />,
}));

vi.mock("@/components/common/page-header", () => ({
  PageHeader: ({ title, actions }: any) => (
    <div>
      <h1>{title}</h1>
      {actions}
    </div>
  ),
}));

vi.mock("@/components/common/data-table", () => ({
  DataTable: () => null,
}));

import ReplicationPage from "../page";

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

function card(id = "p1") {
  return within(screen.getByTestId(`peer-card-${id}`));
}

describe("ReplicationPage peer failure signals (#1289)", () => {
  beforeEach(() => {
    peers = [];
  });
  afterEach(cleanup);

  it("a healthy peer shows no warning and its failure total", () => {
    peers = [
      { ...BASE, consecutive_failures: 0, backoff_until: null, transfer_failures_total: 2 },
    ];
    render(<ReplicationPage />);
    expect(card().queryByTestId("peer-failures")).toBeNull();
    expect(card().queryByTestId("peer-backoff")).toBeNull();
    expect(card().getByTestId("peer-transfer-failures")).toHaveTextContent(
      "Failed Transfers2",
    );
  });

  it("a failing peer gets a warning badge with the count in words", () => {
    peers = [
      { ...BASE, consecutive_failures: 3, backoff_until: null, transfer_failures_total: 7 },
    ];
    render(<ReplicationPage />);
    const badge = card().getByTestId("peer-failures");
    expect(badge).toHaveTextContent("3 failures in a row");
    expect(within(badge).getByTestId("icon-AlertTriangle")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(card().queryByTestId("peer-backoff")).toBeNull();
    expect(card().getByTestId("peer-transfer-failures")).toHaveTextContent("7");
  });

  it("a peer in backoff says until when, in local time", () => {
    const until = "2026-12-13T12:05:00Z";
    peers = [
      { ...BASE, consecutive_failures: 1, backoff_until: until, transfer_failures_total: 1 },
    ];
    render(<ReplicationPage />);
    expect(card().getByTestId("peer-failures")).toHaveTextContent("1 failure in a row");
    expect(card().getByTestId("peer-backoff")).toHaveTextContent(
      `Backing off until ${new Date(until).toLocaleString()}`,
    );
  });

  it("a backoff still running after the count reset shows on its own", () => {
    // A successful heartbeat probe resets the count but leaves backoff_until set
    const until = "2026-12-13T12:05:00Z";
    peers = [
      { ...BASE, consecutive_failures: 0, backoff_until: until, transfer_failures_total: 3 },
    ];
    render(<ReplicationPage />);
    expect(card().queryByTestId("peer-failures")).toBeNull();
    expect(card().getByTestId("peer-backoff")).toHaveTextContent(
      `Backing off until ${new Date(until).toLocaleString()}`,
    );
  });

  it("a backoff that ended before the peers were read is not shown", () => {
    peers = [
      {
        ...BASE,
        consecutive_failures: 0,
        backoff_until: "2026-12-13T11:59:00Z",
        transfer_failures_total: 1,
      },
    ];
    render(<ReplicationPage />);
    expect(card().queryByTestId("peer-backoff")).toBeNull();
    expect(card().queryByTestId("peer-failures")).toBeNull();
  });

  it("an older backend without the fields renders the card as before", () => {
    peers = [BASE, { ...BASE, id: "p2", name: "osl" }];
    render(<ReplicationPage />);
    for (const id of ["p1", "p2"]) {
      expect(card(id).queryByTestId("peer-failures")).toBeNull();
      expect(card(id).queryByTestId("peer-backoff")).toBeNull();
      expect(card(id).queryByTestId("peer-transfer-failures")).toBeNull();
      expect(card(id).getByText("Heartbeat")).toBeInTheDocument();
    }
  });

  it("only the failing peer is marked", () => {
    peers = [
      { ...BASE, consecutive_failures: 0, backoff_until: null, transfer_failures_total: 0 },
      {
        ...BASE,
        id: "p2",
        name: "osl",
        consecutive_failures: 4,
        backoff_until: "2026-12-13T13:00:00Z",
        transfer_failures_total: 4,
      },
    ];
    render(<ReplicationPage />);
    expect(card("p1").queryByTestId("peer-failures")).toBeNull();
    expect(card("p2").getByTestId("peer-failures")).toHaveTextContent("4 failures in a row");
    expect(card("p2").getByTestId("peer-backoff")).toBeInTheDocument();
  });
});
