// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Repository } from "@/types";
import { ApiError } from "@/lib/api/fetch";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => cleanup());

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const mockGet = vi.fn();
const mockSet = vi.fn();
vi.mock("@/lib/api/upstream-limits", () => ({
  upstreamLimitsApi: {
    get: (...args: unknown[]) => mockGet(...args),
    set: (...args: unknown[]) => mockSet(...args),
  },
}));

const mockHealth = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: () => mockHealth() },
}));

// A native <select> in place of the Radix one, so the unit can be picked without portals
vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    disabled,
    children,
  }: {
    value?: string;
    onValueChange?: (v: string) => void;
    disabled?: boolean;
    children: React.ReactNode;
  }) => {
    // The trigger carries the accessible name
    const trigger = React.Children.toArray(children).find(
      (c): c is React.ReactElement<{ "aria-label"?: string }> =>
        React.isValidElement(c) && "aria-label" in (c.props as object)
    );
    return (
      <select
        value={value}
        disabled={disabled}
        aria-label={trigger?.props["aria-label"]}
        onChange={(e) => onValueChange?.(e.target.value)}
      >
        {children}
      </select>
    );
  },
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

import { UpstreamLimitsSettings } from "./upstream-limits-settings";
import { toast } from "sonner";

const GiB = 1024 ** 3;

const LIMITS = {
  repository_key: "npm-remote",
  max_object_bytes: 2 * GiB,
  bytes_per_day: 500 * GiB,
  bytes_today: 125 * GiB,
  resets_at: "2026-12-27T00:00:00Z",
};

function makeRepo(overrides: Partial<Repository> = {}): Repository {
  return {
    id: "r1",
    key: "npm-remote",
    name: "NPM Remote",
    format: "npm",
    repo_type: "remote",
    is_public: false,
    storage_used_bytes: 0,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    ...overrides,
  };
}

function renderWith(repo: Repository, { canEdit = true, version = "1.13.0" } = {}) {
  mockHealth.mockResolvedValue({ status: "healthy", version });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <UpstreamLimitsSettings repository={repo} canEdit={canEdit} />
    </QueryClientProvider>
  );
}

const maxInput = () => screen.findByLabelText("Max object size");
const budgetInput = () => screen.getByLabelText("Daily byte budget");
const unitOf = (label: string) => screen.getByRole("combobox", { name: `${label} unit` });
const save = () => screen.getByRole("button", { name: "Save" });

