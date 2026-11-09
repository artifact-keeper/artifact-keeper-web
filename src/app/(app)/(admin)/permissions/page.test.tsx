/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

// ---------------------------------------------------------------------------
// Mocks -- all vi.mock calls are hoisted by vitest
// ---------------------------------------------------------------------------

const mockUseAuth = vi.fn();
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => mockUseAuth(),
}));

const mockPermissionsApi = {
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
};
vi.mock("@/lib/api/permissions", () => ({
  permissionsApi: mockPermissionsApi,
}));

const mockRepositoriesApi = { list: vi.fn() };
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: mockRepositoriesApi,
}));

const mockGroupsApi = { list: vi.fn() };
vi.mock("@/lib/api/groups", () => ({
  groupsApi: mockGroupsApi,
}));

const mockAdminApi = { listUsersPage: vi.fn() };
vi.mock("@/lib/api/admin", () => ({
  adminApi: mockAdminApi,
}));

const mockServiceAccountsApi = { list: vi.fn() };
vi.mock("@/lib/api/service-accounts", () => ({
  serviceAccountsApi: mockServiceAccountsApi,
}));

const mockProjectsApi = { list: vi.fn() };
vi.mock("@/lib/api/projects", () => ({
  projectsApi: mockProjectsApi,
}));

const mockToast = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast: mockToast }));

// -- Radix UI Select replaced with native <select> for testability ----------
// Native <select> has implicit role "combobox" in accessibility tree.
vi.mock("@/components/ui/select", () => {
  function Select({
    children,
    value,
    onValueChange,
    disabled,
  }: {
    children: React.ReactNode;
    value?: string;
    onValueChange?: (v: string) => void;
    disabled?: boolean;
  }) {
    return (
      <select
        value={value ?? ""}
        onChange={(e) => onValueChange?.(e.target.value)}
        disabled={disabled ?? false}
        data-slot="mock-select"
      >
        <option value="">--</option>
        {children}
      </select>
    );
  }
  // SelectTrigger and SelectValue become no-ops; the native <select> handles display.
  // We avoid rendering <span> inside <select> (invalid HTML).
  function SelectTrigger({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  }
  function SelectValue(_props: { placeholder?: string }) {
    return null;
  }
  function SelectContent({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  }
  function SelectItem({
    children,
    value,
  }: {
    children: React.ReactNode;
    value: string;
  }) {
    return <option value={value}>{children}</option>;
  }
  return { Select, SelectTrigger, SelectValue, SelectContent, SelectItem };
});

vi.mock("@/components/ui/popover", () => {
  // Minimal stateful stand-in: the trigger toggles through the page's
  // onOpenChange so tests exercise the page's own open/close handling
  // (search reset on close), while content still renders inline.
  let currentOpen = false;
  let currentOnOpenChange: ((open: boolean) => void) | undefined;
  return {
    Popover: ({
      children,
      open,
      onOpenChange,
    }: {
      children: React.ReactNode;
      open?: boolean;
      onOpenChange?: (open: boolean) => void;
    }) => {
      currentOpen = open ?? false;
      currentOnOpenChange = onOpenChange;
      return <>{children}</>;
    },
    PopoverTrigger: ({ children }: { children: React.ReactNode; asChild?: boolean }) => (
      <span onClick={() => currentOnOpenChange?.(!currentOpen)}>{children}</span>
    ),
    PopoverContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

vi.mock("@/components/ui/command", () => ({
  Command: ({ children }: { children: React.ReactNode; shouldFilter?: boolean }) => <div>{children}</div>,
  CommandInput: ({
    value,
    onValueChange,
    ...props
  }: {
    value?: string;
    onValueChange?: (value: string) => void;
  } & React.InputHTMLAttributes<HTMLInputElement>) => (
    <input
      {...props}
      value={value ?? ""}
      onChange={(event) => onValueChange?.(event.target.value)}
    />
  ),
  CommandList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CommandEmpty: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CommandGroup: ({ children }: { children: React.ReactNode; heading?: string }) => <div>{children}</div>,
  CommandItem: ({
    children,
    onSelect,
  }: {
    children: React.ReactNode;
    value: string;
    onSelect?: () => void;
  }) => (
    <button type="button" onClick={onSelect}>
      {children}
    </button>
  ),
}));

// -- Radix UI Checkbox replaced with native <input type="checkbox"> ---------
vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({
    id,
    checked,
    onCheckedChange,
  }: {
    id?: string;
    checked?: boolean;
    onCheckedChange?: (v: boolean) => void;
  }) => (
    <input
      type="checkbox"
      id={id}
      checked={checked ?? false}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
    />
  ),
}));

// -- Dialog replaced with a simple conditional div --------------------------
vi.mock("@/components/ui/dialog", () => ({
  Dialog({
    children,
    open,
    onOpenChange,
  }: {
    children: React.ReactNode;
    open?: boolean;
    onOpenChange?: (o: boolean) => void;
  }) {
    // Mirror Radix: Escape closes the dialog through onOpenChange.
    return open ? (
      <div
        role="dialog"
        onKeyDown={(e) => {
          if (e.key === "Escape") onOpenChange?.(false);
        }}
      >
        {children}
      </div>
    ) : null;
  },
  DialogContent({ children }: { children: React.ReactNode; className?: string }) {
    return <div>{children}</div>;
  },
  DialogHeader({ children }: { children: React.ReactNode }) {
    return <div>{children}</div>;
  },
  DialogTitle({ children }: { children: React.ReactNode }) {
    return <h2>{children}</h2>;
  },
  DialogDescription({ children }: { children: React.ReactNode }) {
    return <p>{children}</p>;
  },
  DialogFooter({ children }: { children: React.ReactNode }) {
    return <div>{children}</div>;
  },
}));

// -- Tooltip renders children inline ----------------------------------------
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  },
  TooltipTrigger({ children }: { children: React.ReactNode; asChild?: boolean }) {
    return <>{children}</>;
  },
  TooltipContent({ children }: { children: React.ReactNode }) {
    return <span className="tooltip-text">{children}</span>;
  },
}));

