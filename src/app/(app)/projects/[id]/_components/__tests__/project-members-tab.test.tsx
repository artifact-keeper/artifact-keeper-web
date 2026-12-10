// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockToast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: mockToast }));

const mockAddMember = vi.hoisted(() => vi.fn());
const mockRemoveMember = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/projects")>()),
  projectsApi: { addMember: mockAddMember, removeMember: mockRemoveMember },
}));

vi.mock("@/components/ui/select", async () => {
  // Radix Select does not open in jsdom; a native <select> keeps the same contract.
  const R = await import("react");
  const Item = ({ children }: { value: string; disabled?: boolean; children?: React.ReactNode }) => <>{children}</>;
  const Trigger: React.FC<{ id?: string; "aria-label"?: string; className?: string; children?: React.ReactNode }> = () => null;
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  function walk(node: React.ReactNode, out: { trigger?: Record<string, unknown>; items: React.ReactElement[] }) {
    R.Children.forEach(node, (child) => {
      if (!R.isValidElement(child)) return;
      const el = child as React.ReactElement<Record<string, unknown>>;
      if (el.type === Trigger) out.trigger = el.props;
      else if (el.type === Item) out.items.push(el);
      walk(el.props.children as React.ReactNode, out);
    });
  }
  const Select = ({ value, onValueChange, children }: { value?: string; onValueChange?: (v: string) => void; children?: React.ReactNode }) => {
    const out: { trigger?: Record<string, unknown>; items: React.ReactElement[] } = { items: [] };
    walk(children, out);
    return (
      <select
        id={out.trigger?.id as string | undefined}
        aria-label={out.trigger?.["aria-label"] as string | undefined}
        value={value ?? ""}
        onChange={(e) => onValueChange?.(e.target.value)}
      >
        <option value="" />
        {out.items.map((el) => {
          const p = el.props as { value: string; disabled?: boolean; children?: React.ReactNode };
          return (
            <option key={p.value} value={p.value} disabled={p.disabled}>
              {R.Children.toArray(p.children).join("")}
            </option>
          );
        })}
      </select>
    );
  };
  return { Select, SelectTrigger: Trigger, SelectValue: () => null, SelectContent: Pass, SelectItem: Item };
});

const mockMembers = vi.hoisted(() => ({ data: [] as unknown[], isLoading: false, isError: false, error: null as unknown }));
vi.mock("@/hooks/use-projects", () => ({
  useProjectMembers: () => mockMembers,
  projectMembersKey: (id: string) => ["projects", id, "members"],
}));

const mockListUsersPage = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/admin", () => ({ adminApi: { listUsersPage: mockListUsersPage } }));
const mockGroupsList = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/groups", () => ({ groupsApi: { list: mockGroupsList } }));
const mockSaList = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/service-accounts", () => ({ serviceAccountsApi: { list: mockSaList } }));

import { ProjectMembersTab } from "../project-members-tab";

const user = (n: number) => ({ id: `u${n}`, username: `user${n}`, display_name: undefined });

function renderTab(isGlobalAdmin = true, canManage = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProjectMembersTab projectId="p1" canManage={canManage} isGlobalAdmin={isGlobalAdmin} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockMembers.data = [];
  mockMembers.isLoading = false;
  mockMembers.isError = false;
  mockMembers.error = null;
  mockSaList.mockResolvedValue([]);
  mockListUsersPage.mockResolvedValue({ items: [], total: 0 });
  mockAddMember.mockResolvedValue({});
  mockRemoveMember.mockResolvedValue(undefined);
  mockGroupsList.mockResolvedValue({
    items: [],
    pagination: { page: 1, per_page: 100, total: 0, total_pages: 1 },
  });
});
afterEach(cleanup);

const RAW_ID = "3f2b1c9e-8a4d-4e6f-9b1a-0c5d7e8f9a10";

