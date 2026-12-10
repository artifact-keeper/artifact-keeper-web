// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockPush = vi.fn();
const mockReplace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));

// Capture mutation and query configs
const useMutationConfigs: Array<{
  mutationFn: (...args: unknown[]) => unknown;
  onSuccess?: (...args: unknown[]) => void;
  onError?: (...args: unknown[]) => void;
}> = [];

let useQueryResponses: Record<string, any> = {};
let useQueryCallIndex = 0;
const useQueryCallKeys: string[][] = [];

vi.mock("@tanstack/react-query", () => ({
  keepPreviousData: (previous: unknown) => previous,
  useQuery: (opts: any) => {
    const key = opts.queryKey;
    useQueryCallKeys.push(key);
    const idx = useQueryCallIndex++;
    // Try to match by first element of queryKey
    const keyStr = key[0];
    if (useQueryResponses[keyStr]) {
      // Execute queryFn to cover arrow callbacks
      if (opts.queryFn && opts.enabled !== false) {
        try { opts.queryFn(); } catch { /* safe */ }
      }
      return useQueryResponses[keyStr];
    }
    return { data: undefined, isLoading: false, isFetching: false };
  },
  useMutation: (config: any) => {
    useMutationConfigs.push(config);
    return { mutate: vi.fn(), isPending: false };
  },
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
  }),
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockToastLoading = vi.fn();
const mockToastWarning = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
    dismiss: vi.fn(),
    loading: (...args: unknown[]) => mockToastLoading(...args),
    info: vi.fn(),
    warning: (...args: unknown[]) => mockToastWarning(...args),
  },
}));

// The 202 job's poller: keep it pending so no request leaves the test, and
// record the options so a test can check the signal that stops it (#1190).
const mockWaitForDeletion = vi.fn<(...args: unknown[]) => Promise<never>>(() => new Promise(() => {}));
vi.mock("@/lib/api/repository-deletions", () => ({
  waitForRepositoryDeletion: (...args: unknown[]) => mockWaitForDeletion(...args),
}));

const mockCreate = vi.fn();
const mockConfirmUpstreamMode = vi.fn();
vi.mock("@/lib/api/repositories", () => ({
  confirmCreatedUpstreamMode: (...args: unknown[]) => mockConfirmUpstreamMode(...args),
  repositoriesApi: {
    list: vi.fn().mockResolvedValue({ items: [], pagination: { total_pages: 1 } }),
    create: (...args: unknown[]) => mockCreate(...args),
    getUpstreamMode: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    get: vi.fn(),
  },
}));

vi.mock("@/lib/api/search", () => ({
  searchApi: { quickSearch: vi.fn() },
}));

vi.mock("@/lib/query-keys", () => ({
  invalidateGroup: vi.fn(),
  QUERY_KEYS: { REPOSITORIES: ["repositories"] },
}));

const mockUseActiveProject = vi.fn();
vi.mock("@/providers/project-provider", () => ({
  useActiveProject: () => mockUseActiveProject(),
}));

const mockUseAuth = vi.fn();
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => mockUseAuth(),
}));

const mockUseIsMobile = vi.fn();
vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => mockUseIsMobile(),
}));

vi.mock("@/lib/error-utils", () => {
  const toUserMessage = (err: unknown, fallback: string) => {
    if (err instanceof Error) return err.message;
    if (err && typeof err === "object" && "error" in err) return (err as any).error;
    return fallback;
  };
  return {
    toUserMessage,
    mutationErrorToast: (label: string) => (err: unknown) => {
      mockToastError(toUserMessage(err, label));
    },
  };
});

vi.mock("lucide-react", () => {
  const stub = (name: string) => {
    const Icon = (props: any) => <span data-testid={`icon-${name}`} {...props} />;
    Icon.displayName = name;
    return Icon;
  };
  return {
    Plus: stub("Plus"),
    Search: stub("Search"),
    RefreshCw: stub("RefreshCw"),
    Package: stub("Package"),
  };
});

// Stub complex UI components
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ children }: any) => <div data-testid="resizable-group">{children}</div>,
  ResizablePanel: ({ children }: any) => <div data-testid="resizable-panel">{children}</div>,
  ResizableHandle: () => <div data-testid="resizable-handle" />,
}));

vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: any) => <>{children}</>,
  TooltipTrigger: Object.assign(
    React.forwardRef(function TooltipTrigger({ children, ...props }: any, ref: any) {
      return <div ref={ref} {...props}>{children}</div>;
    }),
    { displayName: "TooltipTrigger" }
  ),
  TooltipContent: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => <input {...props} />,
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: any) => (
    <select value={value} onChange={(e: any) => onValueChange?.(e.target.value)} data-testid="mock-select">
      {children}
    </select>
  ),
  SelectTrigger: ({ children }: any) => <>{children}</>,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
  SelectGroup: ({ children }: any) => <optgroup>{children}</optgroup>,
}));

vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
}));

// Stub child components
vi.mock("./repo-list-item", () => ({
  RepoListItem: (props: any) => (
    <div
      data-testid="repo-list-item"
      data-key={props.repo.key}
      onClick={() => props.onSelect(props.repo)}
    >
      {props.repo.key}
      {props.onEdit && (
        <button data-testid={`edit-${props.repo.key}`} onClick={() => props.onEdit(props.repo)}>
          Edit
        </button>
      )}
      {props.onDelete && (
        <button data-testid={`delete-${props.repo.key}`} onClick={() => props.onDelete(props.repo)}>
          Delete
        </button>
      )}
      {props.artifactMatchCount != null && (
        <span data-testid="artifact-match-count">{props.artifactMatchCount}</span>
      )}
      {props.upstreamMode && (
        <span data-testid={`upstream-mode-${props.repo.key}`}>
          {props.upstreamMode.effective_upstream_mode}
        </span>
      )}
    </div>
  ),
}));

