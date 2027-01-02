// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

// lucide-react icons: explicit named exports (NO Proxy to avoid vitest hangs)
vi.mock("lucide-react", () => {
  const stub = (name: string) => {
    const Icon = (props: any) => <span data-testid={`icon-${name}`} {...props} />;
    Icon.displayName = name;
    return Icon;
  };
  return {
    Bot: stub("Bot"),
    Plus: stub("Plus"),
    Trash2: stub("Trash2"),
    Pencil: stub("Pencil"),
    Key: stub("Key"),
    ToggleLeft: stub("ToggleLeft"),
    ToggleRight: stub("ToggleRight"),
    Check: stub("Check"),
    ChevronsUpDown: stub("ChevronsUpDown"),
    X: stub("X"),
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: true } }),
}));

const mockUseQuery = vi.fn();
const mockUseMutation = vi.fn();
const mockInvalidateQueries = vi.fn();
vi.mock("@/components/common/repository-picker");
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: any) => mockUseQuery(opts),
  useMutation: (opts: any) => mockUseMutation(opts),
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));

vi.mock("@/lib/api/service-accounts", () => ({
  serviceAccountsApi: {
    previewRepoSelector: vi.fn(),
    list: vi.fn(),
    listTokens: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    createToken: vi.fn(),
    revokeToken: vi.fn(),
  },
}));

const mockPermissionCreate = vi.fn();
vi.mock("@/lib/api/permissions", () => ({
  permissionsApi: { list: vi.fn(), create: (...a: any[]) => mockPermissionCreate(...a) },
}));
vi.mock("@/lib/api/projects", () => ({
  projectsApi: { list: vi.fn() },
}));