describe("ProjectMembersTab - directory (#988 review)", () => {
  it("names a member who is past the first 100 people, not just a raw id", async () => {
    // 150 people at 100 per page: u120 only exists on page 2.
    mockListUsersPage.mockImplementation(async ({ page, perPage }: { page: number; perPage: number }) => {
      const all = Array.from({ length: 150 }, (_, i) => user(i + 1));
      return { items: all.slice((page - 1) * perPage, page * perPage), total: 150 };
    });
    mockMembers.data = [{ principal_type: "user", principal_id: "u120", actions: ["read", "write"] }];
    renderTab();

    expect(await screen.findByText("user120")).toBeInTheDocument();
    expect(mockListUsersPage).toHaveBeenCalledWith({ page: 1, perPage: 100 });
    expect(mockListUsersPage).toHaveBeenCalledWith({ page: 2, perPage: 100 });
  });

  it("names a group member past the first 100 groups", async () => {
    mockListUsersPage.mockResolvedValue({ items: [], total: 0 });
    mockGroupsList.mockImplementation(async ({ page }: { page: number }) => ({
      items: page === 1 ? [{ id: "g1", name: "first" }] : [{ id: "g200", name: "Release Managers" }],
      pagination: { page, per_page: 100, total: 101, total_pages: 2 },
    }));
    mockMembers.data = [{ principal_type: "group", principal_id: "g200", actions: ["read"] }];
    renderTab();

    expect(await screen.findByText("Release Managers")).toBeInTheDocument();
    expect(mockGroupsList).toHaveBeenCalledWith({ page: 2, per_page: 100 });
  });

  it("never asks for a page larger than the backend returns", async () => {
    mockListUsersPage.mockResolvedValue({ items: [], total: 0 });
    renderTab();
    await waitFor(() => expect(mockGroupsList).toHaveBeenCalled());
    for (const [args] of mockGroupsList.mock.calls) expect(args.per_page).toBeLessThanOrEqual(100);
    for (const [args] of mockListUsersPage.mock.calls) expect(args.perPage).toBeLessThanOrEqual(100);
  });

  it("falls back to the id, without breaking, for someone the directory cannot see", async () => {
    mockListUsersPage.mockResolvedValue({ items: [], total: 0 });
    mockMembers.data = [{ principal_type: "user", principal_id: "ghost-id", actions: ["read"] }];
    renderTab();
    expect(await screen.findByText("ghost-id")).toBeInTheDocument();
  });

  it("does not list users at all for someone who is not a global admin", async () => {
    mockMembers.data = [{ principal_type: "user", principal_id: "u1", actions: ["read"] }];
    renderTab(false);
    await waitFor(() => expect(mockGroupsList).toHaveBeenCalled());
    expect(mockListUsersPage).not.toHaveBeenCalled();
    expect(screen.getByText("u1")).toBeInTheDocument();
  });
});

