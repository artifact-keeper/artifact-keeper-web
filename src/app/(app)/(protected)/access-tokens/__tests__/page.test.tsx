// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  act,
  within,
} from "@testing-library/react";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

// lucide-react icons: explicit named exports (NO Proxy to avoid vitest hangs)
vi.mock("lucide-react", () => {
  const stub = (name: string) => {
    const Icon = (props: any) => (
      <span data-testid={`icon-${name}`} {...props} />
    );
    Icon.displayName = name;
    return Icon;
  };
  return {
    Key: stub("Key"),
    Plus: stub("Plus"),
    Trash2: stub("Trash2"),
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const mockUseAuth = vi.fn();
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => mockUseAuth(),
}));

const mockUseQuery = vi.fn();
const mockUseMutation = vi.fn();
const mockInvalidateQueries = vi.fn();
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: any) => mockUseQuery(opts),
  useMutation: (opts: any) => mockUseMutation(opts),
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));

vi.mock("@/lib/api/profile", () => ({
  profileApi: {
    listApiKeys: vi.fn(),
    listAccessTokens: vi.fn(),
    createApiKey: vi.fn(),
    deleteApiKey: vi.fn(),
    createAccessToken: vi.fn(),
    deleteAccessToken: vi.fn(),
    previewAccessTokenRepoSelector: vi.fn(),
  },
}));


vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: vi.fn() },
}));

vi.mock("@/lib/api/service-accounts", () => ({
  serviceAccountsApi: {
    previewRepoSelector: vi.fn(),
  },
}));

vi.mock("@/lib/constants/token", () => ({
  SCOPES: [
    { value: "read:artifacts", label: "Read" },
    { value: "write:artifacts", label: "Write" },
    { value: "admin", label: "Admin" },
  ],
}));

// UI components
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) => (
    <button {...props}>{children}</button>
  ),
}));

vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children }: any) => <span data-testid="badge">{children}</span>,
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open, onOpenChange }: any) =>
    open ? (
      <div data-testid="dialog">
        <button
          data-testid="dialog-close-trigger"
          onClick={() => onOpenChange?.(false)}
        >
          Close
        </button>
        {children}
      </div>
    ) : null,
  DialogContent: ({ children }: any) => (
    <div data-testid="dialog-content">{children}</div>
  ),
}));

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: any) => <div>{children}</div>,
  TooltipTrigger: ({ children }: any) => <div>{children}</div>,
  TooltipContent: ({ children }: any) => <div>{children}</div>,
}));

// Common components
vi.mock("@/components/common/page-header", () => ({
  PageHeader: ({ title, description, actions }: any) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      <p>{description}</p>
      {actions}
    </div>
  ),
}));

vi.mock("@/components/common/confirm-dialog", () => ({
  ConfirmDialog: ({ open, title, onConfirm, onOpenChange }: any) =>
    open ? (
      <div data-testid="confirm-dialog">
        <span>{title}</span>
        <button data-testid="confirm-btn" onClick={onConfirm}>
          Confirm
        </button>
        <button
          data-testid="cancel-confirm-btn"
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </button>
      </div>
    ) : null,
}));

