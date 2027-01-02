// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(() => cleanup());

const { mockListRejected } = vi.hoisted(() => ({ mockListRejected: vi.fn() }));
vi.mock("@/lib/api/promotion", () => ({
  promotionApi: {
    listStagingArtifacts: vi.fn(async () => ({
      items: [
        { id: "a1", name: "rejected.bin", checksum_sha256: "aa", size_bytes: 1, created_at: "2026-01-01" },
        { id: "a2", name: "replaced.bin", checksum_sha256: "new", size_bytes: 1, created_at: "2026-01-01" },
      ],
      pagination: { page: 1, per_page: 20, total: 2, total_pages: 1 },
    })),
    listRejectedContent: mockListRejected,
  },
}));
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: {
    get: vi.fn(async () => ({ id: "r1", key: "stg", name: "stg", format: "generic", storage_used_bytes: 0 })),
  },
}));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { is_admin: true } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./promotion-dialog", () => ({ PromotionDialog: () => null }));
vi.mock("./rejection-dialog", () => ({ RejectionDialog: () => null }));
vi.mock("./promotion-history", () => ({ PromotionHistory: () => null }));

import { StagingDetailContent } from "./staging-detail-content";

function renderContent() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <StagingDetailContent repoKey="stg" standalone />
    </QueryClientProvider>,
  );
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