describe("UpstreamLimitsSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockResolvedValue(LIMITS);
  });

  it.each(["local", "virtual", "staging"] as const)("renders and reads nothing on a %s repository", async (repo_type) => {
    const { container } = renderWith(makeRepo({ repo_type }));
    await waitFor(() => expect(mockHealth).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it.each(["1.12.4", "1.13.0-rc.1", "dev"])("renders and reads nothing on a backend reporting %s", async (version) => {
    const { container } = renderWith(makeRepo(), { version });
    await waitFor(() => expect(mockHealth).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("renders nothing when the backend has no limits route", async () => {
    mockGet.mockResolvedValue(null);
    const { container } = renderWith(makeRepo());
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith("npm-remote"));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("shows the stored limits, today's usage and the reset time", async () => {
    renderWith(makeRepo());
    expect(await maxInput()).toHaveValue(2);
    expect(unitOf("Max object size")).toHaveValue("GiB");
    expect(budgetInput()).toHaveValue(500);
    expect(screen.getByTestId("upstream-usage")).toHaveTextContent("Read today: 125 GiB of 500 GiB (25%)");
    expect(screen.getByTestId("upstream-usage")).toHaveTextContent(
      `Resets ${new Date(LIMITS.resets_at).toLocaleString()}`
    );
    expect(screen.getByRole("progressbar", { name: "Daily upstream budget used" })).toBeInTheDocument();
    expect(await maxInput()).toHaveAccessibleDescription(/502 UPSTREAM_OBJECT_TOO_LARGE/);
    expect(budgetInput()).toHaveAccessibleDescription(/429 UPSTREAM_BUDGET_EXCEEDED/);
    expect(save()).toBeDisabled();
  });

  it("shows both limits as unlimited when none are set", async () => {
    mockGet.mockResolvedValue({ ...LIMITS, max_object_bytes: null, bytes_per_day: null, bytes_today: 0 });
    renderWith(makeRepo());
    expect(await maxInput()).toHaveValue(null);
    expect(budgetInput()).toHaveValue(null);
    expect(budgetInput()).toHaveAttribute("placeholder", "Unlimited");
    expect(screen.getByTestId("upstream-usage")).toHaveTextContent(/not counted/);
  });

  it("sends both limits when one changes", async () => {
    mockSet.mockResolvedValue({ ...LIMITS, max_object_bytes: 4 * GiB });
    renderWith(makeRepo());
    fireEvent.change(await maxInput(), { target: { value: "4" } });

    fireEvent.click(save());

    await waitFor(() =>
      expect(mockSet).toHaveBeenCalledWith("npm-remote", { max_object_bytes: 4 * GiB, bytes_per_day: 500 * GiB })
    );
    await waitFor(() => expect(save()).toBeDisabled());
    expect(await maxInput()).toHaveValue(4);
    expect(toast.success).toHaveBeenCalledWith("Upstream limits saved");
  });

  it("clears a limit with null and keeps the other", async () => {
    mockSet.mockResolvedValue({ ...LIMITS, bytes_per_day: null });
    renderWith(makeRepo());
    await maxInput();
    fireEvent.change(budgetInput(), { target: { value: "" } });

    fireEvent.click(save());

    await waitFor(() =>
      expect(mockSet).toHaveBeenCalledWith("npm-remote", { max_object_bytes: 2 * GiB, bytes_per_day: null })
    );
    await waitFor(() => expect(screen.getByTestId("upstream-usage")).toHaveTextContent(/not counted/));
  });

  it("converts the picked unit", async () => {
    mockSet.mockResolvedValue(LIMITS);
    renderWith(makeRepo());
    await maxInput();
    fireEvent.change(unitOf("Max object size"), { target: { value: "MiB" } });

    fireEvent.click(save());

    await waitFor(() =>
      expect(mockSet).toHaveBeenCalledWith("npm-remote", {
        max_object_bytes: 2 * 1024 ** 2,
        bytes_per_day: 500 * GiB,
      })
    );
  });

  it("keeps a stored value that is not a whole MiB when only the other one changes", async () => {
    mockGet.mockResolvedValue({ ...LIMITS, max_object_bytes: 1000 });
    mockSet.mockResolvedValue(LIMITS);
    renderWith(makeRepo());
    expect(await maxInput()).toHaveValue(0.001);
    fireEvent.change(budgetInput(), { target: { value: "1" } });

    fireEvent.click(save());

    await waitFor(() =>
      expect(mockSet).toHaveBeenCalledWith("npm-remote", { max_object_bytes: 1000, bytes_per_day: GiB })
    );
  });

  it("refuses a value it cannot send", async () => {
    renderWith(makeRepo());
    fireEvent.change(await maxInput(), { target: { value: "-3" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/positive number/);
    expect(await maxInput()).toHaveAttribute("aria-invalid", "true");
    expect(save()).toBeDisabled();
  });

  it("discards an edit", async () => {
    renderWith(makeRepo());
    fireEvent.change(await maxInput(), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await maxInput()).toHaveValue(2);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("keeps the edit and shows the backend's message when it refuses", async () => {
    mockSet.mockRejectedValue(
      new ApiError(
        400,
        JSON.stringify({ code: "VALIDATION_ERROR", message: "upstream limits are only configurable on remote (proxy) repositories" })
      )
    );
    renderWith(makeRepo());
    fireEvent.change(await maxInput(), { target: { value: "4" } });

    fireEvent.click(save());

    expect(await screen.findByText(/Not saved:/)).toHaveTextContent(
      "Not saved: upstream limits are only configurable on remote (proxy) repositories"
    );
    expect(await maxInput()).toHaveValue(4);
    expect(save()).not.toBeDisabled();
  });

  it("is read-only for a caller who cannot administer the repository", async () => {
    renderWith(makeRepo(), { canEdit: false });
    expect(await maxInput()).toBeDisabled();
    expect(budgetInput()).toBeDisabled();
    expect(unitOf("Daily byte budget")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText(/only an instance administrator/i)).toBeInTheDocument();
    expect(screen.getByTestId("upstream-usage")).toHaveTextContent("Read today: 125 GiB of 500 GiB (25%)");
  });
});
