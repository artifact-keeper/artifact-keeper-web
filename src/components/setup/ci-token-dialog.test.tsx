// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

import type { Repository } from "@/types";

const sa = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  createToken: vi.fn(),
}));
const perms = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn() }));
const scope = vi.hoisted(() => ({ getTokenScopeAnalysis: vi.fn() }));
const q = vi.hoisted(() => ({
  accounts: [] as unknown[],
  policy: undefined as unknown,
}));

vi.mock("@/lib/api/service-accounts", () => ({ serviceAccountsApi: sa }));
vi.mock("@/lib/api/permissions", () => ({ permissionsApi: perms }));
vi.mock("@/lib/api/service-account-scope", () => scope);
vi.mock("@/lib/api/token-policy", () => ({
  tokenPolicyApi: { get: vi.fn() },
  TOKEN_POLICY_QUERY_KEY: ["admin", "token-policy"],
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { queryKey: unknown[] }) => {
    if (opts.queryKey[0] === "service-accounts") return { data: q.accounts, isLoading: false };
    if (opts.queryKey[0] === "admin") return { data: q.policy, isLoading: false };
    return { data: undefined, isLoading: false };
  },
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("lucide-react", () => {
  const stub = (name: string) => {
    const Icon = (props: Record<string, unknown>) => <span data-testid={`icon-${name}`} {...props} />;
    Icon.displayName = name;
    return Icon;
  };
  return {
    AlertTriangle: stub("AlertTriangle"),
    CalendarClock: stub("CalendarClock"),
    CheckCircle2: stub("CheckCircle2"),
    CircleDashed: stub("CircleDashed"),
    Info: stub("Info"),
    KeyRound: stub("KeyRound"),
    Loader2: stub("Loader2"),
    XCircle: stub("XCircle"),
    Check: stub("Check"),
    Copy: stub("Copy"),
  };
});

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open }: { children: React.ReactNode; open: boolean }) =>
    open ? <div data-testid="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

// A native select stands in for the Radix one, which jsdom cannot open.
vi.mock("@/components/ui/select", () => ({
  Select: ({
    children,
    value,
    onValueChange,
  }: {
    children: React.ReactNode;
    value: string;
    onValueChange: (v: string) => void;
  }) => (
    <select data-testid="select" value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({
    children,
    value,
    disabled,
  }: {
    children: React.ReactNode;
    value: string;
    disabled?: boolean;
  }) => (
    <option value={value} disabled={disabled}>
      {children}
    </option>
  ),
}));

vi.mock("@/components/common/copy-button", () => ({
  CopyButton: ({ value }: { value: string }) => <button data-copy={value}>Copy</button>,
}));

import { CiTokenCard, CiTokenDialog } from "./ci-token-dialog";

const repo: Repository = {
  id: "repo-1",
  key: "libs",
  name: "Libs",
  format: "maven",
  repo_type: "local",
  is_public: false,
  storage_used_bytes: 0,
  created_at: "2025-01-01T00:00:00Z",
  updated_at: "2025-01-01T00:00:00Z",
};

const TOKEN = "abcd1234_0123456789abcdef0123456789abcdef";

describe("CiTokenDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    q.accounts = [];
    q.policy = undefined;
    sa.create.mockResolvedValue({ id: "sa-1", username: "svc-ci-libs" });
    perms.list.mockResolvedValue({ items: [], pagination: {} });
    perms.create.mockResolvedValue({});
    sa.createToken.mockResolvedValue({
      id: "tok-1",
      token: TOKEN,
      name: "ci-libs",
      expires_at: null,
      policy_applied: false,
    });
  });
  afterEach(() => cleanup());

  it("opens from the repository card and explains the access model", () => {
    render(<CiTokenCard repository={repo} />);
    fireEvent.click(screen.getByRole("button", { name: "Create a CI token for this repository" }));
    expect(screen.getByRole("heading", { name: "Create a CI token for libs" })).toBeInTheDocument();
    expect(
      screen.getAllByText(/A service account can only do what it has been granted/).length,
    ).toBeGreaterThan(0);
    expect(screen.getByDisplayValue("ci-libs")).toBeInTheDocument();
    expect(screen.getByText("Its username will be svc-ci-libs.")).toBeInTheDocument();
  });

  it("blocks a new account whose name is already taken", () => {
    q.accounts = [{ id: "sa-9", username: "svc-ci-libs", is_active: true, token_count: 0 }];
    render(<CiTokenDialog repository={repo} onClose={vi.fn()} />);
    expect(screen.getByText(/already exists/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create token" })).toBeDisabled();
  });

  it("runs the flow and shows the token once with a Maven snippet", async () => {
    render(<CiTokenDialog repository={repo} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));

    expect(await screen.findByTestId("ci-token-value")).toHaveTextContent(TOKEN);
    expect(sa.createToken).toHaveBeenCalledWith(
      "sa-1",
      expect.objectContaining({
        scopes: ["read:artifacts", "write:artifacts"],
        repository_ids: ["repo-1"],
      }),
    );
    expect(document.body.textContent).toContain(`<password>${TOKEN}</password>`);
    expect(document.body.textContent).toContain("Any username works. The token is the password.");
  });

  it("shows which step failed and retries from there", async () => {
    perms.create.mockRejectedValueOnce(new Error("boom"));
    render(<CiTokenDialog repository={repo} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));

    await waitFor(() =>
      expect(screen.getByTestId("ci-step-grant")).toHaveAttribute("data-status", "failed"),
    );
    expect(screen.getByTestId("ci-step-account")).toHaveAttribute("data-status", "done");
    expect(screen.getByTestId("ci-step-token")).toHaveAttribute("data-status", "pending");
    expect(screen.getByText(/No token was created/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Permissions" })).toHaveAttribute(
      "href",
      "/permissions",
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("ci-token-value")).toHaveTextContent(TOKEN);
    expect(sa.create).toHaveBeenCalledTimes(1);
  });

  it("warns about virtual members the account cannot read", async () => {
    scope.getTokenScopeAnalysis.mockResolvedValue({
      unreachable: [
        { virtual_repo_key: "libs", members: [{ repo_key: "private-libs", reason: "no_grant" }] },
      ],
      unreachable_member_count: 1,
    });
    render(<CiTokenDialog repository={{ ...repo, repo_type: "virtual" }} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    expect(await screen.findByText("Some members are out of reach")).toBeInTheDocument();
    expect(scope.getTokenScopeAnalysis).toHaveBeenCalledWith("sa-1", "tok-1");
  });

  it("defaults a remote repository to pull only", () => {
    render(<CiTokenDialog repository={{ ...repo, repo_type: "remote" }} onClose={vi.fn()} />);
    const pullOnly = screen.getByText("Pull only").closest("label")?.querySelector("input");
    expect(pullOnly).toBeChecked();
  });

  it("drops Never from the expiry choices when the policy binds service accounts", () => {
    q.policy = {
      policy: {
        require_expiration: true,
        min_days: 30,
        max_days: 90,
        default_days: null,
        apply_to_service_accounts: true,
      },
    };
    render(<CiTokenDialog repository={repo} onClose={vi.fn()} />);
    expect(screen.queryByRole("option", { name: "Never" })).toBeNull();
    expect(screen.getByText(/within 30 to 90 days/)).toBeInTheDocument();
  });
});