vi.mock("@/components/common/data-table", () => ({
  DataTable: ({ data, columns, loading, emptyMessage, rowKey }: any) => {
    if (loading) return <div data-testid="data-table-loading">Loading...</div>;
    if (!data || data.length === 0)
      return <div data-testid="data-table-empty">{emptyMessage}</div>;
    return (
      <table data-testid="data-table">
        <thead>
          <tr>
            {columns.map((c: any) => (
              <th key={c.id}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row: any, i: number) => (
            <tr key={rowKey ? rowKey(row) : i}>
              {columns.map((c: any) => {
                // Invoke accessor to cover those callbacks
                if (c.accessor) c.accessor(row);
                return (
                  <td key={c.id}>{c.cell ? c.cell(row) : null}</td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    );
  },
}));

vi.mock("@/components/common/empty-state", () => ({
  EmptyState: ({ title, description }: any) => (
    <div data-testid="empty-state">
      <p>{title}</p>
      <p>{description}</p>
    </div>
  ),
}));

vi.mock("@/components/common/token-created-alert", () => ({
  TokenCreatedAlert: ({ title, token, expiresAt, policyApplied, onDone }: any) => (
    <div
      data-testid="token-created-alert"
      data-expires-at={expiresAt ?? ""}
      data-policy-applied={String(!!policyApplied)}
    >
      <span>
        {title}: {token}
      </span>
      <button data-testid="token-done-btn" onClick={onDone}>
        Done
      </button>
    </div>
  ),
}));

vi.mock("@/components/common/token-create-form", () => ({
  TokenCreateForm: ({
    title,
    onSubmit,
    onCancel,
    availableScopes,
    showRepoSelector,
    repoSelector,
    onRepoSelectorChange,
    repoSelectorPreview,
    notice,
  }: any) => (
    <div data-testid="token-create-form">
      {repoSelectorPreview && (
        <button
          data-testid="repo-selector-preview-btn"
          onClick={() => repoSelectorPreview({ match_formats: ["npm"] })}
        >
          Preview
        </button>
      )}
      <span>{title}</span>
      <button data-testid="form-submit-btn" onClick={onSubmit}>
        Submit
      </button>
      <button data-testid="form-cancel-btn" onClick={onCancel}>
        Cancel
      </button>
      {availableScopes && (
        <div data-testid="available-scopes">
          {availableScopes.map((s: any) => (
            <span key={s.value} data-testid={`scope-${s.value}`}>
              {s.label}
            </span>
          ))}
        </div>
      )}
      {showRepoSelector && (
        <div data-testid="repo-selector-section">
          <span data-testid="repo-selector-data">
            {JSON.stringify(repoSelector)}
          </span>
          <button
            data-testid="repo-selector-change-btn"
            onClick={() =>
              onRepoSelectorChange?.({ match_formats: ["docker"] })
            }
          >
            Change Selector
          </button>
        </div>
      )}
      {notice}
    </div>
  ),
}));

vi.mock("@/components/common/repo-selector-form", async (importOriginal) => ({
  // The real `selectorHasFilters`, so the page's submit rule is under test.
  ...(await importOriginal<
    typeof import("@/components/common/repo-selector-form")
  >()),
  RepoSelectorForm: () => <div data-testid="repo-selector-form" />,
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const mockAccessTokens = [
  {
    id: "token-1",
    name: "Local Dev Token",
    token_prefix: "at_dev1",
    scopes: ["read:artifacts", "write:artifacts", "admin"],
    expires_at: "2026-12-31T00:00:00Z",
    last_used_at: "2026-02-25T08:30:00Z",
    created_at: "2026-02-01T00:00:00Z",
  },
  {
    id: "token-2",
    name: "Read Only Token",
    token_prefix: "at_ro34",
    scopes: ["read:artifacts"],
    expires_at: null,
    last_used_at: null,
    created_at: "2026-01-15T00:00:00Z",
  },
];

const mockScopedAccessTokens = [
  {
    id: "token-scoped-1",
    name: "Scoped Docker Token",
    token_prefix: "at_dck1",
    scopes: ["read:artifacts", "write:artifacts"],
    expires_at: "2026-12-31T00:00:00Z",
    last_used_at: null,
    created_at: "2026-03-01T00:00:00Z",
    repo_selector: {
      match_formats: ["docker", "helm"],
      match_pattern: "prod-*",
      match_labels: { env: "production" },
    },
    repo_access_reported: true,
  },
  {
    id: "token-scoped-2",
    name: "Repo ID Token",
    token_prefix: "at_rid1",
    scopes: ["read:artifacts"],
    expires_at: null,
    last_used_at: "2026-03-10T12:00:00Z",
    created_at: "2026-03-05T00:00:00Z",
    repository_ids: ["repo-1", "repo-2", "repo-3"],
    repo_access_reported: true,
  },
  {
    id: "token-unscoped",
    name: "All Repos Token",
    token_prefix: "at_all1",
    scopes: ["read:artifacts"],
    expires_at: null,
    last_used_at: null,
    created_at: "2026-03-10T00:00:00Z",
    repo_access_reported: true,
  },
];

// Store mutation configs so we can invoke onSuccess / onError callbacks.
// The page registers them in order: 0 create, 1 revoke.
let mutationConfigs: any[] = [];

function setupDefaultMocks(
  overrides: {
    accessTokens?: any[];
    tokensLoading?: boolean;
    isAdmin?: boolean;
    /** The backend version `/health` reports; undefined = not known. */
    serverVersion?: string;
  } = {}
) {
  const {
    accessTokens = [],
    tokensLoading = false,
    isAdmin = false,
    serverVersion,
  } = overrides;

  mockUseAuth.mockReturnValue({
    user: { username: "testuser", is_admin: isAdmin },
  });

  mockUseQuery.mockImplementation((opts: any) => {
    // Invoke queryFn to cover the inline arrow callbacks
    if (opts.queryFn) {
      try {
        opts.queryFn();
      } catch {
        /* mocked APIs, safe to ignore */
      }
    }
    if (opts.queryKey[1] === "access-tokens") {
      return { data: accessTokens, isLoading: tokensLoading };
    }
    if (opts.queryKey[0] === "health") {
      return {
        data: serverVersion === undefined ? undefined : { version: serverVersion },
        isLoading: false,
      };
    }
    return { data: [], isLoading: false };
  });

  mutationConfigs = [];
  mockUseMutation.mockImplementation((opts: any) => {
    mutationConfigs.push(opts);
    return {
      mutate: vi.fn((arg: any) => opts.mutationFn?.(arg)),
      isPending: false,
    };
  });
}

function openCreateDialog() {
  fireEvent.click(screen.getByRole("button", { name: /create token/i }));
}

// ---------------------------------------------------------------------------
// Import the component under test (vi.mock calls above are hoisted)
// ---------------------------------------------------------------------------

import AccessTokensPage, { renderRepoAccess } from "../page";
import { ApiError } from "@/lib/api/fetch";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("AccessTokensPage", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultMocks();
  });

  it("marks an expired token (#1479)", () => {
    const token = {
      id: "t1", name: "old", token_prefix: "ak_old", created_at: "2019-01-01T00:00:00Z",
      expires_at: "2020-01-01T00:00:00Z", last_used_at: null, scopes: ["read:artifacts"],
    };
    setupDefaultMocks({
      accessTokens: [token, { ...token, id: "t2", name: "new", expires_at: "2999-01-01T00:00:00Z" }],
    });
    render(<AccessTokensPage />);
    expect(screen.getAllByText("Expired")).toHaveLength(1);
  });

  it("renders page header with title and description", () => {
    render(<AccessTokensPage />);

    const header = screen.getByTestId("page-header");
    expect(header.querySelector("h1")?.textContent).toBe("Access Tokens");
    expect(
      screen.getByText(
        "Personal tokens for the API, CLI and CI/CD. API keys and access tokens are the same kind of token."
      )
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // One list, one create flow (web #1278)
  // -------------------------------------------------------------------------
  it("shows one list and one create button, with no API Keys tab", () => {
    setupDefaultMocks({ accessTokens: mockAccessTokens });
    render(<AccessTokensPage />);

    expect(screen.getAllByTestId("data-table")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /create/i })).toHaveLength(1);
    expect(screen.queryByText(/API Keys/)).toBeNull();
    expect(screen.queryByText(/Create API Key/)).toBeNull();
  });

  it("lists tokens from the personal token query only", async () => {
    const { profileApi } = await import("@/lib/api/profile");
    render(<AccessTokensPage />);

    const keys = mockUseQuery.mock.calls.map(([opts]) => opts.queryKey);
    expect(keys).toContainEqual(["profile", "access-tokens"]);
    expect(keys).not.toContainEqual(["profile", "api-keys"]);
    expect(profileApi.listAccessTokens).toHaveBeenCalled();
    expect(profileApi.listApiKeys).not.toHaveBeenCalled();
  });

  it("mints through createAccessToken, never createApiKey", async () => {
    const { profileApi } = await import("@/lib/api/profile");
    render(<AccessTokensPage />);
    openCreateDialog();
    fireEvent.click(screen.getByTestId("form-submit-btn"));

    expect(profileApi.createAccessToken).toHaveBeenCalledTimes(1);
    expect(profileApi.createApiKey).not.toHaveBeenCalled();
  });

  it("shows empty state when there are no tokens", () => {
    render(<AccessTokensPage />);
    expect(screen.getAllByTestId("empty-state")).toHaveLength(1);
    expect(screen.getByText("No access tokens")).toBeInTheDocument();
  });

  it("renders token data with prefix, scopes and dates", () => {
    setupDefaultMocks({ accessTokens: mockAccessTokens });
    render(<AccessTokensPage />);

    expect(screen.getByText("Local Dev Token")).toBeInTheDocument();
    expect(screen.getByText(/at_dev1/)).toBeInTheDocument();
    expect(screen.getByText(/at_ro34/)).toBeInTheDocument();
    expect(screen.getAllByTestId("badge").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Never").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId("icon-Key").length).toBeGreaterThanOrEqual(2);
  });

  it("renders 'Never' for null dates and formats set ones", () => {
    setupDefaultMocks({
      accessTokens: [
        { ...mockAccessTokens[1], scopes: undefined },
      ],
    });
    render(<AccessTokensPage />);
    expect(screen.getAllByText("Never").length).toBe(2);
  });

  it("shows the loading state", () => {
    setupDefaultMocks({ tokensLoading: true });
    render(<AccessTokensPage />);
    expect(screen.getAllByTestId("data-table-loading")).toHaveLength(1);
  });

  it("passes the column headers including Repo Access", () => {
    setupDefaultMocks({ accessTokens: mockAccessTokens });
    render(<AccessTokensPage />);
    const headers = Array.from(
      screen.getByTestId("data-table").querySelectorAll("th")
    ).map((h) => h.textContent);
    expect(headers).toEqual([
      "Name",
      "Token Prefix",
      "Scopes",
      "Repo Access",
      "Expires",
      "Last Used",
      "Created",
      "",
    ]);
  });

  // -------------------------------------------------------------------------
  // Scopes offered
  // -------------------------------------------------------------------------
  it("filters admin scope for non-admin users", () => {
    setupDefaultMocks({ isAdmin: false });
    render(<AccessTokensPage />);
    openCreateDialog();

    expect(screen.getByTestId("scope-read:artifacts")).toBeInTheDocument();
    expect(screen.getByTestId("scope-write:artifacts")).toBeInTheDocument();
    expect(screen.queryByTestId("scope-admin")).not.toBeInTheDocument();
  });

  it("includes admin scope for admin users", () => {
    setupDefaultMocks({ isAdmin: true });
    render(<AccessTokensPage />);
    openCreateDialog();
    expect(screen.getByTestId("scope-admin")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // Create dialog
  // -------------------------------------------------------------------------
  it("opens the create dialog on button click", () => {
    render(<AccessTokensPage />);
    expect(screen.queryByTestId("dialog")).not.toBeInTheDocument();
    openCreateDialog();
    expect(screen.getByTestId("dialog")).toBeInTheDocument();
    expect(screen.getByText("Create Access Token")).toBeInTheDocument();
  });

  it("closes the create dialog when cancel is clicked on the form", () => {
    render(<AccessTokensPage />);
    openCreateDialog();
    fireEvent.click(screen.getByTestId("form-cancel-btn"));
    expect(screen.queryByTestId("dialog")).not.toBeInTheDocument();
  });

  it("handles create onSuccess: invalidates, reveals and toasts", async () => {
    const { toast } = await import("sonner");
    render(<AccessTokensPage />);
    openCreateDialog();

    act(() => {
      mutationConfigs[0].onSuccess({ token: "new-access-token-value" });
    });

    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["profile", "access-tokens"],
    });
    expect(toast.success).toHaveBeenCalledWith("Access token created");
    expect(screen.getByTestId("token-created-alert").textContent).toContain(
      "new-access-token-value"
    );
  });

  it("closes the dialog when Done is clicked on the reveal", () => {
    render(<AccessTokensPage />);
    openCreateDialog();
    act(() => {
      mutationConfigs[0].onSuccess({ token: "tok" });
    });
    fireEvent.click(screen.getByTestId("token-done-btn"));
    expect(screen.queryByTestId("dialog")).not.toBeInTheDocument();
  });

  it("clears the reveal when the dialog is closed after creation", () => {
    render(<AccessTokensPage />);
    openCreateDialog();
    act(() => {
      mutationConfigs[0].onSuccess({ token: "tok" });
    });
    fireEvent.click(screen.getByTestId("dialog-close-trigger"));
    openCreateDialog();
    expect(screen.queryByTestId("token-created-alert")).toBeNull();
    expect(screen.getByTestId("token-create-form")).toBeInTheDocument();
  });

  it("falls back to the generic label on an opaque create failure", async () => {
    const { toast } = await import("sonner");
    render(<AccessTokensPage />);
    act(() => {
      mutationConfigs[0].onError(undefined);
    });
    expect(toast.error).toHaveBeenCalledWith("Failed to create access token");
  });

  // Backend 1.13.0 refuses an empty scope list (artifact-keeper#6897); the
  // form blocks it, but a refusal that comes back anyway is shown verbatim.
  it("shows the backend's empty-scope refusal verbatim (web #1279)", async () => {
    const { toast } = await import("sonner");
    render(<AccessTokensPage />);
    act(() => {
      mutationConfigs[0].onError(
        new ApiError(
          400,
          JSON.stringify({
            code: "VALIDATION_ERROR",
            message: "A token needs at least one scope",
          })
        )
      );
    });
    expect(toast.error).toHaveBeenCalledWith("A token needs at least one scope");
  });

  it("sends only name, scopes and expires_in_days", async () => {
    const { profileApi } = await import("@/lib/api/profile");
    render(<AccessTokensPage />);
    openCreateDialog();
    fireEvent.click(screen.getByTestId("form-submit-btn"));

    const body = vi.mocked(profileApi.createAccessToken).mock.calls[0][0];
    expect(body).toEqual({
      name: "",
      expires_in_days: 90,
      scopes: ["read:artifacts"],
    });
  });

  // -------------------------------------------------------------------------
  // Revoke
  // -------------------------------------------------------------------------
  it("revokes the chosen token on confirm", async () => {
    const { profileApi } = await import("@/lib/api/profile");
    setupDefaultMocks({ accessTokens: mockAccessTokens });
    render(<AccessTokensPage />);

    const row = screen.getByText("Read Only Token").closest("tr")!;
    fireEvent.click(row.querySelector("[data-testid='icon-Trash2']")!.closest("button")!);
    expect(screen.getByTestId("confirm-dialog")).toBeInTheDocument();
    expect(screen.getByText("Revoke Access Token")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("confirm-btn"));
    expect(profileApi.deleteAccessToken).toHaveBeenCalledWith("token-2");
  });

  it("closes the revoke dialog when cancel is clicked", () => {
    setupDefaultMocks({ accessTokens: mockAccessTokens });
    render(<AccessTokensPage />);
    const row = screen.getByText("Local Dev Token").closest("tr")!;
    fireEvent.click(row.querySelector("[data-testid='icon-Trash2']")!.closest("button")!);
    fireEvent.click(screen.getByTestId("cancel-confirm-btn"));
    expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
  });

  it("handles revoke onSuccess and onError", async () => {
    const { toast } = await import("sonner");
    render(<AccessTokensPage />);

    act(() => {
      mutationConfigs[1].onSuccess();
    });
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["profile", "access-tokens"],
    });
    expect(toast.success).toHaveBeenCalledWith("Access token revoked");

    act(() => {
      mutationConfigs[1].onError();
    });
    expect(toast.error).toHaveBeenCalledWith("Failed to revoke access token");
  });

  // -------------------------------------------------------------------------
  // Scope marker (web #1279)
  // -------------------------------------------------------------------------
  it("marks a stored token that has no artifact read scope", () => {
    setupDefaultMocks({
      accessTokens: [
        { ...mockAccessTokens[0], id: "d1", name: "Delete Only", scopes: ["delete:artifacts"] },
        mockAccessTokens[1],
      ],
    });
    render(<AccessTokensPage />);

    const deleteRow = screen.getByText("Delete Only").closest("tr")!;
    const readRow = screen.getByText("Read Only Token").closest("tr")!;
    expect(deleteRow.textContent).toContain("No read scope");
    expect(readRow.textContent).not.toContain("No read scope");
  });

  // -------------------------------------------------------------------------
  // Repository restriction column (web #1278)
  // -------------------------------------------------------------------------
  it("renders the selector summary and repo count when the server reports them", () => {
    setupDefaultMocks({ accessTokens: mockScopedAccessTokens });
    render(<AccessTokensPage />);

    expect(screen.getByText(/2 format\(s\)/)).toBeInTheDocument();
    expect(screen.getByText(/prod-\*/)).toBeInTheDocument();
    expect(screen.getByText(/1 label\(s\)/)).toBeInTheDocument();
    expect(screen.getByText("3 repo(s)")).toBeInTheDocument();
    expect(screen.getByText("All repos")).toBeInTheDocument();
  });

  it("does not print 'All repos' when the server reports no restriction", () => {
    setupDefaultMocks({ accessTokens: mockAccessTokens });
    render(<AccessTokensPage />);

    expect(screen.queryByText("All repos")).toBeNull();
    expect(screen.getAllByTestId("repo-access-not-reported")).toHaveLength(2);
  });

  // -------------------------------------------------------------------------
  // Repository selector in the create dialog (#902, artifact-keeper#4219)
  // -------------------------------------------------------------------------
  it("offers no repo selector before 1.11.0 and explains why", () => {
    render(<AccessTokensPage />);
    openCreateDialog();

    expect(screen.queryByTestId("repo-selector-section")).not.toBeInTheDocument();
    expect(screen.getByTestId("personal-token-scope-note").textContent).toBe(
      "Personal tokens can be limited to specific repositories on backend " +
        "1.11.0 and later. A personal token can reach every repository " +
        "your account can. For a repository-scoped token, use a service account."
    );
  });

  it("links the note to Service Accounts for an admin", () => {
    setupDefaultMocks({ isAdmin: true });
    render(<AccessTokensPage />);
    openCreateDialog();

    const link = screen.getByTestId("personal-token-scope-note").querySelector("a");
    expect(link).toHaveAttribute("href", "/service-accounts");
    expect(link!.textContent).toBe("service account");
  });

  it("leaves 'service account' as plain text for a non-admin", () => {
    render(<AccessTokensPage />);
    openCreateDialog();
    const note = screen.getByTestId("personal-token-scope-note");
    expect(note.querySelector("a")).toBeNull();
    expect(note.textContent).toContain("use a service account.");
  });

  it("does not claim tokens can be limited before 1.11.0", () => {
    render(<AccessTokensPage />);
    expect(screen.getByTestId("access-tokens-summary").textContent).toBe(
      "A token can do only what your account can, in every repository your account can reach."
    );
  });

  describe("personal token repo selector gated on the backend version", () => {
    async function openAndSubmit(opts: {
      serverVersion?: string;
      pickSelector?: boolean;
    }) {
      const { profileApi } = await import("@/lib/api/profile");
      setupDefaultMocks({ serverVersion: opts.serverVersion });
      render(<AccessTokensPage />);
      openCreateDialog();
      if (opts.pickSelector) {
        fireEvent.click(screen.getByTestId("repo-selector-change-btn"));
      }
      fireEvent.click(screen.getByTestId("form-submit-btn"));
      expect(profileApi.createAccessToken).toHaveBeenCalledTimes(1);
      return vi.mocked(profileApi.createAccessToken).mock.calls[0][0];
    }

    it("reads the version from the shared health query", () => {
      setupDefaultMocks({ serverVersion: "1.11.0" });
      render(<AccessTokensPage />);
      const healthCall = mockUseQuery.mock.calls.find(
        ([opts]) => opts.queryKey[0] === "health"
      );
      expect(healthCall?.[0].queryKey).toEqual(["health"]);
    });

    it.each(["1.10.1", "1.11.0-rc.1", "not-a-version"])(
      "offers no selector on %s and shows the version note",
      async (serverVersion) => {
        const body = await openAndSubmit({ serverVersion });
        expect(screen.queryByTestId("repo-selector-section")).toBeNull();
        expect(
          screen.getByTestId("personal-token-scope-note").textContent
        ).toContain(
          "Personal tokens can be limited to specific repositories on backend 1.11.0 and later."
        );
        expect(Object.keys(body).sort()).toEqual([
          "expires_in_days",
          "name",
          "scopes",
        ]);
      }
    );

    it("offers no selector while the version is unknown", async () => {
      const body = await openAndSubmit({});
      expect(screen.queryByTestId("repo-selector-section")).toBeNull();
      expect(screen.getByTestId("personal-token-scope-note")).toBeInTheDocument();
      expect(body).not.toHaveProperty("repo_selector");
    });

    it("shows the selector on 1.11.0 and sends the chosen filter", async () => {
      const body = await openAndSubmit({
        serverVersion: "1.11.0",
        pickSelector: true,
      });
      expect(screen.getByTestId("repo-selector-section")).toBeInTheDocument();
      expect(screen.queryByTestId("personal-token-scope-note")).toBeNull();
      expect(body).toEqual({
        name: "",
        expires_in_days: 90,
        scopes: ["read:artifacts"],
        repo_selector: { match_formats: ["docker"] },
      });
    });

    it("sends no repo_selector on 1.11.0 when no filter is chosen", async () => {
      const body = await openAndSubmit({ serverVersion: "1.11.0" });
      expect(screen.getByTestId("repo-selector-section")).toBeInTheDocument();
      expect(body).not.toHaveProperty("repo_selector");
    });

    it("says tokens can be limited on 1.11.0", () => {
      setupDefaultMocks({ serverVersion: "1.11.0" });
      render(<AccessTokensPage />);
      expect(screen.getByTestId("access-tokens-summary").textContent).toBe(
        "A token can do only what your account can. It can be limited to specific repositories."
      );
    });

    it("previews through the personal token endpoint on 1.13.12 (#1333)", async () => {
      const { profileApi } = await import("@/lib/api/profile");
      const { serviceAccountsApi } = await import("@/lib/api/service-accounts");
      setupDefaultMocks({ serverVersion: "1.13.12" });
      render(<AccessTokensPage />);
      openCreateDialog();
      fireEvent.click(screen.getByTestId("repo-selector-preview-btn"));
      expect(profileApi.previewAccessTokenRepoSelector).toHaveBeenCalledWith({
        match_formats: ["npm"],
      });
      expect(serviceAccountsApi.previewRepoSelector).not.toHaveBeenCalled();
    });

    it.each(["1.11.0", "1.13.11", "1.13.12-rc.1"])(
      "offers the selector without a preview on %s (#1333)",
      (serverVersion) => {
        setupDefaultMocks({ serverVersion });
        render(<AccessTokensPage />);
        openCreateDialog();
        expect(screen.getByTestId("repo-selector-section")).toBeInTheDocument();
        expect(screen.queryByTestId("repo-selector-preview-btn")).toBeNull();
      }
    );

    it("lets an admin preview through the service-account endpoint before 1.13.12 (#1333)", async () => {
      const { profileApi } = await import("@/lib/api/profile");
      const { serviceAccountsApi } = await import("@/lib/api/service-accounts");
      setupDefaultMocks({ serverVersion: "1.13.11", isAdmin: true });
      render(<AccessTokensPage />);
      openCreateDialog();
      fireEvent.click(screen.getByTestId("repo-selector-preview-btn"));
      expect(serviceAccountsApi.previewRepoSelector).toHaveBeenCalledWith({
        match_formats: ["npm"],
      });
      expect(profileApi.previewAccessTokenRepoSelector).not.toHaveBeenCalled();
    });

    it("offers no preview while the version is unknown (#1333)", () => {
      setupDefaultMocks({});
      render(<AccessTokensPage />);
      openCreateDialog();
      expect(screen.queryByTestId("repo-selector-preview-btn")).toBeNull();
    });

    it("resets the selector when the dialog is closed", () => {
      setupDefaultMocks({ serverVersion: "1.11.0" });
      render(<AccessTokensPage />);
      openCreateDialog();
      fireEvent.click(screen.getByTestId("repo-selector-change-btn"));
      expect(screen.getByTestId("repo-selector-data").textContent).toBe(
        '{"match_formats":["docker"]}'
      );
      fireEvent.click(screen.getByTestId("dialog-close-trigger"));
      openCreateDialog();
      expect(screen.getByTestId("repo-selector-data").textContent).toBe("{}");
    });
  });
});

// ---------------------------------------------------------------------------
// renderRepoAccess unit tests
// ---------------------------------------------------------------------------

describe("renderRepoAccess", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders 'Selector' fallback when repo_selector has no useful fields", () => {
    const token = {
      id: "t1",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repo_selector: {},
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toBe("Selector");
  });

  it("renders format count from repo_selector", () => {
    const token = {
      id: "t2",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repo_selector: { match_formats: ["docker", "npm", "maven"] },
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toContain("3 format(s)");
  });

  it("renders pattern from repo_selector", () => {
    const token = {
      id: "t3",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repo_selector: { match_pattern: "staging-*" },
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toContain("staging-*");
  });

  it("renders label count from repo_selector", () => {
    const token = {
      id: "t4",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repo_selector: { match_labels: { env: "prod", tier: "backend" } },
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toContain("2 label(s)");
  });

  it("renders combined summary for selector with all fields", () => {
    const token = {
      id: "t5",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repo_selector: {
        match_formats: ["docker"],
        match_pattern: "prod-*",
        match_labels: { env: "production" },
      },
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toContain("1 format(s)");
    expect(container.textContent).toContain("prod-*");
    expect(container.textContent).toContain("1 label(s)");
  });

  it("renders repository_ids count when no repo_selector", () => {
    const token = {
      id: "t6",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repository_ids: ["r1", "r2"],
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toBe("2 repo(s)");
  });

  // Backend 1.12.x and 1.13.0 send no restriction field for a personal
  // token, restricted or not (web #1278, artifact-keeper#6943).
  it("does not claim 'All repos' when the server reported no restriction", () => {
    const token = {
      id: "t7",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toBe("Not reported by this server version");
    expect(container.textContent).not.toContain("All repos");
  });

  it("renders 'All repos' when the server reported no restriction field value", () => {
    const token = {
      id: "t8",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repo_access_reported: true,
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toBe("All repos");
  });

  it("renders 'All repos' when a reported repository_ids is empty", () => {
    const token = {
      id: "t8b",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repository_ids: [],
      repo_access_reported: true,
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    expect(container.textContent).toBe("All repos");
  });

  it("prefers repo_selector over repository_ids when both are present", () => {
    const token = {
      id: "t9",
      name: "test",
      token_prefix: "at_x",
      created_at: "2026-01-01",
      repo_selector: { match_formats: ["npm"] },
      repository_ids: ["r1", "r2"],
    };
    const { container } = render(<>{renderRepoAccess(token)}</>);
    // Should show selector, not repo count
    expect(container.textContent).toContain("1 format(s)");
    expect(container.textContent).not.toContain("repo(s)");
  });
});

// ---------------------------------------------------------------------------
// Token expiry policy (#854, backend artifact-keeper#3460)
// ---------------------------------------------------------------------------

describe("AccessTokensPage - minted expiry", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.clearAllMocks();
    mutationConfigs = [];
  });

  it("hands the reveal the expiry the server stamped", () => {
    setupDefaultMocks();
    render(<AccessTokensPage />);

    openCreateDialog();
    act(() => {
      mutationConfigs[0].onSuccess({
        id: "t1",
        name: "ci",
        token: "ak_tok",
        expires_at: "2026-12-17T09:30:00Z",
        policy_applied: true,
      });
    });

    const alert = screen.getByTestId("token-created-alert");
    expect(alert).toHaveAttribute("data-expires-at", "2026-12-17T09:30:00Z");
    expect(alert).toHaveAttribute("data-policy-applied", "true");
  });

  it("hands the reveal a never-expiring token", () => {
    setupDefaultMocks();
    render(<AccessTokensPage />);

    openCreateDialog();
    act(() => {
      mutationConfigs[0].onSuccess({
        id: "t1",
        name: "laptop",
        token: "ak_tok",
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
    setupDefaultMocks();
    render(<AccessTokensPage />);

    const message =
      "expires_in_days (5000) violates this instance's token expiration " +
      "policy: it must be between 7 and 365 days";
    act(() => {
      mutationConfigs[0].onError(
        new ApiError(400, JSON.stringify({ code: "VALIDATION_ERROR", message })),
      );
    });

    expect(toast.error).toHaveBeenCalledWith(message);
  });
});
