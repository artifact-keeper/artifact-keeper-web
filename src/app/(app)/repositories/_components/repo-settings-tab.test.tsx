// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RepoSettingsTab } from "./repo-settings-tab";
import type { Repository } from "@/types";
import { backendAtLeast as realBackendAtLeast } from "@/lib/backend-version";

import type { RpmRepodataCapabilities } from "@/lib/rpm-repodata";

const depthSupport = vi.hoisted(() => ({
  data: { supported: true, min: 0, max: 1023, default: 0 } as RpmRepodataCapabilities | undefined,
  isLoading: false,
  error: null as Error | null,
}));
vi.mock("@/hooks/use-rpm-repodata-capabilities", () => ({
  useRpmRepodataCapabilities: () => depthSupport,
}));
beforeEach(() => {
  depthSupport.data = { supported: true, min: 0, max: 1023, default: 0 };
  depthSupport.error = null;
  depthSupport.isLoading = false;
});

// jsdom doesn't provide ResizeObserver
beforeAll(() => {
  // radix Select needs these in jsdom, same as `release-target-settings.test.tsx`
  // and `promotion-dialog.test.tsx` do for their own Selects.
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
  (Element.prototype as unknown as { hasPointerCapture: () => boolean }).hasPointerCapture = () => false;
  (Element.prototype as unknown as { releasePointerCapture: () => void }).releasePointerCapture = () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
});

// Mock sonner toast
// The settings tab reads the server-wide guest-access policy to decide whether
// the `public` visibility option is offered. Mocked the same way
// `repo-dialogs.test.tsx` does, with a mutable object so a test can disable
// guest access and a root-level reset so that never leaks into another suite.
const mockFlags = { guestAccessEnabled: true };
vi.mock("@/providers/system-config-provider", () => ({
  useFeatureFlags: () => mockFlags,
}));
beforeEach(() => {
  mockFlags.guestAccessEnabled = true;
});

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

// Mock repositories API
const mockUpdate = vi.fn();
const mockUpdateAgePolicy = vi.fn();
const mockGetCacheTtl = vi.fn();
const mockSetCacheTtl = vi.fn();
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: {
    update: (...args: unknown[]) => mockUpdate(...args),
    updateAgePolicy: (...args: unknown[]) => mockUpdateAgePolicy(...args),
    getCacheTtl: (...args: unknown[]) => mockGetCacheTtl(...args),
    setCacheTtl: (...args: unknown[]) => mockSetCacheTtl(...args),
  },
  // Mirrors the real predicate (#853, artifact-keeper#4264): the hosted types
  // always, remote from backend 1.11.0. Kept inline so the mock stays free of
  // SDK imports; the version comparison is the real helper.
  supportsAgePolicy: (repoType: string, version?: string | null) =>
    repoType === "local" ||
    repoType === "staging" ||
    (repoType === "remote" && realBackendAtLeast(version, "1.11.0")),
}));

// The age-policy gate reads the backend version from the cached `/health`
// query. Defaults to 1.10.0 (the #863 behaviour); gate tests override it.
const mockGetHealth = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: (...args: unknown[]) => mockGetHealth(...args) },
}));

// Mock the shared admin-settings hook (used for the read-only upload limit, #189)
const mockUseAdminSettings = vi.fn();
vi.mock("@/hooks/use-admin-settings", () => ({
  useAdminSettings: () => mockUseAdminSettings(),
}));

// Mock auth-provider (used to repo-admin gate the Scanning & enforcement
// section, #2954/#3003). Defaults to an admin user; tests override as needed.
const mockUseAuth = vi.fn(() => ({ user: { is_admin: true } }));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => mockUseAuth(),
}));

// Mock the format-handlers hook (resolves WASM plugin layout names, #592).
const mockUseFormatHandlers = vi.fn(
  (): {
    data:
      | { format_key: string; display_name: string; scan_on_proxy?: string }[]
      | undefined;
    isPending?: boolean;
  } => ({
    data: undefined,
  })
);
vi.mock("@/hooks/use-format-handlers", () => ({
  useFormatHandlers: () => mockUseFormatHandlers(),
}));

// Mock the scan-config API (apiFetch-based client for the security endpoint).
const mockGetScanConfig = vi.fn();
const mockUpdateScanConfig = vi.fn();
vi.mock("@/lib/api/scan-config", () => ({
  __esModule: true,
  scanConfigApi: {
    get: (...args: unknown[]) => mockGetScanConfig(...args),
    update: (...args: unknown[]) => mockUpdateScanConfig(...args),
  },
  SEVERITY_THRESHOLDS: ["critical", "high", "medium", "low"],
}));

// Mock the age-gate API (#701 per-repo settings panel).
const mockGetAgeGateConfig = vi.fn();
const mockUpdateAgeGateConfig = vi.fn();
vi.mock("@/lib/api/age-gate", () => ({
  __esModule: true,
  ageGateApi: {
    getRepoConfig: (...args: unknown[]) => mockGetAgeGateConfig(...args),
    updateRepoConfig: (...args: unknown[]) =>
      mockUpdateAgeGateConfig(...args),
  },
}));

// Mock lifecycle API
const mockListPolicies = vi.fn();
vi.mock("@/lib/api/lifecycle", () => ({
  lifecycleApi: {
    list: (...args: unknown[]) => mockListPolicies(...args),
    assignmentSupport: vi.fn().mockResolvedValue(true),
  },
}));

// Mock error utils
vi.mock("@/lib/error-utils", async () => {
  const { toast } = await import("sonner");
  return {
    toUserMessage: (_err: unknown, fallback: string) => fallback,
    mutationErrorToast: (label: string) => () => {
      toast.error(label);
    },
  };
});

