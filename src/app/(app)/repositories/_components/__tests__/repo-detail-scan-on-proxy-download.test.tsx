// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// The Download button of the Artifacts tab and of the artifact detail dialog
// on a Remote (#1330). The generic download route refuses a proxied file of a
// scan-on-proxy enforced format with `403 scan_on_proxy_route_required` when
// the repository scans on proxy (artifact-keeper#4442), so the button
// downloads through the format route, which serves it either way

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

// `?tab=artifacts` pins the artifact browser: package-oriented formats
// (pypi, cargo, …) default to the Packages tab, which does not mount the
// artifacts table at all.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("tab=artifacts"),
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

// An npm tarball a Remote cached, at the path the proxy keys it under.
const CACHED_ROW: Record<string, unknown> = {
  id: "cache:proxy:is-number/-/is-number-7.0.0.tgz",
  repository_key: "proxy",
  path: "is-number/-/is-number-7.0.0.tgz",
  name: "is-number-7.0.0.tgz",
  size_bytes: 3730,
  checksum_sha256: "c".repeat(64),
  content_type: "application/gzip",
  download_count: 0,
  created_at: "2026-07-01T00:00:00Z",
  cache_cached_at: "2026-07-02T00:00:00Z",
  cache_expires_at: "2026-08-02T00:00:00Z",
  analyzable: false,
  uploaded_by: null,
};

