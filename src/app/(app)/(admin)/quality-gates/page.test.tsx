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

const { mockToastError, api } = vi.hoisted(() => ({
  mockToastError: vi.fn(),
  api: { listGates: vi.fn(), getHealthDashboard: vi.fn(), createGate: vi.fn(), updateGate: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mockToastError } }));
vi.mock("@/lib/api/quality-gates", () => ({ qualityGatesApi: api }));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: true } }),
}));

import QualityGatesPage from "./page";

const GATE = {
  id: "g1",
  name: "Release gate",
  description: "Old text",
  min_health_score: 80,
  max_high_issues: 3,
  required_checks: [],
  enforce_on_promotion: true,
  enforce_on_download: false,
  action: "warn",
  is_enabled: true,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <QualityGatesPage />
    </QueryClientProvider>,
  );
}

async function openEdit() {
  renderPage();
  fireEvent.click(await screen.findByLabelText("Edit gate Release gate"));
  await screen.findByLabelText("Description");
}

beforeEach(() => {
  vi.clearAllMocks();
  api.listGates.mockResolvedValue([GATE]);
  api.getHealthDashboard.mockResolvedValue(null);
  api.createGate.mockResolvedValue(GATE);
  api.updateGate.mockResolvedValue(GATE);
});
afterEach(() => cleanup());

describe("QualityGatesPage", () => {
  it("sends null for an emptied description and limit (artifact-keeper#7681)", async () => {
    await openEdit();
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("High"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(api.updateGate).toHaveBeenCalled());
    expect(api.updateGate.mock.calls[0][1]).toMatchObject({
      description: null,
      max_high_issues: null,
      min_health_score: 80,
    });
  });

  it.each([
    ["Health Score", "101", "Health Score must be a whole number from 0 to 100"],
    ["Metadata Score", "-1", "Metadata Score must be a whole number from 0 to 100"],
    ["High", "-5", "Maximum High issues must be a whole number, 0 or more"],
    ["High", "1.5", "Maximum High issues must be a whole number, 0 or more"],
  ])("does not save %s = %s (artifact-keeper#7705)", async (label, value, message) => {
    await openEdit();
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    expect(mockToastError).toHaveBeenCalledWith(message);
    expect(api.updateGate).not.toHaveBeenCalled();
  });

  it("checks the limits of a new gate too, and accepts the bounds (artifact-keeper#7705)", async () => {
    renderPage();
    await screen.findByText("Release gate");
    fireEvent.click(screen.getByRole("button", { name: /new gate/i }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "New" } });
    fireEvent.change(screen.getByLabelText("Quality Score"), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: /^create/i }));
    expect(mockToastError).toHaveBeenCalled();
    expect(api.createGate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Quality Score"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Critical"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: /^create/i }));
    await waitFor(() => expect(api.createGate).toHaveBeenCalled());
    expect(api.createGate.mock.calls[0][0]).toMatchObject({
      min_quality_score: 100,
      max_critical_issues: 0,
    });
  });

  it("offers the checks the backend runs and lets an unknown stored one be removed (#1417)", async () => {
    api.listGates.mockResolvedValue([{ ...GATE, required_checks: ["security"] }]);
    await openEdit();
    expect(screen.queryByLabelText("License")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("security (no such check)"));
    fireEvent.click(screen.getByLabelText("Metadata completeness"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(api.updateGate).toHaveBeenCalled());
    expect(api.updateGate.mock.calls[0][1]).toMatchObject({
      required_checks: ["metadata_completeness"],
    });
  });
});
