// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { api, getArtifact } = vi.hoisted(() => ({
  getArtifact: vi.fn(),
  api: { listPending: vi.fn(), listHistory: vi.fn(), approve: vi.fn(), reject: vi.fn() },
}));
vi.mock("@/lib/api/approvals", () => ({ approvalsApi: api }));
vi.mock("@/lib/api/artifacts", () => ({ artifactsApi: { getById: getArtifact } }));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => ({ user: { is_admin: true } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ApprovalsPage from "./page";

type Params = { page?: number; per_page?: number; status?: string };

/** Requests a1..aN, served in pages like the backend does. */
function served(count: number, { page = 1, per_page = 20 }: Params) {
  const ids = Array.from({ length: count }, (_, i) => `a${i + 1}`);
  return {
    items: ids.slice((page - 1) * per_page, page * per_page).map((id) => ({
      id,
      artifact_id: `artifact-${id}`,
      source_repository: "stg",
      target_repository: "rel",
      status: "pending",
      requested_by: "u1",
      requested_at: "2026-01-01T00:00:00Z",
    })),
    pagination: { page, per_page, total: count, total_pages: Math.ceil(count / per_page) },
  };
}

let pending = 0;

beforeEach(() => {
  vi.clearAllMocks();
  pending = 0;
  getArtifact.mockRejectedValue(new Error("gone"));
  api.listPending.mockImplementation(async (params: Params) => served(pending, params));
  api.listHistory.mockImplementation(async (params: Params) => served(0, params));
  api.reject.mockImplementation(async () => {
    pending -= 1;
  });
});
afterEach(() => cleanup());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ApprovalsPage />
    </QueryClientProvider>,
  );
}

describe("ApprovalsPage", () => {
  it("goes back to the last page that has requests (#1418)", async () => {
    pending = 21;
    renderPage();
    await screen.findByText("artifact-a1");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByText("artifact-a21");
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const confirm = (await screen.findAllByRole("button", { name: "Reject" })).at(-1)!;
    fireEvent.click(confirm);

    await waitFor(() => expect(api.reject).toHaveBeenCalled());
    expect(await screen.findByText("artifact-a1")).toBeInTheDocument();
    expect(screen.queryByText("No pending approvals")).not.toBeInTheDocument();
  });

  it("counts all approved and rejected requests before History is opened (#1507)", async () => {
    api.listHistory.mockImplementation(async (params: Params) =>
      served(params.status === "approved" ? 31 : 24, params),
    );
    renderPage();
    expect(await screen.findByText("31")).toBeInTheDocument();
    expect(await screen.findByText("24")).toBeInTheDocument();
  });

  it("names the artifact and the people in the table and the dialog (#1419)", async () => {
    getArtifact.mockResolvedValue({ name: "billing-api", version: "2.4.1", path: "billing-api/2.4.1/app.tgz" });
    api.listPending.mockImplementation(async (params: Params) => {
      const answer = served(1, params);
      return { ...answer, items: answer.items.map((r) => ({ ...r, requested_by_username: "casey" })) };
    });
    renderPage();
    expect(await screen.findByText("billing-api 2.4.1")).toBeInTheDocument();
    expect(screen.getByText("casey")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByRole("dialog");
    expect(screen.getAllByText("billing-api 2.4.1")).toHaveLength(2);
    expect(screen.getAllByText("casey")).toHaveLength(2);
    expect(screen.queryByText("artifact-a1")).not.toBeInTheDocument();
  });
});
