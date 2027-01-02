// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import BackupsPage from "./page";

const { sdk } = vi.hoisted(() => ({
  sdk: {
    listBackups: vi.fn(), createBackup: vi.fn(), executeBackup: vi.fn(),
    cancelBackup: vi.fn(), restoreBackup: vi.fn(), deleteBackup: vi.fn(),
  },
}));
vi.mock("@artifact-keeper/sdk", () => sdk);
vi.mock("@/lib/sdk-client", () => ({}));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: true } }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const backup = {
  id: "b1", type: "full", status: "completed", size_bytes: 1, artifact_count: 1,
  created_at: "2026-09-01T00:00:00Z",
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(<QueryClientProvider client={client}><BackupsPage /></QueryClientProvider>);
}

/** Row buttons: completed = restore, delete; pending = execute, ... */
async function clickFirstRowButton(user: ReturnType<typeof userEvent.setup>) {
  const row = (await screen.findByText("FULL")).closest("tr")!;
  await user.click(within(row).getAllByRole("button")[0]);
}

async function restore(result: Record<string, unknown>) {
  sdk.restoreBackup.mockResolvedValue({ data: result });
  const user = userEvent.setup();
  renderPage();
  await clickFirstRowButton(user);
  await user.click(await screen.findByRole("button", { name: "Yes, Restore" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
}

async function execute(result: Record<string, unknown>) {
  sdk.listBackups.mockResolvedValue({
    data: { items: [{ ...backup, status: "pending" }], total: 1 },
  });
  sdk.executeBackup.mockResolvedValue({ data: { ...backup, ...result } });
  const user = userEvent.setup();
  renderPage();
  await clickFirstRowButton(user);
  await waitFor(() => expect(sdk.executeBackup).toHaveBeenCalled());
}

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  sdk.listBackups.mockResolvedValue({ data: { items: [backup], total: 1 } });
});
afterEach(cleanup);

describe("Backups page reports the outcome of a finished run (#1357)", () => {
  it("warns about a partial restore and keeps its errors on the page", async () => {
    await restore({
      tables_restored: [], artifacts_restored: 0, status: "partial",
      errors: ["1 artifact missing from the archive", "1 image missing"],
    });
    expect(toast.warning).toHaveBeenCalledWith("Restore only partly completed");
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByText("1 artifact missing from the archive")).toBeInTheDocument();
    expect(screen.getByText("1 image missing")).toBeInTheDocument();
  });

  it("treats errors without a status (older backends) as a partial restore", async () => {
    await restore({ tables_restored: [], artifacts_restored: 0, errors: ["users: failed"] });
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByText("users: failed")).toBeInTheDocument();
  });

  it("reports a complete restore as completed", async () => {
    await restore({
      tables_restored: ["users"], artifacts_restored: 1, status: "completed", errors: [],
    });
    expect(toast.success).toHaveBeenCalledWith("Restore completed");
    expect(screen.queryByText("Restore only partly completed")).not.toBeInTheDocument();
  });

  it("reports a failed backup run as an error with its cause", async () => {
    await execute({ status: "failed", error_message: "artifact file is missing" });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Backup failed: artifact file is missing"),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("reports a finished backup run as completed", async () => {
    await execute({ status: "completed" });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Backup completed"));
  });
});

describe("Incremental backup (#1406)", () => {
  async function chooseIncremental() {
    sdk.createBackup.mockResolvedValue({ data: backup });
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.queryByText("Never")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Create Backup" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: "Backup Type" }));
    await user.click(await screen.findByRole("option", { name: /Incremental/ }));
    return { user, submit: () => user.click(within(dialog).getByRole("button", { name: "Create Backup" })) };
  }

  it("sends the start of the last completed backup with artifacts as the cutoff", async () => {
    sdk.listBackups.mockResolvedValue({
      data: {
        items: [
          { ...backup, id: "b4", status: "failed", created_at: "2026-09-04T00:00:00Z" },
          { ...backup, id: "b3", type: "metadata", created_at: "2026-09-03T00:00:00Z" },
          { ...backup, id: "b2", created_at: "2026-09-02T00:00:00Z", started_at: "2026-09-02T00:05:07.9Z" },
          backup,
        ],
        total: 4,
      },
    });
    const { submit } = await chooseIncremental();
    await submit();
    await waitFor(() =>
      expect(sdk.createBackup).toHaveBeenCalledWith({
        body: { type: "incremental", since: "2026-09-02T00:05:07.000Z" },
      }),
    );
  });

  it("does not send a request without a date", async () => {
    sdk.listBackups.mockResolvedValue({
      data: { items: [{ ...backup, type: "metadata" }], total: 1 },
    });
    const { submit } = await chooseIncremental();
    expect(screen.getByLabelText("Changes since")).toHaveValue("");
    await submit();
    expect(sdk.createBackup).not.toHaveBeenCalled();
  });
});

describe("Backups status filter (#1485)", () => {
  it("keeps the cards on all backups and says that none has the status", async () => {
    sdk.listBackups.mockImplementation(async ({ query }: { query: { status?: string } }) => ({
      data: query.status ? { items: [], total: 0 } : { items: [backup], total: 1 },
    }));
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("FULL");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Pending" }));
    expect(await screen.findByText("No backups with this status.")).toBeInTheDocument();
    expect(screen.queryByText("No backups yet")).not.toBeInTheDocument();
    expect(screen.queryByText("Never")).not.toBeInTheDocument();
    expect(screen.getByText("Total Backups").parentElement).toHaveTextContent("1");
  });
});

describe("a backup that has not run yet (#1486)", () => {
  it("can be deleted", async () => {
    sdk.listBackups.mockResolvedValue({
      data: { items: [{ ...backup, status: "pending" }], total: 1 },
    });
    sdk.deleteBackup.mockResolvedValue({ data: undefined });
    const user = userEvent.setup();
    renderPage();
    const row = (await screen.findByText("FULL")).closest("tr")!;
    const buttons = within(row).getAllByRole("button");
    await user.click(buttons[buttons.length - 1]);
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete Backup" }));
    await waitFor(() => expect(sdk.deleteBackup).toHaveBeenCalledWith({ path: { id: backup.id } }));
  });
});
