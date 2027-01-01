// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { sbomApi } from "@/lib/api/sbom";
import LicensePoliciesPage from "./page";

vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: true } }),
}));
vi.mock("@/lib/api/sbom", () => ({
  sbomApi: {
    listPolicies: vi.fn().mockResolvedValue([]),
    upsertPolicy: vi.fn().mockResolvedValue({}),
  },
}));

beforeAll(() => {
  // Radix Select uses these browser APIs when opening the options list.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

afterEach(cleanup);

it("explains the scope of Block and submits the existing action (#1411)", async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LicensePoliciesPage />
    </QueryClientProvider>
  );

  await user.click(screen.getAllByRole("button", { name: "Create Policy" })[0]);
  const dialog = within(await screen.findByRole("dialog"));
  const action = dialog.getByRole("combobox", { name: "Action on Violation" });
  expect(action).toHaveAccessibleDescription(
    /Hosted downloads are unaffected.*Remote downloads.*backend supports license enforcement.*Scan on proxy download/
  );

  await user.click(action);
  await user.click(await screen.findByRole("option", { name: "Block (refuse promotion)" }));
  await user.type(dialog.getByLabelText("Name"), "License review");
  await user.click(dialog.getByRole("button", { name: "Create Policy" }));
  expect(sbomApi.upsertPolicy).toHaveBeenCalledWith(
    expect.objectContaining({ action: "block" })
  );
});
