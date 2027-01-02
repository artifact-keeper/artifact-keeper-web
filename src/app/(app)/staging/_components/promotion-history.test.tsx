// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

vi.mock("@/lib/api/promotion", () => ({
  promotionApi: {
    getPromotionHistory: vi.fn(async () => ({
      items: [],
      pagination: { page: 1, per_page: 20, total: 0, total_pages: 0 },
    })),
  },
}));

import { PromotionHistory } from "./promotion-history";

afterEach(() => cleanup());

describe("PromotionHistory status filter (#1516)", () => {
  it("offers only recorded states and does not call a filtered list empty history", async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PromotionHistory repoKey="stg" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("No promotion history yet.")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Filter by status"));
    expect(screen.queryByRole("option", { name: "Pending Approval" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Rejected" }));
    expect(await screen.findByText("No entries match this filter.")).toBeInTheDocument();
    expect(screen.queryByText("No promotion history yet.")).not.toBeInTheDocument();
  });
});
