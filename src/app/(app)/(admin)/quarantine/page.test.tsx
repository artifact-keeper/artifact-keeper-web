// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

const api = vi.hoisted(() => ({
  listQuarantine: vi.fn(), post: vi.fn(), getById: vi.fn(), getHealth: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/fetch", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/fetch")>(),
  apiFetch: api.post,
}));
vi.mock("@/lib/api/artifacts", () => ({ artifactsApi: { getById: api.getById } }));
vi.mock("@/lib/api/admin", () => ({ adminApi: { getHealth: api.getHealth } }));
vi.mock("@/lib/api/holds", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/holds")>(),
  holdsApi: { listQuarantine: api.listQuarantine },
}));

let isAdmin = true;
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: isAdmin ? { is_admin: true } : { is_admin: false } }),
}));

vi.mock("@/components/common/holds-nav", () => ({
  HoldsNav: () => <nav aria-label="Download holds">Holds nav</nav>,
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

import QuarantineHoldsPage from "./page";
import { HOLD_SUMMARY_QUERY_KEY } from "@/lib/api/holds";

const ACTIVE = {
  source: "hosted",
  artifactId: "a1",
  name: "leftpad",
  version: "1.0.0",
  path: "leftpad-1.0.0.tgz",
  repositoryKey: "npm-local",
  repositoryFormat: "npm",
  quarantineStatus: "quarantined",
  kind: "active" as const,
  quarantineUntil: "2026-09-17T12:00:00Z",
  remainingSeconds: 3600,
  quarantineReason: "upload hold",
  createdAt: "2026-09-16T00:00:00Z",
  isBlocked: true,
};

const REJECTED = {
  ...ACTIVE,
  artifactId: "a2",
  name: "malware",
  kind: "rejected" as const,
  quarantineStatus: "rejected",
  remainingSeconds: null,
  quarantineUntil: null,
  quarantineReason: "known bad",
  isBlocked: true,
};

const IMAGE = { ...ACTIVE, path: "v2/team/app/manifests/latest", repositoryFormat: "docker" };
const reviewed = "ab".repeat(32);
const replacement = "cd".repeat(32);

function renderQueue() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><QuarantineHoldsPage /></QueryClientProvider>);
  return client;
}

beforeEach(() => {
  vi.resetAllMocks();
  isAdmin = true;
  api.listQuarantine.mockResolvedValue({ items: [], total: 0 });
  api.post.mockImplementation((path: string) => Promise.resolve({
    artifact_id: "a1",
    new_status: String(path).includes("/reject") ? "rejected" : "released",
    message: "ok",
  }));
  api.getHealth.mockResolvedValue({ version: "1.12.4" });
  api.getById.mockResolvedValue({ path: IMAGE.path, checksum_sha256: reviewed });
});
afterEach(() => cleanup());

describe("QuarantineHoldsPage", () => {
  it("gates non-admins", () => {
    isAdmin = false;
    renderQueue();
    expect(api.listQuarantine).not.toHaveBeenCalled();
    expect(screen.getByText(/requires administrator access/i)).toBeInTheDocument();
  });

  it("lists currently-blocking kinds by default", async () => {
    renderQueue();
    expect(api.listQuarantine).toHaveBeenCalledWith({
      kinds: ["active", "rejected"],
      page: 1,
      perPage: 100,
    });
    expect(await screen.findByText(/No active or rejected packages/i)).toBeInTheDocument();
  });

  it("shows remaining time, reason, and release/reject for an active hold", async () => {
    api.listQuarantine.mockResolvedValue({ items: [ACTIVE], total: 1 });
    renderQueue();
    expect(await screen.findByText("leftpad")).toBeInTheDocument();
    expect(screen.getByText("1h remaining")).toBeInTheDocument();
    expect(screen.getByText(/upload hold/)).toBeInTheDocument();
    expect(screen.getByText("leftpad-1.0.0.tgz")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Release leftpad@1.0.0 in npm-local" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject leftpad@1.0.0 in npm-local" })).toBeInTheDocument();
  });

  it("lists proxy-cache rows without release or reject", async () => {
    const first = {
      ...ACTIVE,
      source: "proxy-cache",
      artifactId: null,
      name: "held-a.whl",
      path: "simple/held/held-a.whl",
    };
    const second = {
      ...first,
      name: "held-b.whl",
      path: "simple/held/held-b.whl",
    };
    api.listQuarantine.mockResolvedValue({ items: [first, second], total: 2 });
    renderQueue();
    expect(await screen.findByText("held-a.whl")).toBeInTheDocument();
    expect(screen.getByText("held-b.whl")).toBeInTheDocument();
    expect(screen.getAllByText("proxy-cache")).toHaveLength(2);
    expect(screen.getAllByText(/Listed only/i)).toHaveLength(2);
    expect(screen.getAllByText(/proxy-cache\/\{repo\}\/release/)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("does not offer actions on a rejected row", async () => {
    api.listQuarantine.mockResolvedValue({ items: [REJECTED], total: 1 });
    renderQueue();
    expect(await screen.findByText("Permanent block")).toBeInTheDocument();
    expect(screen.getByText("Terminal")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
  });

  it("confirms release and calls the mutation", async () => {
    const user = userEvent.setup();
    api.listQuarantine.mockResolvedValue({ items: [ACTIVE], total: 1 });
    renderQueue();
    await user.click(await screen.findByRole("button", { name: "Release leftpad@1.0.0 in npm-local" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/lifts the hold/i);
    expect(dialog).toHaveTextContent("npm-local");
    expect(dialog).toHaveTextContent("leftpad-1.0.0.tgz");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(api.post).toHaveBeenCalledWith("/api/v1/quarantine/a1/release", {
      method: "POST", body: "{}",
    });
    expect(api.getById).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Released leftpad@1.0.0");
  });

  it("rejects with the trimmed reason, then closes the dialog", async () => {
    const user = userEvent.setup();
    api.listQuarantine.mockResolvedValue({ items: [ACTIVE], total: 1 });
    renderQueue();
    await user.click(await screen.findByRole("button", { name: "Reject leftpad@1.0.0 in npm-local" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/permanent/i);
    expect(dialog).toHaveTextContent("npm-local");
    expect(dialog).toHaveTextContent("leftpad-1.0.0.tgz");
    await user.type(screen.getByLabelText("Rejection reason"), "  typosquat  ");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(api.post).toHaveBeenCalledWith("/api/v1/quarantine/a1/reject", {
      method: "POST", body: JSON.stringify({ reason: "typosquat" }),
    });
    expect(toast.success).toHaveBeenCalledWith("Rejected leftpad@1.0.0");
    await waitFor(() => expect(api.listQuarantine).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for at least one kind and names the kinds in the empty state", async () => {
    const user = userEvent.setup();
    renderQueue();
    await user.click(screen.getByRole("checkbox", { name: "Show rejected" }));
    expect(await screen.findByText("No active packages in quarantine.")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Show active" }));
    expect(screen.getByText(/Select at least one kind/i)).toBeInTheDocument();
  });

  it("retries a failed queue request", async () => {
    const user = userEvent.setup();
    api.listQuarantine.mockRejectedValueOnce(new Error("Offline"));
    renderQueue();
    expect(await screen.findByText(/Couldn't load the quarantine queue/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/No active or rejected packages/i)).toBeInTheDocument();
  });

  it.each(["Release", "Reject"])("applies %s to the displayed image after its tag moves", async (label) => {
    const user = userEvent.setup();
    api.listQuarantine.mockResolvedValue({ items: [IMAGE], total: 1 });
    api.post.mockResolvedValue({
      artifact_id: "a1",
      new_status: label === "Reject" ? "rejected" : "released",
      message: "ok",
      held_digest: `sha256:${reviewed}`,
      moved_to_digest: `sha256:${replacement}`,
    });
    const client = renderQueue();
    await user.click(await screen.findByRole("button", { name: `${label} leftpad@1.0.0 in npm-local` }));
    expect(await screen.findByText(`sha256:${reviewed}`)).toBeVisible();

    // A subsequent read would now return the replacement image.
    api.getById.mockResolvedValue({ path: IMAGE.path, checksum_sha256: replacement });
    await client.invalidateQueries({ queryKey: ["quarantine-holds"] });
    const confirm = screen.getByRole("button", { name: "Confirm" });
    await waitFor(() => expect(confirm).toBeEnabled());
    await user.click(confirm);

    const [path, request] = api.post.mock.calls[0];
    expect(path).toBe(`/api/v1/quarantine/a1/${label.toLowerCase()}`);
    expect(JSON.parse(request.body)).toEqual({
      expected_digest: `sha256:${reviewed}`, ...(label === "Reject" ? { reason: null } : {}),
    });
    expect(api.getById).toHaveBeenCalledTimes(1);
    expect(toast.warning.mock.calls[0][0]).toContain(`sha256:${replacement}`);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    ["Release", "1.12.3", "1.12.4"],
    ["Reject", "1.11.3", "1.12.0"],
  ])("keeps OCI %s disabled on backend %s", async (label, version, minimum) => {
    api.getHealth.mockResolvedValue({ version });
    api.listQuarantine.mockResolvedValue({ items: [IMAGE], total: 1 });
    renderQueue();
    await userEvent.click(await screen.findByRole("button", { name: `${label} leftpad@1.0.0 in npm-local` }));
    expect(await screen.findByText(new RegExp("requires backend " + minimum))).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("blocks confirmation while loading an image and when its checksum is missing", async () => {
    const detail = Promise.withResolvers<{ path: string }>();
    api.getById.mockReturnValue(detail.promise);
    api.listQuarantine.mockResolvedValue({ items: [IMAGE], total: 1 });
    renderQueue();
    await userEvent.click(await screen.findByRole("button", { name: "Release leftpad@1.0.0 in npm-local" }));
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm).toBeDisabled();
    detail.resolve({ path: IMAGE.path });
    expect(await screen.findByText(/image digest is unavailable/i)).toBeVisible();
    expect(confirm).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("keeps Confirm disabled when the artifact lookup fails", async () => {
    api.getById.mockRejectedValue(new Error("gone"));
    api.listQuarantine.mockResolvedValue({ items: [IMAGE], total: 1 });
    renderQueue();
    await userEvent.click(await screen.findByRole("button", { name: "Release leftpad@1.0.0 in npm-local" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("keeps Confirm disabled when the artifact path differs from the queue row", async () => {
    api.getById.mockResolvedValue({ path: "v2/team/app/manifests/other", checksum_sha256: reviewed });
    api.listQuarantine.mockResolvedValue({ items: [IMAGE], total: 1 });
    renderQueue();
    await userEvent.click(await screen.findByRole("button", { name: "Release leftpad@1.0.0 in npm-local" }));
    expect(await screen.findByText(/path changed or is unavailable/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("keeps Confirm disabled and offers a retry when the backend version cannot be checked", async () => {
    const user = userEvent.setup();
    api.getHealth.mockRejectedValueOnce(new Error("offline"));
    api.listQuarantine.mockResolvedValue({ items: [IMAGE], total: 1 });
    renderQueue();
    await user.click(await screen.findByRole("button", { name: "Release leftpad@1.0.0 in npm-local" }));
    expect(await screen.findByText(/could not check the backend version/i)).toBeVisible();
    expect(screen.queryByText(/requires backend/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled());
  });

  it("invalidates the holds summary after a decision", async () => {
    const user = userEvent.setup();
    api.listQuarantine.mockResolvedValue({ items: [ACTIVE], total: 1 });
    const client = renderQueue();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await user.click(await screen.findByRole("button", { name: "Release leftpad@1.0.0 in npm-local" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: HOLD_SUMMARY_QUERY_KEY }),
    );
  });

  it("refreshes the holds summary with the queue", async () => {
    const user = userEvent.setup();
    api.listQuarantine.mockResolvedValue({ items: [ACTIVE], total: 1 });
    const client = renderQueue();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await screen.findByText("leftpad");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: HOLD_SUMMARY_QUERY_KEY });
  });

  it("closes the dialog and refreshes the queue after a 409", async () => {
    const user = userEvent.setup();
    api.listQuarantine.mockResolvedValue({ items: [ACTIVE], total: 1 });
    api.post.mockRejectedValue(Object.assign(new Error("already decided"), { status: 409 }));
    const client = renderQueue();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await user.click(await screen.findByRole("button", { name: "Release leftpad@1.0.0 in npm-local" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["quarantine-holds"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: HOLD_SUMMARY_QUERY_KEY });
    expect(toast.error).toHaveBeenCalled();
  });

  it("pages past the first 100 holds and filters by repository", async () => {
    const user = userEvent.setup();
    api.listQuarantine.mockResolvedValue({ items: [ACTIVE], total: 150 });
    renderQueue();
    await screen.findByText("leftpad");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(api.listQuarantine).toHaveBeenCalledWith({
        kinds: ["active", "rejected"],
        page: 2,
        perPage: 100,
      }),
    );
    await user.type(screen.getByLabelText("Filter by repository"), "npm-local");
    await waitFor(() =>
      expect(api.listQuarantine).toHaveBeenCalledWith({
        kinds: ["active", "rejected"],
        repositoryKey: "npm-local",
        page: 1,
        perPage: 100,
      }),
    );
  });

  it("shows a scan-policy hold and qualifies the release wording", async () => {
    const user = userEvent.setup();
    api.listQuarantine.mockResolvedValue({
      items: [{ ...ACTIVE, holdSource: "scan_policy" }],
      total: 1,
    });
    renderQueue();
    expect(await screen.findByText("Policy refused")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Release leftpad@1.0.0 in npm-local" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/scan policy can still refuse/i);
    expect(dialog).not.toHaveTextContent(/download the package immediately/i);
  });
});
