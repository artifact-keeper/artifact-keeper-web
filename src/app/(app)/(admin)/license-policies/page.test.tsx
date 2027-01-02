// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import type { LicensePolicy } from "@/types/sbom";
import LicensePoliciesPage from "./page";

const { api } = vi.hoisted(() => ({
  api: { listPolicies: vi.fn(), upsertPolicy: vi.fn(), deletePolicy: vi.fn() },
}));
vi.mock("@/lib/api/sbom", () => ({ sbomApi: api }));
vi.mock("@/lib/sdk-client", () => ({}));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: true } }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const policy: LicensePolicy = {
  id: "p1", repository_id: "repo-1", name: "no-gpl", description: null,
  allowed_licenses: [], denied_licenses: ["GPL-3.0"], allow_unknown: true,
  action: "block", is_enabled: true, created_at: "2026-09-01T00:00:00Z", updated_at: null,
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(<QueryClientProvider client={client}><LicensePoliciesPage /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Radix Select uses these when it opens the options list.
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  api.listPolicies.mockResolvedValue([policy]);
  api.upsertPolicy.mockResolvedValue(policy);
});
afterEach(cleanup);

// The backend upserts on (repository_id, name), so both must be the opened policy's.
describe("License policy edits stay on the opened policy (#1354)", () => {
  it("saves the edit dialog under the policy's own repository and name", async () => {
    // A stored name can carry spaces the form would trim on create.
    api.listPolicies.mockResolvedValue([{ ...policy, name: "no-gpl " }]);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText("no-gpl"));

    expect(await screen.findByLabelText("Name")).toBeDisabled();
    await user.click(screen.getByLabelText("Enabled"));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(api.upsertPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ repository_id: "repo-1", name: "no-gpl ", is_enabled: false }),
    ));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Policy updated"));
  });

  it("sends the repository when the row button disables a policy", async () => {
    const user = userEvent.setup();
    renderPage();
    const row = (await screen.findByText("no-gpl")).closest("tr")!;
    // Row buttons: edit, enable/disable, delete.
    await user.click(within(row).getAllByRole("button")[1]);
    await waitFor(() => expect(api.upsertPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ repository_id: "repo-1", name: "no-gpl", is_enabled: false }),
    ));
  });

  it("creates a global policy with the typed name", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Create Policy" }));
    await user.type(await screen.findByLabelText("Name"), " new-policy ");
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Create Policy" }),
    );
    await waitFor(() => expect(api.upsertPolicy).toHaveBeenCalledTimes(1));
    const [request] = api.upsertPolicy.mock.calls[0];
    expect(request.name).toBe("new-policy");
    expect(request.repository_id).toBeUndefined();
  });
});

it("explains the scope of Block and submits the existing action (#1411)", async () => {
  const user = userEvent.setup();
  api.listPolicies.mockResolvedValue([]);
  renderPage();

  await user.click((await screen.findAllByRole("button", { name: "Create Policy" }))[0]);
  const dialog = within(await screen.findByRole("dialog"));
  const action = dialog.getByRole("combobox", { name: "Action on Violation" });
  expect(action).toHaveAccessibleDescription(
    /Hosted downloads are unaffected.*Remote downloads.*backend supports license enforcement.*Scan on proxy download/
  );

  await user.click(action);
  await user.click(await screen.findByRole("option", { name: "Block (refuse promotion)" }));
  await user.type(dialog.getByLabelText("Name"), "License review");
  await user.click(dialog.getByRole("button", { name: "Create Policy" }));
  await waitFor(() =>
    expect(api.upsertPolicy).toHaveBeenCalledWith(expect.objectContaining({ action: "block" })),
  );
});
