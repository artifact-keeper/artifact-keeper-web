// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { served, serveRepositories } from "@/hooks/__mocks__/served-repositories";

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

interface MutationConfig {
  mutationFn: (...a: unknown[]) => unknown;
  onSuccess?: (...a: unknown[]) => void;
  onError?: (...a: unknown[]) => void;
}
const mutationConfigs: MutationConfig[] = [];
const mutateFns: Array<ReturnType<typeof vi.fn>> = [];
const mockInvalidate = vi.fn();
let countsData: Record<string, number> | undefined;
let packagesData: { data: unknown; isLoading?: boolean; isError?: boolean; error?: unknown } = {
  data: [],
  isLoading: false,
};

vi.mock("@/components/common/repository-picker");
vi.mock("@/hooks/use-repositories");
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { queryKey: unknown[]; queryFn: () => unknown; enabled?: boolean }) => {
    if (opts.queryKey[0] === "repository") {
      const data = opts.enabled ? served.repositories.find((r) => r.key === opts.queryKey[1]) : undefined;
      return { data, error: opts.enabled && !data ? new Error("Repository not found") : null, refetch: vi.fn() };
    }
    if (opts.queryKey[2] === "stats") return { data: countsData };
    // curation packages
    if (opts.enabled !== false) {
      try {
        opts.queryFn();
      } catch {
        /* ignore */
      }
    }
    return { refetch: vi.fn(), isFetching: false, ...packagesData };
  },
  useMutation: (config: MutationConfig) => {
    mutationConfigs.push(config);
    const mutate = vi.fn();
    mutateFns.push(mutate);
    return { mutate, isPending: false };
  },
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

const mockToastSuccess = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (...a: unknown[]) => mockToastSuccess(...a), error: vi.fn() } }));

const api = {
  listPackages: vi.fn(),
  approve: vi.fn(),
  block: vi.fn(),
  bulkApprove: vi.fn(),
  bulkBlock: vi.fn(),
  reEvaluate: vi.fn(),
};
vi.mock("@/lib/api/curation", () => ({
  curationApi: {
    listPackages: (...a: unknown[]) => api.listPackages(...a),
    approve: (...a: unknown[]) => api.approve(...a),
    block: (...a: unknown[]) => api.block(...a),
    bulkApprove: (...a: unknown[]) => api.bulkApprove(...a),
    bulkBlock: (...a: unknown[]) => api.bulkBlock(...a),
    reEvaluate: (...a: unknown[]) => api.reEvaluate(...a),
  },
}));
vi.mock("@/lib/api/repositories", () => ({ repositoriesApi: { list: vi.fn() } }));

let searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => searchParams }));
// The MCP queue has its own tests; here it only has to be the one rendered.
vi.mock("./_components/mcp-curation-queue", () => ({
  McpCurationQueue: ({ repoKey }: { repoKey: string }) => <div data-testid="mcp-queue">{repoKey}</div>,
}));

let isAdmin = true;
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: isAdmin ? { is_admin: true } : { is_admin: false } }),
}));

// Native <select> that forwards aria-label so tests can target each one.
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value?: string; onValueChange?: (v: string) => void; children: React.ReactNode }) => {
    const items: Array<{ value: string; label: string }> = [];
    let ariaLabel = "";
    React.Children.forEach(children, (child) => {
      if (!React.isValidElement(child)) return;
      const el = child as React.ReactElement<{ "aria-label"?: string; children?: React.ReactNode }>;
      if (el.props["aria-label"]) ariaLabel = el.props["aria-label"];
      React.Children.forEach(el.props.children, (sub) => {
        if (React.isValidElement(sub) && (sub.props as Record<string, unknown>).value) {
          const p = sub.props as { value: string; children: React.ReactNode };
          items.push({ value: p.value, label: String(p.children) });
        }
      });
    });
    return (
      <select aria-label={ariaLabel} value={value} onChange={(e) => onValueChange?.(e.target.value)}>
        <option value="" />
        {items.map((i) => (
          <option key={i.value} value={i.value}>{i.label}</option>
        ))}
      </select>
    );
  },
  SelectTrigger: ({ children, ...p }: { children: React.ReactNode }) => <span {...p}>{children}</span>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}));

vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ checked, onCheckedChange, "aria-label": al }: { checked?: boolean; onCheckedChange?: (v: boolean) => void; "aria-label"?: string }) => (
    <input type="checkbox" aria-label={al} checked={!!checked} onChange={(e) => onCheckedChange?.(e.target.checked)} />
  ),
}));

import CurationPage from "./page";