// -- ConfirmDialog ----------------------------------------------------------
vi.mock("@/components/common/confirm-dialog", () => ({
  ConfirmDialog({
    open,
    onConfirm,
    title,
  }: {
    open: boolean;
    onConfirm: () => void;
    title: string;
    description?: string;
    onOpenChange?: (o: boolean) => void;
    confirmText?: string;
    danger?: boolean;
    loading?: boolean;
  }) {
    if (!open) return null;
    return (
      <div data-testid="confirm-dialog">
        <span>{title}</span>
        <button onClick={onConfirm}>Confirm Delete</button>
      </div>
    );
  },
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ADMIN_USER = {
  id: "user-1",
  username: "admin",
  email: "admin@test.com",
  display_name: "Admin User",
  is_admin: true,
};

const MOCK_USERS = [
  { id: "user-1", username: "admin", email: "admin@test.com", display_name: "Admin User", is_admin: true },
  { id: "user-2", username: "alice", email: "alice@test.com", display_name: "Alice", is_admin: false },
];

const MOCK_GROUPS = [
  { id: "grp-1", name: "Developers", description: "", auto_join: false, member_count: 3, is_external: false, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z" },
  { id: "grp-2", name: "QA Team", description: "", auto_join: false, member_count: 2, is_external: false, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z" },
];

const MOCK_SERVICE_ACCOUNTS = [
  {
    id: "service-account-1",
    username: "svc-release-bot",
    display_name: "Release Bot",
    is_active: true,
    token_count: 1,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
  },
];

const MOCK_REPOS = [
  { id: "repo-1", key: "npm-local", name: "NPM Local", format: "npm" as const, repo_type: "local" as const, is_public: false, storage_used_bytes: 0, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z" },
  { id: "repo-2", key: "maven-remote", name: "", format: "maven" as const, repo_type: "remote" as const, is_public: true, storage_used_bytes: 0, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z" },
];

const PERM_1 = {
  id: "perm-1",
  principal_type: "user" as const,
  principal_id: "user-2",
  principal_name: "Alice",
  target_type: "repository" as const,
  target_id: "repo-1",
  target_name: "npm-local",
  actions: ["read", "write"] as ("read" | "write" | "delete" | "admin")[],
  created_at: "2025-01-15T00:00:00Z",
  updated_at: "2025-01-15T00:00:00Z",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function newQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

let PermissionsPage: React.ComponentType;

function renderPage() {
  const qc = newQueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <PermissionsPage />
    </QueryClientProvider>,
  );
}

/** Wait for the table to show data (the principal_name "Alice" from PERM_1). */
async function waitForTableLoaded() {
  await waitFor(() => {
    expect(screen.getAllByText("Alice").length).toBeGreaterThan(0);
  });
}

/**
 * Open the Create Permission dialog by clicking the header button, then
 * wait for the dialog description to confirm it is visible.
 */
async function openCreateDialog(user: ReturnType<typeof userEvent.setup>) {
  const buttons = screen.getAllByText(/Create Permission/);
  await user.click(buttons[0]);
  await waitFor(() => {
    expect(
      screen.getByText("Grant a user, service account, or group access to a target resource."),
    ).toBeTruthy();
  });
}

/**
 * Return all native <select> elements inside a dialog.
 * In the create/edit form the order is:
 *   [0] principal_type   [1] target_type
 *   [2] target_id (absent when target_type=artifact)
 */
function getFormSelects(): HTMLSelectElement[] {
  const dialog = screen.getByRole("dialog");
  return Array.from(dialog.querySelectorAll("select"));
}

async function pickRepositories(
  user: ReturnType<typeof userEvent.setup>,
  ...names: string[]
) {
  for (const name of names) {
    await user.click(screen.getByRole("checkbox", { name: new RegExp(name) }));
  }
}

async function selectPrincipal(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
) {
  await user.click(screen.getByRole("combobox", { name: "Principal" }));
  await user.click(screen.getByRole("button", { name: label }));
}

/**
 * Find the action-column button for a row by looking for the adjacent
 * tooltip text ("Edit" or "Delete").
 */
function findActionButton(tooltipLabel: string): HTMLElement {
  // Our tooltip mock renders: <Button /><span class="tooltip-text">Label</span>
  // Both are direct children of the Tooltip fragment.
  const spans = screen.getAllByText(tooltipLabel).filter(
    (el) => el.classList.contains("tooltip-text"),
  );
  const btn = spans[0]?.previousElementSibling as HTMLElement | null;
  if (!btn) throw new Error(`Could not find action button for "${tooltipLabel}"`);
  return btn;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(async () => {
  vi.clearAllMocks();

  mockUseAuth.mockReturnValue({ user: ADMIN_USER });

  mockPermissionsApi.list.mockResolvedValue({
    items: [PERM_1],
    pagination: { page: 1, per_page: 1000, total: 1, total_pages: 1 },
  });
  mockAdminApi.listUsersPage.mockResolvedValue({ items: MOCK_USERS, total: MOCK_USERS.length });
  mockGroupsApi.list.mockResolvedValue({
    items: MOCK_GROUPS,
    pagination: { page: 1, per_page: 1000, total: 2, total_pages: 1 },
  });
  mockServiceAccountsApi.list.mockResolvedValue(MOCK_SERVICE_ACCOUNTS);
  mockProjectsApi.list.mockResolvedValue([
    { id: "proj-1", key: "payments", name: "Payments", created_at: "", updated_at: "" },
  ]);
  mockRepositoriesApi.list.mockResolvedValue({
    items: MOCK_REPOS,
    pagination: { page: 1, per_page: 1000, total: 2, total_pages: 1 },
  });

  const mod = await import("./page");
  PermissionsPage = mod.default;
});

afterEach(() => {
  cleanup();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("PermissionsPage", () => {
  // -- basic rendering ------------------------------------------------------

  it("renders page header and create button for admin users", async () => {
    renderPage();
    await waitForTableLoaded();
    expect(screen.getByText("Permissions")).toBeTruthy();
    expect(screen.getAllByText(/Create Permission/).length).toBeGreaterThan(0);
  });

  it("shows access denied for non-admin users", () => {
    mockUseAuth.mockReturnValue({ user: { ...ADMIN_USER, is_admin: false } });
    renderPage();
    expect(
      screen.getByText("You must be an administrator to view this page."),
    ).toBeTruthy();
  });

  it("renders permission rows once data loads", async () => {
    renderPage();
    await waitForTableLoaded();
    expect(screen.getAllByText("npm-local").length).toBeGreaterThan(0);
  });

  it("uses the loaded service account name when a permission row omits principal_name", async () => {
    mockPermissionsApi.list.mockResolvedValue({
      items: [{
        ...PERM_1,
        principal_type: "service_account" as const,
        principal_id: "service-account-1",
        principal_name: undefined,
      }],
      pagination: { page: 1, per_page: 1000, total: 1, total_pages: 1 },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Service Account")).toBeTruthy();
      expect(screen.getByText("Release Bot")).toBeTruthy();
    });
    expect(screen.queryByText("Service_account")).toBeNull();
  });

  it("pages through permissions past the backend cap of 100 (#1181)", async () => {
    const onPage = (page: number, count: number, name: string) => ({
      items: Array.from({ length: count }, (_, i) => ({
        ...PERM_1,
        id: `perm-${page}-${i}`,
        principal_name: name,
      })),
      pagination: { page, per_page: 100, total: 150, total_pages: 2 },
    });
    mockPermissionsApi.list.mockImplementation(({ page }: { page: number }) =>
      Promise.resolve(page === 2 ? onPage(2, 50, "Zoe") : onPage(1, 100, "Alice")),
    );
    const user = userEvent.setup();
    renderPage();
    await waitForTableLoaded();

    expect(mockPermissionsApi.list).toHaveBeenCalledWith({ page: 1, per_page: 100 });
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => {
      expect(screen.getAllByText("Zoe").length).toBe(50);
    });
    expect(mockPermissionsApi.list).toHaveBeenLastCalledWith({ page: 2, per_page: 100 });
  });

  it("marks the table busy while the next page loads (#1188)", async () => {
    let releasePage2: () => void = () => {};
    const rows = (page: number, count: number, name: string) => ({
      items: Array.from({ length: count }, (_, i) => ({
        ...PERM_1,
        id: `perm-${page}-${i}`,
        principal_name: name,
      })),
      pagination: { page, per_page: 100, total: 150, total_pages: 2 },
    });
    mockPermissionsApi.list.mockImplementation(({ page }: { page: number }) =>
      page === 2
        ? new Promise((resolve) => {
            releasePage2 = () => resolve(rows(2, 50, "Zoe"));
          })
        : Promise.resolve(rows(1, 100, "Alice")),
    );
    const user = userEvent.setup();
    renderPage();
    await waitForTableLoaded();
    const busyRegion = () => screen.getByRole("table").closest('[aria-busy="true"]');
    expect(busyRegion()).toBeNull();

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(busyRegion()).not.toBeNull());
    // The previous page stays up, dimmed, until the next one arrives
    expect(screen.getAllByText("Alice").length).toBe(100);

    releasePage2();
    await waitFor(() => expect(screen.getAllByText("Zoe").length).toBe(50));
    expect(busyRegion()).toBeNull();
  });

  it("says a column sort orders this page only when the rules span pages (#1187)", async () => {
    mockPermissionsApi.list.mockResolvedValue({
      items: Array.from({ length: 100 }, (_, i) => ({ ...PERM_1, id: `perm-${i}` })),
      pagination: { page: 1, per_page: 100, total: 150, total_pages: 2 },
    });
    renderPage();
    await waitForTableLoaded();
    expect(screen.getByText("Sorting by a column, and filtering by name or action, applies to the rules on this page only.")).toBeTruthy();
  });

  it("does not show the page-only sort note when every rule fits on one page (#1187)", async () => {
    renderPage();
    await waitForTableLoaded();
    expect(screen.queryByText(/applies to the rules on this page only/)).toBeNull();
  });

  it("steps back a page when the last page empties out (#1181)", async () => {
    let total = 101;
    const rows = (page: number, count: number) => ({
      items: Array.from({ length: count }, (_, i) => ({
        ...PERM_1,
        id: `perm-${page}-${i}`,
        principal_name: page === 2 ? "Zoe" : "Alice",
      })),
      pagination: { page, per_page: 100, total, total_pages: Math.ceil(total / 100) },
    });
    mockPermissionsApi.list.mockImplementation(({ page }: { page: number }) =>
      Promise.resolve(page === 2 ? rows(2, total - 100) : rows(1, 100)),
    );
    mockPermissionsApi.delete.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();
    await waitForTableLoaded();

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(screen.getByText("Zoe")).toBeTruthy());

    // Delete the only rule on page 2; the refetch reports 100 rules
    total = 100;
    await user.click(findActionButton("Delete"));
    await user.click(screen.getByText("Confirm Delete"));

    await waitFor(() => {
      expect(mockPermissionsApi.list).toHaveBeenLastCalledWith({ page: 1, per_page: 100 });
    });
    await waitFor(() => expect(screen.getAllByText("Alice").length).toBe(100));
  });

  it("shows empty state when no permissions exist", async () => {
    mockPermissionsApi.list.mockResolvedValue({
      items: [],
      pagination: { page: 1, per_page: 1000, total: 0, total_pages: 0 },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("No permissions configured")).toBeTruthy();
    });
  });

  // -- target type switching (PR #186) --------------------------------------

  describe("target type switching", () => {
    it("default target type is repository, showing a Select dropdown with repo label", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      // Create mode grants to several repositories, so the field is plural
      // and is a checkbox list rather than a single select (#959).
      const labels = screen.getAllByText("Repositories");
      const labelEl = labels.find((el) => el.tagName === "LABEL");
      expect(labelEl).toBeTruthy();
      expect(screen.getByRole("checkbox", { name: /npm-local/ })).toBeTruthy();

      // The target_type select should have value "repository"
      const selects = getFormSelects();
      expect(selects[1].value).toBe("repository");
    });

    it("shows text input with placeholder Artifact UUID for artifact target type", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      const selects = getFormSelects();
      await user.selectOptions(selects[1], "artifact");

      // Label should change to "Artifact ID"
      expect(screen.getByText("Artifact ID")).toBeTruthy();
      // A text input with the UUID placeholder should appear
      expect(screen.getByPlaceholderText("Artifact UUID")).toBeTruthy();
      // The target_id select should be replaced by the input, so only 2 selects remain
      expect(getFormSelects().length).toBe(2);
    });

    it("shows the group label and group select for group target type", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      const selects = getFormSelects();
      await user.selectOptions(selects[1], "group");

      expect(screen.getByText("Group (view / manage access)")).toBeTruthy();

      // The target_id select should contain group options
      const updatedSelects = getFormSelects();
      const targetIdSelect = updatedSelects[2];
      const options = Array.from(targetIdSelect.querySelectorAll("option"));
      expect(options.some((o) => o.value === "grp-1")).toBe(true);
      expect(options.some((o) => o.textContent === "Developers")).toBe(true);
    });

    it("clears target_id when target_type changes", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      const selects = getFormSelects();
      const targetTypeSelect = selects[1];

      // Pick a group target
      await user.selectOptions(targetTypeSelect, "group");
      const targetIdSelect = getFormSelects()[2];
      await user.selectOptions(targetIdSelect, MOCK_GROUPS[0].id);
      expect(getFormSelects()[2].value).toBe(MOCK_GROUPS[0].id);

      // Switch target type to project -- should reset target_id to ""
      await user.selectOptions(targetTypeSelect, "project");

      expect(getFormSelects()[2].value).toBe("");
    });

    // #4653: a group-target rule is about the group object (read to see it,
    // admin to manage it); it is not membership. The form says so, and links
    // to the Groups page where membership is managed.
    it("explains that a group target is not membership, and links to the Groups page (#4653)", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      const hint = /This controls who can view or manage the group itself/;

      // Default target type is repository: no hint.
      expect(screen.queryByText(hint)).toBeNull();

      const selects = getFormSelects();
      await user.selectOptions(selects[1], "group");

      const hintEl = screen.getByText(hint);
      expect(hintEl.textContent).toContain(
        "To give this principal the group's repository access, add it as a member on the Groups page.",
      );
      const link = screen.getByRole("link", { name: "Groups page" });
      expect(link.getAttribute("href")).toBe("/groups");

      // Switching back to repository removes it again.
      await user.selectOptions(getFormSelects()[1], "repository");
      expect(screen.queryByText(hint)).toBeNull();
    });
  });

  describe("service account principals", () => {
    it("filters principals by type and sends service_account in the create payload", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.create.mockResolvedValue({
        ...PERM_1,
        principal_type: "service_account",
        principal_id: "service-account-1",
        principal_name: "Release Bot",
      });
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await selectPrincipal(user, "Alice");
      expect(screen.getByRole("combobox", { name: "Principal" }).textContent).toContain("Alice");

      const selects = getFormSelects();

      await user.selectOptions(selects[0], "service_account");

      const principalPicker = screen.getByRole("combobox", { name: "Principal" });
      expect(principalPicker.textContent).toContain("Select...");
      await user.click(principalPicker);
      await user.type(screen.getByRole("textbox", { name: "Search principals" }), "svc-release");
      expect(screen.getByRole("button", { name: "Release Bot" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Alice" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Developers" })).toBeNull();

      await user.click(screen.getByRole("button", { name: "Release Bot" }));
      await pickRepositories(user, "npm-local");
      const submitButtons = screen.getAllByText(/Create Permission/);
      await user.click(submitButtons[submitButtons.length - 1]);

      await waitFor(() => {
        expect(mockPermissionsApi.create).toHaveBeenCalledWith({
          principal_type: "service_account",
          principal_id: "service-account-1",
          target_type: "repository",
          target_id: "repo-1",
          actions: ["read"],
        });
      });
    });

    // -- #823 / artifact-keeper#3634 ---------------------------------------
    //
    // Service accounts are rows in `users`, so an unfiltered `GET
    // /api/v1/users` returns them alongside people. Under principal type
    // "User" the API rejects them: `validate_principal` accepts a
    // service-account row only as `principal_type: "service_account"`, so the
    // submit was a guaranteed 400 with nothing on screen explaining why. The
    // page now asks the server for people only (`is_service_account=false`,
    // backend 1.9.0).
    //
    // The listUsersPage mock honours that parameter the way the backend does:
    // unfiltered, it returns the service account too, which is the shape the
    // real API returns.
    describe("service accounts are not offered as user principals (#823)", () => {
      const SERVICE_ACCOUNT_AS_USER_ROW = {
        id: "service-account-1",
        username: "svc-release-bot",
        email: "svc-release-bot@service.local",
        display_name: "Release Bot",
        is_admin: false,
      };

      beforeEach(() => {
        mockAdminApi.listUsersPage.mockImplementation(
          async (params: { isServiceAccount?: boolean } = {}) => {
            const items =
              params.isServiceAccount === false
                ? MOCK_USERS
                : [...MOCK_USERS, SERVICE_ACCOUNT_AS_USER_ROW];
            return { items, total: items.length };
          },
        );
      });

      it("requests people only for the User principal list", async () => {
        const user = userEvent.setup();
        renderPage();
        await waitForTableLoaded();
        await openCreateDialog(user);

        expect(mockAdminApi.listUsersPage).toHaveBeenCalledWith({
          isServiceAccount: false,
          perPage: 100,
        });

        // Principal type defaults to "user" (EMPTY_FORM).
        await user.click(screen.getByRole("combobox", { name: "Principal" }));

        expect(screen.getByRole("button", { name: "Alice" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Release Bot" })).toBeNull();
      });

      it("still offers them under the Service Account type", async () => {
        const user = userEvent.setup();
        renderPage();
        await waitForTableLoaded();
        await openCreateDialog(user);

        await user.selectOptions(getFormSelects()[0], "service_account");
        await user.click(screen.getByRole("combobox", { name: "Principal" }));

        // Excluding them from the User branch must not hide them from their
        // own branch -- that is where the grant is legitimately made.
        expect(screen.getByRole("button", { name: "Release Bot" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Alice" })).toBeNull();
      });

      it("does not block the User picker on the service-account request", async () => {
        // The User list is filtered by the server, so it has no dependency on
        // `GET /service-accounts`; only the Service Account branch waits.
        mockServiceAccountsApi.list.mockReturnValue(new Promise(() => {}));

        const user = userEvent.setup();
        renderPage();
        await waitForTableLoaded();
        await openCreateDialog(user);

        const picker = screen.getByRole("combobox", { name: "Principal" });
        expect(picker.hasAttribute("disabled")).toBe(false);
        await user.click(picker);
        expect(screen.getByRole("button", { name: "Alice" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Release Bot" })).toBeNull();

        await user.selectOptions(getFormSelects()[0], "service_account");
        const saPicker = screen.getByRole("combobox", { name: "Principal" });
        expect(saPicker.hasAttribute("disabled")).toBe(true);
        expect(saPicker.textContent).toContain("Loading service accounts...");
      });
    });
  });

  describe("group principals", () => {
    it("lists groups when the principal type is group", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await user.selectOptions(getFormSelects()[0], "group");

      await user.click(screen.getByRole("combobox", { name: "Principal" }));
      expect(screen.getByRole("button", { name: "Developers" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "QA Team" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Alice" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Release Bot" })).toBeNull();
    });
  });

  // -- #892: the User picker searches the server as you type ----------------

  describe("search-driven user picker (#892)", () => {
    const person = (n: number) => ({
      id: `u-${n}`,
      username: `person${n}`,
      email: `person${n}@test.com`,
      display_name: `Person ${n}`,
      is_admin: false,
    });

    it("sends the typed text to the server as the search term", async () => {
      const user = userEvent.setup();
      mockAdminApi.listUsersPage.mockImplementation(async (p: { search?: string }) => {
        const items = p.search === "zed" ? [person(500)] : MOCK_USERS;
        return { items, total: items.length };
      });
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await user.click(screen.getByRole("combobox", { name: "Principal" }));
      await user.type(screen.getByRole("textbox", { name: "Search principals" }), "zed");

      await waitFor(() =>
        expect(mockAdminApi.listUsersPage).toHaveBeenCalledWith({
          isServiceAccount: false,
          perPage: 100,
          search: "zed",
        }),
      );
      // A person who was never in the first page can now be picked.
      expect(await screen.findByRole("button", { name: "Person 500" })).toBeTruthy();
    });

    it("does not filter server results again by the label (the server also matches username and email)", async () => {
      const user = userEvent.setup();
      mockAdminApi.listUsersPage.mockImplementation(async (p: { search?: string }) => {
        const items = p.search === "person9@" ? [person(9)] : MOCK_USERS;
        return { items, total: items.length };
      });
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await user.click(screen.getByRole("combobox", { name: "Principal" }));
      await user.type(screen.getByRole("textbox", { name: "Search principals" }), "person9@");

      expect(await screen.findByRole("button", { name: "Person 9" })).toBeTruthy();
    });

    it("keeps the chosen user's name on the button after the search changes", async () => {
      const user = userEvent.setup();
      mockAdminApi.listUsersPage.mockImplementation(async (p: { search?: string }) => {
        const items = p.search ? [person(7)] : MOCK_USERS;
        return { items, total: items.length };
      });
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      const picker = screen.getByRole("combobox", { name: "Principal" });
      await user.click(picker);
      await user.type(screen.getByRole("textbox", { name: "Search principals" }), "seven");
      await user.click(await screen.findByRole("button", { name: "Person 7" }));

      // The picker closes and its search resets, so the unfiltered list no
      // longer contains this person; the button must still name them.
      await waitFor(() => expect(picker.textContent).toContain("Person 7"));
    });

    const firstHundred = Array.from({ length: 100 }, (_, i) => person(i));

    it("tells the admin when more users match than one page shows", async () => {
      const user = userEvent.setup();
      mockAdminApi.listUsersPage.mockResolvedValue({ items: firstHundred, total: 250 });
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await user.click(screen.getByRole("combobox", { name: "Principal" }));
      expect(await screen.findByText(/Showing first 100 of 250/)).toBeTruthy();
    });

    it("does not show the cap notice when exactly one page matches", async () => {
      const user = userEvent.setup();
      mockAdminApi.listUsersPage.mockResolvedValue({ items: firstHundred, total: 100 });
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await user.click(screen.getByRole("combobox", { name: "Principal" }));
      expect(await screen.findByRole("button", { name: "Person 99" })).toBeTruthy();
      expect(screen.queryByText(/Showing first/)).toBeNull();
    });

    it("does not show the cap notice for a short list", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await user.click(screen.getByRole("combobox", { name: "Principal" }));
      expect(screen.queryByText(/Showing first/)).toBeNull();
    });
  });

  // -- #1096: filter the list -----------------------------------------------

  describe("filtering the list (#1096)", () => {
    const PERM_GROUP = {
      id: "perm-2",
      principal_type: "group" as const,
      principal_id: "grp-1",
      principal_name: "Developers",
      target_type: "artifact" as const,
      target_id: "art-1",
      target_name: "libs.tgz",
      actions: ["read", "delete"] as ("read" | "write" | "delete" | "admin")[],
      created_at: "2025-01-16T00:00:00Z",
      updated_at: "2025-01-16T00:00:00Z",
    };

    beforeEach(() => {
      window.history.replaceState(null, "", "/permissions");
      mockPermissionsApi.list.mockResolvedValue({
        items: [PERM_1, PERM_GROUP],
        pagination: { page: 1, per_page: 1000, total: 2, total_pages: 1 },
      });
    });
    afterEach(() => window.history.replaceState(null, "", "/"));

    // Mock <select>s render in DOM order: principal type, target type, action.
    const filterSelects = () => screen.getAllByRole("combobox") as HTMLSelectElement[];

    it("narrows rows by principal name", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      expect(screen.getByText("Developers")).toBeTruthy();

      await user.type(screen.getByRole("textbox", { name: "Search principal" }), "dev");

      expect(screen.getByText("Developers")).toBeTruthy();
      expect(screen.queryByText("Alice")).toBeNull();
    });

    it("narrows rows by target name", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();

      await user.type(screen.getByRole("textbox", { name: "Search target" }), "npm-");

      expect(screen.getByText("Alice")).toBeTruthy();
      expect(screen.queryByText("Developers")).toBeNull();
    });

    it("narrows rows by action", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();

      await user.selectOptions(filterSelects()[2], "delete");

      expect(screen.getByText("Developers")).toBeTruthy();
      expect(screen.queryByText("Alice")).toBeNull();
    });

    it("asks the server for the principal and target type, so the result is not capped to the first page", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();

      await user.selectOptions(filterSelects()[0], "group");
      await user.selectOptions(filterSelects()[1], "artifact");

      await waitFor(() =>
        expect(mockPermissionsApi.list).toHaveBeenCalledWith({
          page: 1,
          per_page: 100,
          principal_type: "group",
          target_type: "artifact",
        }),
      );
    });

    it("keeps the filters in the URL and starts from them", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await user.type(screen.getByRole("textbox", { name: "Search principal" }), "dev");
      expect(new URLSearchParams(window.location.search).get("principal")).toBe("dev");

      cleanup();
      renderPage();
      await waitFor(() =>
        expect((screen.getByRole("textbox", { name: "Search principal" }) as HTMLInputElement).value).toBe("dev"),
      );
      expect(screen.queryByText("Alice")).toBeNull();
    });

    it("says so when nothing matches, and Clear filters brings the rows back", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();

      await user.type(screen.getByRole("textbox", { name: "Search principal" }), "nobody-here");
      expect(screen.getByText("No permissions match these filters.")).toBeTruthy();

      await user.click(screen.getByRole("button", { name: /Clear filters/ }));
      expect(screen.getByText("Alice")).toBeTruthy();
      expect(screen.getByText("Developers")).toBeTruthy();
      expect(window.location.search).toBe("");
    });

    it("shows how many rows match", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();

      await user.selectOptions(filterSelects()[2], "delete");
      expect(screen.getByText("1 of 2")).toBeTruthy();
    });
  });

  describe("principal picker state", () => {
    it("clears the principal search when the picker is closed", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await user.selectOptions(getFormSelects()[0], "service_account");

      const picker = screen.getByRole("combobox", { name: "Principal" });
      await user.click(picker);
      const search = screen.getByRole("textbox", {
        name: "Search principals",
      }) as HTMLInputElement;
      await user.type(search, "svc-release");
      expect(search.value).toBe("svc-release");
      expect(screen.getByRole("button", { name: "Release Bot" })).toBeTruthy();

      // Toggling the picker closed resets the search filter.
      await user.click(picker);
      const reopened = screen.getByRole("textbox", {
        name: "Search principals",
      }) as HTMLInputElement;
      expect(reopened.value).toBe("");
    });

    it("resets the principal picker and search when the create dialog is closed", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await user.selectOptions(getFormSelects()[0], "service_account");

      await user.click(screen.getByRole("combobox", { name: "Principal" }));
      const search = screen.getByRole("textbox", {
        name: "Search principals",
      }) as HTMLInputElement;
      await user.type(search, "zzz");
      expect(screen.queryByRole("button", { name: "Release Bot" })).toBeNull();

      // Escape closes the dialog (Radix behavior), discarding picker state.
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      await openCreateDialog(user);
      await user.selectOptions(getFormSelects()[0], "service_account");
      const reopenedSearch = screen.getByRole("textbox", {
        name: "Search principals",
      }) as HTMLInputElement;
      expect(reopenedSearch.value).toBe("");
      expect(screen.getByRole("button", { name: "Release Bot" })).toBeTruthy();
    });
  });

  // -- repository options loading (PR #186) ---------------------------------

  describe("repository options", () => {
    it("renders every repository as a checkbox in the create dialog", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      expect(screen.getAllByRole("checkbox").filter((c) => c.id.startsWith("repo-"))).toHaveLength(
        MOCK_REPOS.length,
      );
    });

    it("formats label as key + name when the repo has a name", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      const npm = screen.getByRole("checkbox", { name: /npm-local/ });
      const label = document.querySelector(`label[for="${npm.id}"]`);
      expect(label?.textContent).toContain("npm-local");
      expect(label?.textContent).toContain("NPM Local");
    });
  });

  // -- #959: several repositories at once, and a project target ---------------

  describe("bulk repository grants and project target (#959)", () => {
    async function openWithAlice(user: ReturnType<typeof userEvent.setup>) {
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);
      await selectPrincipal(user, "Alice");
    }

    async function submit(user: ReturnType<typeof userEvent.setup>) {
      const buttons = screen.getAllByText(/Create (\d+ )?Permissions?/);
      await user.click(buttons[buttons.length - 1]);
    }

    it("creates one grant per selected repository with the same principal and actions", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.create.mockResolvedValue(PERM_1);
      await openWithAlice(user);

      await pickRepositories(user, "npm-local", "maven-remote");
      await user.click(screen.getByLabelText("write"));
      await submit(user);

      await waitFor(() => expect(mockPermissionsApi.create).toHaveBeenCalledTimes(2));
      const base = { principal_type: "user", principal_id: "user-2", target_type: "repository", actions: ["read", "write"] };
      expect(mockPermissionsApi.create).toHaveBeenNthCalledWith(1, { ...base, target_id: "repo-1" });
      expect(mockPermissionsApi.create).toHaveBeenNthCalledWith(2, { ...base, target_id: "repo-2" });
      await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("2 permissions created"));
    });

    it("offers repositories past the first 100, reading page by page (#959 review)", async () => {
      const many = Array.from({ length: 150 }, (_, i) => ({
        ...MOCK_REPOS[0], id: `bulk-${i}`, key: `bulk-repo-${i}`, name: "",
      }));
      mockRepositoriesApi.list.mockImplementation(async ({ page = 1 }: { page?: number }) => ({
        items: many.slice((page - 1) * 100, page * 100),
        pagination: { page, per_page: 100, total: 150, total_pages: 2 },
      }));
      const user = userEvent.setup();
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);
      expect(await screen.findByRole("checkbox", { name: /bulk-repo-149/ })).toBeTruthy();
      expect(mockRepositoriesApi.list).toHaveBeenCalledWith(expect.objectContaining({ page: 2, per_page: 100 }));
    });

    it("keeps the grants that worked and lists only the failures", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.create
        .mockResolvedValueOnce(PERM_1)
        .mockRejectedValueOnce(new Error("Permission already exists"));
      await openWithAlice(user);

      await pickRepositories(user, "npm-local", "maven-remote");
      await submit(user);

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("maven-remote");
      expect(alert.textContent).toContain("Permission already exists");
      expect(alert.textContent).not.toContain("npm-local");
      expect(mockToast.success).toHaveBeenCalledWith("1 of 2 permissions created");

      // Only the failed repository stays selected, so a retry cannot hit
      // "already exists" on the one that succeeded.
      expect((screen.getByRole("checkbox", { name: /npm-local/ }) as HTMLElement).getAttribute("aria-checked") ?? "false").not.toBe("true");
      expect(screen.getByText("1 selected")).toBeTruthy();
    });

    it("offers a project target that applies to every repository in it", async () => {
      const user = userEvent.setup();
      await openWithAlice(user);

      await user.selectOptions(getFormSelects()[1], "project");

      const options = Array.from(getFormSelects()[2].querySelectorAll("option"));
      expect(options.some((o) => o.value === "proj-1")).toBe(true);
      expect(screen.getByText(/including repositories added later/)).toBeTruthy();
    });

    it("sends a single grant with target_type project", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.create.mockResolvedValue(PERM_1);
      await openWithAlice(user);

      await user.selectOptions(getFormSelects()[1], "project");
      await user.selectOptions(getFormSelects()[2], "proj-1");
      await submit(user);

      await waitFor(() =>
        expect(mockPermissionsApi.create).toHaveBeenCalledWith({
          principal_type: "user",
          principal_id: "user-2",
          target_type: "project",
          target_id: "proj-1",
          actions: ["read"],
        }),
      );
      expect(mockPermissionsApi.create).toHaveBeenCalledTimes(1);
    });

    it("requires at least one repository", async () => {
      const user = userEvent.setup();
      await openWithAlice(user);
      await submit(user);
      expect(mockToast.error).toHaveBeenCalledWith("Please fill in all required fields");
      expect(mockPermissionsApi.create).not.toHaveBeenCalled();
    });
  });

  // -- edit sends full payload (PR #186) ------------------------------------

  describe("edit submit sends full payload", () => {
    it("calls permissionsApi.update with all five fields", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.update.mockResolvedValue(PERM_1);
      renderPage();
      await waitForTableLoaded();

      await user.click(findActionButton("Edit"));
      await waitFor(() => {
        expect(screen.getByText("Edit Permission")).toBeTruthy();
      });

      await user.click(screen.getByText("Save Changes"));

      await waitFor(() => {
        expect(mockPermissionsApi.update).toHaveBeenCalledTimes(1);
      });
      expect(mockPermissionsApi.update).toHaveBeenCalledWith("perm-1", {
        principal_type: "user",
        principal_id: "user-2",
        target_type: "repository",
        target_id: "repo-1",
        actions: ["read", "write"],
      });
    });
  });

  // -- error messages (PR #186) ---------------------------------------------

  describe("error messages on mutation failure", () => {
    it("surfaces Error.message on create failure", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.create.mockRejectedValue(
        new Error("Principal already has this permission"),
      );
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      // Pick the default user principal and target repository.
      await selectPrincipal(user, "Alice");
      await pickRepositories(user, "npm-local");

      // Click submit -- the last "Create Permission" match is the form button
      const submitBtns = screen.getAllByText(/Create Permission/);
      await user.click(submitBtns[submitBtns.length - 1]);

      // Each repository's failure is listed in the dialog with its reason (#959).
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(
          "Principal already has this permission",
        );
      });
      expect(mockToast.error).toHaveBeenCalled();
    });

    it("surfaces raw string errors directly via toUserMessage", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.create.mockRejectedValue("raw string error");
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await selectPrincipal(user, "Alice");
      await pickRepositories(user, "npm-local");

      const submitBtns = screen.getAllByText(/Create Permission/);
      await user.click(submitBtns[submitBtns.length - 1]);

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain("raw string error");
      });
    });

    it("falls back to generic message when error shape is unrecognized", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.create.mockRejectedValue(42);
      renderPage();
      await waitForTableLoaded();
      await openCreateDialog(user);

      await selectPrincipal(user, "Alice");
      await pickRepositories(user, "npm-local");

      const submitBtns = screen.getAllByText(/Create Permission/);
      await user.click(submitBtns[submitBtns.length - 1]);

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(
          "Failed to create permission",
        );
      });
    });

    it("surfaces Error.message on update failure", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.update.mockRejectedValue(
        new Error("Conflict: duplicate permission"),
      );
      renderPage();
      await waitForTableLoaded();

      await user.click(findActionButton("Edit"));
      await waitFor(() => {
        expect(screen.getByText("Edit Permission")).toBeTruthy();
      });

      await user.click(screen.getByText("Save Changes"));

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith(
          "Conflict: duplicate permission",
        );
      });
    });
  });

  // -- delete ---------------------------------------------------------------

  describe("delete flow", () => {
    it("opens confirm dialog and calls delete on confirm", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.delete.mockResolvedValue(undefined);
      renderPage();
      await waitForTableLoaded();

      await user.click(findActionButton("Delete"));

      await waitFor(() => {
        expect(screen.getByTestId("confirm-dialog")).toBeTruthy();
      });

      await user.click(screen.getByText("Confirm Delete"));

      await waitFor(() => {
        expect(mockPermissionsApi.delete).toHaveBeenCalledWith("perm-1");
      });
    });
  });

  // -- opened from a service account (artifact-keeper#6944) ----------------

  describe("opened from a service account's Manage access", () => {
    const SA_PERM = {
      ...PERM_1,
      id: "perm-sa",
      principal_type: "service_account" as const,
      principal_id: "service-account-1",
      principal_name: "svc-release-bot",
    };

    beforeEach(() => {
      window.history.replaceState(null, "", "/permissions?service_account=service-account-1");
      mockPermissionsApi.list.mockResolvedValue({
        items: [SA_PERM],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      });
    });
    afterEach(() => window.history.replaceState(null, "", "/"));

    it("asks the server for that account's rules only", async () => {
      renderPage();
      await waitFor(() => expect(mockPermissionsApi.list).toHaveBeenCalled());
      // By id only, so rules typed `user` from before backend #2499 show too.
      const params = mockPermissionsApi.list.mock.calls.at(-1)?.[0];
      expect(params).toEqual(expect.objectContaining({ principal_id: "service-account-1" }));
      expect(params?.principal_type).toBeUndefined();
      await waitFor(() =>
        expect(screen.getByText(/Showing rules for service account/)).toBeTruthy(),
      );
    });

    it("links the account back to its Service Accounts entry", async () => {
      renderPage();
      await waitFor(() => expect(screen.getByText("svc-release-bot")).toBeTruthy());
      expect(screen.getByText("svc-release-bot").closest("a")?.getAttribute("href")).toBe(
        "/service-accounts?account=service-account-1",
      );
    });

    it("prefills a new rule with the account as principal", async () => {
      const user = userEvent.setup();
      mockPermissionsApi.create.mockResolvedValue(SA_PERM);
      renderPage();
      await waitFor(() => expect(screen.getByText("svc-release-bot")).toBeTruthy());
      await openCreateDialog(user);

      expect(getFormSelects()[0].value).toBe("service_account");
      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Principal" }).textContent).toContain(
          "Release Bot",
        ),
      );

      await pickRepositories(user, "npm-local");
      const submitButtons = screen.getAllByText(/Create Permission/);
      await user.click(submitButtons[submitButtons.length - 1]);
      await waitFor(() =>
        expect(mockPermissionsApi.create).toHaveBeenCalledWith(
          expect.objectContaining({
            principal_type: "service_account",
            principal_id: "service-account-1",
          }),
        ),
      );
    });

    it("Show all rules drops the account scope", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitFor(() =>
        expect(screen.getByText(/Showing rules for service account/)).toBeTruthy(),
      );
      await user.click(screen.getByRole("button", { name: "Show all rules" }));
      expect(new URLSearchParams(window.location.search).get("service_account")).toBeNull();
      await waitFor(() =>
        expect(mockPermissionsApi.list).toHaveBeenLastCalledWith(
          expect.not.objectContaining({ principal_id: "service-account-1" }),
        ),
      );
    });
  });
});