vi.mock("@/lib/constants/token", () => ({
  SCOPES: [{ value: "read:artifacts", label: "Read" }],
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));
vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => <input {...props} />,
}));
vi.mock("@/components/ui/label", () => ({
  Label: ({ children, htmlFor }: any) => <label htmlFor={htmlFor}>{children}</label>,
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
vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children }: any) => <span>{children}</span>,
}));
vi.mock("@/components/ui/alert", () => ({
  Alert: ({ children }: any) => <div>{children}</div>,
  AlertTitle: ({ children }: any) => <div>{children}</div>,
  AlertDescription: ({ children }: any) => <div>{children}</div>,
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open }: any) =>
    open ? <div data-testid="dialog">{children}</div> : null,
  DialogContent: ({ children }: any) => <div>{children}</div>,
  DialogHeader: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
  DialogDescription: ({ children }: any) => <p>{children}</p>,
  DialogFooter: ({ children }: any) => <div>{children}</div>,
}));
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: any) => <div>{children}</div>,
  TooltipTrigger: ({ children }: any) => <div>{children}</div>,
  TooltipContent: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("@/components/common/page-header", () => ({
  PageHeader: ({ title, actions }: any) => (
    <div>
      <h1>{title}</h1>
      {actions}
    </div>
  ),
}));
vi.mock("@/components/common/confirm-dialog", () => ({
  ConfirmDialog: ({ open, title }: any) => (open ? <div>{title}</div> : null),
}));
vi.mock("@/components/common/status-badge", () => ({
  StatusBadge: ({ status }: any) => <span>{status}</span>,
}));
vi.mock("@/components/common/empty-state", () => ({
  EmptyState: ({ title }: any) => <div data-testid="empty-state">{title}</div>,
}));
vi.mock("@/components/common/data-table", () => ({
  DataTable: ({ data, columns, rowKey }: any) => (
    <table>
      <tbody>
        {(data ?? []).map((row: any, i: number) => (
          <tr key={rowKey ? rowKey(row) : i}>
            {columns.map((c: any) => (
              <td key={c.id}>{c.cell ? c.cell(row) : null}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ),
}));
vi.mock("@/components/common/token-create-form", () => ({
  TokenCreateForm: ({ onSubmit, scopes, notice, repoSelectorPreview, name, onNameChange, onScopesChange, onCancel }: any) => (
    <div>
      {repoSelectorPreview && (
        <button
          data-testid="form-preview-btn"
          onClick={() => repoSelectorPreview({ match_formats: ["npm"] })}
        >
          Preview
        </button>
      )}
      <input aria-label="Token name" value={name} onChange={(e) => onNameChange(e.target.value)} />
      <button onClick={() => onScopesChange(["admin"])}>Only admin</button>
      <button onClick={onCancel}>Cancel token</button>
      <button data-testid="form-submit-btn" data-scopes={scopes.join(",")} onClick={onSubmit}>
        Create
      </button>
      {notice}
    </div>
  ),
}));
vi.mock("@/components/common/token-created-alert", () => ({
  TokenCreatedAlert: ({ token, expiresAt, policyApplied }: any) => (
    <div
      data-testid="token-created-alert"
      data-expires-at={expiresAt ?? ""}
      data-policy-applied={String(!!policyApplied)}
    >
      {token}
    </div>
  ),
}));

// ---------------------------------------------------------------------------
// Component under test
// ---------------------------------------------------------------------------

import ServiceAccountsPage from "../page";
import { ApiError } from "@/lib/api/fetch";

const ACCOUNT = {
  id: "sa-1",
  username: "ci-bot",
  display_name: "CI",
  is_active: true,
  token_count: 0,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const OTHER_ACCOUNT = { ...ACCOUNT, id: "sa-2", username: "svc-deploy", display_name: "Deploy" };

const GRANT = {
  id: "perm-1",
  principal_type: "service_account",
  principal_id: "sa-2",
  principal_name: "svc-deploy",
  target_type: "repository",
  target_id: "repo-1",
  target_name: "maven-releases",
  actions: ["read", "write"],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

/** The page's useMutation options, in declaration order. */
let mutationConfigs: any[] = [];
/** What each useMutation call returned, in the same order. */
let mutationResults: { mutate: ReturnType<typeof vi.fn>; isPending: boolean }[] = [];
const CREATE_MUTATION = 0;
/** How many useMutation calls the page makes per render. */
const MUTATIONS_PER_RENDER = 5;

/** Index of `createTokenMutation` among the page's useMutation calls. */
const CREATE_TOKEN_MUTATION = 3;

function setupMocks() {
  mutationConfigs = [];
  mutationResults = [];
  mockUseQuery.mockImplementation((opts: any) => {
    if (opts.queryKey[0] === "service-accounts") {
      return { data: [ACCOUNT, OTHER_ACCOUNT], isLoading: false };
    }
    if (opts.queryKey[1] === "service-account-grants") {
      return { data: [GRANT], isLoading: false };
    }
    return { data: [], isLoading: false };
  });
  mockUseMutation.mockImplementation((opts: any) => {
    mutationConfigs.push(opts);
    const result = { mutate: vi.fn(), isPending: false };
    mutationResults.push(result);
    return result;
  });
}

/** Open the per-account "Manage Tokens" dialog. */
function openTokenDialog() {
  const manageButton = screen
    .getAllByTestId("icon-Key")[0]
    .closest("button") as HTMLButtonElement;
  fireEvent.click(manageButton);
}

beforeEach(() => {
  vi.clearAllMocks();
  setupMocks();
});

afterEach(() => cleanup());

describe("ServiceAccountsPage, token selector preview (#1333)", () => {
  it("previews through the service-account endpoint", async () => {
    const { serviceAccountsApi } = await import("@/lib/api/service-accounts");
    render(<ServiceAccountsPage />);
    openTokenDialog();
    fireEvent.click(screen.getByRole("button", { name: /Create Token/ }));
    fireEvent.click(screen.getByTestId("form-preview-btn"));
    expect(serviceAccountsApi.previewRepoSelector).toHaveBeenCalledWith({
      match_formats: ["npm"],
    });
  });
});

it("shortens a long description and keeps its full text in the tooltip (#1469)", () => {
  const description = "Publishes the nightly builds of the platform team. ".repeat(4).trim();
  mockUseQuery.mockImplementation((opts: any) => ({
    data: opts.queryKey[0] === "service-accounts" ? [{ ...ACCOUNT, display_name: description }] : [],
    isLoading: false,
  }));
  render(<ServiceAccountsPage />);
  const cell = screen.getByTitle(description);
  expect(cell).toHaveTextContent(description);
  expect(cell).toHaveClass("truncate", "max-w-xs");
});

describe("ServiceAccountsPage — token reveal (#854)", () => {
  it("hands the reveal the expiry the instance policy applied", () => {
    render(<ServiceAccountsPage />);
    openTokenDialog();

    act(() => {
      mutationConfigs[CREATE_TOKEN_MUTATION].onSuccess({
        id: "tok-1",
        name: "deploy",
        token: "akt_secret",
        expires_at: "2026-12-17T09:30:00Z",
        policy_applied: true,
      });
    });

    const alert = screen.getByTestId("token-created-alert");
    expect(alert).toHaveTextContent("akt_secret");
    expect(alert).toHaveAttribute("data-expires-at", "2026-12-17T09:30:00Z");
    expect(alert).toHaveAttribute("data-policy-applied", "true");
  });

  it("reports a never-expiring mint as such", () => {
    render(<ServiceAccountsPage />);
    openTokenDialog();

    act(() => {
      mutationConfigs[CREATE_TOKEN_MUTATION].onSuccess({
        id: "tok-2",
        name: "deploy",
        token: "akt_secret",
        expires_at: null,
        policy_applied: false,
      });
    });

    const alert = screen.getByTestId("token-created-alert");
    expect(alert).toHaveAttribute("data-expires-at", "");
    expect(alert).toHaveAttribute("data-policy-applied", "false");
  });

  it("shows the backend's out-of-range refusal verbatim", async () => {
    const { toast } = await import("sonner");
    render(<ServiceAccountsPage />);

    const message =
      "expires_in_days (5000) violates this instance's token expiration " +
      "policy: it must be between 7 and 365 days";
    act(() => {
      mutationConfigs[CREATE_TOKEN_MUTATION].onError(
        new ApiError(400, JSON.stringify({ code: "VALIDATION_ERROR", message })),
      );
    });

    expect(toast.error).toHaveBeenCalledWith(message);
  });

  it("falls back to the generic label for an opaque failure", async () => {
    const { toast } = await import("sonner");
    render(<ServiceAccountsPage />);

    act(() => {
      mutationConfigs[CREATE_TOKEN_MUTATION].onError(undefined);
    });

    expect(toast.error).toHaveBeenCalledWith("Failed to create token");
  });
});

describe("ServiceAccountsPage — token read scope (#1279)", () => {
  it("marks a listed token that has no artifact read scope", () => {
    mockUseQuery.mockImplementation((opts: any) =>
      opts.queryKey[0] === "service-accounts"
        ? { data: [ACCOUNT], isLoading: false }
        : opts.queryKey[0] !== "service-account-tokens"
          ? { data: [], isLoading: false }
          : {
            data: [
              { id: "t-sync", name: "sync", token_prefix: "akt_s", scopes: ["trigger:sync"], created_at: "2026-01-01T00:00:00Z" },
              { id: "t-read", name: "pull", token_prefix: "akt_r", scopes: ["read:artifacts"], created_at: "2026-01-01T00:00:00Z" },
            ],
            isLoading: false,
          },
    );
    render(<ServiceAccountsPage />);
    openTokenDialog();

    expect(screen.getAllByText("No read scope")).toHaveLength(1);
  });

  it("shows the backend's refusal of an empty scope list verbatim", async () => {
    const { toast } = await import("sonner");
    render(<ServiceAccountsPage />);

    const message = "A token needs at least one scope";
    act(() => {
      mutationConfigs[CREATE_TOKEN_MUTATION].onError(
        new ApiError(400, JSON.stringify({ code: "VALIDATION_ERROR", message })),
      );
    });

    expect(toast.error).toHaveBeenCalledWith(message);
  });
});

describe("ServiceAccountsPage — what an account can reach (artifact-keeper#6944)", () => {
  it("marks an account without grants as No access, with Add access inline", () => {
    render(<ServiceAccountsPage />);
    const row = screen.getByText("ci-bot").closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("No access");
    expect(row).toHaveTextContent("Add access");
  });

  it("summarizes an account's grants in the list", () => {
    render(<ServiceAccountsPage />);
    const row = screen.getByText("svc-deploy").closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("1 repository");
    expect(row).not.toHaveTextContent("No access");
  });

  it("does not claim No access when the rules could not be read", () => {
    mockUseQuery.mockImplementation((opts: any) => {
      if (opts.queryKey[0] === "service-accounts") return { data: [ACCOUNT], isLoading: false };
      if (opts.queryKey[1] === "service-account-grants") {
        return { data: undefined, isLoading: false, isError: true };
      }
      return { data: [], isLoading: false };
    });
    render(<ServiceAccountsPage />);
    const row = screen.getByText("ci-bot").closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("Unavailable");
    expect(row).not.toHaveTextContent("No access");
  });

  it("shows the account's grants next to its tokens, with a Manage access link", () => {
    render(<ServiceAccountsPage />);
    const manage = screen.getAllByTestId("icon-Key")[1].closest("button") as HTMLButtonElement;
    fireEvent.click(manage);

    const access = screen.getByRole("region", { name: "Access" });
    expect(access).toHaveTextContent("maven-releases");
    expect(access).toHaveTextContent("read");
    expect(access).toHaveTextContent("write");
    expect(access).toHaveTextContent("they never add access");
    expect(screen.getByText("Manage access").closest("a")).toHaveAttribute(
      "href",
      "/permissions?service_account=sa-2",
    );
  });

  it("opens the grant form straight away from the list's Add access", () => {
    render(<ServiceAccountsPage />);
    fireEvent.click(screen.getByText("Add access"));

    const access = screen.getByRole("region", { name: "Access" });
    expect(access).toHaveTextContent("No access");
    expect(access).toHaveTextContent("refused everywhere");
    expect(screen.getByRole("button", { name: "Grant access" })).toBeDisabled();
  });

  it("opens the account named by ?account= on load", () => {
    window.history.replaceState(null, "", "/service-accounts?account=sa-2");
    try {
      render(<ServiceAccountsPage />);
      expect(screen.getByRole("heading", { name: "svc-deploy" })).toBeInTheDocument();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("ServiceAccountsPage — grant access at creation (artifact-keeper#6944)", () => {
  function openCreate() {
    render(<ServiceAccountsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Create Service Account/ }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "deploy" } });
  }
  const submit = () => screen.getByRole("button", { name: "Create" });

  it("asks what the account can reach, and needs a target before it creates", () => {
    openCreate();
    expect(screen.getByText("What can this account reach?")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Grant access now" })).toBeChecked();
    expect(submit()).toBeDisabled();
  });

  it("makes No access an explicit choice, with a warning", () => {
    openCreate();
    fireEvent.click(screen.getByRole("radio", { name: "No access for now" }));
    expect(screen.getByText(/refused everywhere until it is granted access/)).toBeInTheDocument();
    expect(submit()).not.toBeDisabled();

    fireEvent.click(submit());
    // Every render calls useMutation again, so the form submits through the
    // latest render's create mutation, not the first one: look across all.
    const createCalls = mutationResults
      .filter((_, i) => i % MUTATIONS_PER_RENDER === CREATE_MUTATION)
      .flatMap((r) => r.mutate.mock.calls);
    expect(createCalls).toContainEqual([
      { req: { name: "deploy", description: undefined }, grant: null },
    ]);
  });

  it("creates the account, then its rules, and keeps the account when a rule is refused", async () => {
    const { serviceAccountsApi } = await import("@/lib/api/service-accounts");
    (serviceAccountsApi.create as any).mockResolvedValue({ id: "sa-new", username: "svc-deploy" });
    mockPermissionCreate
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("repository is locked"));
    render(<ServiceAccountsPage />);

    const result = await mutationConfigs[CREATE_MUTATION].mutationFn({
      req: { name: "deploy" },
      grant: {
        repositories: [
          { id: "r1", label: "maven-releases" },
          { id: "r2", label: "npm-local" },
        ],
        project: null,
        actions: ["read", "write"],
      },
    });

    expect(mockPermissionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        principal_type: "service_account",
        principal_id: "sa-new",
        target_id: "r1",
        actions: ["read", "write"],
      }),
    );
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].label).toBe("npm-local");
    expect(serviceAccountsApi.delete).not.toHaveBeenCalled();
  });

  it("shows which grants failed after the account was created, with a retry", () => {
    openCreate();
    act(() => {
      mutationConfigs[CREATE_MUTATION].onSuccess({
        account: { id: "sa-new", username: "svc-deploy" },
        failed: [
          {
            label: "npm-local",
            error: "repository is locked",
            request: { target_type: "repository", target_id: "r2" },
          },
        ],
      });
    });
    expect(screen.getByText(/svc-deploy was created, but some access was not granted/)).toBeInTheDocument();
    expect(screen.getByText(/repository is locked/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByText(/The account is kept/)).toBeInTheDocument();
  });

  const FAILED_GRANT = {
    label: "npm-local",
    error: "repository is locked",
    request: {
      principal_type: "service_account",
      principal_id: "sa-new",
      target_type: "repository",
      target_id: "r2",
      actions: ["read", "write"],
    },
  };

  it("closes and resets the form once the account and its rules are created", async () => {
    const { toast } = await import("sonner");
    openCreate();
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "CI" } });
    act(() => {
      mutationConfigs[mutationConfigs.length - MUTATIONS_PER_RENDER + CREATE_MUTATION].onSuccess({
        account: { id: "sa-new", username: "svc-deploy" },
        failed: [],
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Service account created");
    expect(screen.queryByText("What can this account reach?")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Create Service Account/ }));
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(screen.getByLabelText("Description")).toHaveValue("");
    expect(screen.getByRole("radio", { name: "Grant access now" })).toBeChecked();
  });

  it("Retry resends only the failed rules and closes when they all save", async () => {
    const { toast } = await import("sonner");
    mockPermissionCreate.mockResolvedValueOnce({});
    openCreate();
    act(() => {
      mutationConfigs[CREATE_MUTATION].onSuccess({
        account: { id: "sa-new", username: "svc-deploy" },
        failed: [FAILED_GRANT],
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(mockPermissionCreate).toHaveBeenCalledTimes(1);
    expect(mockPermissionCreate).toHaveBeenCalledWith(FAILED_GRANT.request);
    expect(toast.success).toHaveBeenCalledWith("Access granted");
    expect(screen.queryByText(/some access was not granted/)).toBeNull();
  });

  it("keeps a rule that fails again listed after Retry", async () => {
    mockPermissionCreate.mockRejectedValueOnce(new Error("still locked"));
    openCreate();
    act(() => {
      mutationConfigs[CREATE_MUTATION].onSuccess({
        account: { id: "sa-new", username: "svc-deploy" },
        failed: [FAILED_GRANT],
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(screen.getByText(/still locked/)).toBeInTheDocument();
  });

  it("Close after a partial failure leaves the account and resets the dialog", () => {
    openCreate();
    act(() => {
      mutationConfigs[CREATE_MUTATION].onSuccess({
        account: { id: "sa-new", username: "svc-deploy" },
        failed: [FAILED_GRANT],
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(/some access was not granted/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Create Service Account/ }));
    expect(screen.getByText("What can this account reach?")).toBeInTheDocument();
  });

  it("switches back to granting access, and Cancel closes the form", () => {
    openCreate();
    fireEvent.click(screen.getByRole("radio", { name: "No access for now" }));
    fireEvent.click(screen.getByRole("radio", { name: "Grant access now" }));
    expect(screen.getByRole("radio", { name: "Grant access now" })).toBeChecked();
    expect(submit()).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("What can this account reach?")).toBeNull();
  });
});

describe("ServiceAccountsPage — service account token defaults (artifact-keeper#6944)", () => {
  it("starts a new token with read and write, and says scopes never add access", () => {
    render(<ServiceAccountsPage />);
    openTokenDialog();
    fireEvent.click(screen.getByRole("button", { name: /Create Token/ }));

    expect(screen.getByTestId("form-submit-btn")).toHaveAttribute(
      "data-scopes",
      "read:artifacts,write:artifacts",
    );
    expect(screen.getByText(/They never add access/)).toBeInTheDocument();
    // ci-bot has no rules.
    expect(screen.getByText(/this token will be refused everywhere/)).toBeInTheDocument();
  });
});

describe("ServiceAccountsPage — edit the description", () => {
  it("sends an emptied description, so that it is cleared (#1468)", () => {
    render(<ServiceAccountsPage />);
    fireEvent.click(screen.getAllByTestId("icon-Pencil")[0].closest("button")!);
    const field = screen.getByLabelText("Description");
    expect(field).toHaveValue("CI");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const sent = mutationResults.flatMap((r) => r.mutate.mock.calls.map(([arg]) => arg));
    expect(sent).toEqual([{ id: "sa-1", display_name: "" }]);
  });
});

describe("ServiceAccountsPage — token form reset (#1378)", () => {
  it("opens empty again after Cancel", () => {
    render(<ServiceAccountsPage />);
    openTokenDialog();
    const openForm = () => fireEvent.click(screen.getByRole("button", { name: /Create Token/ }));
    openForm();
    fireEvent.change(screen.getByLabelText("Token name"), { target: { value: "old" } });
    fireEvent.click(screen.getByText("Only admin"));
    expect(screen.getByTestId("form-submit-btn")).toHaveAttribute("data-scopes", "admin");

    fireEvent.click(screen.getByText("Cancel token"));
    openForm();
    expect(screen.getByLabelText("Token name")).toHaveValue("");
    expect(screen.getByTestId("form-submit-btn")).toHaveAttribute(
      "data-scopes",
      "read:artifacts,write:artifacts",
    );
  });
});