const PKG = {
  id: "p1",
  name: "left-pad",
  version: "1.3.0",
  format: "npm",
  repository_key: "staging-npm",
  description: null,
  size_bytes: 1024,
  download_count: 0,
  metadata: {},
  created_at: "x",
  updated_at: "y",
};
const MIXED = {
  items: [
    { id: "r1", key: "staging-npm", repo_type: "staging", format: "npm" },
    { id: "r2", key: "local", repo_type: "local", format: "npm" },
    { id: "m1", key: "mcp-proxy", repo_type: "remote", format: "mcp" },
    { id: "m2", key: "mcp-local", repo_type: "local", format: "mcp" },
  ],
};
const STAGING = { items: [{ id: "r1", key: "staging-npm", repo_type: "staging" }, { id: "r2", key: "local", repo_type: "local" }] };

const approveMutate = () => mutateFns[mutateFns.length - 4];
const blockMutate = () => mutateFns[mutateFns.length - 3];
const bulkMutate = () => mutateFns[mutateFns.length - 2];
const reEvalMutate = () => mutateFns[mutateFns.length - 1];

beforeEach(() => {
  mutationConfigs.length = 0;
  mutateFns.length = 0;
  vi.clearAllMocks();
  isAdmin = true;
  serveRepositories([]);
  countsData = undefined;
  packagesData = { data: [], isLoading: false };
  searchParams = new URLSearchParams();
});
afterEach(() => cleanup());

async function selectRepo(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(screen.getByLabelText("Curation repository"), "r1");
}