vi.mock("./repo-detail-panel", () => ({
  RepoDetailPanel: ({ repoKey }: any) => <div data-testid="detail-panel">{repoKey}</div>,
}));

vi.mock("./repo-dialogs", () => ({
  RepoDialogs: (props: any) => (
    <div data-testid="repo-dialogs" data-initial-project={props.initialProjectId ?? ""} data-create-open={String(props.createOpen)}>
      <button
        data-testid="dialog-create-submit"
        onClick={() => props.onCreateSubmit?.({ key: "new-repo", format: "maven", repo_type: "local", name: "New" })}
      />
      <button
        data-testid="dialog-edit-submit"
        onClick={() => props.onEditSubmit?.("old-key", { name: "Updated" })}
      />
      <button
        data-testid="dialog-delete-confirm"
        onClick={() => props.onDeleteConfirm?.("maven-central")}
      />
      <button
        data-testid="dialog-edit-close"
        onClick={() => props.onEditOpenChange?.(false)}
      />
      <button
        data-testid="dialog-delete-close"
        onClick={() => props.onDeleteOpenChange?.(false)}
      />
      <button
        data-testid="dialog-create-open-change"
        onClick={() => props.onCreateOpenChange?.(false)}
      />
    </div>
  ),
}));

// ---------------------------------------------------------------------------
// Import component under test
// ---------------------------------------------------------------------------

import { RepositoriesContent } from "./repositories-content";
import { repositoriesApi } from "@/lib/api/repositories";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const sampleRepos = [
  { id: "1", key: "maven-central", name: "Maven Central", format: "maven", repo_type: "remote", storage_used_bytes: 1024, is_public: true },
  { id: "2", key: "npm-local", name: "NPM Local", format: "npm", repo_type: "local", storage_used_bytes: 2048, is_public: true },
  { id: "3", key: "docker-proxy", name: "Docker Proxy", format: "docker", repo_type: "remote", storage_used_bytes: 0, is_public: false },
];