let artifactRow: Record<string, unknown> = { ...CACHED_ROW };
let formatHandlers: unknown = undefined;

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { queryKey: unknown[] }) => {
    const key = Array.isArray(opts.queryKey) ? opts.queryKey[0] : undefined;
    if (key === "repository") {
      return { data: repository, isLoading: false, isFetching: false };
    }
    if (key === "artifacts") {
      return {
        data: {
          items: [artifactRow],
          pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
        },
        isLoading: false,
        isFetching: false,
      };
    }
    if (key === "format-handlers") {
      return { data: formatHandlers, isLoading: false, isFetching: false };
    }
    return { data: undefined, isLoading: false, isFetching: false };
  },
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { is_admin: true } }),
}));
vi.mock("@/providers/system-config-provider", () => ({
  useSystemConfig: () => ({ config: { max_upload_size_bytes: 1_000_000 } }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/lib/api/repositories", () => ({ repositoriesApi: { get: vi.fn() } }));
const mockMintTicket = vi.fn();
vi.mock("@/lib/api/artifacts", () => ({
  artifactsApi: {
    listGrouped: vi.fn(),
    downloadRefusal: vi.fn().mockResolvedValue(null),
    getAbsoluteDownloadUrl: (key: string, path: string) =>
      `http://ak.test/api/v1/repositories/${key}/download/${path}`,
    getAbsoluteUrl: (path: string) => `http://ak.test${path}`,
    getDownloadUrl: (key: string, path: string) => `/api/v1/repositories/${key}/download/${path}`,
    createDownloadTicket: (key: string, path: string) =>
      mockMintTicket(`/api/v1/repositories/${key}/download/${path}`),
    createDownloadTicketForPath: (path: string) => mockMintTicket(path),
    get: vi.fn(),
    delete: vi.fn(),
    invalidateCache: vi.fn(),
    upload: vi.fn(),
  },
}));
vi.mock("@/lib/api/security", () => ({
  securityApi: { getRepoSecurity: vi.fn(), triggerScan: vi.fn(), updateRepoSecurity: vi.fn() },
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
vi.mock("../artifact-folder-tree", () => ({ ArtifactFolderTree: () => <div /> }));
vi.mock("../artifact-browser-toggle", () => ({
  ArtifactBrowserToggle: () => <div />,
  supportsGrouping: () => false,
  supportsTree: () => false,
  DOCKER_FAMILY_FORMATS: new Set(["docker", "podman", "buildx", "oras", "helm_oci", "wasm_oci"]),
}));
// Renders the real actions cell (its Download button) plus a row button that
// opens the artifact detail dialog.
vi.mock("@/components/common/data-table", () => ({
  DataTable: ({
    data,
    columns,
    onRowClick,
  }: {
    data?: Array<{ id: string; name: string }>;
    columns?: Array<{ id: string; cell?: (row: unknown) => React.ReactNode }>;
    onRowClick?: (row: unknown) => void;
  }) => (
    <div>
      {(data ?? []).map((row) => (
        <div key={row.id}>
          <button data-testid={`stub-row-${row.id}`} onClick={() => onRowClick?.(row)}>
            {row.name}
          </button>
          <div data-testid="actions-cell">
            {columns?.find((c) => c.id === "actions")?.cell?.(row)}
          </div>
        </div>
      ))}
    </div>
  ),
}));
vi.mock("@/components/common/file-upload", () => ({ FileUpload: () => <div /> }));
vi.mock("@/components/common/copy-button", () => ({ CopyButton: () => <div /> }));

import { RepoDetailContent } from "../repo-detail-content";

const GENERIC = "/api/v1/repositories/proxy/download/is-number/-/is-number-7.0.0.tgz";
const NPM_ROUTE = "/npm/proxy/is-number/-/is-number-7.0.0.tgz";

let clicked: string[] = [];
const fetchMock = vi.fn();

beforeEach(() => {
  cleanup();
  repository.format = "npm";
  repository.repo_type = "remote";
  artifactRow = { ...CACHED_ROW };
  formatHandlers = undefined;
  clicked = [];
  mockMintTicket.mockReset();
  mockMintTicket.mockImplementation(async (path: string) =>
    path.startsWith("/npm/") || path.startsWith("/pypi/") ? "tk-format" : "tk-generic",
  );
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this.getAttribute("href") ?? "");
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function clickRowDownload(name = "is-number-7.0.0.tgz") {
  render(<RepoDetailContent repoKey="proxy" />);
  await userEvent.click(
    within(screen.getByTestId("actions-cell")).getByRole("button", { name: `Download ${name}` }),
  );
}

describe("Download of a proxied file (#1330)", () => {
  it("downloads an npm tarball of a Remote through the npm route, with a ticket bound to it", async () => {
    await clickRowDownload();

    await waitFor(() => expect(clicked).toEqual([`${NPM_ROUTE}?ticket=tk-format`]));
    expect(mockMintTicket).toHaveBeenCalledWith(NPM_ROUTE);
    // No probe: the click sends nothing but the ticket request
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does the same from the artifact detail dialog, and shows the npm URL to copy", async () => {
    render(<RepoDetailContent repoKey="proxy" />);

    await userEvent.click(screen.getByTestId(`stub-row-${CACHED_ROW.id}`));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(`http://ak.test${NPM_ROUTE}`)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: /^download$/i }));

    await waitFor(() => expect(clicked).toEqual([`${NPM_ROUTE}?ticket=tk-format`]));
  });

  it("downloads a PyPI file of a Remote through the PyPI route", async () => {
    repository.format = "pypi";
    const path = "simple/six/six-1.16.0-py2.py3-none-any.whl";
    artifactRow = { ...CACHED_ROW, path, name: "six-1.16.0-py2.py3-none-any.whl" };

    await clickRowDownload("six-1.16.0-py2.py3-none-any.whl");

    await waitFor(() => expect(clicked).toEqual([`/pypi/proxy/${path}?ticket=tk-format`]));
  });

  it("follows the handler an alias format is served by, scoped names included", async () => {
    repository.format = "yarn";
    const path = "@types/node/-/node-20.0.0.tgz";
    artifactRow = { ...CACHED_ROW, path, name: "node-20.0.0.tgz" };

    await clickRowDownload("node-20.0.0.tgz");

    await waitFor(() => expect(clicked).toEqual([`/npm/proxy/${path}?ticket=tk-format`]));
  });

  it("leaves a hosted repository on the generic route", async () => {
    repository.repo_type = "local";
    render(<RepoDetailContent repoKey="proxy" />);

    await userEvent.click(screen.getByTestId(`stub-row-${CACHED_ROW.id}`));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(`http://ak.test${GENERIC}`)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: /^download$/i }));

    await waitFor(() => expect(clicked).toEqual([`${GENERIC}?ticket=tk-generic`]));
    expect(mockMintTicket).toHaveBeenCalledWith(GENERIC);
  });

  it("leaves a Remote on the generic route when the format's route is not known", async () => {
    repository.format = "cargo";

    await clickRowDownload();

    await waitFor(() => expect(clicked).toEqual([`${GENERIC}?ticket=tk-generic`]));
  });
});
