// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// The Artifacts tab and the detail dialog with the real query client, table,
// grouped lists and dialogs; only the API modules and unrelated tabs are faked.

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

const h = vi.hoisted(() => ({
  search: "",
  user: { is_admin: true } as { is_admin: boolean } | null,
  repo: {} as Record<string, unknown>,
  artifacts: {} as Record<string, ReturnType<typeof vi.fn>>,
  repositories: {} as Record<string, ReturnType<typeof vi.fn>>,
  toast: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn() };
  return {
    useRouter: () => router,
    useSearchParams: () => new URLSearchParams(h.search),
  };
});
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: h.user !== null, user: h.user }),
}));
vi.mock("@/providers/system-config-provider", () => ({
  useSystemConfig: () => ({ config: { max_upload_size_bytes: 0 } }),
}));
vi.mock("sonner", () => {
  h.toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };
  return { toast: h.toast };
});
vi.mock("@/lib/api/repositories", () => {
  h.repositories = { get: vi.fn(), listMembers: vi.fn() };
  return { repositoriesApi: h.repositories };
});
vi.mock("@/lib/api/artifacts", () => {
  h.artifacts = {
    listGrouped: vi.fn(),
    get: vi.fn(),
    findRow: vi.fn(),
    getById: vi.fn(),
    getStats: vi.fn(),
    delete: vi.fn(),
    upload: vi.fn(),
    createDownloadTicket: vi.fn(),
    downloadRefusal: vi.fn(),
    getDownloadUrl: vi.fn((key: string, path: string) => `/dl/${key}/${path}`),
    getAbsoluteDownloadUrl: vi.fn((key: string, path: string) => `http://ak.test/dl/${key}/${path}`),
  };
  return { artifactsApi: h.artifacts };
});
vi.mock("@/lib/api/security", () => ({
  securityApi: { getRepoSecurity: vi.fn().mockResolvedValue({}), triggerScan: vi.fn() },
}));
vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: vi.fn().mockResolvedValue({ version: "1.13.11" }) },
}));
vi.mock("@/hooks/use-format-handlers", () => ({
  useFormatHandlers: () => ({ data: undefined, isPending: false }),
}));
vi.mock("@/hooks/use-upstream-mode", () => ({ useUpstreamMode: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-instance-quota", () => ({ useInstanceQuota: () => undefined }));
vi.mock("@/components/setup/repo-setup-guide", () => ({ RepoSetupGuide: () => <div /> }));
vi.mock("@/components/setup/ci-token-dialog", () => ({ CiTokenCard: () => <div /> }));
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
vi.mock("../conda-allowlist-summary", () => ({ CondaAllowlistSummary: () => <div /> }));
vi.mock("../proxy-scan-summary", () => ({ ProxyScanSummarySection: () => <div /> }));

import { TooltipProvider } from "@/components/ui/tooltip";
import { RepoDetailContent } from "../repo-detail-content";

const ROW = {
  id: "a1",
  repository_key: "demo",
  path: "team/config.yaml",
  name: "config.yaml",
  size_bytes: 10,
  checksum_sha256: "c".repeat(64),
  content_type: "application/x-yaml",
  download_count: 0,
  created_at: "2026-07-01T00:00:00Z",
  quarantine_status: "not_quarantined",
};

function page(items: unknown[], total = items.length, extra = {}) {
  return { items, pagination: { page: 1, per_page: 20, total, total_pages: 1 }, ...extra };
}

let client: QueryClient;
function renderRepo(repo: Record<string, unknown> = {}, search = "tab=artifacts") {
  h.search = search;
  h.repositories.get.mockResolvedValue({
    id: "r1",
    key: "demo",
    name: "Demo",
    format: "generic",
    repo_type: "local",
    ...repo,
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RepoDetailContent repoKey="demo" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  h.user = { is_admin: true };
  for (const fn of [...Object.values(h.artifacts), ...Object.values(h.toast)]) fn.mockClear();
  h.artifacts.listGrouped.mockReset().mockResolvedValue(page([ROW]));
  h.artifacts.get.mockReset().mockResolvedValue(ROW);
  h.artifacts.findRow.mockReset().mockResolvedValue(undefined);
  h.artifacts.getById.mockReset().mockResolvedValue(ROW);
  h.artifacts.getStats.mockReset().mockResolvedValue(null);
  h.artifacts.createDownloadTicket.mockReset().mockResolvedValue("tk");
  h.artifacts.downloadRefusal.mockReset().mockResolvedValue(null);
  h.artifacts.delete.mockReset().mockResolvedValue(undefined);
  h.repositories.listMembers.mockReset().mockResolvedValue({ members: [] });
});
afterEach(cleanup);

describe("a file of the grouped Maven view (#1364)", () => {
  const JAR = "com/example/demo/1.0.0/demo-1.0.0.jar";
  const jarRow = { ...ROW, id: "jar", path: JAR, name: "demo" };
  const grouped = page([], 1, {
    components: [
      {
        id: "c1",
        repository_key: "demo",
        group_id: "com.example",
        artifact_id: "demo",
        version: "1.0.0",
        artifact_files: ["demo-1.0.0.jar"],
        size_bytes: 10,
        download_count: 0,
        created_at: "2026-07-01T00:00:00Z",
      },
    ],
  });

  async function clickJar(repoType: string) {
    h.artifacts.listGrouped.mockResolvedValue(grouped);
    renderRepo({ format: "maven", repo_type: repoType });
    await userEvent.click(await screen.findByRole("button", { name: /com\.example/ }));
    await userEvent.click(await screen.findByText("demo-1.0.0.jar"));
  }

  it("opens from the listing row on a remote, where the by-path route answers 404", async () => {
    h.artifacts.get.mockRejectedValue(new Error("Failed to fetch artifact: 404"));
    h.artifacts.findRow.mockResolvedValue(jarRow);
    await clickJar("remote");

    expect(within(await screen.findByRole("dialog")).getByText(JAR)).toBeInTheDocument();
    expect(h.artifacts.findRow).toHaveBeenCalledWith("demo", JAR);
    expect(h.toast.error).not.toHaveBeenCalled();
  });

  it("opens from the listing row on a virtual, without asking the route that streams the file", async () => {
    h.artifacts.findRow.mockResolvedValue(jarRow);
    await clickJar("virtual");

    expect(within(await screen.findByRole("dialog")).getByText(JAR)).toBeInTheDocument();
    expect(h.artifacts.get).not.toHaveBeenCalled();
  });

  it("finds a proxied file of a virtual in its remote member", async () => {
    h.repositories.listMembers.mockResolvedValue({
      members: [
        { member_repo_key: "hosted", member_repo_type: "local", priority: 1 },
        { member_repo_key: "central", member_repo_type: "remote", priority: 2 },
      ],
    });
    h.artifacts.findRow.mockImplementation(async (key: string) =>
      key === "central" ? { ...jarRow, repository_key: "central" } : undefined,
    );
    await clickJar("virtual");

    expect(within(await screen.findByRole("dialog")).getByText(JAR)).toBeInTheDocument();
    expect(h.artifacts.findRow.mock.calls.map(([key]) => key)).toEqual(["demo", "central"]);
  });

  it("says so when no listing has the file", async () => {
    await clickJar("virtual");
    await waitFor(() =>
      expect(h.toast.error).toHaveBeenCalledWith("Could not load details for demo-1.0.0.jar"),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("a link with ?path= (#1370)", () => {
  const PATH = "com/example/demo/1.0/demo 1.0.jar";

  it("opens the file on the Artifacts tab, also for a format that starts on Packages", async () => {
    h.artifacts.get.mockResolvedValue({ ...ROW, path: PATH, name: "demo" });
    renderRepo({ format: "maven" }, `path=${encodeURIComponent(PATH)}`);

    expect(within(await screen.findByRole("dialog")).getByText(PATH)).toBeInTheDocument();
    expect(h.artifacts.get).toHaveBeenCalledWith("demo", PATH);
    expect(screen.getByRole("tab", { name: "Artifacts", hidden: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Closing it is final; the parameter does not open it again.
    await userEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(h.artifacts.get).toHaveBeenCalledTimes(1);
  });

  it("says so when the file is gone", async () => {
    h.artifacts.get.mockRejectedValue(new Error("Failed to fetch artifact: 404"));
    renderRepo({}, "path=gone.txt");
    await waitFor(() =>
      expect(h.toast.error).toHaveBeenCalledWith("Could not load details for gone.txt"),
    );
  });
});

describe("deleting an artifact (#1396)", () => {
  async function askFromRow() {
    renderRepo();
    await userEvent.click(await screen.findByRole("button", { name: "Delete config.yaml" }));
    return screen.findByRole("alertdialog");
  }

  it("asks first when the trash icon of a row is clicked", async () => {
    const confirm = await askFromRow();
    expect(confirm).toHaveTextContent("team/config.yaml");
    expect(h.artifacts.delete).not.toHaveBeenCalled();

    await userEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(h.artifacts.delete.mock.calls).toEqual([["demo", "team/config.yaml"]]);
    expect(h.toast.success).toHaveBeenCalledWith("Artifact deleted");
  });

  it("asks first from the detail dialog and closes both dialogs after the deletion", async () => {
    renderRepo();
    await userEvent.click(await screen.findByRole("button", { name: "config.yaml" }));
    const detail = await screen.findByRole("dialog");
    await userEvent.click(within(detail).getByRole("button", { name: "Delete" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(h.artifacts.delete).not.toHaveBeenCalled();
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.artifacts.delete).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it.each([
    ["Cancel", (d: HTMLElement) => userEvent.click(within(d).getByRole("button", { name: "Cancel" }))],
    ["Escape", () => userEvent.keyboard("{Escape}")],
  ])("deletes nothing after %s", async (_, dismiss) => {
    await dismiss(await askFromRow());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(h.artifacts.delete).not.toHaveBeenCalled();
  });
});

describe("downloading a hosted file (#1410)", () => {
  let clicked: (string | null)[];
  beforeEach(() => {
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.getAttribute("href"));
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the reason of a refused download instead of starting it", async () => {
    const reason = "Artifact download is blocked by the repository's scan policy";
    h.artifacts.downloadRefusal.mockResolvedValue(reason);
    renderRepo();
    await userEvent.click(await screen.findByRole("button", { name: "Download config.yaml" }));

    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith(reason));
    expect(h.artifacts.downloadRefusal).toHaveBeenCalledWith("/dl/demo/team/config.yaml");
    expect(h.artifacts.createDownloadTicket).not.toHaveBeenCalled();
    expect(clicked).toEqual([]);
  });

  it("starts the download when nothing refuses it", async () => {
    renderRepo();
    await userEvent.click(await screen.findByRole("button", { name: "Download config.yaml" }));
    await waitFor(() => expect(clicked).toEqual(["/dl/demo/team/config.yaml?ticket=tk"]));
  });

  it("does not ask first for a remote, where the check could fetch from upstream", async () => {
    renderRepo({ repo_type: "remote" });
    await userEvent.click(await screen.findByRole("button", { name: "Download config.yaml" }));
    await waitFor(() => expect(clicked).toHaveLength(1));
    expect(h.artifacts.downloadRefusal).not.toHaveBeenCalled();
  });
});

describe("a virtual repository without a readable member (#1412)", () => {
  const notice = "No member of this virtual repository is readable by you.";

  it.each(["generic", "maven", "docker"])("shows the server's explanation (%s)", async (format) => {
    h.artifacts.listGrouped.mockResolvedValue(page([], 0, { components: [], docker_tags: [] }));
    h.repositories.listMembers.mockResolvedValue({ members: [], notice });
    renderRepo({ format, repo_type: "virtual" });
    expect(await screen.findByText(notice)).toBeInTheDocument();
  });

  it("keeps the normal text without a notice, and asks only for a virtual", async () => {
    h.artifacts.listGrouped.mockResolvedValue(page([], 0));
    renderRepo();
    expect(await screen.findByText("No artifacts in this repository.")).toBeInTheDocument();
    expect(h.repositories.listMembers).not.toHaveBeenCalled();
  });
});

describe("a virtual repository (#1440)", () => {
  it("offers no Delete, which the server refuses there", async () => {
    renderRepo({ repo_type: "virtual" });
    await screen.findByRole("button", { name: "Download config.yaml" });
    expect(screen.queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "config.yaml" }));
    const detail = await screen.findByRole("dialog");
    expect(within(detail).getByRole("button", { name: "Download" })).toBeInTheDocument();
    expect(within(detail).queryByRole("button", { name: /Delete/ })).not.toBeInTheDocument();
  });
});

describe("the size of a multi-arch tag (#1441)", () => {
  const index = {
    ...ROW,
    path: "v2/library/hello/manifests/latest",
    name: "hello",
    size_bytes: 0,
    content_type: "application/vnd.oci.image.index.v1+json",
  };

  it("is the one of the tag list when the tag is opened from there", async () => {
    h.artifacts.get.mockResolvedValue(index);
    h.artifacts.listGrouped.mockResolvedValue(
      page([], 1, {
        docker_tags: [
          {
            id: "a1",
            repository_key: "demo",
            image: "library/hello",
            tag: "latest",
            manifest_digest: `sha256:${"a".repeat(64)}`,
            total_size_bytes: 2048,
            layer_count: 0,
            is_index: true,
            last_pushed_at: "2026-07-01T00:00:00Z",
          },
        ],
      }),
    );
    renderRepo({ format: "docker", repo_type: "remote" });
    await userEvent.click(await screen.findByRole("button", { name: /library\/hello:latest manifest/ }));
    expect(within(await screen.findByRole("dialog")).getByText("2 KiB (2,048 bytes)")).toBeInTheDocument();
  });

  it("is not given as 0 B in the flat view, which does not know the total", async () => {
    h.artifacts.listGrouped.mockResolvedValue(page([index]));
    renderRepo({ format: "docker" }, "view=flat");
    await userEvent.click(await screen.findByRole("button", { name: "hello" }));
    expect(
      within(await screen.findByRole("dialog")).getByText("Multi-arch index, no size of its own"),
    ).toBeInTheDocument();
  });
});

describe("a link with ?tab= (#1444)", () => {
  const selected = async () =>
    (await screen.findByRole("tab", { selected: true })).textContent?.trim();

  it.each([
    ["settings", "Settings"],
    ["security", "Security"],
    ["setup", "Setup"],
    ["packages", "Packages"],
  ])("opens the tab %s", async (tab, name) => {
    renderRepo({}, `tab=${tab}`);
    expect(await selected()).toBe(name);
  });

  /** Name and aria-selected of each tab of the page; a tab can hold tabs of its own. */
  const strip = async () =>
    within((await screen.findAllByRole("tablist"))[0])
      .getAllByRole("tab")
      .map((t) => [t.id.replace(/^.*trigger-/, ""), t.getAttribute("aria-selected")]);

  it("opens every tab the page shows by its own link", async () => {
    const repos = [
      { format: "pypi", repo_type: "local" },
      { format: "conda", repo_type: "local" },
      { format: "docker", repo_type: "local" },
      { format: "npm", repo_type: "virtual" },
      { format: "mcp", repo_type: "remote" },
    ];
    for (const repo of repos) {
      renderRepo(repo);
      const names = (await strip()).map(([name]) => name);
      cleanup();
      for (const tab of names) {
        renderRepo(repo, `tab=${tab}`);
        expect((await strip()).filter(([, selected]) => selected === "true")).toEqual([[tab, "true"]]);
        cleanup();
      }
    }
  });

  it("falls back for a tab this repository or user does not get", async () => {
    renderRepo({}, "tab=members");
    expect(await selected()).toBe("Artifacts");
    cleanup();
    h.user = { is_admin: false };
    renderRepo({ format: "npm" }, "tab=settings");
    expect(await selected()).toBe("Packages");
  });
});

describe("deleting the last row of the last page (#1445)", () => {
  it("shows the page before it instead of an empty list", async () => {
    const last = { ...ROW, id: "a21", name: "last.yaml", path: "team/last.yaml" };
    let total = 21;
    h.artifacts.listGrouped.mockImplementation(async (_key: string, params: { page: number }) =>
      params.page === 1 ? page([ROW], total) : page(total > 20 ? [last] : [], total),
    );
    h.artifacts.delete.mockImplementation(async () => {
      total = 20;
    });
    renderRepo();
    await screen.findByRole("button", { name: "config.yaml" });
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete last.yaml" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );

    expect(await screen.findByRole("button", { name: "config.yaml" })).toBeInTheDocument();
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument();
  });

  it.each([
    ["maven", { components: [] }],
    ["docker", { docker_tags: [] }],
  ])("steps back in the grouped %s view too", async (format, extra) => {
    const filled = {
      maven: {
        components: [
          {
            id: "c1",
            repository_key: "demo",
            group_id: "com.example",
            artifact_id: "demo",
            version: "1.0.0",
            artifact_files: ["demo-1.0.0.jar"],
            size_bytes: 10,
            download_count: 0,
            created_at: "2026-07-01T00:00:00Z",
          },
        ],
      },
      docker: {
        docker_tags: [
          {
            id: "a1",
            repository_key: "demo",
            image: "library/hello",
            tag: "latest",
            manifest_digest: `sha256:${"a".repeat(64)}`,
            total_size_bytes: 2048,
            layer_count: 1,
            is_index: false,
            last_pushed_at: "2026-07-01T00:00:00Z",
          },
        ],
      },
    }[format as "maven" | "docker"];
    let total = 21;
    h.artifacts.listGrouped.mockImplementation(async (_key: string, params: { page: number }) => {
      if (params.page === 1) return page([], total, filled);
      total = 20;
      return page([], total, extra);
    });
    renderRepo({ format });
    await userEvent.click(await screen.findByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(h.artifacts.listGrouped.mock.calls.map(([, p]) => p.page)).toContain(2),
    );
    expect(await screen.findByText("Page 1 of 1")).toBeInTheDocument();
  });
});

describe("the Upload tab", () => {
  const upload = async () => {
    renderRepo({}, "tab=upload");
    await screen.findByText("Drop a file here, or click to browse");
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["x"], "a.txt"));
    await userEvent.click(screen.getByRole("button", { name: "Upload" }));
  };

  it("passes the progress of the request on (#1447)", async () => {
    h.artifacts.upload.mockImplementation((_key, _file, _path, onProgress) => {
      onProgress(42);
      return new Promise(() => {});
    });
    await upload();
    expect(await screen.findByText("Uploading... 42%")).toBeInTheDocument();
  });

  it.each([
    ["local", true],
    ["staging", true],
    ["remote", false],
    ["virtual", false],
  ])("on a %s repository: %s (#1448)", async (repo_type, offered) => {
    renderRepo({ repo_type }, "tab=upload");
    await screen.findByRole("tab", { name: "Artifacts" });
    expect(!!screen.queryByRole("tab", { name: "Upload" })).toBe(offered);
    expect(!!screen.queryByText("Drop a file here, or click to browse")).toBe(offered);
  });
});

describe("cached package views (#1480)", () => {
  const keys = [
    ["packages", "", 1],
    ["repo-packages", "demo", ""],
    ["package-detail", "p1", "demo"],
    ["package-versions", "p1"],
  ];
  const stale = () => keys.map((k) => client.getQueryState(k)?.isInvalidated);
  const seed = () => keys.forEach((k) => client.setQueryData(k, {}));

  it("are out of date after a deletion", async () => {
    renderRepo();
    await userEvent.click(await screen.findByRole("button", { name: "Delete config.yaml" }));
    seed();
    expect(stale()).toEqual([false, false, false, false]);
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(stale()).toEqual([true, true, true, true]));
  });

  it("are out of date after an upload", async () => {
    h.artifacts.upload.mockResolvedValue(ROW);
    renderRepo({}, "tab=upload");
    await screen.findByText("Drop a file here, or click to browse");
    seed();
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["x"], "a.txt"));
    await userEvent.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(stale()).toEqual([true, true, true, true]));
  });
});