// Mock utils
vi.mock("@/lib/utils", () => ({
  formatBytes: (bytes: number) => {
    if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1)} GB`;
    if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
    return `${bytes} B`;
  },
  REPO_TYPE_COLORS: {},
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
}));

// Replace Radix Select with native <select>
vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    disabled,
    children,
  }: {
    value?: string;
    onValueChange?: (v: string) => void;
    disabled?: boolean;
    children: React.ReactNode;
  }) => {
    const items: Array<{ value: string; label: string }> = [];
    React.Children.forEach(children, (child) => {
      if (React.isValidElement(child)) {
        const content = child as React.ReactElement<{
          children: React.ReactNode;
        }>;
        React.Children.forEach(content.props.children, (item) => {
          if (
            React.isValidElement(item) &&
            (item.props as Record<string, unknown>).value
          ) {
            const props = item.props as {
              value: string;
              children: React.ReactNode;
            };
            items.push({ value: props.value, label: String(props.children) });
          }
        });
      }
    });
    return (
      <select
        value={value}
        onChange={(e) => onValueChange?.(e.target.value)}
        disabled={disabled}
        data-testid="mock-select"
      >
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    );
  },
  SelectTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  SelectItem: ({
    value,
    children,
  }: {
    value: string;
    children: React.ReactNode;
  }) => <option value={value}>{children}</option>,
}));

// Mock Tooltip (render children only)
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  TooltipContent: ({ children }: { children: React.ReactNode }) => (
    <span className="tooltip-content">{children}</span>
  ),
}));

// Mock AlertDialog
vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  AlertDialogTrigger: ({
    children,
  }: {
    children: React.ReactNode;
    asChild?: boolean;
  }) => <>{children}</>,
  AlertDialogContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="alert-dialog-content">{children}</div>
  ),
  AlertDialogHeader: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogTitle: ({ children }: { children: React.ReactNode }) => (
    <h2>{children}</h2>
  ),
  AlertDialogDescription: ({ children }: { children: React.ReactNode }) => (
    <p>{children}</p>
  ),
  AlertDialogFooter: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogCancel: ({ children }: { children: React.ReactNode }) => (
    <button>{children}</button>
  ),
  AlertDialogAction: ({
    children,
    onClick,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
  }) => <button onClick={onClick}>{children}</button>,
}));

// Mock Separator
vi.mock("@/components/ui/separator", () => ({
  Separator: () => <hr />,
}));

// Candidate backing repositories for the MCP section (artifact-keeper#5253).
vi.mock("@/hooks/use-repositories", () => ({
  useRepositories: () => ({
    data: { items: [{ key: "npm-local", format: "npm", repo_type: "local" }] },
  }),
}));

// The allowlist section has its own suite (conda-allowlist-settings.test.tsx);
// here only where it appears matters.
vi.mock("./conda-allowlist-settings", () => ({
  CondaAllowlistSettings: () => <div data-testid="allowlist-section-stub" />,
}));

// The upstream-mode section has its own suite (upstream-mode-settings.test.tsx);
// here only where it appears and who may edit it matter.
vi.mock("./upstream-mode-settings", () => ({
  UpstreamModeSettings: ({ canEdit }: { canEdit: boolean }) => (
    <div data-testid="upstream-mode-stub" data-can-edit={String(canEdit)} />
  ),
}));

// Same for the upstream filter (upstream-filter-settings.test.tsx)
vi.mock("./upstream-filter-settings", () => ({
  UpstreamFilterSettings: () => <div data-testid="upstream-filter-section-stub" />,
}));

const baseRepo: Repository = {
  id: "repo-1",
  key: "maven-releases",
  name: "Maven Releases",
  description: "Production Maven artifacts",
  format: "maven",
  repo_type: "local",
  is_public: true,
  storage_used_bytes: 5368709120, // 5 GB
  quota_bytes: 10737418240, // 10 GB
  created_at: "2024-01-15T10:00:00Z",
  updated_at: "2024-06-20T14:30:00Z",
};

// Default admin-settings return: upload limit available. Individual tests can
// override. clearAllMocks() preserves this implementation (it only clears
// call history), so it survives the per-describe beforeEach hooks.
mockUseAdminSettings.mockReturnValue({
  data: {
    storageSettings: {
      storage_backend: "filesystem",
      storage_path: "/data",
      max_upload_size_bytes: 1073741824,
    },
  },
});

// Default scan-config: an unconfigured repository (everything off, fail-open).
// Individual tests override with mockResolvedValueOnce.
const defaultScanConfig = {
  scan_enabled: false,
  scan_on_upload: false,
  scan_on_proxy: false,
  block_on_policy_violation: false,
  severity_threshold: "high",
  proxy_scan_action: "fail_open" as const,
};
mockGetScanConfig.mockResolvedValue(defaultScanConfig);

mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.10.0" });

// Default age-gate config (#701): enabled with a 7-day minimum. Individual
// tests override with mockResolvedValue/mockResolvedValueOnce.
mockGetAgeGateConfig.mockResolvedValue({
  repositoryKey: "npm-remote",
  enabled: true,
  minAgeDays: 7,
});

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function TestWrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return TestWrapper;
}

/**
 * The `@/components/ui/select` mock above renders every Select as a bare
 * `<select data-testid="mock-select">`, so the visibility control has to be
 * picked out by its options rather than by an accessible name.
 */
function visibilitySelect(): HTMLSelectElement {
  const select = screen
    .getAllByTestId("mock-select")
    .find((el) =>
      Array.from((el as HTMLSelectElement).options).some(
        (o) => o.value === "internal"
      )
    );
  if (!select) throw new Error("visibility select not rendered");
  return select as HTMLSelectElement;
}

describe("RepoSettingsTab - Repodata Depth", () => {
  const repository: Repository = {
    ...baseRepo, key: "rpm-builds", format: "rpm",
    repodata_depth: 1, repodata_depth_editable: true,
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
    mockUpdate.mockResolvedValue(repository);
  });
  function show(overrides: Partial<Repository> = {}) {
    return render(<RepoSettingsTab repository={{ ...repository, ...overrides }} />, { wrapper: createWrapper() });
  }
  it("displays the stored value, without treating storage bytes as an editability heuristic", () => {
    show();
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("value", "1");
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("disabled", false);
    expect(screen.queryByRole("button", { name: "Save Changes" })).toBeNull();
  });
  it("submits positive-to-zero changes and resets after saving", async () => {
    mockUpdate.mockResolvedValue({ ...repository, repodata_depth: 0 });
    show();
    fireEvent.change(screen.getByLabelText("Repodata Depth"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("rpm-builds", { repodata_depth: 0 }));
    await waitFor(() => expect(screen.queryByText("You have unsaved changes")).toBeNull());
  });
  it("preserves positive depth on unrelated saves when the repository is populated", async () => {
    show({ repodata_depth_editable: false });
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("value", "1");
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("disabled", true);
    expect(screen.getByText(/no artifact history/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("rpm-builds", { name: "Renamed" }));
  });
  it("does not treat an equivalent same-value edit as a mutation", () => {
    show({ repodata_depth_editable: false });
    fireEvent.change(screen.getByLabelText("Repodata Depth"), { target: { value: "01" } });
    expect(screen.queryByRole("button", { name: "Save Changes" })).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
  it("restores the stored value on discard", () => {
    show();
    fireEvent.change(screen.getByLabelText("Repodata Depth"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("value", "1");
    expect(mockUpdate).not.toHaveBeenCalled();
  });
  it("does not carry an unsaved layout to another repository identity", () => {
    const { rerender } = render(<RepoSettingsTab key={repository.id} repository={repository} />, { wrapper: createWrapper() });
    fireEvent.change(screen.getByLabelText("Repodata Depth"), { target: { value: "2" } });
    const other = { ...repository, id: "other-repo", key: "other-rpm", repodata_depth: 0 };
    rerender(<RepoSettingsTab key={other.id} repository={other} />);
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("value", "0");
    expect(screen.queryByRole("button", { name: "Save Changes" })).toBeNull();
  });
  it.each(["", "-1", "1.5", "1e2", "1024"])("blocks invalid edit %j", (value) => {
    show();
    fireEvent.change(screen.getByLabelText("Repodata Depth"), { target: { value } });
    expect(screen.getByRole("button", { name: "Save Changes" })).toHaveProperty("disabled", true);
    expect(screen.getByText(/Enter a whole number/, { selector: "[role=alert]" })).toBeTruthy();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
  it("leaves failed changes available for correction and displays the mutation error", async () => {
    const { toast } = await import("sonner");
    mockUpdate.mockRejectedValue(new Error("Cannot change repodata_depth while the repository contains artifacts (including deleted artifacts)"));
    show();
    fireEvent.change(screen.getByLabelText("Repodata Depth"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to save repository settings"));
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("value", "2");
    expect(screen.getByText("You have unsaved changes")).toBeTruthy();
  });
  it("keeps old-backend settings viewable and unrelated settings editable", async () => {
    depthSupport.data = undefined;
    depthSupport.error = new Error("Upgrade backend");
    show({ repodata_depth: undefined, repodata_depth_editable: undefined });
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("Repodata Depth")).toHaveProperty("value", "0");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("rpm-builds", { name: "Renamed" }));
  });
  it.each(["remote", "virtual", "staging"] as const)("hides the setting for %s repositories", (repo_type) => {
    show({ repo_type });
    expect(screen.queryByLabelText("Repodata Depth")).toBeNull();
  });
});

describe("RepoSettingsTab - General Section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("renders general settings fields with repository values", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByLabelText("Repository Key")).toHaveProperty(
      "value",
      "maven-releases"
    );
    expect(screen.getByLabelText("Name")).toHaveProperty(
      "value",
      "Maven Releases"
    );
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "Production Maven artifacts"
    );
    // `baseRepo` is public, so the control reflects that.
    expect(visibilitySelect().value).toBe("public");
  });

  it("renders the General section heading", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.getAllByText("General").length).toBeGreaterThan(0);
  });

  it("shows unsaved changes bar when name is modified", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.queryByText("You have unsaved changes")).toBeNull();

    const nameInput = screen.getByLabelText("Name");
    await user.clear(nameInput);
    await user.type(nameInput, "Updated Maven");

    expect(screen.getByText("You have unsaved changes")).toBeTruthy();
  });

  it("shows key change warning when key is modified", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const keyInput = screen.getByLabelText("Repository Key");
    await user.clear(keyInput);
    await user.type(keyInput, "new-key");

    expect(
      screen.getByText(/changing the key will update all urls/i)
    ).toBeTruthy();
  });

  it("strips invalid characters from key input", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const keyInput = screen.getByLabelText("Repository Key");
    await user.clear(keyInput);
    await user.type(keyInput, "My Repo!");

    // Only lowercase alphanumeric, hyphens, and underscores should remain
    expect((keyInput as HTMLInputElement).value).toBe("myrepo");
  });

  it("discards changes when discard button is clicked", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const nameInput = screen.getByLabelText("Name");
    await user.clear(nameInput);
    await user.type(nameInput, "Changed");

    expect(screen.getByText("You have unsaved changes")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /discard/i }));

    expect(screen.queryByText("You have unsaved changes")).toBeNull();
    expect(screen.getByLabelText("Name")).toHaveProperty(
      "value",
      "Maven Releases"
    );
  });

  it("calls repositoriesApi.update on save", async () => {
    mockUpdate.mockResolvedValue({
      ...baseRepo,
      name: "Updated Maven",
    });

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const nameInput = screen.getByLabelText("Name");
    await user.clear(nameInput);
    await user.type(nameInput, "Updated Maven");

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("maven-releases", {
        name: "Updated Maven",
      });
    });
  });

  it("sends only changed fields in the update call", async () => {
    mockUpdate.mockResolvedValue({
      ...baseRepo,
      description: "New description",
      is_public: false,
    });

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    // Change description
    const descInput = screen.getByLabelText("Description");
    await user.clear(descInput);
    await user.type(descInput, "New description");

    // Change visibility public -> internal. The patch must carry `visibility`,
    // not the legacy boolean: `is_public: false` cannot express `internal`.
    fireEvent.change(visibilitySelect(), { target: { value: "internal" } });

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("maven-releases", {
        description: "New description",
        visibility: "internal",
      });
    });
  });

  it("includes key in update when key is changed", async () => {
    mockUpdate.mockResolvedValue({
      ...baseRepo,
      key: "renamed-repo",
    });

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const keyInput = screen.getByLabelText("Repository Key");
    await user.clear(keyInput);
    await user.type(keyInput, "renamed-repo");

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith(
        "maven-releases",
        expect.objectContaining({ key: "renamed-repo" })
      );
    });
  });

  it("disables save button when name is empty", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const nameInput = screen.getByLabelText("Name");
    await user.clear(nameInput);

    // Need to also make a change so the save bar appears
    const descInput = screen.getByLabelText("Description");
    await user.clear(descInput);
    await user.type(descInput, "something");

    const saveBtn = screen.getByRole("button", { name: /save changes/i });
    expect(saveBtn).toHaveProperty("disabled", true);
  });

  it("shows visibility hint text", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(
      screen.getByText(
        /anyone can read, including unauthenticated callers/i
      )
    ).toBeTruthy();
  });
});

describe("RepoSettingsTab - Storage Section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("renders storage usage info", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("Storage")).toBeTruthy();
    // Should show usage and quota
    expect(screen.getByText(/5\.0 GB/)).toBeTruthy();
    expect(screen.getByText(/10\.0 GB/)).toBeTruthy();
  });

  it("shows no quota message when quota_bytes is undefined", () => {
    const noQuotaRepo = { ...baseRepo, quota_bytes: undefined };
    render(<RepoSettingsTab repository={noQuotaRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText(/no quota set/)).toBeTruthy();
  });

  it("renders quota input with current value", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const quotaInput = screen.getByLabelText("Storage Quota");
    expect((quotaInput as HTMLInputElement).value).toBe("10");
  });

  it("sends quota_bytes when quota is changed", async () => {
    mockUpdate.mockResolvedValue({
      ...baseRepo,
      quota_bytes: 21474836480, // 20 GB
    });

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const quotaInput = screen.getByLabelText("Storage Quota");
    await user.clear(quotaInput);
    await user.type(quotaInput, "20");

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("maven-releases", {
        quota_bytes: 21474836480,
      });
    });
  });

  it("sends update without quota_bytes when quota is cleared", async () => {
    mockUpdate.mockResolvedValue({
      ...baseRepo,
      quota_bytes: undefined,
    });

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const quotaInput = screen.getByLabelText("Storage Quota");
    await user.clear(quotaInput);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("maven-releases", {});
    });
  });

  it("shows percentage used when quota is set", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText(/50% used/)).toBeTruthy();
  });
});

describe("RepoSettingsTab - Cleanup Policies Section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders empty state when no policies exist", async () => {
    mockListPolicies.mockResolvedValue([]);

    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(
        screen.getByText(/no cleanup policies apply/i)
      ).toBeTruthy();
    });
  });

  it("renders cleanup policies when they exist", async () => {
    mockListPolicies.mockResolvedValue([
      {
        id: "pol-1",
        repository_id: "repo-1",
        applies_to_all: false,
        repository_ids: ["repo-1"],
        scope_source: "explicit",
        name: "Remove old snapshots",
        description: null,
        enabled: true,
        policy_type: "max_age_days",
        config: { max_age_days: 90 },
        priority: 1,
        last_run_at: "2024-06-15T00:00:00Z",
        last_run_items_removed: 12,
        created_at: "2024-01-01T00:00:00Z",
        updated_at: "2024-06-15T00:00:00Z",
      },
      {
        id: "pol-2",
        repository_id: "repo-1",
        applies_to_all: false,
        repository_ids: ["repo-1"],
        scope_source: "explicit",
        name: "Max 10 versions",
        description: null,
        enabled: false,
        policy_type: "max_versions",
        config: { max_versions: 10 },
        priority: 2,
        last_run_at: null,
        last_run_items_removed: null,
        created_at: "2024-02-01T00:00:00Z",
        updated_at: "2024-02-01T00:00:00Z",
      },
    ]);

    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(screen.getByText("Remove old snapshots")).toBeTruthy();
    });

    expect(screen.getByText("Max 10 versions")).toBeTruthy();
    expect(screen.getByText("Max Age (Days)")).toBeTruthy();
    expect(screen.getByText("Max Versions")).toBeTruthy();
    expect(screen.getByText("Enabled")).toBeTruthy();
    expect(screen.getByText("Disabled")).toBeTruthy();
    expect(screen.getByText(/12 removed/)).toBeTruthy();
  });

  it("renders detach and a policy-wide admin link instead of preview, execute or delete", async () => {
    mockListPolicies.mockResolvedValue([
      {
        id: "pol-1",
        repository_id: "repo-1",
        applies_to_all: false,
        repository_ids: ["repo-1"],
        scope_source: "explicit",
        name: "Test Policy",
        description: null,
        enabled: true,
        policy_type: "max_age_days",
        config: {},
        priority: 1,
        last_run_at: null,
        last_run_items_removed: null,
        created_at: "2024-01-01T00:00:00Z",
        updated_at: "2024-01-01T00:00:00Z",
      },
    ]);

    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(screen.getByText("Test Policy")).toBeTruthy();
    });

    expect(
      screen.queryByRole("button", { name: /preview policy test policy/i })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /execute policy test policy/i })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /delete policy test policy/i })
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /detach policy test policy/i })
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /manage policies in lifecycle administration/i }).getAttribute("href")).toBe("/lifecycle");
  });
});

describe("RepoSettingsTab - Repository Info Section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("renders read-only repository info", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("Repository Info")).toBeTruthy();
    expect(screen.getByText("MAVEN")).toBeTruthy();
    expect(screen.getByText("local")).toBeTruthy();
  });

  it("shows the upstream URL of a remote repo in an editable field", () => {
    const remoteRepo = {
      ...baseRepo,
      repo_type: "remote" as const,
      upstream_url: "https://repo.maven.apache.org/maven2",
    };

    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("Upstream URL")).toBeTruthy();
    expect(
      (screen.getByLabelText("Upstream URL") as HTMLInputElement).value
    ).toBe("https://repo.maven.apache.org/maven2");
  });

  it("does not raise the save bar when a pre-filled upstream URL is cleared", async () => {
    // #1002: blank means "leave the stored URL alone", which is what handleSave
    // sends. Counting a cleared field as a pending change would show the save
    // bar for an edit that sends nothing, and the bar only clears on a
    // successful mutation, so it would sit there for good.
    const user = userEvent.setup();
    const remote = {
      ...baseRepo,
      repo_type: "remote" as const,
      upstream_url: "https://repo.maven.apache.org/maven2",
    };

    render(<RepoSettingsTab repository={remote} />, {
      wrapper: createWrapper(),
    });

    await user.clear(screen.getByLabelText("Upstream URL"));

    expect(screen.queryByText("You have unsaved changes")).toBeNull();
  });

  it("starts the upstream URL field empty when the stored URL carries credentials", () => {
    // #1002: the backend redacts userinfo out of `upstream_url`, so seeding the
    // input with what it returned and saving would write the redacted form back
    // and drop the credentials. The field starts blank and shows the redacted
    // URL as a placeholder instead.
    const remoteRepo = {
      ...baseRepo,
      repo_type: "remote" as const,
      upstream_url: "https://nexus.example.com/repo",
      upstream_url_has_credentials: true,
    };

    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });

    const input = screen.getByLabelText("Upstream URL") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("https://nexus.example.com/repo");
  });

  it("does not resend an unchanged upstream URL on an unrelated save", async () => {
    // #1002: PATCH with `upstream_url` re-validates it and, with upstream-auth
    // configured, can be refused (409); an edit to the name must not risk that.
    const remote = {
      ...baseRepo,
      repo_type: "remote" as const,
      upstream_url: "https://repo.maven.apache.org/maven2",
    };
    mockUpdate.mockResolvedValue({ ...remote, name: "Renamed" });
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remote} />, {
      wrapper: createWrapper(),
    });

    const nameInput = screen.getByLabelText("Name");
    await user.clear(nameInput);
    await user.type(nameInput, "Renamed");
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("maven-releases", {
        name: "Renamed",
      });
    });
  });

  it("sends a changed upstream URL, trimmed", async () => {
    const remote = {
      ...baseRepo,
      repo_type: "remote" as const,
      upstream_url: "https://repo.maven.apache.org/maven2",
    };
    mockUpdate.mockResolvedValue(remote);
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remote} />, {
      wrapper: createWrapper(),
    });

    const input = screen.getByLabelText("Upstream URL");
    await user.clear(input);
    await user.type(input, "  https://mirror.example.com/maven2 ");
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("maven-releases", {
        upstream_url: "https://mirror.example.com/maven2",
      });
    });
  });

  it("does not show upstream URL for local repos", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.queryByText("Upstream URL")).toBeNull();
  });
});

describe("RepoSettingsTab - Storage backend (#918)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("shows the storage backend read-only in Repository Info", () => {
    render(
      <RepoSettingsTab
        repository={{ ...baseRepo, storage_backend: { known: true, value: "gcs" } }}
      />,
      { wrapper: createWrapper() },
    );
    const label = screen.getByText("Storage Backend");
    expect(label.tagName).toBe("DT");
    expect(label.nextElementSibling?.textContent).toBe("GCS");
  });

  it("renders an unknown backend verbatim", () => {
    render(
      <RepoSettingsTab
        repository={{ ...baseRepo, storage_backend: { known: false, value: "minio-legacy" } }}
      />,
      { wrapper: createWrapper() },
    );
    expect(screen.getByText("minio-legacy")).toBeTruthy();
  });

  it("omits the field when the backend does not report one", () => {
    render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
    expect(screen.queryByText("Storage Backend")).toBeNull();
  });
});

describe("RepoSettingsTab - Empty description handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("handles undefined description gracefully", () => {
    const repoNoDesc = { ...baseRepo, description: undefined };
    render(<RepoSettingsTab repository={repoNoDesc} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByLabelText("Description")).toHaveProperty("value", "");
  });

  it("detects changes when adding description to repo with no description", async () => {
    const repoNoDesc = { ...baseRepo, description: undefined };
    const user = userEvent.setup();

    render(<RepoSettingsTab repository={repoNoDesc} />, {
      wrapper: createWrapper(),
    });

    expect(screen.queryByText("You have unsaved changes")).toBeNull();

    await user.type(
      screen.getByLabelText("Description"),
      "New description"
    );

    expect(screen.getByText("You have unsaved changes")).toBeTruthy();
  });
});

describe("RepoSettingsTab - Save error handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("shows error toast when save fails", async () => {
    mockUpdate.mockRejectedValue(new Error("Network error"));
    const { toast } = await import("sonner");

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const nameInput = screen.getByLabelText("Name");
    await user.clear(nameInput);
    await user.type(nameInput, "New Name");

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to save repository settings"
      );
    });
  });
});

describe("RepoSettingsTab - Quota unit switching", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("allows switching quota unit from GB to MB", async () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    // The quota select should show GB by default for 10 GB
    const selects = screen.getAllByTestId("mock-select");
    // Find the quota unit select (the one with MB/GB options)
    const quotaUnitSelect = selects[0]; // Only select in the component

    fireEvent.change(quotaUnitSelect, { target: { value: "MB" } });

    // Should now show unsaved changes since unit changed
    // (the actual bytes value differs because 10 GB != 10 MB)
    expect(screen.getByText("You have unsaved changes")).toBeTruthy();
  });
});

import { ageToMinutes, minutesToAge } from "./repo-settings-tab";

describe("ageToMinutes helper", () => {
  it("converts days to minutes", () => {
    expect(ageToMinutes("3", "days")).toBe(4320);
  });

  it("converts hours to minutes", () => {
    expect(ageToMinutes("12", "hours")).toBe(720);
  });

  it("returns 0 for empty, zero, or negative input", () => {
    expect(ageToMinutes("", "days")).toBe(0);
    expect(ageToMinutes("0", "hours")).toBe(0);
    expect(ageToMinutes("-5", "days")).toBe(0);
  });

  it("rounds fractional values to whole minutes", () => {
    expect(ageToMinutes("1.5", "hours")).toBe(90);
  });
});

describe("minutesToAge helper", () => {
  it("converts whole days from minutes", () => {
    expect(minutesToAge(4320)).toEqual({ value: "3", unit: "days" });
    expect(minutesToAge(10080)).toEqual({ value: "7", unit: "days" });
  });

  it("prefers hours when not evenly divisible by days", () => {
    expect(minutesToAge(90)).toEqual({ value: "2", unit: "hours" });
    expect(minutesToAge(1500)).toEqual({ value: "25", unit: "hours" });
  });

  it("returns the default value for null, undefined, or zero", () => {
    expect(minutesToAge(null)).toEqual({ value: "3", unit: "days" });
    expect(minutesToAge(undefined)).toEqual({ value: "3", unit: "days" });
    expect(minutesToAge(0)).toEqual({ value: "3", unit: "days" });
  });

  it("clamps negative values to the default", () => {
    expect(minutesToAge(-1)).toEqual({ value: "3", unit: "days" });
  });
});

describe("RepoSettingsTab - Package Age Policy (#265)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("renders the age policy section with an enable toggle", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("Package Age Policy")).toBeTruthy();
    expect(screen.getByLabelText("Enable age policy")).toBeTruthy();
  });

  it("keeps the cooldown input disabled until the policy is enabled", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const duration = screen.getByLabelText("Cooldown period") as HTMLInputElement;
    expect(duration.disabled).toBe(true);
  });

  it("saves the age policy with the configured duration in minutes", async () => {
    mockUpdateAgePolicy.mockResolvedValue(undefined);
    const user = userEvent.setup();

    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    await user.click(screen.getByLabelText("Enable age policy"));

    const duration = screen.getByLabelText("Cooldown period");
    await user.clear(duration);
    await user.type(duration, "7");

    await user.click(screen.getByRole("button", { name: /save age policy/i }));

    await waitFor(() => {
      expect(mockUpdateAgePolicy).toHaveBeenCalledWith("maven-releases", {
        enabled: true,
        duration_minutes: 10080,
      });
    });
  });

  it("disables save and shows an error when the duration is invalid", async () => {
    const user = userEvent.setup();

    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    await user.click(screen.getByLabelText("Enable age policy"));

    const duration = screen.getByLabelText("Cooldown period");
    await user.clear(duration);

    const saveBtn = screen.getByRole("button", { name: /save age policy/i });
    expect((saveBtn as HTMLButtonElement).disabled).toBe(true);
    expect(mockUpdateAgePolicy).not.toHaveBeenCalled();
  });

  it("seeds the form from the repository when age policy is enabled", () => {
    const repoWithAgePolicy: Repository = {
      ...baseRepo,
      quarantine_enabled: true,
      quarantine_duration_minutes: 10080, // 7 days
    };

    render(<RepoSettingsTab repository={repoWithAgePolicy} />, {
      wrapper: createWrapper(),
    });

    const toggle = screen.getByLabelText("Enable age policy");
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    const duration = screen.getByLabelText("Cooldown period") as HTMLInputElement;
    expect(duration.value).toBe("7");
    expect(duration.disabled).toBe(false);
  });

  it("seeds the form with hours when minutes are not evenly divisible by a day", () => {
    const repoWithAgePolicy: Repository = {
      ...baseRepo,
      quarantine_enabled: true,
      quarantine_duration_minutes: 150, // 2.5 hours
    };

    render(<RepoSettingsTab repository={repoWithAgePolicy} />, {
      wrapper: createWrapper(),
    });

    const duration = screen.getByLabelText("Cooldown period") as HTMLInputElement;
    expect(duration.value).toBe("3"); // 150/60 = 2.5, rounded to 3
  });

  it("stays pristine (save disabled) when form matches persisted state", () => {
    const repoWithAgePolicy: Repository = {
      ...baseRepo,
      quarantine_enabled: true,
      quarantine_duration_minutes: 4320, // 3 days
    };

    render(<RepoSettingsTab repository={repoWithAgePolicy} />, {
      wrapper: createWrapper(),
    });

    const saveBtn = screen.getByRole("button", { name: /save age policy/i });
    expect((saveBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("enables save after the user changes a seeded value", async () => {
    const repoWithAgePolicy: Repository = {
      ...baseRepo,
      quarantine_enabled: true,
      quarantine_duration_minutes: 4320, // 3 days
    };

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={repoWithAgePolicy} />, {
      wrapper: createWrapper(),
    });

    const duration = screen.getByLabelText("Cooldown period");
    await user.clear(duration);
    await user.type(duration, "7");

    const saveBtn = screen.getByRole("button", { name: /save age policy/i });
    expect((saveBtn as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("RepoSettingsTab - Package Age Policy on proxy types (#853)", () => {
  // Backend 1.10.0 (artifact-keeper#3647) rejects `quarantine_enabled: true`
  // on remote/virtual repositories, so the editable form must not be offered
  // there; disabling an inherited policy must keep working.
  const proxyRepo: Repository = { ...baseRepo, key: "npm-proxy", repo_type: "remote" };
  const proxyRepoEnabled: Repository = {
    ...proxyRepo,
    quarantine_enabled: true,
    quarantine_duration_minutes: 10080, // 7 days
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("replaces the form with an explanation when the policy is off", () => {
    render(<RepoSettingsTab repository={proxyRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("Package Age Policy")).toBeTruthy();
    expect(screen.queryByLabelText("Enable age policy")).toBeNull();
    expect(screen.queryByLabelText("Cooldown period")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /save age policy/i })
    ).toBeNull();
    // The e2e spec selects this panel by test id, so keep it pinned here too.
    expect(screen.getByTestId("age-policy-proxy-note")).toBeTruthy();
    expect(
      screen.getByText(/not supported on remote \(proxy\) or virtual/i)
    ).toBeTruthy();
  });

  it("hides the form on virtual repositories too", () => {
    render(
      <RepoSettingsTab repository={{ ...proxyRepo, repo_type: "virtual" }} />,
      { wrapper: createWrapper() }
    );

    expect(screen.queryByLabelText("Enable age policy")).toBeNull();
    expect(
      screen.getByText(/not supported on remote \(proxy\) or virtual/i)
    ).toBeTruthy();
  });

  it("offers no disable action when nothing is enabled", () => {
    render(<RepoSettingsTab repository={proxyRepo} />, {
      wrapper: createWrapper(),
    });

    expect(
      screen.queryByRole("button", { name: /disable age policy/i })
    ).toBeNull();
  });

  it("shows the inherited policy read-only with its cooldown", () => {
    render(<RepoSettingsTab repository={proxyRepoEnabled} />, {
      wrapper: createWrapper(),
    });

    expect(screen.queryByLabelText("Enable age policy")).toBeNull();
    expect(screen.getByText("Enabled")).toBeTruthy();
    expect(screen.getByText(/7\s+days/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /disable age policy/i })
    ).toBeTruthy();
  });

  it("disables an inherited policy through the still-allowed PATCH", async () => {
    mockUpdateAgePolicy.mockResolvedValue(undefined);
    const user = userEvent.setup();

    render(<RepoSettingsTab repository={proxyRepoEnabled} />, {
      wrapper: createWrapper(),
    });

    await user.click(
      screen.getByRole("button", { name: /disable age policy/i })
    );

    await waitFor(() => {
      expect(mockUpdateAgePolicy).toHaveBeenCalledWith("npm-proxy", {
        enabled: false,
        duration_minutes: 10080,
      });
    });
  });

  // The rejection text itself comes from `mutationErrorToast` ->
  // `toUserMessage`, which is stubbed to the fallback label here and covered
  // for real in error-utils.test.ts; what this pins is that the disable path
  // routes its failure through that shared handler at all.
  it("toasts through the shared error handler when the PATCH is refused", async () => {
    const { toast } = await import("sonner");
    mockUpdateAgePolicy.mockRejectedValue(
      new Error("quarantine is not supported on remote (proxy) or virtual repositories")
    );
    const user = userEvent.setup();

    render(<RepoSettingsTab repository={proxyRepoEnabled} />, {
      wrapper: createWrapper(),
    });

    await user.click(
      screen.getByRole("button", { name: /disable age policy/i })
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to save package age policy"
      );
    });
  });

  it("leaves the editable form in place for local repositories", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByLabelText("Enable age policy")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /disable age policy/i })
    ).toBeNull();
  });

  it("leaves the editable form in place for staging repositories", () => {
    render(
      <RepoSettingsTab repository={{ ...baseRepo, repo_type: "staging" }} />,
      { wrapper: createWrapper() }
    );

    expect(screen.getByLabelText("Enable age policy")).toBeTruthy();
  });
});

describe("RepoSettingsTab - Package Age Policy version gate (artifact-keeper#4264)", () => {
  const remoteRepo: Repository = { ...baseRepo, key: "npm-proxy", repo_type: "remote" };
  const virtualRepo: Repository = { ...baseRepo, key: "npm-all", repo_type: "virtual" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  afterEach(() => {
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.10.0" });
  });

  function renderOn(version: string, repository: Repository) {
    mockGetHealth.mockResolvedValue({ status: "healthy", version });
    return render(<RepoSettingsTab repository={repository} />, {
      wrapper: createWrapper(),
    });
  }

  describe("gate on (backend 1.11.0)", () => {
    it("offers the editable form on a remote repository and saves it", async () => {
      mockUpdateAgePolicy.mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderOn("1.11.0", remoteRepo);

      const toggle = await screen.findByLabelText("Enable age policy");
      expect(screen.queryByTestId("age-policy-proxy-note")).toBeNull();
      expect(screen.queryByTestId("age-policy-virtual-note")).toBeNull();
      await user.click(toggle);
      await user.click(screen.getByRole("button", { name: /save age policy/i }));

      await waitFor(() => {
        expect(mockUpdateAgePolicy).toHaveBeenCalledWith(
          "npm-proxy",
          expect.objectContaining({ enabled: true })
        );
      });
    });

    it("shows the form locked on a virtual repository, pointing at member remotes", async () => {
      renderOn("1.11.0", virtualRepo);

      const note = await screen.findByTestId("age-policy-virtual-note");
      expect(note.textContent).toMatch(/caches nothing itself/i);
      expect(note.textContent).toMatch(/member Remote repositories/);
      expect(screen.queryByTestId("age-policy-proxy-note")).toBeNull();
      expect(
        (screen.getByLabelText("Enable age policy") as HTMLButtonElement).disabled
      ).toBe(true);
      expect(
        (screen.getByLabelText("Cooldown period") as HTMLInputElement).disabled
      ).toBe(true);
      expect(
        (screen.getByRole("button", { name: /save age policy/i }) as HTMLButtonElement)
          .disabled
      ).toBe(true);
      expect(
        screen.queryByRole("button", { name: /disable age policy/i })
      ).toBeNull();
    });

    it("keeps the disable action for a virtual repository carrying an old policy", async () => {
      mockUpdateAgePolicy.mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderOn("1.11.0", {
        ...virtualRepo,
        quarantine_enabled: true,
        quarantine_duration_minutes: 1440,
      });

      await screen.findByTestId("age-policy-virtual-note");
      await user.click(screen.getByRole("button", { name: /disable age policy/i }));
      await waitFor(() => {
        expect(mockUpdateAgePolicy).toHaveBeenCalledWith("npm-all", {
          enabled: false,
          duration_minutes: 1440,
        });
      });
    });

    it("leaves local repositories editable", async () => {
      renderOn("1.11.0", baseRepo);
      await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
      expect(
        (screen.getByLabelText("Enable age policy") as HTMLButtonElement).disabled
      ).toBe(false);
      expect(screen.queryByTestId("age-policy-virtual-note")).toBeNull();
    });
  });

  describe("gate off (backend 1.10.0)", () => {
    it("keeps the #863 read-only panel on a remote repository", async () => {
      renderOn("1.10.0", remoteRepo);
      await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
      expect(screen.getByTestId("age-policy-proxy-note")).toBeTruthy();
      expect(screen.queryByLabelText("Enable age policy")).toBeNull();
    });

    it("keeps the #863 read-only panel on a virtual repository", async () => {
      renderOn("1.10.0", virtualRepo);
      await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
      expect(screen.getByTestId("age-policy-proxy-note")).toBeTruthy();
      expect(screen.queryByTestId("age-policy-virtual-note")).toBeNull();
      expect(screen.queryByLabelText("Enable age policy")).toBeNull();
    });

    it("treats an unreleased 1.11.0-dev build as the older backend", async () => {
      renderOn("1.11.0-dev", remoteRepo);
      await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
      expect(screen.getByTestId("age-policy-proxy-note")).toBeTruthy();
    });

    it("leaves local repositories editable", async () => {
      renderOn("1.10.0", baseRepo);
      await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
      expect(
        (screen.getByLabelText("Enable age policy") as HTMLButtonElement).disabled
      ).toBe(false);
    });
  });
});

describe("RepoSettingsTab - Upload size limit display (#189)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
    mockUseAdminSettings.mockReturnValue({
      data: {
        storageSettings: {
          storage_backend: "filesystem",
          storage_path: "/data",
          max_upload_size_bytes: 1073741824,
        },
      },
    });
  });

  it("shows the effective upload size limit read-only", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const limit = screen.getByLabelText("Upload size limit") as HTMLInputElement;
    expect(limit.value).toBe("1.0 GB");
    expect(limit.disabled).toBe(true);
  });

  it("shows 'No limit' when the configured limit is zero", () => {
    mockUseAdminSettings.mockReturnValue({
      data: {
        storageSettings: {
          storage_backend: "filesystem",
          storage_path: "/data",
          max_upload_size_bytes: 0,
        },
      },
    });

    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    const limit = screen.getByLabelText("Upload size limit") as HTMLInputElement;
    expect(limit.value).toBe("No limit");
  });
});

// ---------------------------------------------------------------------------
// Proxy Cache section (#448) -- shown only for Remote (proxy) repos. Pin
// the visibility gate, the editing flow that plugs into the existing
// hasChanges / Save / Discard workflow, and the inline-validation that
// mirrors the backend's validate_cache_ttl range (1..=2_592_000).
// ---------------------------------------------------------------------------

const remoteRepo: Repository = {
  ...baseRepo,
  id: "repo-2",
  key: "pypi-remote",
  name: "PyPI Remote",
  repo_type: "remote",
  upstream_url: "https://pypi.org",
};

describe("RepoSettingsTab - Proxy Cache section (#448)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
    // Default to a stable success response so the Proxy Cache section
    // can render its initial value -- per-test overrides via
    // .mockResolvedValueOnce / .mockRejectedValueOnce.
    mockGetCacheTtl.mockResolvedValue({
      repository_key: "pypi-remote",
      cache_ttl_seconds: 86400,
    });
  });

  it("hides the Proxy Cache section for Local repos", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.queryByText("Proxy Cache")).toBeNull();
    expect(screen.queryByLabelText("Cache TTL (seconds)")).toBeNull();
    // No GET should be issued for non-Remote repos -- the useQuery is
    // gated on `enabled: isRemote` to avoid wasted round-trips.
    expect(mockGetCacheTtl).not.toHaveBeenCalled();
  });

  it("hides the Proxy Cache section for Virtual / Staging repos", () => {
    const virtualRepo: Repository = { ...baseRepo, repo_type: "virtual" };
    render(<RepoSettingsTab repository={virtualRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.queryByText("Proxy Cache")).toBeNull();
    expect(mockGetCacheTtl).not.toHaveBeenCalled();
  });

  it("renders the Proxy Cache section with the TTL fetched from the backend on Remote repos", async () => {
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.getByText("Proxy Cache")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByLabelText("Cache TTL (seconds)")).toHaveProperty(
        "value",
        "86400"
      );
    });
    expect(mockGetCacheTtl).toHaveBeenCalledWith("pypi-remote");
    // The human-readable hint should display alongside the input -- 86400s
    // is the backend's default fallback (artifact-keeper#917) and the
    // helper picks the largest unit that gives an integer magnitude, so
    // "1 day" rather than "24 hours".
    expect(screen.getByText(/1 day/)).toBeTruthy();
  });

  it("triggers the unsaved-changes bar when the TTL is edited", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Cache TTL (seconds)")).toHaveProperty(
        "value",
        "86400"
      );
    });

    const input = screen.getByLabelText("Cache TTL (seconds)");
    await user.clear(input);
    await user.type(input, "3600");

    expect(screen.getByText("You have unsaved changes")).toBeTruthy();
  });

  it("calls setCacheTtl on save and shows a success toast", async () => {
    mockSetCacheTtl.mockResolvedValue({
      repository_key: "pypi-remote",
      cache_ttl_seconds: 3600,
    });
    const { toast } = await import("sonner");

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Cache TTL (seconds)")).toHaveProperty(
        "value",
        "86400"
      );
    });

    const input = screen.getByLabelText("Cache TTL (seconds)");
    await user.clear(input);
    await user.type(input, "3600");

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockSetCacheTtl).toHaveBeenCalledWith("pypi-remote", 3600);
    });
    expect(toast.success).toHaveBeenCalledWith("Cache TTL saved");
    // The general-fields update mutation must NOT fire when only the
    // TTL changed -- the two endpoints are independent and we don't want
    // to send an empty PATCH that the audit log would record as a no-op
    // edit.
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("shows the inline error and disables Save for out-of-range TTL", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Cache TTL (seconds)")).toHaveProperty(
        "value",
        "86400"
      );
    });

    const input = screen.getByLabelText("Cache TTL (seconds)");
    await user.clear(input);
    // Above the backend max of 2,592,000 (30 days).
    await user.type(input, "9999999");

    expect(
      screen.getByText(
        /Must be a whole number between 1 and 2,592,000/i
      )
    ).toBeTruthy();
    expect(input).toHaveProperty("ariaInvalid", "true");
    const save = screen.getByRole("button", { name: /save changes/i });
    expect(save).toHaveProperty("disabled", true);
  });

  it("zero is rejected as out-of-range (backend min is 1)", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Cache TTL (seconds)")).toHaveProperty(
        "value",
        "86400"
      );
    });

    const input = screen.getByLabelText("Cache TTL (seconds)");
    await user.clear(input);
    await user.type(input, "0");

    expect(
      screen.getByText(
        /Must be a whole number between 1 and 2,592,000/i
      )
    ).toBeTruthy();
  });

  it("Discard reverts the TTL override back to the fetched value", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Cache TTL (seconds)")).toHaveProperty(
        "value",
        "86400"
      );
    });

    const input = screen.getByLabelText("Cache TTL (seconds)");
    await user.clear(input);
    await user.type(input, "3600");
    expect(screen.getByText("You have unsaved changes")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /discard/i }));

    expect(screen.queryByText("You have unsaved changes")).toBeNull();
    expect(input).toHaveProperty("value", "86400");
  });

  it("shows an error toast when setCacheTtl fails (e.g. 503 from a misconfigured proxy)", async () => {
    mockSetCacheTtl.mockRejectedValue(
      new Error("proxy service not configured")
    );
    const { toast } = await import("sonner");

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Cache TTL (seconds)")).toHaveProperty(
        "value",
        "86400"
      );
    });

    const input = screen.getByLabelText("Cache TTL (seconds)");
    await user.clear(input);
    await user.type(input, "3600");
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to save cache TTL");
    });
  });
});

describe("RepoSettingsTab - Artifact Versioning Section (#571)", () => {
  const genericRepo: Repository = {
    ...baseRepo,
    id: "repo-generic",
    key: "configs",
    name: "Configs",
    format: "generic",
    versioning_enabled: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("renders the section with the switch off for a generic repo without versioning", () => {
    render(<RepoSettingsTab repository={genericRepo} />, {
      wrapper: createWrapper(),
    });

    expect(
      screen.getByRole("heading", { name: /artifact versioning/i })
    ).toBeTruthy();
    const toggle = screen.getByLabelText("Enable versioning");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("seeds the switch from repository.versioning_enabled", () => {
    render(
      <RepoSettingsTab
        repository={{ ...genericRepo, versioning_enabled: true }}
      />,
      { wrapper: createWrapper() }
    );

    expect(
      screen.getByLabelText("Enable versioning").getAttribute("aria-checked")
    ).toBe("true");
  });

  it("does not render the section for formats without first-class versioning", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });

    expect(
      screen.queryByRole("heading", { name: /artifact versioning/i })
    ).toBeNull();
    expect(screen.queryByLabelText("Enable versioning")).toBeNull();
  });

  it("renders the section for mlmodel repositories", () => {
    render(
      <RepoSettingsTab repository={{ ...genericRepo, format: "mlmodel" }} />,
      { wrapper: createWrapper() }
    );

    expect(
      screen.getByRole("heading", { name: /artifact versioning/i })
    ).toBeTruthy();
  });

  it("saves versioning_enabled through the repository update endpoint", async () => {
    mockUpdate.mockResolvedValue({ ...genericRepo, versioning_enabled: true });

    const user = userEvent.setup();
    render(<RepoSettingsTab repository={genericRepo} />, {
      wrapper: createWrapper(),
    });

    await user.click(screen.getByLabelText("Enable versioning"));
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("configs", {
        versioning_enabled: true,
      });
    });
  });

  it("can disable versioning on a repo where it is on", async () => {
    mockUpdate.mockResolvedValue({ ...genericRepo, versioning_enabled: false });

    const user = userEvent.setup();
    render(
      <RepoSettingsTab
        repository={{ ...genericRepo, versioning_enabled: true }}
      />,
      { wrapper: createWrapper() }
    );

    await user.click(screen.getByLabelText("Enable versioning"));
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("configs", {
        versioning_enabled: false,
      });
    });
  });

  it("discard resets a toggled versioning switch without saving", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={genericRepo} />, {
      wrapper: createWrapper(),
    });

    await user.click(screen.getByLabelText("Enable versioning"));
    expect(screen.getByText(/unsaved changes/i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /discard/i }));

    expect(screen.queryByText(/unsaved changes/i)).toBeNull();
    expect(
      screen.getByLabelText("Enable versioning").getAttribute("aria-checked")
    ).toBe("false");
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 1.6.0 format-specific config sections (#602)
// ---------------------------------------------------------------------------

const rpmRepo: Repository = {
  ...baseRepo,
  id: "repo-rpm",
  key: "rpm-proxy",
  name: "RPM Proxy",
  format: "rpm",
  repo_type: "remote",
  upstream_url: "https://mirror.example.com",
  has_trusted_gpg_key: false,
};

const debianRepo: Repository = {
  ...baseRepo,
  id: "repo-deb",
  key: "deb-proxy",
  name: "Deb Proxy",
  format: "debian",
  repo_type: "remote",
  upstream_url: "https://deb.example.com",
  apt_origin: "acme",
  apt_label: "Acme Mirror",
  debian: {
    distribution_paths: ["bookworm"],
    components: ["main"],
    architectures: ["amd64"],
  },
};

// The scope policy is stored on the Remote *member*, never on the virtual
// aggregate — the backend rejects a write against any other type (#745).
const npmRemoteRepo: Repository = {
  ...baseRepo,
  id: "repo-npm",
  key: "npm-proxy",
  name: "NPM Proxy",
  format: "npm",
  repo_type: "remote",
  npm_allowed_scopes: ["@acme"],
  npm_allow_unscoped: false,
};

describe("RepoSettingsTab - 1.6.0 format-specific config (#602)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
    mockGetCacheTtl.mockResolvedValue({
      repository_key: "x",
      cache_ttl_seconds: 86400,
    });
  });

  it("hides all format-specific sections for a plain maven repo", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.queryByText("RPM Curation Trust")).toBeNull();
    expect(screen.queryByText("Debian / APT Configuration")).toBeNull();
    expect(screen.queryByText("npm Scope Policy")).toBeNull();
  });

  it("shows the RPM section and saves a typed trusted key", async () => {
    mockUpdate.mockResolvedValue({ ...rpmRepo, has_trusted_gpg_key: true });
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={rpmRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("RPM Curation Trust")).toBeTruthy();
    await user.type(
      screen.getByLabelText(/trusted gpg public key/i),
      "NEWKEY"
    );
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith(
        "rpm-proxy",
        expect.objectContaining({ trusted_gpg_key: "NEWKEY" })
      );
    });
  });

  it("clears the trusted key via Remove and saves null", async () => {
    mockUpdate.mockResolvedValue({ ...rpmRepo, has_trusted_gpg_key: false });
    const user = userEvent.setup();
    render(
      <RepoSettingsTab
        repository={{ ...rpmRepo, has_trusted_gpg_key: true }}
      />,
      { wrapper: createWrapper() }
    );

    await user.click(screen.getByRole("button", { name: /^remove$/i }));
    expect(
      screen.getByText(/trusted key will be removed when you save/i)
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith(
        "rpm-proxy",
        expect.objectContaining({ trusted_gpg_key: null })
      );
    });
  });

  it("undoes a pending key removal", async () => {
    const user = userEvent.setup();
    render(
      <RepoSettingsTab
        repository={{ ...rpmRepo, has_trusted_gpg_key: true }}
      />,
      { wrapper: createWrapper() }
    );

    await user.click(screen.getByRole("button", { name: /^remove$/i }));
    await user.click(screen.getByRole("button", { name: /^undo$/i }));
    expect(
      screen.queryByText(/trusted key will be removed when you save/i)
    ).toBeNull();
    // No pending change -> no unsaved-changes bar.
    expect(screen.queryByText("You have unsaved changes")).toBeNull();
  });

  it("prefills and saves Debian config", async () => {
    mockUpdate.mockResolvedValue(debianRepo);
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={debianRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("Debian / APT Configuration")).toBeTruthy();
    expect(
      (screen.getByLabelText(/^origin$/i) as HTMLInputElement).value
    ).toBe("acme");
    expect(
      (screen.getByLabelText(/distributions/i) as HTMLInputElement).value
    ).toBe("bookworm");

    const compInput = screen.getByLabelText(/^components$/i);
    await user.clear(compInput);
    await user.type(compInput, "main, contrib");

    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith(
        "deb-proxy",
        expect.objectContaining({
          apt_origin: "acme",
          debian: expect.objectContaining({
            components: ["main", "contrib"],
            distribution_paths: ["bookworm"],
          }),
        })
      );
    });
  });

  it("prefills and saves npm scope policy", async () => {
    mockUpdate.mockResolvedValue(npmRemoteRepo);
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={npmRemoteRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("npm Scope Policy")).toBeTruthy();
    expect(
      (screen.getByLabelText(/allowed scopes/i) as HTMLTextAreaElement).value
    ).toBe("@acme");

    await user.click(screen.getByLabelText("Allow unscoped names"));
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith(
        "npm-proxy",
        expect.objectContaining({
          npm_allowed_scopes: ["@acme"],
          npm_allow_unscoped: true,
        })
      );
    });
  });

  it.each(["local", "virtual", "staging"] as const)(
    "does not show the npm section for an npm %s repo",
    (repoType) => {
      render(<RepoSettingsTab repository={{ ...npmRemoteRepo, repo_type: repoType }} />, {
        wrapper: createWrapper(),
      });
      expect(screen.queryByText("npm Scope Policy")).toBeNull();
    }
  );
});

/**
 * The Select mock renders a bare native <select>, so the proxy scan action
 * control is found by its options rather than by an accessible name.
 */
function proxyActionSelect(): HTMLSelectElement {
  const select = screen
    .getAllByTestId("mock-select")
    .find((el) =>
      Array.from((el as HTMLSelectElement).options).some(
        (o) => o.value === "fail_closed"
      )
    );
  if (!select) throw new Error("proxy scan action select not rendered");
  return select as HTMLSelectElement;
}

describe("RepoSettingsTab - Scanning & enforcement (#2954/#3003)", () => {
  // A backend with every proxy scan action (record_only is 1.11.0, #1194).
  afterEach(() => {
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.10.0" });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.12.0" });
    mockListPolicies.mockResolvedValue([]);
    mockUseAuth.mockReturnValue({ user: { is_admin: true } });
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: false,
      scan_on_upload: false,
      scan_on_proxy: false,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "fail_open",
    });
  });

  it("hides the section entirely for non-admin users and issues no GET", () => {
    mockUseAuth.mockReturnValue({ user: { is_admin: false } });
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.queryByText("Scanning & enforcement")).toBeNull();
    expect(mockGetScanConfig).not.toHaveBeenCalled();
  });

  it("renders the section for admins and loads the config via GET", async () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.getByText("Scanning & enforcement")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByLabelText("Enable scanning")).toBeTruthy();
    });
    expect(mockGetScanConfig).toHaveBeenCalledWith("maven-releases");
  });

  it("disables the dependent controls until scanning is enabled", async () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Enable scanning")).toBeTruthy();
    });
    // Master toggle is off in the default config, so the rest are disabled.
    expect(screen.getByLabelText("Scan on upload")).toHaveProperty(
      "disabled",
      true
    );
    expect(screen.getByLabelText("Scan on proxy download")).toHaveProperty(
      "disabled",
      true
    );
    expect(screen.getByLabelText("Block on policy violation")).toHaveProperty(
      "disabled",
      true
    );
  });

  describe("what the proxy scan gate blocks (#1255)", () => {
    const scanning = {
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "critical",
      proxy_scan_action: "fail_closed",
    };
    const severitySelect = () =>
      screen
        .getAllByTestId("mock-select")
        .find((el) =>
          Array.from((el as HTMLSelectElement).options).some(
            (o) => o.value === "critical"
          )
        ) as HTMLSelectElement;

    it("with the switch off, says any finding blocks and disables the threshold", async () => {
      mockGetScanConfig.mockResolvedValue({ ...scanning });
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(severitySelect().value).toBe("critical"));
      expect(severitySelect().disabled).toBe(true);
      expect(
        screen.getByText(
          /^Off: a proxied download with any Low, Medium, High or Critical finding is blocked; the severity threshold is not used\./
        )
      ).toBeTruthy();
      expect(
        screen.getByText(
          "Not used while “Block on policy violation” is off: any finding blocks. Turn it on to use the threshold."
        )
      ).toBeTruthy();
      expect(screen.getByText(/Uploaded artifacts are blocked by scan policies/)).toBeTruthy();
      // The old copy read as "off means record only".
      expect(screen.queryByText(/instead of only recording a finding/)).toBeNull();
      expect(screen.queryByText(/count as a policy violation/)).toBeNull();
    });

    it("turning the switch on enables the threshold and changes the help", async () => {
      mockGetScanConfig.mockResolvedValue({ ...scanning });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(severitySelect().disabled).toBe(true));
      await user.click(screen.getByLabelText("Block on policy violation"));
      expect(severitySelect().disabled).toBe(false);
      expect(
        screen.getByText(
          /^On: a proxied download is blocked only if a finding is at or above the severity threshold\./
        )
      ).toBeTruthy();
      expect(
        screen.getByText(
          "Findings at or above this severity block the download; lower ones are let through. A finding with no recorded severity always blocks."
        )
      ).toBeTruthy();
    });

    it("under Record only, disables the threshold even with the switch on", async () => {
      mockGetScanConfig.mockResolvedValue({
        ...scanning,
        block_on_policy_violation: true,
        proxy_scan_action: "record_only",
      });
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(proxyActionSelect().value).toBe("record_only"));
      expect(severitySelect().disabled).toBe(true);
      expect(
        screen.getByText(/^Not used: the proxy scan action is Record only, so no proxied download is blocked\./)
      ).toBeTruthy();
      expect(
        screen.getByText("Not used: the proxy scan action is Record only, which never blocks.")
      ).toBeTruthy();
      // The switch itself stays editable, so it can be set before enforcing.
      expect(screen.getByLabelText("Block on policy violation")).toHaveProperty("disabled", false);
    });

    it("follows the edited action: picking Record only disables an applied threshold", async () => {
      mockGetScanConfig.mockResolvedValue({ ...scanning, block_on_policy_violation: true });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(severitySelect().disabled).toBe(false));
      await user.selectOptions(proxyActionSelect(), "record_only");
      expect(severitySelect().disabled).toBe(true);
      await user.selectOptions(proxyActionSelect(), "fail_open");
      expect(severitySelect().disabled).toBe(false);
    });

    it("adds the stricter-of-two note on a virtual repository only", async () => {
      mockGetScanConfig.mockResolvedValue({ ...scanning });
      const { unmount } = render(<RepoSettingsTab repository={baseRepo} />, {
        wrapper: createWrapper(),
      });
      await waitFor(() => expect(severitySelect()).toBeTruthy());
      expect(screen.queryByText(/stricter of its own settings/)).toBeNull();
      unmount();
      render(<RepoSettingsTab repository={{ ...baseRepo, repo_type: "virtual" }} />, {
        wrapper: createWrapper(),
      });
      await waitFor(() => expect(screen.getByText(/stricter of its own settings/)).toBeTruthy());
    });
  });

  it("reflects a fail_closed config and enabled toggles from the backend", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: true,
      scan_on_proxy: true,
      block_on_policy_violation: true,
      severity_threshold: "critical",
      proxy_scan_action: "fail_closed",
    });
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(
        screen.getByLabelText("Enable scanning").getAttribute("aria-checked")
      ).toBe("true");
    });
    expect(proxyActionSelect().value).toBe("fail_closed");
    // Security-first caption is shown when fail-closed is active.
    expect(screen.getByText(/Security first/)).toBeTruthy();
  });

  it("shows the availability-first caption when fail-open is active", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "fail_open",
    });
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Enable scanning")).toBeTruthy();
    });
    expect(screen.getByText(/Availability first/)).toBeTruthy();
  });

  it("keeps Save disabled until an edit is made", async () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Enable scanning")).toBeTruthy();
    });
    const saveBtn = screen.getByRole("button", {
      name: /save scanning settings/i,
    });
    expect(saveBtn).toHaveProperty("disabled", true);
  });

  it("PUTs only the changed fields, with proxy_scan_action=fail_closed on save", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "fail_open",
    });
    mockUpdateScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: true,
      severity_threshold: "high",
      proxy_scan_action: "fail_closed",
    });
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(proxyActionSelect().value).toBe("fail_open");
    });

    // Flip to fail-closed and turn on active blocking.
    await user.selectOptions(proxyActionSelect(), "fail_closed");
    await user.click(screen.getByLabelText("Block on policy violation"));

    const saveBtn = screen.getByRole("button", {
      name: /save scanning settings/i,
    });
    expect(saveBtn).toHaveProperty("disabled", false);
    await user.click(saveBtn);

    await waitFor(() => {
      expect(mockUpdateScanConfig).toHaveBeenCalledWith("maven-releases", {
        block_on_policy_violation: true,
        proxy_scan_action: "fail_closed",
      });
    });
    expect(toast.success).toHaveBeenCalledWith(
      "Scanning & enforcement settings saved"
    );
  });

  it("offers all three proxy scan actions (#1069)", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "fail_open",
    });
    render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
    await waitFor(() => expect(proxyActionSelect().value).toBe("fail_open"));
    expect(Array.from(proxyActionSelect().options).map((o) => o.value)).toEqual([
      "fail_open",
      "fail_closed",
      "record_only",
    ]);
  });

  it("shows a stored record_only action as record only, with its own caption (#1069)", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "record_only",
    });
    render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
    await waitFor(() => expect(proxyActionSelect().value).toBe("record_only"));
    expect(screen.getByText(/nothing is blocked/i)).toBeTruthy();
    expect(screen.queryByText(/Availability first/)).toBeNull();
  });

  it("does not rewrite a record_only action when an unrelated field is saved (#1069)", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "record_only",
    });
    mockUpdateScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: true,
      severity_threshold: "high",
      proxy_scan_action: "record_only",
    });
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
    await waitFor(() => expect(proxyActionSelect().value).toBe("record_only"));

    await user.click(screen.getByLabelText("Block on policy violation"));
    await user.click(screen.getByRole("button", { name: /save scanning settings/i }));

    await waitFor(() => expect(mockUpdateScanConfig).toHaveBeenCalledTimes(1));
    const patch = mockUpdateScanConfig.mock.calls[0][1];
    expect(patch).toEqual({ block_on_policy_violation: true });
    expect(patch).not.toHaveProperty("proxy_scan_action");
  });

  it("keeps a mode it does not know, shows it as unknown and does not send it (#1069)", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "quarantine",
    });
    mockUpdateScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: true,
      severity_threshold: "high",
      proxy_scan_action: "quarantine",
    });
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
    await waitFor(() => expect(proxyActionSelect().value).toBe("quarantine"));

    const unknown = Array.from(proxyActionSelect().options).find((o) => o.value === "quarantine");
    expect(unknown?.textContent).toBe("Unknown (quarantine)");
    expect(screen.getByText(/does not recognise the stored mode/)).toBeTruthy();

    await user.click(screen.getByLabelText("Block on policy violation"));
    await user.click(screen.getByRole("button", { name: /save scanning settings/i }));
    await waitFor(() => expect(mockUpdateScanConfig).toHaveBeenCalledTimes(1));
    expect(mockUpdateScanConfig.mock.calls[0][1]).toEqual({ block_on_policy_violation: true });
  });

  it("shows a stored severity threshold it does not offer and keeps it on save (#1069)", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "info",
      proxy_scan_action: "fail_closed",
    });
    mockUpdateScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: true,
      severity_threshold: "info",
      proxy_scan_action: "fail_closed",
    });
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
    const severitySelect = () =>
      screen
        .getAllByTestId("mock-select")
        .find((el) =>
          Array.from((el as HTMLSelectElement).options).some(
            (o) => o.value === "critical"
          )
        ) as HTMLSelectElement;
    await waitFor(() => expect(severitySelect().value).toBe("info"));
    expect(
      Array.from(severitySelect().options).find((o) => o.value === "info")
        ?.textContent
    ).toBe("Info");

    await user.click(screen.getByLabelText("Block on policy violation"));
    await user.click(screen.getByRole("button", { name: /save scanning settings/i }));
    await waitFor(() => expect(mockUpdateScanConfig).toHaveBeenCalledTimes(1));
    expect(mockUpdateScanConfig.mock.calls[0][1]).toEqual({
      block_on_policy_violation: true,
    });
  });

  describe("instance lock on the proxy scan policy (#1185)", () => {
    const base = {
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "fail_closed",
    };
    const severitySelect = () =>
      screen
        .getAllByTestId("mock-select")
        .find((el) =>
          Array.from((el as HTMLSelectElement).options).some(
            (o) => o.value === "critical"
          )
        ) as HTMLSelectElement;

    it("sends a handed-back lock back unchanged when another field is saved", async () => {
      // The threshold is editable only with the switch on (#1255).
      mockGetScanConfig.mockResolvedValue({
        ...base,
        block_on_policy_violation: true,
        instance_locked: false,
      });
      mockUpdateScanConfig.mockResolvedValue({
        ...base,
        severity_threshold: "critical",
        instance_locked: false,
      });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() =>
        expect(
          screen.getByLabelText("Lock the proxy scan policy").getAttribute("aria-checked")
        ).toBe("false")
      );
      expect(screen.getByText(/Not locked:/)).toBeTruthy();

      await user.selectOptions(severitySelect(), "critical");
      await user.click(screen.getByRole("button", { name: /save scanning settings/i }));

      await waitFor(() =>
        expect(mockUpdateScanConfig).toHaveBeenCalledWith("maven-releases", {
          severity_threshold: "critical",
          instance_locked: false,
        })
      );
    });

    it("sends the new lock value when only the lock is changed", async () => {
      mockGetScanConfig.mockResolvedValue({ ...base, instance_locked: false });
      mockUpdateScanConfig.mockResolvedValue({ ...base, instance_locked: true });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      const saveBtn = () =>
        screen.getByRole("button", { name: /save scanning settings/i });
      await waitFor(() =>
        expect(screen.getByLabelText("Lock the proxy scan policy")).toBeTruthy()
      );
      expect(saveBtn()).toHaveProperty("disabled", true);

      await user.click(screen.getByLabelText("Lock the proxy scan policy"));
      expect(saveBtn()).toHaveProperty("disabled", false);
      await user.click(saveBtn());

      await waitFor(() =>
        expect(mockUpdateScanConfig).toHaveBeenCalledWith("maven-releases", {
          instance_locked: true,
        })
      );
    });

    it("shows a locked policy as locked and keeps it locked on save", async () => {
      mockGetScanConfig.mockResolvedValue({ ...base, instance_locked: true });
      mockUpdateScanConfig.mockResolvedValue({
        ...base,
        block_on_policy_violation: true,
        instance_locked: true,
      });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() =>
        expect(
          screen.getByLabelText("Lock the proxy scan policy").getAttribute("aria-checked")
        ).toBe("true")
      );
      await user.click(screen.getByLabelText("Block on policy violation"));
      await user.click(screen.getByRole("button", { name: /save scanning settings/i }));
      await waitFor(() =>
        expect(mockUpdateScanConfig).toHaveBeenCalledWith("maven-releases", {
          block_on_policy_violation: true,
          instance_locked: true,
        })
      );
    });

    it("neither shows nor sends the lock when the backend does not report it", async () => {
      mockGetScanConfig.mockResolvedValue({ ...base });
      mockUpdateScanConfig.mockResolvedValue({ ...base, block_on_policy_violation: true });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() =>
        expect(screen.getByLabelText("Block on policy violation")).toBeTruthy()
      );
      expect(screen.queryByLabelText("Lock the proxy scan policy")).toBeNull();

      await user.click(screen.getByLabelText("Block on policy violation"));
      await user.click(screen.getByRole("button", { name: /save scanning settings/i }));
      await waitFor(() => expect(mockUpdateScanConfig).toHaveBeenCalledTimes(1));
      expect(mockUpdateScanConfig.mock.calls[0][1]).toEqual({
        block_on_policy_violation: true,
      });
    });
  });

  it("sends only proxy_scan_action when only the action is changed", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: true,
      scan_on_proxy: true,
      block_on_policy_violation: true,
      severity_threshold: "critical",
      proxy_scan_action: "fail_open",
    });
    mockUpdateScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: true,
      scan_on_proxy: true,
      block_on_policy_violation: true,
      severity_threshold: "critical",
      proxy_scan_action: "record_only",
    });
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
    await waitFor(() => expect(proxyActionSelect().value).toBe("fail_open"));

    await user.selectOptions(proxyActionSelect(), "record_only");
    await user.click(screen.getByRole("button", { name: /save scanning settings/i }));

    await waitFor(() =>
      expect(mockUpdateScanConfig).toHaveBeenCalledWith("maven-releases", {
        proxy_scan_action: "record_only",
      })
    );
  });

  describe("stored values, toggles and the first save (#1194)", () => {
    const base = {
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "fail_open",
    };
    const severitySelect = () =>
      screen
        .getAllByTestId("mock-select")
        .find((el) =>
          Array.from((el as HTMLSelectElement).options).some(
            (o) => o.value === "critical"
          )
        ) as HTMLSelectElement;
    const saveBtn = () =>
      screen.getByRole("button", { name: /save scanning settings/i });

    it("can pick a stored unknown action again after choosing another, and that is no change", async () => {
      mockGetScanConfig.mockResolvedValue({ ...base, proxy_scan_action: "quarantine" });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(proxyActionSelect().value).toBe("quarantine"));

      await user.selectOptions(proxyActionSelect(), "fail_closed");
      expect(saveBtn()).toHaveProperty("disabled", false);
      // The stored mode is still listed, and choosing it again undoes the edit.
      await user.selectOptions(proxyActionSelect(), "quarantine");
      expect(proxyActionSelect().value).toBe("quarantine");
      expect(saveBtn()).toHaveProperty("disabled", true);
    });

    it("can pick a stored info threshold again after choosing another, and that is no change", async () => {
      mockGetScanConfig.mockResolvedValue({
        ...base,
        block_on_policy_violation: true,
        severity_threshold: "info",
      });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(severitySelect().value).toBe("info"));

      await user.selectOptions(severitySelect(), "critical");
      expect(saveBtn()).toHaveProperty("disabled", false);
      await user.selectOptions(severitySelect(), "info");
      expect(severitySelect().value).toBe("info");
      expect(saveBtn()).toHaveProperty("disabled", true);
    });

    it("does not offer record_only on a backend older than 1.11.0", async () => {
      mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.10.2" });
      mockGetScanConfig.mockResolvedValue({ ...base });
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
      await waitFor(() =>
        expect(Array.from(proxyActionSelect().options).map((o) => o.value)).toEqual([
          "fail_open",
          "fail_closed",
        ])
      );
    });

    it("still lists a stored record_only on a backend that reports an older version", async () => {
      mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.10.2" });
      mockGetScanConfig.mockResolvedValue({ ...base, proxy_scan_action: "record_only" });
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(proxyActionSelect().value).toBe("record_only"));
    });

    it("does not offer record_only when no version is known and the backend does not report proxy_scan_action", async () => {
      mockGetHealth.mockResolvedValue({ status: "healthy" });
      // What `scanConfigApi.get` returns for a row without the field.
      mockGetScanConfig.mockResolvedValue({ ...base, proxy_scan_action_reported: false });
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(proxyActionSelect().value).toBe("fail_open"));
      expect(Array.from(proxyActionSelect().options).map((o) => o.value)).toEqual([
        "fail_open",
        "fail_closed",
      ]);
    });

    it("offers record_only on a backend whose version does not parse, such as a dev build (#1229)", async () => {
      mockGetHealth.mockResolvedValue({ status: "healthy", version: "dev" });
      mockGetScanConfig.mockResolvedValue({ ...base });
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
      await waitFor(() =>
        expect(Array.from(proxyActionSelect().options).map((o) => o.value)).toContain("record_only")
      );
    });

    it("does not offer record_only before the backend version has loaded (#1229)", async () => {
      mockGetHealth.mockReturnValue(new Promise(() => {}));
      mockGetScanConfig.mockResolvedValue({ ...base });
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(proxyActionSelect().value).toBe("fail_open"));
      expect(Array.from(proxyActionSelect().options).map((o) => o.value)).not.toContain("record_only");
    });

    it("sends nothing for a field toggled and toggled back", async () => {
      // Switch on, so the threshold stays editable after the round trip (#1255).
      mockGetScanConfig.mockResolvedValue({ ...base, block_on_policy_violation: true });
      mockUpdateScanConfig.mockResolvedValue({ ...base, severity_threshold: "critical" });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(screen.getByLabelText("Block on policy violation")).toBeTruthy());

      await user.click(screen.getByLabelText("Block on policy violation"));
      await user.click(screen.getByLabelText("Block on policy violation"));
      // Back where it started: nothing to save.
      expect(saveBtn()).toHaveProperty("disabled", true);

      await user.selectOptions(severitySelect(), "critical");
      await user.click(saveBtn());
      await waitFor(() => expect(mockUpdateScanConfig).toHaveBeenCalledTimes(1));
      expect(mockUpdateScanConfig.mock.calls[0][1]).toEqual({
        severity_threshold: "critical",
      });
    });

    it("sends only the changed field on the first save of a repository with no config row", async () => {
      // `scanConfigApi.get` answers `config: null` with the documented
      // defaults and no lock.
      mockGetScanConfig.mockResolvedValue({
        scan_enabled: false,
        scan_on_upload: false,
        scan_on_proxy: false,
        block_on_policy_violation: false,
        severity_threshold: "high",
        proxy_scan_action: "fail_open",
      });
      mockUpdateScanConfig.mockResolvedValue({
        scan_enabled: true,
        scan_on_upload: false,
        scan_on_proxy: false,
        block_on_policy_violation: false,
        severity_threshold: "high",
        proxy_scan_action: "fail_open",
        instance_locked: true,
      });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(screen.getByLabelText("Enable scanning")).toBeTruthy());

      await user.click(screen.getByLabelText("Enable scanning"));
      await user.click(saveBtn());
      await waitFor(() => expect(mockUpdateScanConfig).toHaveBeenCalledTimes(1));
      expect(mockUpdateScanConfig.mock.calls[0][1]).toEqual({ scan_enabled: true });
      // The saved row re-baselines the form: its lock is now shown.
      await waitFor(() =>
        expect(screen.getByLabelText("Lock the proxy scan policy")).toBeTruthy()
      );
      expect(saveBtn()).toHaveProperty("disabled", true);
    });
  });

  describe("lock follow-ups (#1213)", () => {
    const base = {
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: true,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "fail_closed",
      instance_locked: false,
    };
    function clientWrapper() {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      });
      function Wrapper({ children }: { children: React.ReactNode }) {
        return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
      }
      return { client, Wrapper };
    }
    const saveBtn = () =>
      screen.getByRole("button", { name: /save scanning settings/i });

    it("disables Save while the scan config is being refetched", async () => {
      mockGetScanConfig.mockResolvedValue({ ...base });
      const { client, Wrapper } = clientWrapper();
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: Wrapper });
      await waitFor(() =>
        expect(screen.getByLabelText("Block on policy violation")).toBeTruthy()
      );
      await user.click(screen.getByLabelText("Block on policy violation"));
      expect(saveBtn()).toHaveProperty("disabled", false);

      // The Security tab's save invalidates this query; until the refetch
      // lands, the cached lock may be stale.
      let finish: (v: unknown) => void = () => {};
      mockGetScanConfig.mockReturnValueOnce(new Promise((r) => (finish = r)));
      void client.invalidateQueries({ queryKey: ["scan-config"] });
      await waitFor(() => expect(saveBtn()).toHaveProperty("disabled", true));

      finish({ ...base, instance_locked: true });
      await waitFor(() => expect(saveBtn()).toHaveProperty("disabled", false));
    });

    it("refreshes the Security tab's cached copy after a save", async () => {
      mockGetScanConfig.mockResolvedValue({ ...base });
      mockUpdateScanConfig.mockResolvedValue({ ...base, block_on_policy_violation: true });
      const { client, Wrapper } = clientWrapper();
      const invalidate = vi.spyOn(client, "invalidateQueries");
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={baseRepo} />, { wrapper: Wrapper });
      await waitFor(() =>
        expect(screen.getByLabelText("Block on policy violation")).toBeTruthy()
      );
      await user.click(screen.getByLabelText("Block on policy violation"));
      await user.click(saveBtn());
      await waitFor(() =>
        expect(invalidate).toHaveBeenCalledWith({
          queryKey: ["repository-security", "maven-releases"],
        })
      );
    });

    describe("first save on a repository with no config row", () => {
      const unconfigured = {
        scan_enabled: false,
        scan_on_upload: false,
        scan_on_proxy: false,
        block_on_policy_violation: false,
        severity_threshold: "high",
        proxy_scan_action: "fail_open",
        unconfigured: true,
      };
      const note = /Saving them for the first time locks the proxy scan policy/;
      afterEach(() => {
        mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.10.0" });
      });

      it("says the first save locks the policy on a backend with the lock", async () => {
        mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.12.0" });
        mockGetScanConfig.mockResolvedValue(unconfigured);
        render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
        await waitFor(() => expect(screen.getByText(note)).toBeTruthy());
      });

      it("says the first save locks the policy on a dev build (#1231)", async () => {
        mockGetHealth.mockResolvedValue({ status: "healthy", version: "dev" });
        mockGetScanConfig.mockResolvedValue(unconfigured);
        render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
        await waitFor(() => expect(screen.getByText(note)).toBeTruthy());
      });

      it("says nothing on a backend without the lock", async () => {
        mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.11.3" });
        mockGetScanConfig.mockResolvedValue(unconfigured);
        render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
        await waitFor(() => expect(screen.getByLabelText("Enable scanning")).toBeTruthy());
        await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
        expect(screen.queryByText(note)).toBeNull();
      });

      it("says nothing once the repository has a config row", async () => {
        mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.12.0" });
        mockGetScanConfig.mockResolvedValue({ ...base });
        render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
        await waitFor(() =>
          expect(screen.getByLabelText("Lock the proxy scan policy")).toBeTruthy()
        );
        expect(screen.queryByText(note)).toBeNull();
      });
    });
  });

  it("toasts an error when the save fails", async () => {
    mockGetScanConfig.mockResolvedValue({
      scan_enabled: true,
      scan_on_upload: false,
      scan_on_proxy: false,
      block_on_policy_violation: false,
      severity_threshold: "high",
      proxy_scan_action: "fail_open",
    });
    mockUpdateScanConfig.mockRejectedValue(new Error("403 Forbidden"));
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(
        screen.getByLabelText("Enable scanning").getAttribute("aria-checked")
      ).toBe("true");
    });
    // Toggle block-on-violation to make the form dirty.
    await user.click(screen.getByLabelText("Block on policy violation"));
    await user.click(
      screen.getByRole("button", { name: /save scanning settings/i })
    );
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to save scanning settings");
    });
  });
});

describe("RepoSettingsTab - WASM plugin layout display (#592)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
  });

  it("shows the plugin layout name and annotation for a plugin-backed repo", () => {
    mockUseFormatHandlers.mockReturnValue({
      data: [{ format_key: "unity", display_name: "Unity" }],
    });
    const pluginRepo: Repository = {
      ...baseRepo,
      format: "generic",
      format_key: "unity",
    };

    render(<RepoSettingsTab repository={pluginRepo} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("UNITY")).toBeTruthy();
    expect(
      screen.getByText(/custom layout provided by a wasm plugin/i)
    ).toBeTruthy();
  });

  it("still shows GENERIC without annotation for a plain generic repo", () => {
    const plainGeneric: Repository = {
      ...baseRepo,
      format: "generic",
      format_key: null,
    };

    render(<RepoSettingsTab repository={plainGeneric} />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText("GENERIC")).toBeTruthy();
    expect(
      screen.queryByText(/custom layout provided by a wasm plugin/i)
    ).toBeNull();
  });
});

describe("RepoSettingsTab - Age Gate (#701)", () => {
  const remoteRepo: Repository = {
    ...baseRepo,
    key: "npm-remote",
    repo_type: "remote" as const,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
    mockUseAuth.mockReturnValue({ user: { is_admin: true } });
    // Remote repos also run the cache-TTL query; give it a quiet default.
    mockGetCacheTtl.mockResolvedValue({ cache_ttl_seconds: 86400 });
    mockGetAgeGateConfig.mockResolvedValue({
      repositoryKey: "npm-remote",
      enabled: true,
      minAgeDays: 7,
    });
  });

  it("hides the section for non-admin users and does not run the GET", () => {
    mockUseAuth.mockReturnValue({ user: { is_admin: false } });
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.queryByRole("heading", { name: "Age Gate" })).toBeNull();
    expect(mockGetAgeGateConfig).not.toHaveBeenCalled();
  });

  it("hides the section for local repositories even for admins", () => {
    render(<RepoSettingsTab repository={baseRepo} />, {
      wrapper: createWrapper(),
    });
    expect(screen.queryByRole("heading", { name: "Age Gate" })).toBeNull();
    expect(mockGetAgeGateConfig).not.toHaveBeenCalled();
  });

  it("renders the section for remote repos and loads the config via GET", async () => {
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Enable age gate")).toBeTruthy();
    });
    expect(mockGetAgeGateConfig).toHaveBeenCalledWith("npm-remote");
    // The loaded config seeds the controls: gate on, 7-day minimum.
    expect(
      screen.getByLabelText("Enable age gate").getAttribute("aria-checked")
    ).toBe("true");
    expect(screen.getByLabelText("Minimum age (days)")).toHaveProperty(
      "value",
      "7"
    );
  });

  it("keeps Save disabled until an edit is made", async () => {
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Enable age gate")).toBeTruthy();
    });
    const saveBtn = screen.getByRole("button", {
      name: /save age gate settings/i,
    });
    expect(saveBtn).toHaveProperty("disabled", true);
  });

  it("rejects out-of-range and non-integer day values inline", async () => {
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Minimum age (days)")).toBeTruthy();
    });
    const daysInput = screen.getByLabelText("Minimum age (days)");

    await user.clear(daysInput);
    await user.type(daysInput, "5000");
    expect(
      screen.getByText(/Must be a whole number between 0 and 3,650/)
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /save age gate settings/i })
    ).toHaveProperty("disabled", true);

    await user.clear(daysInput);
    await user.type(daysInput, "2.5");
    expect(
      screen.getByText(/Must be a whole number between 0 and 3,650/)
    ).toBeTruthy();

    // Back in range: error clears and Save becomes available.
    await user.clear(daysInput);
    await user.type(daysInput, "30");
    expect(
      screen.queryByText(/Must be a whole number between 0 and 3,650/)
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /save age gate settings/i })
    ).toHaveProperty("disabled", false);
  });

  it("saves the edited config and toasts success", async () => {
    mockUpdateAgeGateConfig.mockResolvedValue({
      repositoryKey: "npm-remote",
      enabled: true,
      minAgeDays: 30,
    });
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Minimum age (days)")).toBeTruthy();
    });
    const daysInput = screen.getByLabelText("Minimum age (days)");
    await user.clear(daysInput);
    await user.type(daysInput, "30");

    await user.click(
      screen.getByRole("button", { name: /save age gate settings/i })
    );

    await waitFor(() => {
      expect(mockUpdateAgeGateConfig).toHaveBeenCalledWith("npm-remote", {
        enabled: true,
        minAgeDays: 30,
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Age gate enabled");
  });

  describe("instance-admin lock (#1038)", () => {
    const lockedConfig = (instanceLocked: boolean) => ({
      repositoryKey: "npm-remote",
      enabled: true,
      minAgeDays: 7,
      instanceLocked,
    });

    async function renderLoaded() {
      render(<RepoSettingsTab repository={remoteRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(screen.getByLabelText("Lock this policy")).toBeTruthy());
    }

    async function setDays(user: ReturnType<typeof userEvent.setup>, value: string) {
      const input = screen.getByLabelText("Minimum age (days)");
      await user.clear(input);
      await user.type(input, value);
    }

    it("shows a locked policy as locked, with what that means", async () => {
      mockGetAgeGateConfig.mockResolvedValue(lockedConfig(true));
      await renderLoaded();
      expect(screen.getByLabelText("Lock this policy").getAttribute("aria-checked")).toBe("true");
      expect(screen.getByText(/only tighten the policy/i)).toBeTruthy();
    });

    it("shows a handed-back policy as not locked", async () => {
      mockGetAgeGateConfig.mockResolvedValue(lockedConfig(false));
      await renderLoaded();
      expect(screen.getByLabelText("Lock this policy").getAttribute("aria-checked")).toBe("false");
      expect(screen.getByText(/Not locked/)).toBeTruthy();
    });

    it("sends the handed-back state with an unrelated save, so it is not re-locked", async () => {
      mockGetAgeGateConfig.mockResolvedValue(lockedConfig(false));
      mockUpdateAgeGateConfig.mockResolvedValue(lockedConfig(false));
      const user = userEvent.setup();
      await renderLoaded();

      await setDays(user, "30");
      await user.click(screen.getByRole("button", { name: /save age gate settings/i }));

      await waitFor(() =>
        expect(mockUpdateAgeGateConfig).toHaveBeenCalledWith("npm-remote", {
          enabled: true,
          minAgeDays: 30,
          instanceLocked: false,
        }),
      );
    });

    it("keeps a locked policy locked on an unrelated save", async () => {
      mockGetAgeGateConfig.mockResolvedValue(lockedConfig(true));
      mockUpdateAgeGateConfig.mockResolvedValue(lockedConfig(true));
      const user = userEvent.setup();
      await renderLoaded();

      await setDays(user, "30");
      await user.click(screen.getByRole("button", { name: /save age gate settings/i }));

      await waitFor(() =>
        expect(mockUpdateAgeGateConfig).toHaveBeenCalledWith("npm-remote", {
          enabled: true,
          minAgeDays: 30,
          instanceLocked: true,
        }),
      );
    });

    it("hands a policy back when the lock is switched off", async () => {
      mockGetAgeGateConfig.mockResolvedValue(lockedConfig(true));
      mockUpdateAgeGateConfig.mockResolvedValue(lockedConfig(false));
      const user = userEvent.setup();
      await renderLoaded();

      const save = screen.getByRole("button", { name: /save age gate settings/i });
      expect(save).toHaveProperty("disabled", true);
      await user.click(screen.getByLabelText("Lock this policy"));
      expect(save).toHaveProperty("disabled", false);
      await user.click(save);

      await waitFor(() =>
        expect(mockUpdateAgeGateConfig).toHaveBeenCalledWith("npm-remote", {
          enabled: true,
          minAgeDays: 7,
          instanceLocked: false,
        }),
      );
    });

    it("shows no lock control and sends no lock when the backend does not report one", async () => {
      mockGetAgeGateConfig.mockResolvedValue({
        repositoryKey: "npm-remote",
        enabled: true,
        minAgeDays: 7,
      });
      mockUpdateAgeGateConfig.mockResolvedValue({
        repositoryKey: "npm-remote",
        enabled: true,
        minAgeDays: 30,
      });
      const user = userEvent.setup();
      render(<RepoSettingsTab repository={remoteRepo} />, { wrapper: createWrapper() });
      await waitFor(() => expect(screen.getByLabelText("Minimum age (days)")).toBeTruthy());
      expect(screen.queryByLabelText("Lock this policy")).toBeNull();

      await setDays(user, "30");
      await user.click(screen.getByRole("button", { name: /save age gate settings/i }));

      await waitFor(() => expect(mockUpdateAgeGateConfig).toHaveBeenCalledTimes(1));
      expect(mockUpdateAgeGateConfig.mock.calls[0][1]).not.toHaveProperty("instanceLocked");
    });
  });

  it("saves a disabled gate while keeping the loaded minimum age", async () => {
    mockUpdateAgeGateConfig.mockResolvedValue({
      repositoryKey: "npm-remote",
      enabled: false,
      minAgeDays: 7,
    });
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Enable age gate")).toBeTruthy();
    });
    await user.click(screen.getByLabelText("Enable age gate"));
    await user.click(
      screen.getByRole("button", { name: /save age gate settings/i })
    );

    await waitFor(() => {
      expect(mockUpdateAgeGateConfig).toHaveBeenCalledWith("npm-remote", {
        enabled: false,
        minAgeDays: 7,
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Age gate settings saved");
  });

  it("toasts an error when the save fails", async () => {
    mockUpdateAgeGateConfig.mockRejectedValue(new Error("403 Forbidden"));
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    render(<RepoSettingsTab repository={remoteRepo} />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Enable age gate")).toBeTruthy();
    });
    await user.click(screen.getByLabelText("Enable age gate"));
    await user.click(
      screen.getByRole("button", { name: /save age gate settings/i })
    );
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to save age gate settings"
      );
    });
  });
});

// ---------------------------------------------------------------------------
// Scan-on-proxy format coverage (backend artifact-keeper#1274).
//
// Backend 1.10.0 enforces the inline scan-and-block gate in four handlers
// only. This section must not offer an enableable toggle on a proxying
// repository of any other format -- the same gate the Security tab applies
// (see `__tests__/repo-detail-scan-on-proxy.test.tsx`).
// ---------------------------------------------------------------------------

const UNENFORCED_NOTE =
  /the backend accepts the setting but serves proxied content unscanned/i;
const VERDICTS_HELP = /proxy scan verdicts/i;

describe("RepoSettingsTab - Scan on proxy format coverage (#1274)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPolicies.mockResolvedValue([]);
    mockUseAuth.mockReturnValue({ user: { is_admin: true } });
    mockGetScanConfig.mockResolvedValue({
      ...defaultScanConfig,
      // Scanning itself is on, so the only thing that can disable the proxy
      // toggle is the format gate under test.
      scan_enabled: true,
    });
  });

  /** Render the tab for a repository of `format`/`repoType` and settle. */
  async function renderScanSection(format: string, repoType = "remote") {
    render(
      <RepoSettingsTab
        repository={
          {
            ...baseRepo,
            format,
            repo_type: repoType,
            upstream_url: "https://upstream.example.com",
          } as Repository
        }
      />,
      { wrapper: createWrapper() }
    );
    await waitFor(() => {
      expect(screen.getByLabelText("Scan on proxy download")).toBeTruthy();
    });
    return screen.getByLabelText("Scan on proxy download");
  }

  it.each(["npm", "pypi", "docker", "vscode"])(
    "stays enableable on a %s remote, with the verdicts pointer",
    async (format) => {
      expect(await renderScanSection(format)).toHaveProperty("disabled", false);
      expect(screen.getByText(VERDICTS_HELP)).toBeTruthy();
      expect(screen.queryByText(UNENFORCED_NOTE)).toBeNull();
    }
  );

  it.each(["maven", "cargo", "helm"])(
    "is disabled with a note on a %s remote",
    async (format) => {
      // The regression: an operator could switch this on and believe proxied
      // Maven/Cargo/Helm artifacts were being scanned.
      expect(await renderScanSection(format)).toHaveProperty("disabled", true);
      expect(screen.getByText(UNENFORCED_NOTE)).toBeTruthy();
      expect(screen.queryByText(VERDICTS_HELP)).toBeNull();
    }
  );

  it("names the repository's own format in the note", async () => {
    await renderScanSection("maven");

    expect(
      screen.getByText(/For MAVEN the backend accepts the setting/i)
    ).toBeTruthy();
  });

  it("applies the gate to virtual repositories too", async () => {
    expect(await renderScanSection("maven", "virtual")).toHaveProperty(
      "disabled",
      true
    );
    cleanup();
    expect(await renderScanSection("docker", "virtual")).toHaveProperty(
      "disabled",
      false
    );
  });

  it("leaves a hosted repository's control untouched", async () => {
    // Local/staging repos proxy nothing, so neither the note nor the verdicts
    // pointer applies and the pre-existing control is unchanged.
    expect(await renderScanSection("maven", "local")).toHaveProperty(
      "disabled",
      false
    );
    expect(screen.queryByText(UNENFORCED_NOTE)).toBeNull();
    expect(screen.queryByText(VERDICTS_HELP)).toBeNull();
  });

  it("still lets an operator turn a stored-true setting off", async () => {
    // Repos configured before this fix carry `scan_on_proxy: true`. Disabling
    // the control outright would strand them on a setting that does nothing.
    mockGetScanConfig.mockResolvedValue({
      ...defaultScanConfig,
      scan_enabled: true,
      scan_on_proxy: true,
    });
    const user = userEvent.setup();
    const toggle = await renderScanSection("maven");

    expect(toggle).toHaveProperty("disabled", false);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(UNENFORCED_NOTE)).toBeTruthy();

    await user.click(toggle);

    const after = screen.getByLabelText("Scan on proxy download");
    expect(after.getAttribute("aria-checked")).toBe("false");
    // And it does not come back: the illusion cannot be re-enabled.
    expect(after).toHaveProperty("disabled", true);
  });

  it.each(["maven", "gradle"])(
    "is enableable on a %s remote when the backend reports maven as enforced (#1259)",
    async (format) => {
      mockUseFormatHandlers.mockReturnValue({
        data: [{ format_key: "maven", display_name: "Maven", scan_on_proxy: "enforced" }],
        isPending: false,
      });
      try {
        expect(await renderScanSection(format)).toHaveProperty("disabled", false);
        expect(screen.getByText(VERDICTS_HELP)).toBeTruthy();
        expect(screen.queryByText(UNENFORCED_NOTE)).toBeNull();
      } finally {
        mockUseFormatHandlers.mockReset();
        mockUseFormatHandlers.mockReturnValue({ data: undefined });
      }
    }
  );

  it("holds the note back while the format list loads (#1259)", async () => {
    mockUseFormatHandlers.mockReturnValue({ data: undefined, isPending: true });
    try {
      const toggle = await renderScanSection("maven");
      expect(toggle).toHaveProperty("disabled", true);
      expect(screen.queryByText(UNENFORCED_NOTE)).toBeNull();
      expect(screen.queryByText(VERDICTS_HELP)).toBeNull();
    } finally {
      mockUseFormatHandlers.mockReset();
      mockUseFormatHandlers.mockReturnValue({ data: undefined });
    }
  });

  it("keeps the master switch in charge on a gated format", async () => {
    // A gated format is still subject to "Enable scanning" being off.
    mockGetScanConfig.mockResolvedValue(defaultScanConfig);

    expect(await renderScanSection("npm")).toHaveProperty("disabled", true);
  });
});

describe("RepoSettingsTab - conda allowlist section (#971)", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["conda", "virtual", true],
    ["conda_native", "virtual", true],
    ["conda", "remote", false],
    ["conda", "local", false],
    ["pypi", "virtual", false],
  ] as const)("format %s, type %s: shown=%s", (format, repo_type, shown) => {
    render(<RepoSettingsTab repository={{ ...baseRepo, key: "c", format, repo_type }} />, {
      wrapper: createWrapper(),
    });
    expect(!!screen.queryByTestId("allowlist-section-stub")).toBe(shown);
  });
});

describe("RepoSettingsTab - upstream filter section (#1034)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCacheTtl.mockResolvedValue({ cache_ttl_seconds: 86400 });
    mockUseAuth.mockReturnValue({ user: { is_admin: true } });
  });

  it.each([
    ["remote", true, true],
    ["remote", false, false],
    ["local", true, false],
    ["virtual", true, false],
    ["staging", true, false],
  ] as const)("type %s, admin %s: shown=%s", (repo_type, is_admin, shown) => {
    mockUseAuth.mockReturnValue({ user: { is_admin } });
    render(<RepoSettingsTab repository={{ ...baseRepo, key: "npm-remote", format: "npm", repo_type }} />, {
      wrapper: createWrapper(),
    });
    expect(!!screen.queryByTestId("upstream-filter-section-stub")).toBe(shown);
  });
});

// MCP registry settings (artifact-keeper#5253): admins edit them in the one
// save bar, the update body carries only the changed MCP keys, and settings
// the backend does not report stay hidden.
describe("RepoSettingsTab - MCP registry", () => {
  const mcpRepo: Repository = {
    ...baseRepo,
    key: "mcp-local",
    name: "MCP Local",
    format: "mcp",
    repo_type: "local",
    mcp_package_policy: "own-repos",
    mcp_namespace_allow: ["com.acme"],
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({ user: { is_admin: true } });
    mockListPolicies.mockResolvedValue([]);
    mockUpdate.mockResolvedValue(mcpRepo);
  });
  afterEach(() => {
    mockUseAuth.mockReturnValue({ user: { is_admin: true } });
  });
  const show = (repo: Repository) =>
    render(<RepoSettingsTab repository={repo} />, { wrapper: createWrapper() });

  it("is absent for other formats", () => {
    show(baseRepo);
    expect(screen.queryByRole("heading", { name: "MCP Registry" })).toBeNull();
  });

  it("saves only the changed MCP keys and resets after the save", async () => {
    const user = userEvent.setup();
    show(mcpRepo);
    expect(screen.getByRole("heading", { name: "MCP Registry" })).toBeTruthy();
    expect(screen.queryByText("You have unsaved changes")).toBeNull();
    await user.type(screen.getByLabelText("Namespace allowlist"), "org.example{Enter}");
    const npm = screen.getByRole("option", { name: "npm-local (local)" }).closest("select")!;
    fireEvent.change(npm, { target: { value: "npm-local" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith("mcp-local", {
        mcp_namespace_allow: ["com.acme", "org.example"],
        mcp_package_repos: { npm: "npm-local" },
      }),
    );
    await waitFor(() => expect(screen.queryByText("You have unsaved changes")).toBeNull());
  });

  it("discards MCP edits", async () => {
    const user = userEvent.setup();
    show(mcpRepo);
    await user.click(screen.getByRole("button", { name: "Remove com.acme" }));
    expect(screen.getByText("You have unsaved changes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByRole("button", { name: "Remove com.acme" })).toBeTruthy();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("is read-only for non-admin users", () => {
    mockUseAuth.mockReturnValue({ user: { is_admin: false } });
    show(mcpRepo);
    expect(screen.getByText("Only an administrator can change these settings.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove com.acme" })).toBeNull();
    expect(screen.queryByLabelText("Namespace allowlist")).toBeNull();
  });

  it("shows the namespace-grant switch only when the backend reports it", async () => {
    show(mcpRepo);
    expect(screen.queryByLabelText("Require a namespace grant to publish")).toBeNull();
    cleanup();
    show({ ...mcpRepo, mcp_require_namespace_grant: false });
    fireEvent.click(screen.getByLabelText("Require a namespace grant to publish"));
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith("mcp-local", { mcp_require_namespace_grant: true }),
    );
  });

  const lockedRemote: Repository = {
    ...mcpRepo,
    key: "mcp-remote",
    repo_type: "remote",
    upstream_url: "https://registry.modelcontextprotocol.io",
    mcp_remote_posture: "approval_required",
    mcp_remote_posture_locked: true,
  };

  it("shows only the Remote settings the backend reports, locked for a non-admin", () => {
    mockUseAuth.mockReturnValue({ user: { is_admin: false } });
    show(lockedRemote);
    expect(screen.getByText("Remote posture")).toBeTruthy();
    expect(screen.getByTestId("mcp-lock-indicator")).toBeTruthy();
    expect((screen.getByLabelText(/Allow with gates/) as HTMLInputElement).matches(":disabled")).toBe(true);
    expect(screen.queryByLabelText("Lock for repository administrators")).toBeNull();
    expect(screen.queryByLabelText("Namespace allowlist")).toBeNull();
    expect(screen.queryByLabelText("Deny")).toBeNull();
    expect(screen.queryByText("Remote probe")).toBeNull();
  });

  it("lets an instance administrator unlock the posture and saves only the lock", async () => {
    show(lockedRemote);
    expect(screen.queryByTestId("mcp-lock-indicator")).toBeNull();
    const lock = screen.getByLabelText("Lock for repository administrators");
    expect(lock.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(lock);
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith("mcp-remote", { mcp_remote_posture_locked: false }),
    );
  });

  it("believes mcp_caller_can_lock over is_admin: a caller who cannot lock sees the lock", () => {
    show({ ...lockedRemote, mcp_caller_can_lock: false });
    expect(screen.getByTestId("mcp-lock-indicator")).toBeTruthy();
    expect(screen.queryByLabelText("Lock for repository administrators")).toBeNull();
    expect((screen.getByLabelText(/Allow with gates/) as HTMLInputElement).matches(":disabled")).toBe(true);
  });

  it.each([
    [422, "UNPROCESSABLE_ENTITY", "mcp_server_deny: `com.acme` matches no server name (patterns match the full name `namespace/name`); use `com.acme/*` for every server in the namespace", "Not saved: not a full-name glob."],
    [400, "VALIDATION_ERROR", "mcp_server_deny: `a b` is not a valid pattern", "Not saved: invalid pattern."],
  ])("shows a %s refusal of the deny list on its field until the next edit", async (status, code, message, lead) => {
    const user = userEvent.setup();
    mockUpdate.mockRejectedValue({ status, code, message });
    show({ ...mcpRepo, mcp_server_deny: [] });
    await user.type(screen.getByLabelText("Deny"), "com.evil/*{Enter}");
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    const alert = await screen.findByText((_, el) => el?.getAttribute("data-status") === String(status));
    expect(alert.textContent).toBe(`${lead} ${message}`);
    await user.click(screen.getByRole("button", { name: "Remove com.evil/*" }));
    expect(screen.queryByText((_, el) => el?.getAttribute("data-status") === String(status))).toBeNull();
  });

  it("keeps other save errors off the glob fields", async () => {
    const user = userEvent.setup();
    mockUpdate.mockRejectedValue({ status: 500, message: "boom" });
    show({ ...mcpRepo, mcp_server_deny: [] });
    await user.type(screen.getByLabelText("Deny"), "com.evil/*{Enter}");
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(screen.queryByText(/^Not saved:/)).toBeNull();
  });

  it("lets a repository admin who is not an instance admin edit the MCP settings", () => {
    mockUseAuth.mockReturnValue({ user: { is_admin: false } });
    show({ ...mcpRepo, mcp_caller_is_repo_admin: true });
    expect(screen.getByLabelText("Namespace allowlist")).toBeTruthy();
    expect(screen.queryByText("Only an administrator can change these settings.")).toBeNull();
  });

  it("offers the lock switch when the backend says the caller can lock", () => {
    show({ ...lockedRemote, mcp_caller_can_lock: true });
    expect(screen.queryByTestId("mcp-lock-indicator")).toBeNull();
    expect(screen.getByLabelText("Lock for repository administrators").getAttribute("aria-checked")).toBe("true");
  });
});

describe("RepoSettingsTab - Upstream mode (#1094)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({ user: { is_admin: true } });
  });

  it("is offered on a Remote only", () => {
    const { unmount } = render(<RepoSettingsTab repository={baseRepo} />, { wrapper: createWrapper() });
    expect(screen.queryByTestId("upstream-mode-stub")).toBeNull();
    unmount();
    render(<RepoSettingsTab repository={{ ...baseRepo, repo_type: "remote" }} />, { wrapper: createWrapper() });
    expect(screen.getByTestId("upstream-mode-stub")).toBeTruthy();
  });

  it("lets an instance administrator edit it", () => {
    render(<RepoSettingsTab repository={{ ...baseRepo, repo_type: "remote" }} />, { wrapper: createWrapper() });
    expect(screen.getByTestId("upstream-mode-stub").getAttribute("data-can-edit")).toBe("true");
  });

  it("lets a repository administrator edit it", () => {
    mockUseAuth.mockReturnValue({ user: { is_admin: false } });
    render(
      <RepoSettingsTab repository={{ ...baseRepo, repo_type: "remote", mcp_caller_is_repo_admin: true }} />,
      { wrapper: createWrapper() },
    );
    expect(screen.getByTestId("upstream-mode-stub").getAttribute("data-can-edit")).toBe("true");
  });

  it("shows it read-only to anyone else", () => {
    mockUseAuth.mockReturnValue({ user: { is_admin: false } });
    render(<RepoSettingsTab repository={{ ...baseRepo, repo_type: "remote" }} />, { wrapper: createWrapper() });
    expect(screen.getByTestId("upstream-mode-stub").getAttribute("data-can-edit")).toBe("false");
  });
});
