// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

const mockCreate = vi.fn();
vi.mock("@/lib/api/permissions", () => ({
  permissionsApi: { list: vi.fn(), create: (...a: unknown[]) => mockCreate(...a) },
}));

const mockReposList = vi.fn();
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: { list: (...a: unknown[]) => mockReposList(...a) },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/components/ui/popover", () => {
  let currentOpen = false;
  let currentOnOpenChange: ((open: boolean) => void) | undefined;
  return {
    Popover: ({ children, open, onOpenChange }: any) => {
      currentOpen = open ?? false;
      currentOnOpenChange = onOpenChange;
      return <>{children}</>;
    },
    PopoverTrigger: ({ children }: any) => (
      <span onClick={() => currentOnOpenChange?.(!currentOpen)}>{children}</span>
    ),
    PopoverContent: ({ children }: any) => <>{children}</>,
  };
});

vi.mock("@/components/ui/command", () => ({
  Command: ({ children }: any) => <div>{children}</div>,
  CommandInput: ({ value, onValueChange, ...props }: any) => (
    <input {...props} value={value ?? ""} onChange={(e) => onValueChange?.(e.target.value)} />
  ),
  CommandList: ({ children }: any) => <div>{children}</div>,
  CommandEmpty: ({ children }: any) => <div>{children}</div>,
  CommandGroup: ({ children }: any) => <div>{children}</div>,
  CommandItem: ({ children, onSelect }: any) => (
    <button type="button" onClick={onSelect}>
      {children}
    </button>
  ),
}));

vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ id, checked, onCheckedChange }: any) => (
    <input
      type="checkbox"
      id={id}
      checked={checked ?? false}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
    />
  ),
}));

import { AccountAccess, summarizeGrants } from "../account-access";

const ACCOUNT = {
  id: "sa-1",
  username: "svc-ci",
  is_active: true,
  token_count: 0,
  created_at: "",
  updated_at: "",
};

const REPOS = [
  { id: "repo-1", key: "maven-releases", name: "maven-releases" },
  { id: "repo-2", key: "npm-local", name: "npm-local" },
];

function renderAccess(props: Partial<React.ComponentProps<typeof AccountAccess>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AccountAccess account={ACCOUNT} grants={[]} loading={false} {...props} />
    </QueryClientProvider>,
  );
}

async function pickRepo(user: ReturnType<typeof userEvent.setup>, key: string) {
  await user.click(screen.getByRole("combobox", { name: "Repositories" }));
  await user.click(await screen.findByRole("button", { name: key }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockReposList.mockResolvedValue({
    items: REPOS,
    pagination: { page: 1, per_page: 100, total: 2, total_pages: 1 },
  });
});
afterEach(() => cleanup());

describe("AccountAccess", () => {
  it("says an account with no grants has no access", () => {
    renderAccess();
    expect(screen.getByText("No access")).toBeInTheDocument();
    expect(screen.getByText(/refused everywhere until it is granted access/)).toBeInTheDocument();
  });

  it("grants read and write on the chosen repository by default", async () => {
    const user = userEvent.setup();
    mockCreate.mockResolvedValue({});
    renderAccess({ initialAdding: true });

    await pickRepo(user, "maven-releases");
    await user.click(screen.getByRole("button", { name: "Grant access" }));

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({
        principal_type: "service_account",
        principal_id: "sa-1",
        target_type: "repository",
        target_id: "repo-1",
        actions: ["read", "write"],
      }),
    );
    // Back to the closed panel once everything saved.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Grant access" })).toBeNull());
  });

  it("searches repositories on the server, so ones past the first page can be found", async () => {
    const user = userEvent.setup();
    renderAccess({ initialAdding: true });
    await user.click(screen.getByRole("combobox", { name: "Repositories" }));
    await user.type(screen.getByRole("textbox", { name: "Search repositories" }), "npm");
    await waitFor(() =>
      expect(mockReposList).toHaveBeenLastCalledWith(expect.objectContaining({ q: "npm" })),
    );
  });

  it("lists a failed grant with its error, and Retry resends only that one", async () => {
    const user = userEvent.setup();
    mockCreate
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("repository is locked"));
    renderAccess({ initialAdding: true });

    await pickRepo(user, "maven-releases");
    await user.click(screen.getByRole("button", { name: "npm-local" }));
    await user.click(screen.getByRole("button", { name: "Grant access" }));

    expect(await screen.findByText("Some access was not granted")).toBeInTheDocument();
    expect(screen.getByText(/repository is locked/)).toBeInTheDocument();

    mockCreate.mockResolvedValueOnce({});
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(3));
    expect(mockCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ target_id: "repo-2" }),
    );
    await waitFor(() => expect(screen.queryByText("Some access was not granted")).toBeNull());
  });

  it("keeps only the failed targets in the form, so Grant access again does not resend saved ones", async () => {
    const user = userEvent.setup();
    mockCreate
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("repository is locked"));
    renderAccess({ initialAdding: true });

    await pickRepo(user, "maven-releases");
    await user.click(screen.getByRole("button", { name: "npm-local" }));
    await user.click(screen.getByRole("button", { name: "Grant access" }));
    expect(await screen.findByText("Some access was not granted")).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "Remove maven-releases" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove npm-local" })).toBeInTheDocument();

    mockCreate.mockResolvedValueOnce({});
    await user.click(screen.getByRole("button", { name: "Grant access" }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(3));
    expect(mockCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ target_id: "repo-2" }),
    );
  });

  it("does not offer a repository the account already has a rule on", async () => {
    const user = userEvent.setup();
    renderAccess({
      initialAdding: true,
      grants: [
        {
          id: "p1",
          principal_type: "service_account",
          principal_id: "sa-1",
          target_type: "repository",
          target_id: "repo-1",
          target_name: "maven-releases",
          actions: ["read"],
          created_at: "",
          updated_at: "",
        },
      ],
    });
    await user.click(screen.getByRole("combobox", { name: "Repositories" }));
    expect(await screen.findByRole("button", { name: "npm-local" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "maven-releases" })).toBeNull();
  });
});

describe("summarizeGrants", () => {
  it("counts targets by type", () => {
    const g = (target_type: "repository" | "project") => ({
      id: "x",
      principal_type: "service_account" as const,
      principal_id: "sa-1",
      target_type,
      target_id: "t",
      actions: ["read" as const],
      created_at: "",
      updated_at: "",
    });
    expect(summarizeGrants([g("repository"), g("repository"), g("project")])).toBe(
      "2 repositories, 1 project",
    );
  });
});