describe("ProjectMembersTab - managing members", () => {
  it("shows an empty state, and an error state when the list fails", async () => {
    const { unmount } = renderTab();
    expect(screen.getByText("No members")).toBeInTheDocument();
    unmount();
    mockMembers.isError = true;
    mockMembers.error = new Error("nope");
    renderTab();
    expect(screen.getByText("Could not load members")).toBeInTheDocument();
  });

  it("shows read-only role badges and no controls to a non-manager", async () => {
    mockMembers.data = [{ principal_type: "group", principal_id: "g1", actions: ["read", "write"] }];
    renderTab(false, false);
    expect(screen.getByText("Developer")).toBeInTheDocument();
    expect(screen.getByText("Group")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add member" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("adds a user picked from the directory with the chosen role", async () => {
    mockListUsersPage.mockResolvedValue({
      items: [{ id: "u7", username: "ana", display_name: "Ana" }],
      total: 1,
    });
    renderTab();
    await userEvent.click(screen.getByRole("button", { name: "Add member" }));
    const dialog = await screen.findByRole("dialog");
    const add = within(dialog).getByRole("button", { name: "Add" });
    expect(add).toBeDisabled();
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Ana (ana)" })).toBeInTheDocument());
    await userEvent.selectOptions(within(dialog).getByLabelText("User"), "u7");
    await userEvent.selectOptions(within(dialog).getByLabelText("Role"), "maintainer");
    await userEvent.click(add);
    await waitFor(() =>
      expect(mockAddMember).toHaveBeenCalledWith("p1", {
        principal_type: "user",
        principal_id: "u7",
        actions: ["read", "write", "delete"],
      }),
    );
    expect(mockToast.success).toHaveBeenCalledWith("Member saved");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("adds a service account from the directory", async () => {
    mockSaList.mockResolvedValue([{ id: "s1", username: "ci-bot", display_name: undefined }]);
    renderTab();
    await userEvent.click(screen.getByRole("button", { name: "Add member" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.selectOptions(within(dialog).getByLabelText("Type"), "service_account");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "ci-bot" })).toBeInTheDocument());
    await userEvent.selectOptions(within(dialog).getByLabelText("Service account"), "s1");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(mockAddMember).toHaveBeenCalledWith("p1", expect.objectContaining({ principal_type: "service_account", principal_id: "s1", actions: ["read", "write"] })),
    );
  });

  it("lets a non-admin add a user by id, and keeps the dialog open on failure", async () => {
    mockAddMember.mockRejectedValue(new Error("denied"));
    renderTab(false);
    await userEvent.click(screen.getByRole("button", { name: "Add member" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Only global admins can browse users/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("User"), `  ${RAW_ID}  `);
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(mockAddMember).toHaveBeenCalledWith("p1", { principal_type: "user", principal_id: RAW_ID, actions: ["read", "write"] }),
    );
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("checks a typed id before submitting, instead of sending a typo to the backend (#988 review)", async () => {
    renderTab(false);
    await userEvent.click(screen.getByRole("button", { name: "Add member" }));
    const dialog = await screen.findByRole("dialog");
    const add = within(dialog).getByRole("button", { name: "Add" });
    expect(add).toBeDisabled();

    await userEvent.type(within(dialog).getByLabelText("User"), "u-raw");
    expect(add).toBeDisabled();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/not an id/);
    expect(mockAddMember).not.toHaveBeenCalled();

    await userEvent.clear(within(dialog).getByLabelText("User"));
    await userEvent.type(within(dialog).getByLabelText("User"), RAW_ID.toUpperCase());
    expect(add).toBeEnabled();
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("names a member in the role control by the directory name, not the id (#988 review)", async () => {
    mockMembers.data = [{ principal_type: "group", principal_id: "g-known", actions: ["read"] }];
    mockGroupsList.mockResolvedValue({
      items: [{ id: "g-known", name: "Release Managers" }],
      pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
    });
    renderTab();
    expect(await screen.findByLabelText("Role for Release Managers")).toBeInTheDocument();
  });

  it("changes a member's role in place, ignoring the custom entry", async () => {
    mockMembers.data = [{ principal_type: "user", principal_id: "u1", actions: ["read"] }];
    renderTab();
    const role = screen.getByLabelText("Role for u1");
    expect(role).toHaveValue("viewer");
    await userEvent.selectOptions(role, "admin");
    await waitFor(() =>
      expect(mockAddMember).toHaveBeenCalledWith("p1", {
        principal_type: "user",
        principal_id: "u1",
        actions: ["read", "write", "delete", "admin"],
      }),
    );
  });

  it("shows a custom action set as Custom and disables picking it", () => {
    mockMembers.data = [{ principal_type: "user", principal_id: "u2", actions: ["write"] }];
    renderTab();
    expect(screen.getByLabelText("Role for u2")).toHaveValue("custom");
    expect(screen.getByRole("option", { name: "Custom (write)" })).toBeDisabled();
  });

  it("removes a member after confirmation", async () => {
    mockGroupsList.mockResolvedValue({
      items: [{ id: "g1", name: "Ops" }],
      pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
    });
    mockMembers.data = [{ principal_type: "group", principal_id: "g1", actions: ["read"] }];
    renderTab();
    await userEvent.click(await screen.findByRole("button", { name: "Remove Ops" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(mockRemoveMember).toHaveBeenCalledWith("p1", { principal_type: "group", principal_id: "g1", actions: ["read"] }),
    );
    expect(mockToast.success).toHaveBeenCalledWith("Member removed");
  });
});
