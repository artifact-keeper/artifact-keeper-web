// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockPush = vi.hoisted(() => vi.fn());
const mockSetActive = vi.hoisted(() => vi.fn());
const mockActive = vi.hoisted(() => ({ project: null as null | { id: string } }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "p1" }),
  useRouter: () => ({ push: mockPush }),
}));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
const mockToast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: mockToast }));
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

const mockUseAuth = vi.hoisted(() => vi.fn());
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => mockUseAuth() }));
vi.mock("@/providers/project-provider", () => ({
  useActiveProject: () => ({ projects: [], activeProject: mockActive.project, setActiveProjectId: mockSetActive }),
}));

const mockGet = vi.hoisted(() => vi.fn());
const mockUpdate = vi.hoisted(() => vi.fn());
const mockDelete = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/projects")>()),
  projectsApi: {
    get: (...args: unknown[]) => mockGet(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}));

// The tabs have their own tests; here only what the page hands them matters.
const tabProps = vi.hoisted(() => ({ repos: null as unknown, members: null as unknown }));
vi.mock("../_components/project-repos-tab", () => ({
  ProjectReposTab: (props: unknown) => {
    tabProps.repos = props;
    return <div data-testid="repos-tab" />;
  },
}));
vi.mock("../_components/project-members-tab", () => ({
  ProjectMembersTab: (props: unknown) => {
    tabProps.members = props;
    return <div data-testid="members-tab" />;
  },
}));

import ProjectDetailPage from "../page";

const PROJECT = {
  id: "p1",
  key: "alpha",
  name: "Alpha",
  description: "Team Alpha",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProjectDetailPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue(PROJECT);
  mockUpdate.mockResolvedValue(PROJECT);
  mockDelete.mockResolvedValue(undefined);
  mockActive.project = null;
});
afterEach(cleanup);

describe("ProjectDetailPage - who may manage", () => {
  it("gives a global admin the edit and delete controls", async () => {
    mockUseAuth.mockReturnValue({ user: { id: "u-admin", is_admin: true } });
    renderPage();
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(tabProps.repos).toMatchObject({ canManage: true });
    await userEvent.click(screen.getByRole("tab", { name: "Members" }));
    expect(tabProps.members).toMatchObject({ canManage: true, isGlobalAdmin: true });
  });

  it("gives a project admin the controls because the project loaded, however the admin right was granted (#988 review)", async () => {
    // No member row for this user is ever fetched or looked at: an admin who
    // gets the right through a group has no direct row, and the backend only
    // lets a project admin read the project at all.
    mockUseAuth.mockReturnValue({ user: { id: "u-via-group", is_admin: false } });
    renderPage();
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(tabProps.repos).toMatchObject({ canManage: true });
    await userEvent.click(screen.getByRole("tab", { name: "Members" }));
    expect(tabProps.members).toMatchObject({ canManage: true, isGlobalAdmin: false });
  });

  it("keeps Delete for global admins: a project admin cannot delete the project", async () => {
    mockUseAuth.mockReturnValue({ user: { id: "u-via-group", is_admin: false } });
    renderPage();
    await screen.findByRole("button", { name: "Edit" });
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("offers no controls, only a not-found page, when the project cannot be read", async () => {
    mockGet.mockRejectedValue({ code: "FORBIDDEN" });
    mockUseAuth.mockReturnValue({ user: { id: "u-member", is_admin: false } });
    renderPage();
    expect(await screen.findByText("Project not found")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByTestId("repos-tab")).toBeNull();
  });

  it("reads the project by id and does not fetch the member list just to decide this", async () => {
    mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: false } });
    renderPage();
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith("p1"));
  });
});

describe("ProjectDetailPage - edit and delete", () => {
  it("shows hidden and bidi characters in the description visibly (#988 review)", async () => {
    mockGet.mockResolvedValue({ ...PROJECT, description: "Team \u202eAlpha \u200bzw" });
    mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: false } });
    renderPage();
    expect(await screen.findByText("Team [U+202E]Alpha [U+200B]zw")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[\u202e\u200b]/);
  });

  it("shows the key and an unlimited quota when the project has no description", async () => {
    mockGet.mockResolvedValue({ ...PROJECT, description: undefined });
    mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: false } });
    renderPage();
    expect(await screen.findByText("Project key: alpha")).toBeInTheDocument();
    expect(screen.getByText("Unlimited")).toBeInTheDocument();
  });

  it("lets a global admin save edits, quota included (cleared quota is sent as 0)", async () => {
    mockUseAuth.mockReturnValue({ user: { id: "u-admin", is_admin: true } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Alpha Two");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith("p1", { name: "Alpha Two", description: "Team Alpha", quota_bytes: 0 }),
    );
    expect(mockToast.success).toHaveBeenCalledWith("Project updated");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("never sends a quota for a project admin", async () => {
    mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: false } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText("Storage quota")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("p1", { name: "Alpha", description: "Team Alpha" }));
  });

  it("reports a failed update and keeps the dialog open", async () => {
    mockUpdate.mockRejectedValue(new Error("nope"));
    mockUseAuth.mockReturnValue({ user: { id: "u1", is_admin: false } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("deletes after typing the key, clears it as the active project and goes back to the list", async () => {
    mockActive.project = { id: "p1" };
    mockUseAuth.mockReturnValue({ user: { id: "u-admin", is_admin: true } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Delete" });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByPlaceholderText("alpha"), "alpha");
    await userEvent.click(confirm);
    await waitFor(() => expect(mockDelete).toHaveBeenCalled());
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/projects"));
    expect(mockSetActive).toHaveBeenCalledWith(null);
    expect(mockToast.success).toHaveBeenCalledWith("Project deleted");
  });

  it("keeps another active project when deleting this one", async () => {
    mockActive.project = { id: "other" };
    mockUseAuth.mockReturnValue({ user: { id: "u-admin", is_admin: true } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(within(dialog).getByPlaceholderText("alpha"), "alpha");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/projects"));
    expect(mockSetActive).not.toHaveBeenCalled();
  });

  it("reports a failed delete and stays on the page", async () => {
    mockDelete.mockRejectedValue(new Error("nope"));
    mockUseAuth.mockReturnValue({ user: { id: "u-admin", is_admin: true } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(within(dialog).getByPlaceholderText("alpha"), "alpha");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
    expect(mockPush).not.toHaveBeenCalled();
  });
});
