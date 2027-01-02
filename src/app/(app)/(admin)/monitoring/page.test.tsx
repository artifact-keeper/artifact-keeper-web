// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  getAlerts: vi.fn(),
  getHealthLog: vi.fn(),
  triggerCheck: vi.fn(),
  suppressAlert: vi.fn(),
}));
vi.mock("@/lib/api/monitoring", () => ({ monitoringApi: api }));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: true } }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import MonitoringPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  api.getAlerts.mockResolvedValue([
    { service_name: "trivy", current_status: "unhealthy", consecutive_failures: 3, suppressed_until: null },
  ]);
  api.getHealthLog.mockResolvedValue([]);
  api.suppressAlert.mockResolvedValue(undefined);
});
afterEach(cleanup);

async function openDialog() {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MonitoringPage />
    </QueryClientProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Suppress alerts for trivy" }));
  const hours = await screen.findByLabelText("Suppress for (hours)");
  return {
    user,
    button: screen.getByRole("button", { name: "Suppress" }),
    enter: async (value: string) => {
      await user.clear(hours);
      if (value) await user.type(hours, value);
    },
  };
}

describe("Suppress Alerts hours (#1481)", () => {
  it("refuses everything but whole hours from 1 to 168", async () => {
    const { button, enter } = await openDialog();
    for (const value of ["-3", "0", "0.5", "169", "300", ""]) {
      await enter(value);
      expect(button, `hours: "${value}"`).toBeDisabled();
    }
    expect(api.suppressAlert).not.toHaveBeenCalled();
  });

  it("suppresses for the hours entered", async () => {
    const { user, button, enter } = await openDialog();
    await enter("168");
    const before = Date.now();
    await user.click(button);
    await waitFor(() => expect(api.suppressAlert).toHaveBeenCalledTimes(1));
    const { service_name, until } = api.suppressAlert.mock.calls[0][0];
    expect(service_name).toBe("trivy");
    const hours = (new Date(until).getTime() - before) / 3_600_000;
    expect(hours).toBeGreaterThanOrEqual(168);
    expect(hours).toBeLessThan(168.1);
  });
});