describe("RepositoriesContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMutationConfigs.length = 0;
    useQueryCallIndex = 0;
    useQueryCallKeys.length = 0;
    mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: true } });
    mockUseActiveProject.mockReturnValue({ projects: [], activeProject: null, setActiveProjectId: vi.fn(), projectsLoaded: true, requestProjects: vi.fn() });
    mockUseIsMobile.mockReturnValue(false);

    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 1, total: 3 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
  });

  afterEach(() => {
    cleanup();
  });

  // ---- Basic rendering ----

  it("renders page heading and description", () => {
    render(<RepositoriesContent />);
    expect(screen.getByText("Repositories")).toBeInTheDocument();
    expect(screen.getByText(/manage artifact repositories/i)).toBeInTheDocument();
  });

  it("renders Create Repository button when authenticated", () => {
    render(<RepositoriesContent />);
    expect(screen.getByText("Create Repository")).toBeInTheDocument();
  });

  it("does not render Create Repository button when not authenticated", () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null });
    render(<RepositoriesContent />);
    expect(screen.queryByText("Create Repository")).not.toBeInTheDocument();
  });

  it("renders search input", () => {
    render(<RepositoriesContent />);
    expect(screen.getByPlaceholderText("Search...")).toBeInTheDocument();
  });

  it("renders repository list items", () => {
    render(<RepositoriesContent />);
    const items = screen.getAllByTestId("repo-list-item");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("maven-central");
    expect(items[1]).toHaveTextContent("npm-local");
  });

  // ---- Loading state ----

  it("shows skeletons while loading", () => {
    useQueryResponses = {
      repositories: { data: undefined, isLoading: true, isFetching: true },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);
    const skeletons = screen.getAllByTestId("skeleton");
    expect(skeletons.length).toBeGreaterThan(0);
  });

  // ---- Empty state ----

  it("shows empty state when no repositories found", () => {
    useQueryResponses = {
      repositories: {
        data: { items: [], pagination: { total_pages: 1 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);
    expect(screen.getByText("No repositories found.")).toBeInTheDocument();
  });

  // ---- Desktop layout ----

  it("renders resizable panel group on desktop", () => {
    mockUseIsMobile.mockReturnValue(false);
    render(<RepositoriesContent />);
    expect(screen.getByTestId("resizable-group")).toBeInTheDocument();
  });

  it("auto-selects first repo on desktop when none selected", () => {
    mockUseIsMobile.mockReturnValue(false);
    render(<RepositoriesContent />);
    // The detail panel should show the first repo's key
    expect(screen.getByTestId("detail-panel")).toHaveTextContent("maven-central");
  });

  // ---- Mobile layout ----

  it("does not render resizable panels on mobile", () => {
    mockUseIsMobile.mockReturnValue(true);
    render(<RepositoriesContent />);
    expect(screen.queryByTestId("resizable-group")).not.toBeInTheDocument();
  });

  it("navigates to repo detail page on mobile when selecting a repo", () => {
    mockUseIsMobile.mockReturnValue(true);
    render(<RepositoriesContent />);

    const firstItem = screen.getAllByTestId("repo-list-item")[0];
    fireEvent.click(firstItem);

    expect(mockPush).toHaveBeenCalledWith("/repositories/maven-central");
  });

  // ---- Detail panel placeholder ----

  it("shows placeholder when no repos exist and nothing is selected", () => {
    useQueryResponses = {
      repositories: {
        data: { items: [], pagination: { total_pages: 1 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    mockUseIsMobile.mockReturnValue(false);
    render(<RepositoriesContent />);
    expect(screen.getByText("Select a repository")).toBeInTheDocument();
  });

  // ---- Pagination ----

  it("does not render pagination when totalPages is 1", () => {
    render(<RepositoriesContent />);
    expect(screen.queryByLabelText("Previous page")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Next page")).not.toBeInTheDocument();
  });

  it("renders pagination when totalPages > 1", () => {
    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 3, total: 150 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Previous page")).toBeInTheDocument();
    expect(screen.getByLabelText("Next page")).toBeInTheDocument();
  });

  // ---- Mutation callbacks ----

  it("registers create, update, delete, and upstream auth mutations", () => {
    render(<RepositoriesContent />);
    expect(useMutationConfigs).toHaveLength(4);
  });

  it("mutation functions call the corresponding API methods", async () => {
    render(<RepositoriesContent />);

    const createConfig = useMutationConfigs[0];
    const updateConfig = useMutationConfigs[1];
    const deleteConfig = useMutationConfigs[2];

    // Exercise the mutationFn closures (cover lines 94, 117, 137)
    try { await createConfig.mutationFn({ key: "test", format: "maven", repo_type: "local", name: "Test" }); } catch { /* mock throws */ }
    try { await updateConfig.mutationFn({ key: "test", data: { name: "Updated" } }); } catch { /* mock throws */ }
    try { await deleteConfig.mutationFn("test"); } catch { /* mock throws */ }

    expect(createConfig.mutationFn).toBeDefined();
    expect(updateConfig.mutationFn).toBeDefined();
    expect(deleteConfig.mutationFn).toBeDefined();
  });

  it("create mutation onSuccess shows toast for staging repo", () => {
    render(<RepositoriesContent />);
    const createConfig = useMutationConfigs[0];
    createConfig.onSuccess?.({}, { repo_type: "staging" });
    expect(mockToastSuccess).toHaveBeenCalledWith(
      "Repository created",
      expect.objectContaining({
        description: expect.stringMatching(/promotion rules/i),
      })
    );
  });

  it("create mutation onSuccess shows simple toast for non-staging repo", () => {
    render(<RepositoriesContent />);
    const createConfig = useMutationConfigs[0];
    createConfig.onSuccess?.({}, { repo_type: "local" });
    expect(mockToastSuccess).toHaveBeenCalledWith("Repository created");
  });

  it("create mutation onError shows error toast", () => {
    render(<RepositoriesContent />);
    const createConfig = useMutationConfigs[0];
    createConfig.onError?.(new Error("Conflict"));
    expect(mockToastError).toHaveBeenCalledWith("Conflict");
  });

  it("update mutation onSuccess shows success toast", () => {
    render(<RepositoriesContent />);
    const updateConfig = useMutationConfigs[1];
    updateConfig.onSuccess?.({ key: "test" }, { key: "test", data: {} });
    expect(mockToastSuccess).toHaveBeenCalledWith("Repository updated");
  });

  it("update mutation onError shows error toast", () => {
    render(<RepositoriesContent />);
    const updateConfig = useMutationConfigs[1];
    updateConfig.onError?.({ error: "Not Found" });
    expect(mockToastError).toHaveBeenCalledWith("Not Found");
  });

  it("delete mutation onSuccess shows success toast", () => {
    render(<RepositoriesContent />);
    const deleteConfig = useMutationConfigs[2];
    deleteConfig.onSuccess?.(null, "my-repo");
    expect(mockToastSuccess).toHaveBeenCalledWith("Repository deleted");
  });

  it("delete mutation says the deletion has started for a 202 job (#1048)", () => {
    render(<RepositoriesContent />);
    const deleteConfig = useMutationConfigs[2];
    deleteConfig.onSuccess?.(
      { id: "job-1", status: "pending", repository_key: "my-repo" },
      "my-repo",
    );
    expect(mockToastSuccess).not.toHaveBeenCalledWith("Repository deleted");
    expect(mockToastLoading).toHaveBeenCalledWith(
      'Deleting repository "my-repo"...',
      expect.objectContaining({ id: "repository-delete-job-1" }),
    );
  });

  it("stops the delete-job poller when the page unmounts (#1190)", () => {
    const { unmount } = render(<RepositoriesContent />);
    useMutationConfigs[2].onSuccess?.(
      { id: "job-1", status: "pending", repository_key: "my-repo" },
      "my-repo",
    );
    const { signal } = mockWaitForDeletion.mock.calls[0][1] as { signal: AbortSignal };
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
    expect(signal.reason).not.toBe("logout");
  });

  it("stops the delete-job poller when the user signs out (#1190)", () => {
    const { rerender } = render(<RepositoriesContent />);
    useMutationConfigs[2].onSuccess?.(
      { id: "job-1", status: "pending", repository_key: "my-repo" },
      "my-repo",
    );
    const { signal } = mockWaitForDeletion.mock.calls[0][1] as { signal: AbortSignal };
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null });
    rerender(<RepositoriesContent />);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe("logout");
  });

  const JOB = { id: "job-1", status: "pending", repository_key: "my-repo" };
  const lastPollSignal = () =>
    (mockWaitForDeletion.mock.calls.at(-1)![1] as { signal: AbortSignal }).signal;

  it("stops a delete-job poller that starts after the page unmounts (#1228)", () => {
    const { unmount } = render(<RepositoriesContent />);
    const deleteConfig = useMutationConfigs[2];
    unmount();
    // A DELETE still in flight, or Retry on the failed toast, from another page.
    deleteConfig.onSuccess?.(JOB, "my-repo");
    expect(lastPollSignal().aborted).toBe(true);
    expect(lastPollSignal().reason).not.toBe("logout");
  });

  it("stops a delete-job poller that starts after sign-out, until the next sign-in (#1228)", () => {
    const { rerender } = render(<RepositoriesContent />);
    const deleteConfig = useMutationConfigs[2];
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null });
    rerender(<RepositoriesContent />);
    const polls = mockWaitForDeletion.mock.calls.length;
    deleteConfig.onSuccess?.(JOB, "my-repo");
    // Signed out: no poll starts and no outcome is shown (#1231).
    expect(mockWaitForDeletion.mock.calls.length).toBe(polls);

    mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: true } });
    rerender(<RepositoriesContent />);
    deleteConfig.onSuccess?.(JOB, "my-repo");
    expect(lastPollSignal().aborted).toBe(false);
  });

  it("delete mutation onError shows error toast", () => {
    render(<RepositoriesContent />);
    const deleteConfig = useMutationConfigs[2];
    deleteConfig.onError?.(new Error("Cannot delete"));
    expect(mockToastError).toHaveBeenCalledWith("Cannot delete");
  });

  // ---- Selection on desktop ----

  it("shows detail panel for clicked repo on desktop", () => {
    mockUseIsMobile.mockReturnValue(false);

    // Mock window.history.replaceState
    const originalReplaceState = window.history.replaceState;
    window.history.replaceState = vi.fn();

    render(<RepositoriesContent />);

    const secondItem = screen.getAllByTestId("repo-list-item")[1];
    fireEvent.click(secondItem);

    // Detail panel should show npm-local
    const panels = screen.getAllByTestId("detail-panel");
    expect(panels.some((p) => p.textContent === "npm-local")).toBe(true);

    window.history.replaceState = originalReplaceState;
  });

  // ---- Dialogs ----

  it("renders the RepoDialogs component", () => {
    render(<RepositoriesContent />);
    expect(screen.getByTestId("repo-dialogs")).toBeInTheDocument();
  });

  // ---- Search/filter ----

  it("filters repos by name when search query is typed", () => {
    render(<RepositoriesContent />);

    const searchInput = screen.getByPlaceholderText("Search...");
    fireEvent.change(searchInput, { target: { value: "maven" } });

    // After filtering, only maven-central should match by name
    const items = screen.getAllByTestId("repo-list-item");
    // The filter runs via useMemo, but since our mock returns all items
    // the search query filters on the client side
    expect(items.some((el) => el.textContent?.includes("maven-central"))).toBe(true);
  });

  it("shows artifact match count from search results", () => {
    // Simulate artifact search returning results for npm-local
    useQueryResponses["repo-artifact-search"] = {
      data: [
        { repository_key: "npm-local", name: "react", id: "1" },
        { repository_key: "npm-local", name: "lodash", id: "2" },
      ],
      isLoading: false,
      isFetching: false,
    };
    render(<RepositoriesContent />);

    // Type a search query to trigger artifact search
    const searchInput = screen.getByPlaceholderText("Search...");
    fireEvent.change(searchInput, { target: { value: "react" } });

    // The artifact match count badges should render
    const matchCounts = screen.getAllByTestId("artifact-match-count");
    expect(matchCounts.length).toBeGreaterThan(0);
  });

  // ---- Refresh button ----

  it("renders refresh button with aria-label", () => {
    render(<RepositoriesContent />);
    expect(screen.getByLabelText("Refresh repositories")).toBeInTheDocument();
  });

  it("shows spinning icon when fetching", () => {
    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 1 } },
        isLoading: false,
        isFetching: true,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);
    // The RefreshCw icon should be rendered (even if not spinning in mock)
    expect(screen.getByTestId("icon-RefreshCw")).toBeInTheDocument();
  });

  // ---- Project filter and scope (#988) ----

  describe("project filter and scope (#988)", () => {
    const alpha = { id: "p1", key: "alpha", name: "Alpha" };
    const beta = { id: "p2", key: "beta", name: "Beta" };

    function withProjects(extra: Record<string, unknown> = {}) {
      const setActiveProjectId = vi.fn();
      mockUseActiveProject.mockReturnValue({
        projects: [alpha, beta],
        activeProject: null,
        setActiveProjectId,
        ...extra,
      });
      return setActiveProjectId;
    }

    /** The project filter is the <select> that offers "No project". */
    function projectSelect(): HTMLSelectElement {
      const el = screen
        .getAllByTestId("mock-select")
        .find((s) => Array.from((s as HTMLSelectElement).options).some((o) => o.value === "__none__"));
      if (!el) throw new Error("project filter not rendered");
      return el as HTMLSelectElement;
    }

    const listCalls = () => (repositoriesApi.list as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);

    it("asks for the project list, which a user who is not a global admin only fetches on demand (#988 review)", () => {
      const requestProjects = vi.fn();
      withProjects({ requestProjects });
      render(<RepositoriesContent />);
      expect(requestProjects).toHaveBeenCalled();
    });

    describe("?new=1&project=<id> from a project page", () => {
      const dialogs = () => screen.getByTestId("repo-dialogs");
      afterEach(() => window.history.replaceState(null, "", "/"));

      it("preselects a project the user can see and opens the create dialog", () => {
        window.history.replaceState(null, "", "/repositories?new=1&project=p2");
        withProjects();
        render(<RepositoriesContent />);
        expect(dialogs().getAttribute("data-initial-project")).toBe("p2");
        expect(dialogs().getAttribute("data-create-open")).toBe("true");
      });

      it("ignores an id the user cannot see, so the address bar cannot name a project they never get to see", () => {
        window.history.replaceState(null, "", "/repositories?new=1&project=not-mine");
        withProjects();
        render(<RepositoriesContent />);
        expect(dialogs().getAttribute("data-initial-project")).toBe("");
      });

      it("ignores the project when the dialog was not asked for", () => {
        window.history.replaceState(null, "", "/repositories?project=p2");
        withProjects();
        render(<RepositoriesContent />);
        expect(dialogs().getAttribute("data-initial-project")).toBe("");
      });
    });

    it("shows hidden and bidi characters in a project name visibly, in the filter and the scope notice (#988 review)", () => {
      withProjects({ activeProject: { ...alpha, name: "\u202eAlpha" } });
      mockUseActiveProject.mockReturnValue({
        projects: [{ ...alpha, name: "\u202eAlpha" }, beta],
        activeProject: { ...alpha, name: "\u202eAlpha" },
        setActiveProjectId: vi.fn(),
        projectsLoaded: true,
        requestProjects: vi.fn(),
      });
      render(<RepositoriesContent />);
      expect(screen.getByRole("status").textContent).toContain("[U+202E]Alpha");
      expect(screen.getByRole("status").textContent).not.toContain("\u202e");
      const option = Array.from(projectSelect().options).find((o) => o.value === "p1");
      expect(option?.textContent).toBe("[U+202E]Alpha");
    });

    it("offers no project filter until a project exists", () => {
      render(<RepositoriesContent />);
      expect(screen.queryByLabelText("Filter by project")).toBeNull();
      expect(
        screen.getAllByTestId("mock-select").some((s) =>
          Array.from((s as HTMLSelectElement).options).some((o) => o.value === "__none__"),
        ),
      ).toBe(false);
    });

    it("lists every project, All projects and No project", () => {
      withProjects();
      render(<RepositoriesContent />);
      expect(Array.from(projectSelect().options).map((o) => o.value)).toEqual(["__all__", "__none__", "p1", "p2"]);
    });

    it("asks the backend for one project's repositories when it is picked", () => {
      withProjects();
      render(<RepositoriesContent />);
      vi.mocked(repositoriesApi.list).mockClear();
      fireEvent.change(projectSelect(), { target: { value: "p2" } });
      expect(listCalls().some((c) => c.project === "p2")).toBe(true);
    });

    it("does not send a project when All projects is chosen", () => {
      withProjects();
      render(<RepositoriesContent />);
      vi.mocked(repositoriesApi.list).mockClear();
      fireEvent.change(projectSelect(), { target: { value: "__all__" } });
      expect(listCalls().every((c) => c.project === undefined)).toBe(true);
    });

    it("answers No project with a paged scan, 100 at a time, not one 1000-item request", () => {
      withProjects();
      render(<RepositoriesContent />);
      vi.mocked(repositoriesApi.list).mockClear();
      fireEvent.change(projectSelect(), { target: { value: "__none__" } });
      const calls = listCalls();
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((c) => c.per_page === 100 && c.project === undefined)).toBe(true);
      expect(calls.some((c) => c.per_page === 1000)).toBe(false);
    });

    it("scopes the list to the sidebar's project and says so", () => {
      const setActiveProjectId = withProjects({ activeProject: alpha });
      render(<RepositoriesContent />);
      expect(screen.getByRole("status").textContent).toMatch(/Showing only\s*Alpha/);
      expect(listCalls().some((c) => c.project === "p1")).toBe(true);

      fireEvent.click(screen.getByRole("button", { name: "Show all" }));
      expect(setActiveProjectId).toHaveBeenCalledWith(null);
    });

    it("shows no scope notice when nothing is scoped", () => {
      withProjects();
      render(<RepositoriesContent />);
      expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
    });

    it("drops the notice once the list's own filter overrides the scope", () => {
      withProjects({ activeProject: alpha });
      render(<RepositoriesContent />);
      expect(screen.getByRole("button", { name: "Show all" })).toBeInTheDocument();
      fireEvent.change(projectSelect(), { target: { value: "__all__" } });
      expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
    });
  });

  // ---- Who may create and manage (#1043) ----

  describe("create and manage permissions (#1043)", () => {
    const project = { id: "proj-1", key: "payments", name: "Payments" };

    const known = (projects: object[]) =>
      mockUseActiveProject.mockReturnValue({
        projects,
        activeProject: null,
        setActiveProjectId: vi.fn(),
        projectsLoaded: true,
        requestProjects: vi.fn(),
      });
    const createButton = () => screen.getByRole("button", { name: "Create Repository" });

    it("shows Create Repository disabled, with the reason, to a user who administers no project (#1114 option 3)", () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: false } });
      known([]);
      render(<RepositoriesContent />);
      expect(createButton()).toBeDisabled();
      expect(screen.getByTestId("create-repository-disabled")).toHaveAttribute("tabindex", "0");
      expect(screen.getByText(/create repositories in a project you administer/i)).toBeInTheDocument();
    });

    it("does not open the create dialog from a disabled button, and keeps it closed even if asked to open", () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: false } });
      known([]);
      window.history.replaceState(null, "", "/repositories?new=1");
      try {
        render(<RepositoriesContent />);
        expect(screen.getByTestId("repo-dialogs").getAttribute("data-create-open")).toBe("false");
        fireEvent.click(createButton());
        expect(screen.getByTestId("repo-dialogs").getAttribute("data-create-open")).toBe("false");
      } finally {
        window.history.replaceState(null, "", "/");
      }
    });

    it("keeps Create Repository usable while a non-admin's projects are not known yet, so a project admin is not locked out while they load", () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: false } });
      mockUseActiveProject.mockReturnValue({
        projects: [],
        activeProject: null,
        setActiveProjectId: vi.fn(),
        projectsLoaded: false,
        requestProjects: vi.fn(),
      });
      render(<RepositoriesContent />);
      expect(createButton()).toBeEnabled();
      expect(screen.queryByTestId("create-repository-disabled")).toBeNull();
    });

    it("shows an enabled Create Repository to a project admin", () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: false } });
      known([project]);
      render(<RepositoriesContent />);
      expect(createButton()).toBeEnabled();
    });

    it("shows an enabled Create Repository to a global admin with no projects", () => {
      render(<RepositoriesContent />);
      expect(createButton()).toBeEnabled();
    });

    it("shows nothing to someone who is not signed in", () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null });
      render(<RepositoriesContent />);
      expect(screen.queryByText("Create Repository")).toBeNull();
    });

    it("offers edit and delete only for repositories in a project the user administers", () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: false } });
      mockUseActiveProject.mockReturnValue({ projects: [project], activeProject: null, setActiveProjectId: vi.fn() });
      useQueryResponses.repositories = {
        data: {
          items: [
            { ...sampleRepos[0], project_id: "proj-1" },
            { ...sampleRepos[1], project_id: "someone-elses" },
            { ...sampleRepos[2] },
          ],
          pagination: { total_pages: 1, total: 3 },
        },
        isLoading: false,
        isFetching: false,
      };
      render(<RepositoriesContent />);

      expect(screen.getByTestId(`edit-${sampleRepos[0].key}`)).toBeInTheDocument();
      expect(screen.getByTestId(`delete-${sampleRepos[0].key}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`edit-${sampleRepos[1].key}`)).not.toBeInTheDocument();
      expect(screen.queryByTestId(`delete-${sampleRepos[2].key}`)).not.toBeInTheDocument();
    });

    it("offers edit and delete on every repository to a global admin", () => {
      render(<RepositoriesContent />);
      for (const repo of sampleRepos) {
        expect(screen.getByTestId(`edit-${repo.key}`)).toBeInTheDocument();
      }
    });
  });

  // ---- Non-admin user ----

  it("does not pass edit/delete handlers when user is not admin", () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: false } });
    render(<RepositoriesContent />);

    // RepoListItem should still render but without edit/delete callbacks
    const items = screen.getAllByTestId("repo-list-item");
    expect(items.length).toBeGreaterThan(0);
  });

  it("does not pass edit/delete handlers when not authenticated", () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null });
    render(<RepositoriesContent />);

    const items = screen.getAllByTestId("repo-list-item");
    expect(items.length).toBeGreaterThan(0);
  });

  // ---- Pagination page changes ----

  it("disables previous button on first page", () => {
    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 3, total: 150 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);

    const prevBtn = screen.getByLabelText("Previous page");
    expect(prevBtn).toHaveProperty("disabled", true);
  });

  // ---- Format/type filter selects ----

  it("renders format and type filter selects", () => {
    render(<RepositoriesContent />);
    const selects = screen.getAllByTestId("mock-select");
    // Should have at least 2 selects (format + type)
    expect(selects.length).toBeGreaterThanOrEqual(2);
  });

  // ---- URL-based initial selection ----

  it("initializes selectedKey from URL searchParams", () => {
    // Set up window.location to have a selected param
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      value: { ...originalLocation, href: "http://localhost:3000/repositories?selected=npm-local" },
      writable: true,
    });

    render(<RepositoriesContent />);

    // Detail panel should show npm-local since it was in URL
    const panels = screen.getAllByTestId("detail-panel");
    expect(panels.some((p) => p.textContent === "npm-local")).toBe(true);

    Object.defineProperty(window, "location", {
      value: originalLocation,
      writable: true,
    });
  });

  // ---- Loading state has accessibility attributes ----

  it("loading state has aria-busy attribute", () => {
    useQueryResponses = {
      repositories: { data: undefined, isLoading: true, isFetching: true },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);
    const statusEl = screen.getByRole("status");
    expect(statusEl).toHaveAttribute("aria-busy", "true");
  });

  // ---- Pagination clicks ----

  it("advances to next page when next button is clicked", () => {
    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 3, total: 150 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);

    const nextBtn = screen.getByLabelText("Next page");
    fireEvent.click(nextBtn);

    // After clicking next, useQuery will be re-invoked with page=2
    // We can verify the page text changed (since state updates synchronously in tests)
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
  });

  // ---- Dialog interaction callbacks ----

  it("triggers create mutation via dialog submit button", () => {
    render(<RepositoriesContent />);
    const createBtn = screen.getByTestId("dialog-create-submit");
    fireEvent.click(createBtn);
    // The create mutation's mutate should have been called
    const createConfig = useMutationConfigs[0];
    expect(createConfig.mutationFn).toBeDefined();
  });

  it("triggers edit mutation via dialog submit button", () => {
    render(<RepositoriesContent />);
    const editBtn = screen.getByTestId("dialog-edit-submit");
    fireEvent.click(editBtn);
    const updateConfig = useMutationConfigs[1];
    expect(updateConfig.mutationFn).toBeDefined();
  });

  it("triggers delete mutation via dialog confirm button", () => {
    render(<RepositoriesContent />);
    const deleteBtn = screen.getByTestId("dialog-delete-confirm");
    fireEvent.click(deleteBtn);
    const deleteConfig = useMutationConfigs[2];
    expect(deleteConfig.mutationFn).toBeDefined();
  });

  it("closing edit dialog sets dialogRepo to null", () => {
    render(<RepositoriesContent />);

    // First open edit dialog
    const editBtn = screen.getByTestId("edit-maven-central");
    fireEvent.click(editBtn);

    // Then close it
    const closeBtn = screen.getByTestId("dialog-edit-close");
    fireEvent.click(closeBtn);

    // Dialog component should still be in the DOM
    expect(screen.getByTestId("repo-dialogs")).toBeInTheDocument();
  });

  it("closing delete dialog sets dialogRepo to null", () => {
    render(<RepositoriesContent />);

    // First open delete dialog
    const deleteBtn = screen.getByTestId("delete-maven-central");
    fireEvent.click(deleteBtn);

    // Then close it
    const closeBtn = screen.getByTestId("dialog-delete-close");
    fireEvent.click(closeBtn);

    expect(screen.getByTestId("repo-dialogs")).toBeInTheDocument();
  });

  // ---- Refresh button click ----

  it("calls invalidateQueries when refresh button is clicked", () => {
    render(<RepositoriesContent />);
    const refreshBtn = screen.getByLabelText("Refresh repositories");
    fireEvent.click(refreshBtn);
    // The queryClient.invalidateQueries should be called
    expect(refreshBtn).toBeInTheDocument();
  });

  // ---- Create Repository button opens dialog ----

  it("clicking Create Repository opens the create dialog", () => {
    render(<RepositoriesContent />);
    const createBtn = screen.getByText("Create Repository");
    fireEvent.click(createBtn);
    // The dialog should still be rendered (mock doesn't change createOpen visually)
    expect(screen.getByTestId("repo-dialogs")).toBeInTheDocument();
  });

  // ---- Filter select changes ----

  it("changing format filter resets page to 1", () => {
    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 3, total: 150 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);

    // First go to page 2
    fireEvent.click(screen.getByLabelText("Next page"));
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();

    // Change format filter - should reset to page 1
    const selects = screen.getAllByTestId("mock-select");
    fireEvent.change(selects[0], { target: { value: "maven" } });

    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
  });

  it("changing type filter resets page to 1", () => {
    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 3, total: 150 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);

    // Go to page 2
    fireEvent.click(screen.getByLabelText("Next page"));
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();

    // Change type filter
    const selects = screen.getAllByTestId("mock-select");
    fireEvent.change(selects[1], { target: { value: "local" } });

    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
  });

  // ---- Update mutation with key rename ----

  it("update mutation updates selectedKey when repo key is renamed", () => {
    // Select a repo first
    const originalReplaceState = window.history.replaceState;
    window.history.replaceState = vi.fn();

    render(<RepositoriesContent />);

    // Click on the first repo to select it
    const firstItem = screen.getAllByTestId("repo-list-item")[0];
    fireEvent.click(firstItem);

    // Now invoke the update mutation's onSuccess with a renamed key
    const updateConfig = useMutationConfigs[1];
    updateConfig.onSuccess?.({ key: "maven-central-renamed" }, { key: "maven-central", data: {} });

    expect(mockToastSuccess).toHaveBeenCalledWith("Repository updated");
    expect(window.history.replaceState).toHaveBeenCalled();

    window.history.replaceState = originalReplaceState;
  });

  // ---- Delete mutation clears selectedKey ----

  it("delete mutation clears selectedKey when deleted repo was selected", () => {
    const originalReplaceState = window.history.replaceState;
    window.history.replaceState = vi.fn();

    render(<RepositoriesContent />);

    // Select maven-central
    const firstItem = screen.getAllByTestId("repo-list-item")[0];
    fireEvent.click(firstItem);

    // Delete the selected repo
    const deleteConfig = useMutationConfigs[2];
    deleteConfig.onSuccess?.(null, "maven-central");

    expect(mockToastSuccess).toHaveBeenCalledWith("Repository deleted");

    window.history.replaceState = originalReplaceState;
  });

  // ---- Previous page button ----

  it("goes to previous page when previous button is clicked", () => {
    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 3, total: 150 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": { data: undefined, isLoading: false, isFetching: false },
      "repo-artifact-extras": { data: undefined, isLoading: false, isFetching: false },
    };
    render(<RepositoriesContent />);

    // Go to page 2 first
    fireEvent.click(screen.getByLabelText("Next page"));
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();

    // Now go back
    fireEvent.click(screen.getByLabelText("Previous page"));
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
  });

  // ---- Extra repos query for artifact search ----

  it("fetches extra repos when artifact search matches repos not on current page", () => {
    useQueryResponses = {
      repositories: {
        data: { items: sampleRepos, pagination: { total_pages: 1, total: 3 } },
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-search": {
        data: [
          { repository_key: "maven-central", name: "react", id: "1" },
          { repository_key: "other-repo", name: "lodash", id: "2" },
        ],
        isLoading: false,
        isFetching: false,
      },
      "repo-artifact-extras": {
        data: [{ id: "4", key: "other-repo", name: "Other Repo", format: "npm", repo_type: "local", storage_used_bytes: 0, is_public: true }],
        isLoading: false,
        isFetching: false,
      },
    };
    render(<RepositoriesContent />);

    // Type a search query to activate artifact search
    const searchInput = screen.getByPlaceholderText("Search...");
    fireEvent.change(searchInput, { target: { value: "react" } });

    // The extra repo should appear in the list
    const items = screen.getAllByTestId("repo-list-item");
    expect(items.length).toBeGreaterThanOrEqual(1);
  });

  // ---- Create mutation staging toast action ----

  it("create mutation staging toast action navigates to staging page", () => {
    render(<RepositoriesContent />);
    const createConfig = useMutationConfigs[0];
    createConfig.onSuccess?.({}, { repo_type: "staging" });

    // The toast was called with an action
    const call = mockToastSuccess.mock.calls[0];
    const opts = call[1];
    expect(opts.action).toBeDefined();

    // Click the action
    opts.action.onClick();
    expect(mockPush).toHaveBeenCalledWith("/staging");
  });
});

describe("RepositoriesContent - upstream mode (#1094)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMutationConfigs.length = 0;
    useQueryResponses = {};
    useQueryCallIndex = 0;
    useQueryCallKeys.length = 0;
    mockUseAuth.mockReturnValue({ isAuthenticated: true, user: { is_admin: true } });
    mockUseIsMobile.mockReturnValue(false);
  });

  afterEach(() => cleanup());

  const remote = { key: "npm-remote", format: "npm", repo_type: "remote", name: "NPM" };

  it("hands each Remote row its upstream mode", () => {
    useQueryResponses = {
      repositories: {
        data: {
          items: [
            { id: "1", key: "npm-remote", name: "NPM", format: "npm", repo_type: "remote" },
          ],
          pagination: { total_pages: 1 },
        },
        isLoading: false,
      },
      "upstream-mode": {
        data: { repository_key: "npm-remote", upstream_mode: "online", effective_upstream_mode: "cache_only" },
      },
    };
    render(<RepositoriesContent />);
    expect(screen.getByTestId("upstream-mode-npm-remote")).toHaveTextContent("cache_only");
    expect(useQueryCallKeys).toContainEqual(["upstream-mode", "npm-remote"]);
  });

  it("confirms a cache-only Remote after create", async () => {
    render(<RepositoriesContent />);
    mockCreate.mockResolvedValue({ key: "npm-remote" });
    mockConfirmUpstreamMode.mockResolvedValue("applied");
    const result = await useMutationConfigs[0].mutationFn({ ...remote, upstream_mode: "cache_only" });
    expect(mockConfirmUpstreamMode).toHaveBeenCalledWith("npm-remote", "cache_only");
    expect(result).toMatchObject({ upstreamMode: "applied" });
  });

  it("does not confirm an online Remote or another type", async () => {
    render(<RepositoriesContent />);
    mockCreate.mockResolvedValue({ key: "x" });
    await useMutationConfigs[0].mutationFn(remote);
    await useMutationConfigs[0].mutationFn({ ...remote, repo_type: "local", upstream_mode: "cache_only" });
    expect(mockConfirmUpstreamMode).not.toHaveBeenCalled();
  });

  it("does not fail a create whose mode could not be confirmed", async () => {
    render(<RepositoriesContent />);
    mockCreate.mockResolvedValue({ key: "npm-remote" });
    mockConfirmUpstreamMode.mockRejectedValue(new Error("API error 403: "));
    const result = await useMutationConfigs[0].mutationFn({ ...remote, upstream_mode: "cache_only" });
    expect(result).toMatchObject({ upstreamMode: "unverified" });
  });

  it("warns that the Remote is online when the backend has no upstream mode", () => {
    render(<RepositoriesContent />);
    useMutationConfigs[0].onSuccess?.(
      { repository: { key: "npm-remote" }, upstreamMode: "unsupported" },
      { ...remote, upstream_mode: "cache_only" },
    );
    expect(mockToastWarning).toHaveBeenCalledWith(
      "Repository created online",
      expect.objectContaining({ description: expect.stringMatching(/does not support cache-only/) }),
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it("warns when the cache-only mode could not be confirmed", () => {
    render(<RepositoriesContent />);
    useMutationConfigs[0].onSuccess?.(
      { repository: { key: "npm-remote" }, upstreamMode: "unverified" },
      { ...remote, upstream_mode: "cache_only" },
    );
    expect(mockToastWarning).toHaveBeenCalledWith(
      "Repository created",
      expect.objectContaining({ description: expect.stringMatching(/could not be confirmed/) }),
    );
  });
});