describe("CurationPage", () => {
  it("gates non-admins", () => {
    isAdmin = false;
    render(<CurationPage />);
    expect(screen.getByText(/requires administrator access/i)).toBeInTheDocument();
  });

  it("prompts to pick a staging repo before loading", () => {
    render(<CurationPage />);
    expect(screen.getByText(/Select a staging repository or an MCP remote to review/i)).toBeInTheDocument();
  });

  it("lists MCP remotes beside staging repositories", () => {
    serveRepositories(MIXED.items);
    render(<CurationPage />);
    const options = within(screen.getByLabelText("Curation repository")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toContain("staging-npm");
    expect(options).toContain("mcp-proxy (MCP remote)");
    expect(options).not.toContain("local");
    expect(options).not.toContain("mcp-local");
  });

  it("renders the MCP queue instead of the package queue for an MCP remote", async () => {
    const user = userEvent.setup();
    serveRepositories(MIXED.items);
    render(<CurationPage />);
    await user.selectOptions(screen.getByLabelText("Curation repository"), "m1");
    expect(screen.getByTestId("mcp-queue")).toHaveTextContent("mcp-proxy");
    expect(screen.queryByLabelText("Status filter")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Re-evaluate/i })).not.toBeInTheDocument();
    expect(api.listPackages).not.toHaveBeenCalled();
  });

  it("selects the repository named by ?repo=", () => {
    serveRepositories(MIXED.items);
    searchParams = new URLSearchParams("repo=mcp-proxy");
    render(<CurationPage />);
    expect(screen.getByTestId("mcp-queue")).toHaveTextContent("mcp-proxy");
    expect((screen.getByLabelText("Curation repository") as HTMLSelectElement).value).toBe("m1");
  });

  it("ignores a ?repo= that is not curated", () => {
    serveRepositories(MIXED.items);
    searchParams = new URLSearchParams("repo=local");
    render(<CurationPage />);
    expect(screen.getByText(/Select a staging repository or an MCP remote/i)).toBeInTheDocument();
  });

  it("says so when the repository named by ?repo= cannot be loaded", () => {
    serveRepositories(MIXED.items);
    searchParams = new URLSearchParams("repo=gone");
    render(<CurationPage />);
    expect(screen.getByText("Couldn't load the repository gone")).toBeInTheDocument();
  });

  it("shows the empty queue after selecting a repo", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    render(<CurationPage />);
    await selectRepo(user);
    expect(screen.getByText(/No pending packages/i)).toBeInTheDocument();
    expect(api.listPackages).toHaveBeenCalledWith("r1", { status: "pending", limit: 50, offset: 0 });
  });

  it("shows an error state with retry", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: undefined, isLoading: false, isError: true, error: new Error("x") };
    render(<CurationPage />);
    await selectRepo(user);
    expect(screen.getByText(/Couldn't load the curation queue/i)).toBeInTheDocument();
  });

  it("lists packages and approves / blocks per row", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: [PKG], isLoading: false };
    render(<CurationPage />);
    await selectRepo(user);
    expect(screen.getByText("left-pad")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Approve left-pad/i }));
    expect(approveMutate()).toHaveBeenCalledWith("p1");
    await user.click(screen.getByRole("button", { name: /Block left-pad/i }));
    expect(blockMutate()).toHaveBeenCalledWith("p1");
  });

  it("bulk-approves selected packages with a reason", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: [PKG], isLoading: false };
    render(<CurationPage />);
    await selectRepo(user);
    await user.click(screen.getByLabelText("Select left-pad"));
    await user.click(screen.getByRole("button", { name: /^Approve$/i }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "cve-free");
    await user.click(within(dialog).getByRole("button", { name: /confirm/i }));
    expect(bulkMutate()).toHaveBeenCalledWith({ action: "approve", ids: ["p1"], why: "cve-free" });
  });

  it("disables bulk Confirm until a non-blank reason is entered", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: [PKG], isLoading: false };
    render(<CurationPage />);
    await selectRepo(user);
    await user.click(screen.getByLabelText("Select left-pad"));
    await user.click(screen.getByRole("button", { name: /^Approve$/i }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: /confirm/i });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Reason"), "   ");
    expect(confirm).toBeDisabled(); // whitespace-only stays disabled
    await user.type(within(dialog).getByLabelText("Reason"), "ok");
    expect(confirm).toBeEnabled();
  });

  it("clears the reason when the bulk dialog is cancelled", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: [PKG], isLoading: false };
    render(<CurationPage />);
    await selectRepo(user);
    await user.click(screen.getByLabelText("Select left-pad"));
    await user.click(screen.getByRole("button", { name: /^Approve$/i }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "typed");
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
    // reopen — the field should be empty again
    await user.click(screen.getByRole("button", { name: /^Approve$/i }));
    dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Reason") as HTMLInputElement).value).toBe("");
  });

  it("select-all selects every row", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: [PKG, { ...PKG, id: "p2", name: "right-pad" }], isLoading: false };
    render(<CurationPage />);
    await selectRepo(user);
    await user.click(screen.getByLabelText("Select all"));
    expect(screen.getByText(/2 selected/i)).toBeInTheDocument();
  });

  it("hides the Approve action on the approved queue", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: [PKG], isLoading: false };
    render(<CurationPage />);
    await selectRepo(user);
    await user.selectOptions(screen.getByLabelText("Status filter"), "approved");
    expect(screen.queryByRole("button", { name: /Approve left-pad/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Block left-pad/i })).toBeInTheDocument();
  });

  it("lists packages flagged for review and offers both decisions (#1360)", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: [{ ...PKG, status: "review" }], isLoading: false };
    render(<CurationPage />);
    await selectRepo(user);
    await user.selectOptions(screen.getByLabelText("Status filter"), "review");
    expect(api.listPackages).toHaveBeenLastCalledWith("r1", expect.objectContaining({ status: "review" }));
    expect(screen.getByRole("button", { name: /Approve left-pad/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Block left-pad/i })).toBeInTheDocument();
  });

  it("pages through the queue and shows the count of each status (#1374)", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    packagesData = { data: [PKG], isLoading: false };
    countsData = { pending: 55, review: 3 };
    render(<CurationPage />);
    await selectRepo(user);
    expect(screen.getByRole("option", { name: "review (3)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "blocked (0)" })).toBeInTheDocument();
    expect(screen.getByText("1-50 of 55")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Select left-pad"));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(api.listPackages).toHaveBeenLastCalledWith("r1", { status: "pending", limit: 50, offset: 50 });
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Status filter"), "review");
    expect(api.listPackages).toHaveBeenLastCalledWith("r1", { status: "review", limit: 50, offset: 0 });
  });

  it("re-evaluates the queue", async () => {
    const user = userEvent.setup();
    serveRepositories(STAGING.items);
    render(<CurationPage />);
    await selectRepo(user);
    await user.click(screen.getByRole("button", { name: /Re-evaluate/i }));
    expect(reEvalMutate()).toHaveBeenCalled();
  });

  it("mutation callbacks invalidate, toast, and call the API", () => {
    render(<CurationPage />);
    const [approve, block, bulk, reEval] = mutationConfigs;
    approve.mutationFn("p1");
    block.mutationFn("p1");
    bulk.mutationFn({ action: "block", ids: ["p1"], why: "r" });
    reEval.mutationFn();
    expect(api.approve).toHaveBeenCalledWith("p1");
    expect(api.block).toHaveBeenCalledWith("p1");
    expect(api.bulkBlock).toHaveBeenCalledWith(["p1"], "r");
    expect(api.reEvaluate).toHaveBeenCalled();
    approve.onSuccess?.(PKG);
    bulk.onSuccess?.(2, { action: "approve" });
    reEval.onSuccess?.(3);
    expect(mockInvalidate).toHaveBeenCalled();
    expect(mockToastSuccess).toHaveBeenCalled();
  });
});
