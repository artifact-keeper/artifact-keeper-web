// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// ---------------------------------------------------------------------------
// The repository Security tab's save keeps the instance lock (#1185).
//
// An instance administrator's PUT /repositories/{key}/security without
// `instance_locked` LOCKS the proxy scan policy (artifact-keeper#4363), so a
// save from this form re-locked a policy that had been handed back. Harness
// copied from repo-detail-scan-on-proxy.test.tsx, with useMutation running
// its mutationFn so the request that reaches securityApi can be checked.
// ---------------------------------------------------------------------------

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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// Mutable per-test state driving the react-query mock.
const repository: Record<string, unknown> = {
  id: "11111111-1111-1111-1111-111111111111",
  key: "proxy",
  name: "Proxy",
  format: "npm",
  format_key: null,
  repo_type: "remote",
  storage_backend: "filesystem",
  versioning_enabled: false,
};

// The stored lock the Security form loads (undefined = not reported).
let storedLock: boolean | undefined = undefined;
let isAdmin = true;
// Whether the Security form's query is refetching (#1213).
let securityFetching = false;
// Stored fields over the defaults below, a repository with no row yet, and
// the backend version from /health (#1229).
let storedFields: Record<string, unknown> = {};
let unconfigured = false;
let healthVersion: string | undefined = undefined;
const mockUpdateRepoSecurity = vi.fn();
const mockInvalidateQueries = vi.fn();

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { queryKey: unknown[] }) => {
    const key = Array.isArray(opts.queryKey) ? opts.queryKey[0] : undefined;
    if (key === "repository") {
      return { data: repository, isLoading: false, isFetching: false };
    }
    if (key === "health") {
      return { data: healthVersion ? { version: healthVersion } : undefined, isLoading: false, isFetching: false };
    }
    if (key === "repository-security") {
      return {
        data: unconfigured ? { config: null, score: null } : {
          config: {
            scan_enabled: true,
            scan_on_upload: true,
            scan_on_proxy: true,
            block_on_policy_violation: false,
            severity_threshold: "high",
            ...(storedLock === undefined ? {} : { instance_locked: storedLock }),
            ...storedFields,
          },
        },
        isLoading: false,
        isFetching: securityFetching,
      };
    }
    return { data: undefined, isLoading: false, isFetching: false };
  },
  useMutation: (opts: {
    mutationFn?: (v: unknown) => unknown;
    onSuccess?: (r: unknown, v: unknown) => void;
  }) => ({
    mutate: async (v: unknown) => {
      const result = await opts.mutationFn?.(v);
      opts.onSuccess?.(result, v);
    },
    isPending: false,
  }),
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));

vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { is_admin: isAdmin } }),
}));
vi.mock("@/providers/system-config-provider", () => ({
  useSystemConfig: () => ({ config: { max_upload_size_bytes: 1_000_000 } }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/lib/api/repositories", () => ({ repositoriesApi: { get: vi.fn() } }));
vi.mock("@/lib/api/artifacts", () => ({
  artifactsApi: {
    listGrouped: vi.fn(),
    getAbsoluteDownloadUrl: () => "http://localhost/download",
    getDownloadUrl: () => "/download",
    createDownloadTicket: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
    invalidateCache: vi.fn(),
    upload: vi.fn(),
  },
}));
vi.mock("@/lib/api/security", () => ({
  securityApi: {
    getRepoSecurity: vi.fn(),
    triggerScan: vi.fn(),
    updateRepoSecurity: (...args: unknown[]) => mockUpdateRepoSecurity(...args),
  },
}));
vi.mock("@/lib/api/quarantine", () => ({
  quarantineApi: { getStatus: vi.fn(), release: vi.fn(), reject: vi.fn(), quarantine: vi.fn() },
}));

// Heavy / out-of-scope children stubbed out.
vi.mock("../artifact-versions-section", () => ({ ArtifactVersionsSection: () => <div /> }));
vi.mock("../sbom-tab-content", () => ({ SbomTabContent: () => <div /> }));
vi.mock("../security-tab-content", () => ({ SecurityTabContent: () => <div /> }));
vi.mock("../package-analysis-tab-content", () => ({ PackageAnalysisTabContent: () => <div /> }));
vi.mock("../health-tab-content", () => ({ HealthTabContent: () => <div /> }));
vi.mock("../notifications-tab-content", () => ({ NotificationsTabContent: () => <div /> }));
vi.mock("../virtual-members-panel", () => ({ VirtualMembersPanel: () => <div /> }));
vi.mock("../packages-tab-content", () => ({ PackagesTabContent: () => <div /> }));
vi.mock("../repo-settings-tab", () => ({ RepoSettingsTab: () => <div /> }));
vi.mock("../repo-labels-panel", () => ({ RepoLabelsPanel: () => <div /> }));
vi.mock("../repo-storage-panel", () => ({ RepoStoragePanel: () => <div /> }));
vi.mock("../repo-folder-storage-panel", () => ({ RepoFolderStoragePanel: () => <div /> }));
vi.mock("../pypi-tracks-panel", () => ({ PypiTracksPanel: () => <div /> }));
vi.mock("../maven-component-list", () => ({ MavenComponentList: () => <div /> }));
vi.mock("../docker-tag-list", () => ({ DockerTagList: () => <div /> }));
vi.mock("../image-build-tab", () => ({ ImageBuildTab: () => <div /> }));
vi.mock("../artifact-folder-tree", () => ({ ArtifactFolderTree: () => <div /> }));
vi.mock("@/components/common/data-table", () => ({ DataTable: () => <div /> }));
vi.mock("@/components/common/file-upload", () => ({ FileUpload: () => <div /> }));
vi.mock("@/components/common/copy-button", () => ({ CopyButton: () => <div /> }));

import { RepoDetailContent } from "../repo-detail-content";

async function saveSecurityTab() {
  render(<RepoDetailContent repoKey="proxy" />);
  await userEvent.click(screen.getByRole("tab", { name: /Security/i }));
  await userEvent.click(screen.getByRole("switch", { name: "Scan on Proxy" }));
  await userEvent.click(screen.getByRole("button", { name: /save/i }));
  expect(mockUpdateRepoSecurity).toHaveBeenCalledTimes(1);
  return mockUpdateRepoSecurity.mock.calls[0][1] as Record<string, unknown>;
}

beforeEach(() => {
  cleanup();
  mockUpdateRepoSecurity.mockReset();
  mockUpdateRepoSecurity.mockResolvedValue({});
  mockInvalidateQueries.mockReset();
  storedLock = undefined;
  isAdmin = true;
  securityFetching = false;
  storedFields = {};
  unconfigured = false;
  healthVersion = undefined;
});
afterEach(() => cleanup());

describe("Security tab save keeps the instance lock (#1185)", () => {
  it("sends a handed-back lock back as false", async () => {
    storedLock = false;
    const body = await saveSecurityTab();
    expect(body.instance_locked).toBe(false);
    expect(body.scan_on_proxy).toBe(false);
  });

  it("sends a locked policy back as locked", async () => {
    storedLock = true;
    expect((await saveSecurityTab()).instance_locked).toBe(true);
  });

  it("does not send the lock when the backend does not report it", async () => {
    expect(await saveSecurityTab()).not.toHaveProperty("instance_locked");
  });
});

describe("Security tab lock follow-ups (#1213)", () => {
  it("disables Save while the security config is being refetched", async () => {
    storedLock = false;
    securityFetching = true;
    render(<RepoDetailContent repoKey="proxy" />);
    await userEvent.click(screen.getByRole("tab", { name: /Security/i }));
    await userEvent.click(screen.getByRole("switch", { name: "Scan on Proxy" }));
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("refreshes the Settings tab's cached copy after a save", async () => {
    storedLock = false;
    await saveSecurityTab();
    await vi.waitFor(() =>
      expect(mockInvalidateQueries).toHaveBeenCalledWith({
        queryKey: ["scan-config", "proxy"],
      })
    );
  });

  it("shows a locked policy as locked", async () => {
    storedLock = true;
    render(<RepoDetailContent repoKey="proxy" />);
    await userEvent.click(screen.getByRole("tab", { name: /Security/i }));
    expect(screen.getByText(/^Proxy scan policy locked:/)).toBeInTheDocument();
  });

  it("shows a handed-back policy as not locked", async () => {
    storedLock = false;
    render(<RepoDetailContent repoKey="proxy" />);
    await userEvent.click(screen.getByRole("tab", { name: /Security/i }));
    expect(screen.getByText(/^Proxy scan policy not locked:/)).toBeInTheDocument();
  });

  it("shows no lock state when the backend does not report it", async () => {
    render(<RepoDetailContent repoKey="proxy" />);
    await userEvent.click(screen.getByRole("tab", { name: /Security/i }));
    expect(screen.queryByText(/^Proxy scan policy (not )?locked:/)).toBeNull();
  });
});

describe("Security tab sends only what changed (#1229)", () => {
  async function openSecurityTab() {
    const view = render(<RepoDetailContent repoKey="proxy" />);
    await userEvent.click(screen.getByRole("tab", { name: /Security/i }));
    return view;
  }

  it("sends just the edited field", async () => {
    expect(await saveSecurityTab()).toEqual({ scan_on_proxy: false });
  });

  it("does not write back scan fields saved from Settings while it had edits", async () => {
    storedLock = false;
    const { rerender } = await openSecurityTab();
    await userEvent.click(screen.getByRole("switch", { name: "Scan on Proxy" }));
    // Settings saves scanning off and a critical threshold; the row refetches.
    storedFields = { scan_enabled: false, severity_threshold: "critical" };
    rerender(<RepoDetailContent repoKey="proxy" />);
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(mockUpdateRepoSecurity.mock.calls[0][1]).toEqual({
      scan_on_proxy: false,
      instance_locked: false,
    });
  });

  it("sends nothing for an edit that was undone, and keeps Save disabled", async () => {
    await openSecurityTab();
    const save = screen.getByRole("button", { name: /save/i });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole("switch", { name: "Scan on Proxy" }));
    expect(save).toBeEnabled();
    await userEvent.click(screen.getByRole("switch", { name: "Scan on Proxy" }));
    expect(save).toBeDisabled();
  });

  it("sends the whole form as the first save of a repository with no row", async () => {
    unconfigured = true;
    await openSecurityTab();
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(mockUpdateRepoSecurity.mock.calls[0][1]).toEqual({
      scan_enabled: false,
      scan_on_upload: true,
      scan_on_proxy: false,
      block_on_policy_violation: false,
      severity_threshold: "high",
    });
  });

  it("says a first save locks the policy on backend 1.12.0", async () => {
    unconfigured = true;
    healthVersion = "1.12.0";
    await openSecurityTab();
    expect(screen.getByText(/Saving them for the first time locks the proxy scan policy/)).toBeInTheDocument();
  });

  it("does not say so before 1.12.0 or once the repository has a row", async () => {
    unconfigured = true;
    healthVersion = "1.11.3";
    await openSecurityTab();
    expect(screen.queryByText(/for the first time locks/)).toBeNull();
    cleanup();
    unconfigured = false;
    healthVersion = "1.12.0";
    await openSecurityTab();
    expect(screen.queryByText(/for the first time locks/)).toBeNull();
  });
});

describe("Security tab says what the proxy scan gate blocks (#1255)", () => {
  async function openSecurityTab() {
    render(<RepoDetailContent repoKey="proxy" />);
    await userEvent.click(screen.getByRole("tab", { name: /Security/i }));
  }
  const threshold = () => screen.getByRole("combobox", { name: "Severity Threshold" });

  it("with the switch off, says any finding blocks and disables the threshold", async () => {
    storedFields = { proxy_scan_action: "fail_closed" };
    await openSecurityTab();
    expect(
      screen.getByText(/^Off: a proxied download with any Low, Medium, High or Critical finding is blocked/)
    ).toBeInTheDocument();
    expect(threshold()).toBeDisabled();
    expect(
      screen.getByText("Not used while “Block on Violation” is off: any finding blocks. Turn it on to use the threshold.")
    ).toBeInTheDocument();
    expect(screen.getByText(/Uploaded artifacts are blocked by scan policies/)).toBeInTheDocument();
  });

  it("with the switch on, enables the threshold and says what it blocks", async () => {
    await openSecurityTab();
    await userEvent.click(screen.getByRole("switch", { name: "Block on Violation" }));
    expect(threshold()).toBeEnabled();
    expect(
      screen.getByText(/^On: a proxied download is blocked only if a finding is at or above the severity threshold/)
    ).toBeInTheDocument();
    expect(screen.getByText(/^Findings at or above this severity block the download/)).toBeInTheDocument();
  });

  it("under Record only, says nothing blocks and disables the threshold even with the switch on", async () => {
    storedFields = { proxy_scan_action: "record_only", block_on_policy_violation: true };
    await openSecurityTab();
    expect(threshold()).toBeDisabled();
    expect(
      screen.getByText(/^Not used: the proxy scan action is Record only, so no proxied download is blocked/)
    ).toBeInTheDocument();
    expect(
      screen.getByText("Not used: the proxy scan action is Record only, which never blocks.")
    ).toBeInTheDocument();
  });

  it("adds the stricter-of-two note on a virtual repository only", async () => {
    await openSecurityTab();
    expect(screen.queryByText(/stricter of its own settings/)).toBeNull();
    cleanup();
    repository.repo_type = "virtual";
    try {
      await openSecurityTab();
      expect(screen.getByText(/stricter of its own settings/)).toBeInTheDocument();
    } finally {
      repository.repo_type = "remote";
    }
  });

  it("does not change what a threshold save sends", async () => {
    storedFields = { block_on_policy_violation: true };
    await openSecurityTab();
    await userEvent.click(screen.getByRole("switch", { name: "Block on Violation" }));
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(mockUpdateRepoSecurity.mock.calls[0][1]).toEqual({
      block_on_policy_violation: false,
    });
  });
});
