// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(() => cleanup());

const { mockIsAdmin, mockListRejected, mockListArtifacts } = vi.hoisted(() => ({
  mockIsAdmin: { current: true },
  mockListRejected: vi.fn(),
  mockListArtifacts: vi.fn(),
}));
vi.mock("@/lib/api/promotion", () => ({
  promotionApi: {
    listStagingArtifacts: mockListArtifacts,
    listRejectedContent: mockListRejected,
  },
}));
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: {
    get: vi.fn(async () => ({ id: "r1", key: "stg", name: "stg", format: "generic", storage_used_bytes: 0 })),
  },
}));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { is_admin: mockIsAdmin.current } }),
}));
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./promotion-dialog", () => ({ PromotionDialog: () => null }));
vi.mock("./rejection-dialog", () => ({ RejectionDialog: () => null }));
vi.mock("./promotion-history", () => ({ PromotionHistory: () => null }));

import { StagingDetailContent } from "./staging-detail-content";
import { StagingDetailPanel } from "./staging-detail-panel";

const ARTIFACTS = [
  { id: "a1", name: "rejected.bin", checksum_sha256: "aa", size_bytes: 1, created_at: "2026-01-01" },
  { id: "a2", name: "replaced.bin", checksum_sha256: "new", size_bytes: 1, created_at: "2026-01-01" },
];

beforeEach(() => {
  mockListArtifacts.mockReset().mockResolvedValue({
    items: ARTIFACTS,
    pagination: { page: 1, per_page: 20, total: 2, total_pages: 1 },
  });
  mockListRejected.mockReset().mockResolvedValue(new Set());
});

/** Two pages with one artifact each. */
function mockTwoPages() {
  mockListArtifacts.mockImplementation(async (_key: string, { page }: { page: number }) => ({
    items: [ARTIFACTS[page - 1]],
    pagination: { page, per_page: 20, total: 21, total_pages: 2 },
  }));
}

function renderContent(ui = <StagingDetailContent repoKey="stg" standalone />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(ui, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

describe("StagingDetailContent (artifact-keeper#7654)", () => {
  it("marks an artifact rejected only while it holds the rejected bytes", async () => {
    mockListRejected.mockResolvedValue(new Set(["a1:aa", "a2:old"]));
    renderContent();
    expect(await screen.findByText("Rejected")).toBeInTheDocument();
    expect((await screen.findByText("rejected.bin")).closest("tr")).toHaveTextContent("Rejected");
    expect(screen.getByText("replaced.bin").closest("tr")).toHaveTextContent("Pending");
  });

  it("still lists the artifacts when the history cannot be read", async () => {
    mockListRejected.mockRejectedValue(new Error("404"));
    renderContent();
    expect((await screen.findByText("rejected.bin")).closest("tr")).toHaveTextContent("Pending");
  });
});

describe("StagingDetailPanel (#1429)", () => {
  it("starts on page 1 with an empty search when another repository is chosen", async () => {
    mockTwoPages();
    const { rerender } = renderContent(<StagingDetailPanel repoKey="big" />);
    fireEvent.change(await screen.findByPlaceholderText("Search artifacts..."), { target: { value: "bin" } });
    await screen.findByText("rejected.bin");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("replaced.bin");

    rerender(<StagingDetailPanel repoKey="small" />);
    await waitFor(() => expect(mockListArtifacts.mock.calls.some(([key]) => key === "small")).toBe(true));
    expect(mockListArtifacts.mock.calls.find(([key]) => key === "small")?.[1].page).toBe(1);
    expect(await screen.findByPlaceholderText("Search artifacts...")).toHaveValue("");
  });
});

describe("StagingDetailContent selection (#1511)", () => {
  it("clears the selection when the page or the search changes", async () => {
    mockTwoPages();
    renderContent();
    fireEvent.click(await screen.findByLabelText("Select rejected.bin"));
    expect(screen.getByRole("button", { name: "Reject (1)" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("replaced.bin");
    expect(screen.getByRole("button", { name: "Reject (0)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Promote (0)" })).toBeDisabled();

    fireEvent.click(screen.getByLabelText("Select replaced.bin"));
    fireEvent.change(screen.getByPlaceholderText("Search artifacts..."), { target: { value: "r" } });
    fireEvent.change(screen.getByPlaceholderText("Search artifacts..."), { target: { value: "" } });
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await screen.findByText("replaced.bin");
    expect(screen.getByLabelText("Select replaced.bin")).not.toBeChecked();
  });
});

describe("StagingDetailContent search (#1430)", () => {
  it("searches the whole path and does not call a repository without matches empty", async () => {
    renderContent();
    await screen.findByText("rejected.bin");
    mockListArtifacts.mockResolvedValue({
      items: [],
      pagination: { page: 1, per_page: 20, total: 0, total_pages: 0 },
    });
    fireEvent.change(screen.getByPlaceholderText("Search artifacts..."), { target: { value: "bee-1" } });
    expect(await screen.findByText("No artifacts match your search.")).toBeInTheDocument();
    expect(mockListArtifacts).toHaveBeenLastCalledWith("stg", { page: 1, per_page: 20, q: "bee-1" });
  });
});

describe("StagingDetailContent status (#1431)", () => {
  it("names the last promotion, unless the content was rejected", async () => {
    const promotion = { target_repo_key: "release", promoted_at: "2026-02-01", status: "promoted" };
    const row = (id: string, over: object) => ({ ...ARTIFACTS[0], id, name: id, ...over });
    mockListArtifacts.mockResolvedValue({
      items: [
        row("promoted", { last_promotion: promotion }),
        row("hidden-target", { last_promotion: { ...promotion, target_repo_key: null } }),
        row("rejected-later", { last_promotion: promotion }),
        // uploaded metadata says nothing about a review
        row("untouched", { metadata: { policy_status: "passing" } }),
      ],
      pagination: { page: 1, per_page: 20, total: 4, total_pages: 1 },
    });
    mockListRejected.mockResolvedValue(new Set(["rejected-later:aa"]));
    renderContent();
    await screen.findByText("Rejected");
    const status = (name: string) => screen.getByText(name).closest("tr")?.children[5].textContent;
    expect(status("promoted")).toBe("Promoted to release");
    expect(status("hidden-target")).toBe("Promoted");
    expect(status("rejected-later")).toBe("Rejected");
    expect(status("untouched")).toBe("Pending");
  });
});

describe("StagingDetailContent for a non-admin (#1517)", () => {
  afterEach(() => {
    mockIsAdmin.current = true;
  });

  it("says who can promote instead of offering buttons that end in 403", async () => {
    mockIsAdmin.current = false;
    renderContent();
    await screen.findByText("rejected.bin");
    expect(screen.queryByRole("button", { name: /^(Promote|Reject) \(/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Only administrators can promote or reject/)).toBeInTheDocument();
  });
});
