// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// ---------------------------------------------------------------------------
// The "Last modified" row of the artifact detail dialog
// (artifact-keeper-web#1042, backend artifact-keeper#7540): when the bytes
// were last replaced in place, which a delete and re-upload otherwise hides
// behind the same id, created date and download count.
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
  key: "hosted",
  name: "Hosted",
  format: "generic",
  format_key: null,
  repo_type: "local",
  storage_backend: "filesystem",
  versioning_enabled: false,
};

// A hosted listing row as a backend with the field serializes it.
const HOSTED_ROW: Record<string, unknown> = {
  id: "22222222-2222-2222-2222-222222222222",
  repository_key: "hosted",
  path: "tools/install.sh",
  name: "install.sh",
  size_bytes: 12,
  checksum_sha256: "a".repeat(64),
  content_type: "text/x-sh",
  download_count: 3,
  created_at: "2026-01-02T03:04:05Z",
  content_updated_at: null,
  analyzable: true,
  uploaded_by: null,
};

let artifactRow: Record<string, unknown> = { ...HOSTED_ROW };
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
// A row button that opens the artifact detail dialog.
vi.mock("@/components/common/data-table", () => ({
  DataTable: ({
    data,
    onRowClick,
  }: {
    data?: Array<{ id: string; name: string }>;
    onRowClick?: (row: unknown) => void;
  }) => (
    <div>
      {(data ?? []).map((row) => (
        <div key={row.id}>
          <button data-testid={`stub-row-${row.id}`} onClick={() => onRowClick?.(row)}>
            {row.name}
          </button>
        </div>
      ))}
    </div>
  ),
}));
vi.mock("@/components/common/file-upload", () => ({ FileUpload: () => <div /> }));
vi.mock("@/components/common/copy-button", () => ({ CopyButton: () => <div /> }));

import { RepoDetailContent } from "../repo-detail-content";

const REPLACED_AT = "2026-06-07T08:09:10Z";

async function openDialog() {
  render(<RepoDetailContent repoKey="hosted" />);
  await userEvent.click(screen.getByTestId(`stub-row-${artifactRow.id}`));
  return screen.findByRole("dialog");
}

function lastModified(dialog: HTMLElement) {
  return within(dialog).queryByRole("group", { name: "Last modified" });
}

beforeEach(() => {
  cleanup();
  repository.format = "generic";
  repository.repo_type = "local";
  repository.versioning_enabled = false;
  artifactRow = { ...HOSTED_ROW };
  formatHandlers = undefined;
});
afterEach(() => cleanup());

describe("Last modified in the artifact detail dialog (#1042)", () => {
  it("is absent when the backend does not send content_updated_at", async () => {
    artifactRow = { ...HOSTED_ROW };
    delete artifactRow.content_updated_at;

    const dialog = await openDialog();

    expect(within(dialog).queryByText("Last modified")).not.toBeInTheDocument();
  });

  it("shows the created date and no badge while the bytes are the first ones", async () => {
    const dialog = await openDialog();

    const row = lastModified(dialog);
    expect(row).toHaveTextContent(new Date(HOSTED_ROW.created_at as string).toLocaleString());
    expect(within(row!).queryByText("Replaced")).not.toBeInTheDocument();
  });

  it("flags a release whose bytes were replaced, with the date and a visible note", async () => {
    artifactRow = { ...HOSTED_ROW, content_updated_at: REPLACED_AT };

    const dialog = await openDialog();

    const row = lastModified(dialog)!;
    expect(row).toHaveTextContent(new Date(REPLACED_AT).toLocaleString());
    expect(within(row).getByText("Replaced")).toHaveClass("border-amber-500");
    expect(row).toHaveTextContent("replaced after it was first stored");
    // Created keeps the first upload's date.
    expect(dialog).toHaveTextContent(new Date(HOSTED_ROW.created_at as string).toLocaleString());
  });

  it("shows a Maven SNAPSHOT redeploy neutrally", async () => {
    repository.format = "maven";
    artifactRow = {
      ...HOSTED_ROW,
      path: "com/acme/lib/1.0-SNAPSHOT/lib-1.0-SNAPSHOT.jar",
      name: "lib-1.0-SNAPSHOT.jar",
      content_updated_at: REPLACED_AT,
    };

    const dialog = await openDialog();

    const row = lastModified(dialog)!;
    expect(within(row).getByText("Replaced")).not.toHaveClass("border-amber-500");
    expect(row).not.toHaveTextContent("replaced after it was first stored");
  });

  it("shows a replacement neutrally on a repository that keeps revisions", async () => {
    repository.versioning_enabled = true;
    artifactRow = { ...HOSTED_ROW, content_updated_at: REPLACED_AT };

    const dialog = await openDialog();

    expect(within(lastModified(dialog)!).getByText("Replaced")).not.toHaveClass(
      "border-amber-500",
    );
  });

  it("is absent on a proxy-cached row", async () => {
    repository.repo_type = "remote";
    artifactRow = { ...HOSTED_ROW, analyzable: false };

    const dialog = await openDialog();

    expect(within(dialog).queryByText("Last modified")).not.toBeInTheDocument();
  });
});
