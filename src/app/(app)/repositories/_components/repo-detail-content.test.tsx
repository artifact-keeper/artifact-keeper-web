// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

// ---------------------------------------------------------------------------
// Mocks
//
// This suite only cares about the repo-detail tab strip, so everything below
// the tabs (data tables, tab-content panels, API calls) is stubbed out. The
// one thing we deliberately render faithfully is the *icon* element on each
// `TabsTrigger`: `lucide-react` is mocked to a proxy that turns every icon
// import into an identifiable `<svg>`, which is what the regression assertion
// below looks for.
// ---------------------------------------------------------------------------

// Hoisted, mutable knobs shared with the module mocks below: the URL query
// string (drives the `?view=` override), the artifacts query keys the
// component issued (so tests can observe page/pageSize state), and the props
// the DockerTagList stub was last rendered with.
const h = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
  artifactsQueryKeys: [] as unknown[][],
  // The artifacts `queryFn`, recorded but not executed by the useQuery mock.
  // Tests that assert on the *request parameters* (not just the query key)
  // invoke it themselves.
  artifactsQueryFns: [] as Array<() => unknown>,
  // The artifacts query's `enabled` flag, per render (the tree view keeps the
  // list query off until a search is typed, #850).
  artifactsQueryEnabled: [] as Array<boolean | undefined>,
  // Whether the repo format offers the folder-tree view.
  treeSupported: false,
  // What the artifact-stats query (#472) returns; null simulates a failed or
  // unavailable stats fetch.
  artifactStats: null as {
    download_count: number;
    last_downloaded: string | null;
  } | null,
  // What the by-id artifact detail query (#914) returns, and the `enabled`
  // flag it was issued with on the latest render.
  artifactDetail: undefined as Record<string, unknown> | undefined,
  artifactDetailEnabled: undefined as boolean | undefined,
  // The repository's registered environments (#1037), and the `enabled` flag
  // of the query that decides whether the Environments tab is shown.
  environments: undefined as unknown[] | undefined,
  environmentsEnabled: [] as Array<boolean | undefined>,
  // What the upstream-mode query (#1094) returns, and its `enabled` flag.
  upstreamMode: undefined as Record<string, unknown> | null | undefined,
  upstreamModeEnabled: undefined as boolean | undefined,
  invalidateQueries: vi.fn(),
  // The mutation a test triggered last, to run its callbacks by hand.
  lastMutation: undefined as
    | { onSuccess?: (data: unknown, variables: unknown) => void }
    | undefined,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => h.searchParams,
}));

// A virtual repo so the (virtual-only) Members tab renders too; admin +
// authenticated so every gated tab is present. `generic` format keeps the
// artifact browser in flat mode (no grouping toggle / maven / docker views).
const repository = {
  id: "11111111-1111-1111-1111-111111111111",
  key: "demo",
  name: "Demo",
  format: "generic",
  repo_type: "virtual",
  storage_backend: { known: true, value: "filesystem" } as
    | { known: boolean; value: string }
    | undefined,
  versioning_enabled: false,
};

// One canned artifact so the (stubbed) DataTable can open the detail dialog.
const artifactFixture = {
  id: "a1",
  repository_key: "demo",
  path: "team/config.yaml",
  name: "config.yaml",
  size_bytes: 10,
  checksum_sha256: "c".repeat(64),
  content_type: "application/x-yaml",
  download_count: 0,
  created_at: "2026-07-01T00:00:00Z",
  uploaded_by_username: undefined as string | undefined,
};

// One server-grouped Docker tag rollup (`?group_by=docker_tag`), surfaced
// through the canned artifacts response so the Docker grouped view has a row.
const dockerTagFixture = {
  id: "tag-artifact-1",
  repository_key: "demo",
  image: "library/node",
  tag: "14",
  manifest_digest: `sha256:${"a".repeat(64)}`,
  total_size_bytes: 50_000_000,
  layer_count: 0,
  is_index: false,
  last_pushed_at: "2026-04-10T12:00:00Z",
  scan_status: "completed",
};

vi.mock("@tanstack/react-query", () => ({
  // Return canned data by the first element of the query key; never execute
  // queryFn (so the mocked API modules are never actually called).
  useQuery: (opts: {
    queryKey: unknown[];
    queryFn?: () => unknown;
    enabled?: boolean;
  }) => {
    const key = Array.isArray(opts.queryKey) ? opts.queryKey[0] : undefined;
    if (key === "repository") {
      return { data: repository, isLoading: false, isFetching: false };
    }
    if (key === "artifacts") {
      h.artifactsQueryKeys.push(opts.queryKey);
      if (opts.queryFn) h.artifactsQueryFns.push(opts.queryFn);
      h.artifactsQueryEnabled.push(opts.enabled);
      return {
        data: {
          items: [artifactFixture],
          pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
          docker_tags: [dockerTagFixture],
        },
        isLoading: false,
        isFetching: false,
      };
    }
    if (key === "artifact") {
      h.artifactDetailEnabled = opts.enabled;
      return {
        data: opts.enabled ? h.artifactDetail : undefined,
        isLoading: false,
        isFetching: false,
      };
    }
    if (key === "environments") {
      h.environmentsEnabled.push(opts.enabled);
      return {
        data: opts.enabled === false ? undefined : h.environments,
        isLoading: false,
        isFetching: false,
      };
    }
    if (key === "upstream-mode") {
      h.upstreamModeEnabled = opts.enabled;
      return { data: opts.enabled ? h.upstreamMode : undefined, isLoading: false, isFetching: false };
    }
    if (key === "artifact-stats") {
      return { data: h.artifactStats ?? undefined, isLoading: false, isFetching: false };
    }
    return { data: undefined, isLoading: false, isFetching: false };
  },
  // Invoke the real mutationFn when a test triggers `mutate`, so behavior
  // assertions can observe what the mutation would send to the API layer.
  useMutation: (opts: { mutationFn?: (arg: never) => unknown }) => ({
    mutate: vi.fn((arg: never) => {
      h.lastMutation = opts as typeof h.lastMutation;
      return opts.mutationFn?.(arg);
    }),
    isPending: false,
  }),
  useQueryClient: () => ({ invalidateQueries: h.invalidateQueries }),
}));

vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { is_admin: true } }),
}));

vi.mock("@/providers/system-config-provider", () => ({
  useSystemConfig: () => ({ config: { max_upload_size_bytes: 1_000_000 } }),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

// Every lucide icon becomes an identifiable <svg> so the assertion can detect
// "this trigger has an icon" without coupling to a specific glyph. Built from
// the real export list so any icon the component imports resolves.
vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const mocked: Record<string, unknown> = {};
  for (const name of Object.keys(actual)) {
    const Icon = (props: Record<string, unknown>) => (
      <svg data-testid={`icon-${name}`} {...props} />
    );
    Icon.displayName = `MockIcon(${name})`;
    mocked[name] = Icon;
  }
  return mocked;
});

// API modules — imported at module load; the query functions are never run,
// but mutation callbacks and on-demand lookups (artifact detail by path) do
// reach them, so those surface as plain spies.
vi.mock("@/lib/api/repositories", () => ({ repositoriesApi: { get: vi.fn() } }));
vi.mock("@/lib/api/artifacts", () => ({
  artifactsApi: {
    listGrouped: vi.fn(),
    get: vi.fn().mockResolvedValue({
      id: "a1",
      repository_key: "demo",
      path: "v2/library/node/manifests/14",
      name: "14",
      size_bytes: 10,
      checksum_sha256: "a".repeat(64),
      content_type: "application/vnd.oci.image.manifest.v1+json",
      download_count: 0,
      created_at: "2026-07-01T00:00:00Z",
    }),
    getById: vi.fn(),
    getAbsoluteDownloadUrl: () => "http://localhost/download",
    getDownloadUrl: () => "/download",
    createDownloadTicket: vi.fn(),
  },
}));
vi.mock("@/lib/api/security", () => ({
  securityApi: {
    getRepoSecurity: vi.fn(),
    triggerScan: vi.fn().mockResolvedValue({ artifacts_queued: 1 }),
  },
}));

// Heavy / out-of-scope children stubbed to nothing meaningful. (vi.mock
// factories are hoisted, so each stub is inlined rather than sharing a helper.)
vi.mock("./artifact-versions-section", () => ({ ArtifactVersionsSection: () => <div data-stub="versions-section" /> }));
vi.mock("./sbom-tab-content", () => ({ SbomTabContent: () => <div data-stub="sbom" /> }));
vi.mock("./security-tab-content", () => ({ SecurityTabContent: () => <div data-stub="security" /> }));
vi.mock("./package-analysis-tab-content", () => ({ PackageAnalysisTabContent: () => <div data-stub="analysis" /> }));
vi.mock("./health-tab-content", () => ({ HealthTabContent: () => <div data-stub="health" /> }));
vi.mock("./notifications-tab-content", () => ({ NotificationsTabContent: () => <div data-stub="notifications" /> }));
vi.mock("./virtual-members-panel", () => ({ VirtualMembersPanel: () => <div data-stub="members" /> }));
vi.mock("./packages-tab-content", () => ({ PackagesTabContent: () => <div data-stub="packages" /> }));
vi.mock("./repo-settings-tab", () => ({ RepoSettingsTab: () => <div data-stub="settings" /> }));
vi.mock("@/components/setup/ci-token-dialog", () => ({
  CiTokenCard: () => <div data-stub="ci-token-card" />,
}));
vi.mock("./conda-allowlist-summary", () => ({
  CondaAllowlistSummary: ({ onOpen }: { onOpen: () => void }) => (
    <button type="button" onClick={onOpen}>
      Allowlist: on, 2 entries
    </button>
  ),
}));
vi.mock("./maven-component-list", () => ({ MavenComponentList: () => <div data-stub="maven" /> }));
vi.mock("./docker-tag-list", () => ({
  // Interactive stand-in: renders one row per supplied tag and exposes the
  // component's callbacks as buttons so tests can exercise the Docker
  // grouped view's behavior (detail lookup, scan, page-size change) without
  // pulling in the real table.
  DockerTagList: (props: {
    tags?: Array<{ id: string; image: string; tag: string }>;
    onTagClick?: (tag: unknown) => void;
    onScan?: (tag: unknown) => void;
    onPageSizeChange?: (size: number) => void;
  }) => {
    const first = props.tags?.[0];
    return (
      <div data-stub="docker" data-tag-count={props.tags?.length ?? 0}>
        {first && (
          <>
            <button data-testid="stub-tag-click" onClick={() => props.onTagClick?.(first)}>
              {first.image}:{first.tag}
            </button>
            <button data-testid="stub-tag-scan" onClick={() => props.onScan?.(first)}>
              scan
            </button>
          </>
        )}
        <button data-testid="stub-page-size-50" onClick={() => props.onPageSizeChange?.(50)}>
          page-size-50
        </button>
      </div>
    );
  },
}));
vi.mock("./artifact-folder-tree", () => ({ ArtifactFolderTree: () => <div data-stub="folder-tree" /> }));
vi.mock("./artifact-browser-toggle", () => ({
  ArtifactBrowserToggle: () => <div data-stub="ArtifactBrowserToggle" />,
  supportsGrouping: () => false,
  supportsTree: () => h.treeSupported,
  // The real Docker-family set (#418): the grouped-view gate in
  // repo-detail-content keys off it.
  DOCKER_FAMILY_FORMATS: new Set([
    "docker",
    "podman",
    "buildx",
    "oras",
    "helm_oci",
    "wasm_oci",
  ]),
}));
vi.mock("@/components/common/data-table", () => ({
  // Minimal row rendering so tests can open the artifact detail dialog via
  // onRowClick, without pulling in the real table.
  DataTable: ({
    data,
    columns,
    onRowClick,
    onPageSizeChange,
    rowKey,
  }: {
    data?: Array<{ id: string; name: string }>;
    columns?: Array<{
      id: string;
      accessor?: (row: unknown) => unknown;
      cell?: (row: unknown) => React.ReactNode;
    }>;
    onRowClick?: (row: unknown) => void;
    onPageSizeChange?: (size: number) => void;
    rowKey?: (row: { id: string; name: string }) => string;
  }) => (
    <div
      data-stub="DataTable"
      data-columns={(columns ?? []).map((c) => c.id).join(",")}
    >
      {(data ?? []).map((row) => (
        <button
          key={rowKey ? rowKey(row) : row.id}
          data-testid={`stub-row-${row.id}`}
          onClick={() => onRowClick?.(row)}
        >
          {row.name}
        </button>
      ))}
      {/* Every column's accessor value, which is what the real table sorts
          and filters on. */}
      {(data ?? []).map((row) =>
        (columns ?? []).map((c) => (
          <span
            key={`acc-${c.id}-${row.id}`}
            data-testid={`stub-cell-${c.id}-${row.id}`}
          >
            {String(c.accessor?.(row) ?? "")}
          </span>
        )),
      )}
      {/* The real `name` and `version` column cells, so those column
          definitions are covered rather than stubbed away (#768). Only these
          are rendered: the `actions` cell mounts Radix tooltips, which need a
          provider that this suite deliberately does not set up. */}
      {(data ?? []).map((row) => (
        <div key={`name-cell-${row.id}`} data-testid={`stub-name-cell-${row.id}`}>
          {columns?.find((c) => c.id === "name")?.cell?.(row)}
        </div>
      ))}
      {(data ?? []).map((row) => (
        <div
          key={`version-cell-${row.id}`}
          data-testid={`stub-version-cell-${row.id}`}
        >
          {columns?.find((c) => c.id === "version")?.cell?.(row)}
        </div>
      ))}
      <button
        data-testid="stub-table-page-size-50"
        onClick={() => onPageSizeChange?.(50)}
      >
        page-size-50
      </button>
    </div>
  ),
}));
vi.mock("@/components/common/file-upload", () => ({
  FileUpload: () => <div data-stub="FileUpload" />,
}));
vi.mock("@/components/common/copy-button", () => ({
  CopyButton: () => <div data-stub="CopyButton" />,
}));
vi.mock("@/components/common/quarantine-badge", () => ({
  QuarantineBadge: () => <div data-stub="QuarantineBadge" />,
}));
vi.mock("@/components/common/quarantine-banner", () => ({
  QuarantineBanner: () => <div data-stub="QuarantineBanner" />,
}));

import { RepoDetailContent } from "./repo-detail-content";
import { artifactsApi } from "@/lib/api/artifacts";
import { securityApi } from "@/lib/api/security";

describe("RepoDetailContent tab strip", () => {
  beforeEach(() => {
    cleanup();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders every repo-detail tab with a leading icon", () => {
    render(<RepoDetailContent repoKey="demo" />);

    const tabs = screen.getAllByRole("tab");
    // artifacts, packages, setup, upload, members, security, notifications,
    // settings, labels
    expect(tabs.length).toBeGreaterThanOrEqual(7);

    const tabsWithoutIcon = tabs
      .filter((tab) => tab.querySelector("svg") === null)
      .map((tab) => tab.textContent?.trim() || "(unlabeled)");

    expect(
      tabsWithoutIcon,
      `every tab should render a leading icon, but these did not: ${tabsWithoutIcon.join(", ")}`,
    ).toEqual([]);
  });
});

describe("RepoDetailContent PyPI Tracks tab (#1066)", () => {
  const tracksTab = () => screen.queryByRole("tab", { name: /tracks/i });

  beforeEach(() => {
    cleanup();
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
    repository.repo_type = "virtual";
  });

  // The backend only accepts tracks declarations on the hosted repository
  // that owns the project, so the tab must be on local and staging repos.
  it.each(["local", "staging"])("shows the tab on a %s PyPI repository", (repoType) => {
    repository.format = "pypi";
    repository.repo_type = repoType;
    render(<RepoDetailContent repoKey="demo" />);
    expect(tracksTab()).not.toBeNull();
  });

  it.each(["virtual", "remote"])("hides the tab on a %s PyPI repository", (repoType) => {
    repository.format = "pypi";
    repository.repo_type = repoType;
    render(<RepoDetailContent repoKey="demo" />);
    expect(tracksTab()).toBeNull();
  });

  it("hides the tab on a local repository of another format", () => {
    repository.format = "npm";
    repository.repo_type = "local";
    render(<RepoDetailContent repoKey="demo" />);
    expect(tracksTab()).toBeNull();
  });
});

describe("RepoDetailContent visibility badge (#839)", () => {
  const mutable = repository as { visibility?: string; is_public?: boolean };
  afterEach(() => {
    cleanup();
    delete mutable.visibility;
    delete mutable.is_public;
  });

  // Both header variants (panel and standalone page) render the badge.
  it.each([false, true])(
    "labels an internal repository Internal, not Private (standalone=%s)",
    (standalone) => {
      mutable.visibility = "internal";
      render(<RepoDetailContent repoKey="demo" standalone={standalone} />);
      expect(screen.getByText("Internal")).toBeTruthy();
      expect(screen.queryByText("Private")).toBeNull();
    },
  );

  it("falls back to the legacy boolean when the backend omits visibility", () => {
    mutable.is_public = true;
    render(<RepoDetailContent repoKey="demo" />);
    expect(screen.getByText("Public")).toBeTruthy();
  });
});

describe("RepoDetailContent Upload tab (#1397)", () => {
  beforeEach(() => {
    cleanup();
    repository.repo_type = "local";
  });
  afterEach(() => {
    cleanup();
    repository.repo_type = "virtual";
  });

  it("keeps the upload mounted while another tab is open", async () => {
    const { container } = render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /upload/i }));
    const upload = container.querySelector('[data-stub="FileUpload"]');
    expect(upload).toBeVisible();

    await userEvent.click(screen.getByRole("tab", { name: /setup/i }));
    expect(container.querySelector('[data-stub="FileUpload"]')).toBe(upload);
    expect(upload).not.toBeVisible();
  });
});

describe("RepoDetailContent Setup tab (#560)", () => {
  beforeEach(() => {
    cleanup();
    repository.format = "generic";
    // Only a hosted repository shows the upload step (#1454).
    repository.repo_type = "local";
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
    repository.repo_type = "virtual";
  });

  it("exposes a Setup tab that renders the per-repo setup guide", async () => {
    render(<RepoDetailContent repoKey="demo" />);

    const setupTab = screen.getByRole("tab", { name: /setup/i });
    expect(setupTab).toBeTruthy();

    await userEvent.click(setupTab);
    expect(setupTab).toHaveAttribute("aria-selected", "true");

    // A generic repo renders flat, curl-based steps that embed the repo key,
    // proving the guide is wired to *this* repository, not the central page.
    expect(
      await screen.findByRole("heading", { name: /Upload an artifact/i }),
    ).toBeTruthy();
    const repoScopedSnippets = screen.getAllByText(
      (_, el) =>
        el?.tagName === "CODE" &&
        (el.textContent ?? "").includes("repositories/demo/"),
    );
    expect(repoScopedSnippets.length).toBeGreaterThan(0);
  });

  it("offers an instance admin the CI token flow on the Setup tab (artifact-keeper#6944)", async () => {
    render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /setup/i }));
    expect(document.querySelector('[data-stub="ci-token-card"]')).not.toBeNull();
  });
});

describe("RepoDetailContent default primary tab (#2793)", () => {
  beforeEach(() => {
    cleanup();
    repository.format = "generic";
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
  });

  it("defaults RAW/Generic repositories to the Artifacts tab", () => {
    repository.format = "generic";
    render(<RepoDetailContent repoKey="demo" />);

    expect(screen.getByRole("tab", { name: /artifacts/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: /packages/i })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    // Active panel is the artifact browser (its stubbed row is mounted).
    expect(screen.getByTestId("stub-row-a1")).toBeInTheDocument();
  });

  it("caps and middle-elides the artifact name column (#768)", () => {
    repository.format = "generic";
    render(<RepoDetailContent repoKey="demo" />);

    const cell = screen.getByTestId("stub-name-cell-a1");

    // The width cap is the fix: uncapped, `whitespace-nowrap` cells made the
    // column as wide as the longest filename, pushing the table past the
    // detail panel where an `overflow-x: hidden` viewport clipped it beyond
    // reach. Asserted as a class because jsdom does no layout.
    const capped = cell.querySelector(".max-w-\\[360px\\]");
    expect(capped).not.toBeNull();

    // Routed through MiddleEllipsis, which exposes the untruncated name as the
    // native tooltip so nothing is lost to the elision.
    expect(cell.querySelector("[title]")).toHaveAttribute(
      "title",
      artifactFixture.name,
    );
  });

  it("defaults package-oriented (Maven) repositories to the Packages tab", () => {
    repository.format = "maven";
    render(<RepoDetailContent repoKey="demo" />);

    expect(screen.getByRole("tab", { name: /packages/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: /artifacts/i })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    // Active panel is the Packages view (stubbed), not the artifact browser.
    expect(document.querySelector('[data-stub="packages"]')).toBeInTheDocument();
  });

  it("labels the catalog tab Servers for an MCP repository", () => {
    repository.format = "mcp";
    render(<RepoDetailContent repoKey="demo" />);

    expect(screen.getByRole("tab", { name: /servers/i })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /^packages$/i })).toBeNull();
    repository.format = "generic";
  });
});

describe("RepoDetailContent artifact detail dialog — Versions tab (#571)", () => {
  beforeEach(() => {
    cleanup();
    repository.versioning_enabled = false;
    repository.format = "generic";
  });
  afterEach(() => {
    cleanup();
    repository.versioning_enabled = false;
    repository.format = "generic";
  });

  async function openDetailDialog() {
    render(<RepoDetailContent repoKey="demo" />);
    // The artifact row lives on the Artifacts tab. For package-oriented formats
    // (e.g. maven) that tab is no longer the default (#2793), so select it
    // explicitly before opening the detail dialog.
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));
    const row = await screen.findByTestId("stub-row-a1", {}, { timeout: 2000 });
    row.click();
    // The dialog tablist renders synchronously once selectedArtifact is set.
    return await screen.findByText("Artifact Details", {}, { timeout: 2000 }).catch(() => null);
  }

  it("does not offer a Versions tab when the repository has versioning disabled", async () => {
    await openDetailDialog();
    expect(screen.queryByRole("tab", { name: /versions/i })).toBeNull();
    // The regular Details tab is still there — existing dialog unaffected.
    expect(screen.getAllByRole("tab", { name: /details/i }).length).toBeGreaterThan(0);
  });

  it("offers a Versions tab when versioning is enabled on a generic repository", async () => {
    repository.versioning_enabled = true;
    await openDetailDialog();
    expect(screen.getByRole("tab", { name: /versions/i })).toBeTruthy();
  });

  it("hides the Versions tab for formats without first-class versioning even if the flag is set", async () => {
    repository.versioning_enabled = true;
    repository.format = "maven";
    await openDetailDialog();
    expect(screen.queryByRole("tab", { name: /versions/i })).toBeNull();
  });
});

describe("RepoDetailContent artifact detail dialog — Analysis tab (#4033)", () => {
  beforeEach(() => {
    cleanup();
    repository.format = "generic";
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
  });

  async function openDetailDialog() {
    render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));
    const row = await screen.findByTestId("stub-row-a1", {}, { timeout: 2000 });
    row.click();
    return await screen.findByText("Artifact Details", {}, { timeout: 2000 }).catch(() => null);
  }

  it.each(["conda", "conda_native", "npm", "pypi", "rpm", "debian"] as const)(
    "offers an Analysis tab in a %s repository",
    async (format) => {
      repository.format = format;
      await openDetailDialog();
      expect(screen.getByRole("tab", { name: /analysis/i })).toBeTruthy();
    },
  );

  it.each(["maven", "generic", "docker"] as const)(
    "hides the Analysis tab in a %s repository — the existing dialog is unchanged",
    async (format) => {
      repository.format = format;
      await openDetailDialog();
      expect(screen.queryByRole("tab", { name: /analysis/i })).toBeNull();
      expect(screen.getAllByRole("tab", { name: /details/i }).length).toBeGreaterThan(0);
    },
  );
});

describe("RepoDetailContent flat view classifier column (#474)", () => {
  beforeEach(() => {
    cleanup();
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
  });

  async function renderArtifactsTab() {
    render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));
    return await screen.findByText("", { selector: '[data-stub="DataTable"]' });
  }

  it("adds a classifier/extension column for maven-family repos", async () => {
    repository.format = "maven";
    const table = await renderArtifactsTab();
    expect(table.getAttribute("data-columns")?.split(",")).toContain(
      "classifier",
    );
  });

  it("omits the classifier column for non-Maven formats", async () => {
    repository.format = "generic";
    const table = await renderArtifactsTab();
    expect(table.getAttribute("data-columns")?.split(",")).not.toContain(
      "classifier",
    );
  });

  it("adds subdir and build columns for conda repos", async () => {
    repository.format = "conda";
    const table = await renderArtifactsTab();
    const cols = table.getAttribute("data-columns")?.split(",");
    expect(cols).toContain("subdir");
    expect(cols).toContain("build");
  });

  it("omits the conda columns for other formats", async () => {
    repository.format = "generic";
    const table = await renderArtifactsTab();
    expect(table.getAttribute("data-columns")?.split(",")).not.toContain("subdir");
  });
});

describe("RepoDetailContent artifact detail dialog — Last downloaded (#472)", () => {
  beforeEach(() => {
    cleanup();
    repository.format = "generic";
    h.artifactStats = null;
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
    h.artifactStats = null;
  });

  async function openDetailDialog() {
    render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));
    const row = await screen.findByTestId("stub-row-a1", {}, { timeout: 2000 });
    row.click();
    return await screen.findByRole("dialog", {}, { timeout: 2000 });
  }

  it("shows the last-downloaded timestamp when the stats endpoint provides one", async () => {
    h.artifactStats = {
      download_count: 3,
      last_downloaded: "2026-08-01T12:30:00Z",
    };
    const dialog = await openDetailDialog();
    expect(within(dialog).getByText("Last downloaded")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        new Date("2026-08-01T12:30:00Z").toLocaleString(),
      ),
    ).toBeInTheDocument();
    // The download count row from the artifact payload is kept.
    expect(within(dialog).getByText("Downloads")).toBeInTheDocument();
  });

  it("hides the row when stats are unavailable (fetch failure / older backend)", async () => {
    h.artifactStats = null;
    const dialog = await openDetailDialog();
    expect(within(dialog).queryByText("Last downloaded")).toBeNull();
    expect(within(dialog).getByText("Downloads")).toBeInTheDocument();
  });

  it("hides the row when the artifact was never downloaded", async () => {
    h.artifactStats = { download_count: 0, last_downloaded: null };
    const dialog = await openDetailDialog();
    expect(within(dialog).queryByText("Last downloaded")).toBeNull();
  });
});

describe("RepoDetailContent artifact detail dialog, Uploaded by (#472)", () => {
  const originalType = repository.repo_type;
  beforeEach(() => {
    cleanup();
    repository.repo_type = "local";
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
    repository.repo_type = originalType;
    h.artifactDetail = undefined;
    artifactFixture.uploaded_by_username = undefined;
  });

  async function openDetailDialog() {
    render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));
    const row = await screen.findByTestId("stub-row-a1", {}, { timeout: 2000 });
    row.click();
    return await screen.findByRole("dialog", {}, { timeout: 2000 });
  }

  it("names the uploader of a hosted Maven artifact from the by-id response", async () => {
    repository.format = "maven";
    h.artifactDetail = { ...artifactFixture, uploaded_by_username: "ci-publisher" };
    const dialog = await openDetailDialog();
    const label = within(dialog).getByText("Uploaded by");
    expect(label.parentElement).toHaveTextContent("Uploaded byci-publisher");
  });

  it("falls back to the listing row when the by-id response has not arrived", async () => {
    artifactFixture.uploaded_by_username = "ci-publisher";
    const dialog = await openDetailDialog();
    expect(within(dialog).getByText("ci-publisher")).toBeInTheDocument();
  });

  it("shows no row when the backend names no uploader", async () => {
    h.artifactDetail = { ...artifactFixture, uploaded_by_username: null };
    const dialog = await openDetailDialog();
    expect(within(dialog).queryByText("Uploaded by")).toBeNull();
    expect(within(dialog).getByText("Created")).toBeInTheDocument();
  });

  it("shows no row for an empty uploader name", async () => {
    h.artifactDetail = { ...artifactFixture, uploaded_by_username: "" };
    const dialog = await openDetailDialog();
    expect(within(dialog).queryByText("Uploaded by")).toBeNull();
  });
});

describe("RepoDetailContent artifact detail dialog — Origin (#914)", () => {
  beforeEach(() => {
    cleanup();
    repository.format = "generic";
    h.artifactDetail = undefined;
    h.artifactDetailEnabled = undefined;
  });
  afterEach(() => {
    cleanup();
    h.artifactDetail = undefined;
    h.artifactDetailEnabled = undefined;
  });

  async function openDetailDialog() {
    render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));
    const row = await screen.findByTestId("stub-row-a1", {}, { timeout: 2000 });
    row.click();
    return await screen.findByRole("dialog", {}, { timeout: 2000 });
  }

  it("fetches the artifact by id and shows a promoted copy as originally from its source repository", async () => {
    h.artifactDetail = {
      ...artifactFixture,
      origin: {
        kind: "proxy",
        raw_kind: "proxy",
        repository_key: "npm-remote",
        upstream_url: "https://registry.npmjs.org",
      },
    };
    const dialog = await openDetailDialog();
    expect(h.artifactDetailEnabled).toBe(true);
    const origin = within(dialog).getByTestId("artifact-origin");
    expect(within(origin).getByText("Fetched from upstream through a proxy")).toBeInTheDocument();
    expect(origin).toHaveTextContent("Originally from npm-remote");
    expect(within(origin).getByText("https://registry.npmjs.org")).toBeInTheDocument();
  });

  it("shows nothing when the backend returns no origin (older backend)", async () => {
    h.artifactDetail = { ...artifactFixture, origin: null };
    const dialog = await openDetailDialog();
    expect(within(dialog).queryByTestId("artifact-origin")).toBeNull();
    // The rest of the dialog is unaffected.
    expect(within(dialog).getByText("SHA-256")).toBeInTheDocument();
  });

  it("shows the conda package fields and attestation from the by-id record", async () => {
    repository.format = "conda";
    h.artifactDetail = {
      ...artifactFixture,
      uploaded_by_username: "ci-publisher",
      metadata: {
        license: "MIT",
        attestation: { mediaType: "bundle" },
        attestation_verification: { verified: true, method: "sigstore-key", key_fingerprint: "SHA256:k" },
      },
    };
    try {
      const dialog = await openDetailDialog();
      expect(within(dialog).getAllByText("ci-publisher")).toHaveLength(1);
      expect(within(dialog).getByTestId("conda-package")).not.toHaveTextContent("ci-publisher");
      expect(within(dialog).getByTestId("artifact-attestation")).toHaveTextContent("Verified");
    } finally {
      repository.format = "generic";
    }
  });

  it("links admins to the download audit filtered to this artifact", async () => {
    const dialog = await openDetailDialog();
    expect(
      within(dialog).getByRole("link", { name: "View who downloaded this artifact" }),
    ).toHaveAttribute("href", "/downloads?artifact_id=a1");
  });

  it("does not show the conda blocks for other formats", async () => {
    h.artifactDetail = { ...artifactFixture, metadata: { attestation: {} } };
    const dialog = await openDetailDialog();
    expect(within(dialog).queryByTestId("artifact-attestation")).toBeNull();
  });
});

describe("RepoDetailContent Docker grouped view (#330 / ak#1336)", () => {
  beforeEach(() => {
    cleanup();
    repository.format = "docker";
    repository.repo_type = "local";
    h.searchParams = new URLSearchParams("view=grouped");
    h.artifactsQueryKeys = [];
    h.artifactsQueryFns = [];
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
    repository.repo_type = "virtual";
    h.searchParams = new URLSearchParams();
    h.artifactsQueryKeys = [];
    h.artifactsQueryFns = [];
  });

  async function renderDockerGrouped() {
    render(<RepoDetailContent repoKey="demo" />);
    // Docker is not a package-oriented format, but select the Artifacts tab
    // explicitly so the test does not depend on the default-tab heuristic.
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));
    return await screen.findByTestId("stub-tag-click", {}, { timeout: 2000 });
  }

  it("requests the server-side docker_tag rollup and passes its rows through", async () => {
    await renderDockerGrouped();

    // The grouped query is labelled and parametrized for the docker_tag
    // rollup rather than the flat list.
    const lastKey = h.artifactsQueryKeys.at(-1) as unknown[];
    expect(lastKey).toContain("grouped:docker");
    // The stub received the rollup rows from the response's docker_tags array.
    expect(screen.getByTestId("stub-tag-click")).toHaveTextContent("library/node:14");
  });

  // #418: every Docker-family OCI format gates into the same server-side
  // docker_tag rollup, not just plain `docker`.
  it.each(["podman", "buildx", "oras", "helm_oci", "wasm_oci"])(
    "requests group_by=docker_tag for Docker-family format %s",
    async (format) => {
      repository.format = format;
      await renderDockerGrouped();

      const lastKey = h.artifactsQueryKeys.at(-1) as unknown[];
      expect(lastKey).toContain("grouped:docker");
      // The useQuery mock records the queryFn without running it; run it to
      // observe the request the component would actually issue.
      h.artifactsQueryFns.at(-1)?.();
      expect(artifactsApi.listGrouped).toHaveBeenCalledWith(
        "demo",
        expect.objectContaining({ group_by: "docker_tag" }),
      );
    },
  );

  it("resolves a tag click to the manifest via its deterministic v2 path", async () => {
    await renderDockerGrouped();

    await userEvent.click(screen.getByTestId("stub-tag-click"));

    // v2/{image}/manifests/{tag} — the path the OCI push handler composes.
    expect(artifactsApi.get).toHaveBeenCalledWith(
      "demo",
      "v2/library/node/manifests/14",
    );
    // …and the resolved manifest opens the same detail dialog as flat view
    // (its title is the artifact name, per DialogTitle in the component).
    const dialog = await screen.findByRole("dialog", {}, { timeout: 2000 });
    expect(dialog).toHaveTextContent("14");
    expect(
      await screen.findAllByRole("tab", { name: /details/i }),
    ).not.toHaveLength(0);
  });

  it("triggers a scan for the tag's manifest artifact id", async () => {
    await renderDockerGrouped();

    await userEvent.click(screen.getByTestId("stub-tag-scan"));

    expect(securityApi.triggerScan).toHaveBeenCalledWith({
      artifact_id: "tag-artifact-1",
    });
    // The list of scans is asked again, so an open Security tab shows the scan (#1373).
    h.lastMutation?.onSuccess?.({ message: "", artifacts_queued: 1 }, "tag-artifact-1");
    expect(h.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["security", "artifact-scans", "tag-artifact-1"],
    });
  });

  it("says why Scan All queued nothing (#1461)", async () => {
    await renderDockerGrouped();

    await userEvent.click(screen.getByRole("button", { name: "Scan All" }));
    h.lastMutation?.onSuccess?.({ message: "0 artifacts", artifacts_queued: 0 }, undefined);

    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("no stored artifacts"),
    );
  });

  it("changing the page size resets to page 1 with the new size", async () => {
    await renderDockerGrouped();

    await userEvent.click(screen.getByTestId("stub-page-size-50"));

    // ["artifacts", repoKey, searchQuery, page, pageSize, mode]
    const lastKey = h.artifactsQueryKeys.at(-1) as unknown[];
    expect(lastKey[3]).toBe(1);
    expect(lastKey[4]).toBe(50);
  });

  it("asks for an exact total so the pagination bar does not grow with the page", async () => {
    await renderDockerGrouped();

    // The useQuery mock records the queryFn without running it; run it here to
    // observe the request the component would actually issue.
    h.artifactsQueryFns.at(-1)?.();

    // The pagination bar renders `pagination.total` verbatim. Without
    // `count=exact` the backend returns a lower bound (offset + rows +
    // has_more), which reads as "1-20 of 21" then "21-40 of 41" (ak#2520).
    expect(artifactsApi.listGrouped).toHaveBeenCalledWith(
      "demo",
      expect.objectContaining({ count: "exact" }),
    );
  });
});

describe("RepoDetailContent tree view search (#850)", () => {
  beforeEach(() => {
    cleanup();
    repository.format = "generic";
    h.treeSupported = true;
    h.searchParams = new URLSearchParams("view=tree");
    h.artifactsQueryEnabled = [];
  });
  afterEach(() => {
    cleanup();
    h.treeSupported = false;
    h.searchParams = new URLSearchParams();
    h.artifactsQueryEnabled = [];
  });

  it("shows the lazy folder tree and skips the artifact list until a search is typed", async () => {
    const { container } = render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));

    expect(container.querySelector('[data-stub="folder-tree"]')).not.toBeNull();
    expect(container.querySelector('[data-stub="DataTable"]')).toBeNull();
    expect(h.artifactsQueryEnabled.at(-1)).toBe(false);
  });

  it("switches to the paginated server-side results table while searching", async () => {
    const { container } = render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));

    await userEvent.type(screen.getByPlaceholderText("Search artifacts..."), "config");

    // The search runs as the ordinary list query, not a tree built from one page.
    expect(h.artifactsQueryEnabled.at(-1)).toBe(true);
    const lastKey = h.artifactsQueryKeys.at(-1) as unknown[];
    expect(lastKey[2]).toBe("config");
    expect(lastKey[3]).toBe(1);
    expect(container.querySelector('[data-stub="folder-tree"]')).toBeNull();
    expect(container.querySelector('[data-stub="DataTable"]')).not.toBeNull();

    // The results table paginates like flat view: a new page size restarts at page 1.
    await userEvent.click(screen.getByTestId("stub-table-page-size-50"));
    const resized = h.artifactsQueryKeys.at(-1) as unknown[];
    expect(resized[3]).toBe(1);
    expect(resized[4]).toBe(50);

    // A result row opens the artifact detail dialog, as in flat view.
    await userEvent.click(screen.getByTestId("stub-row-a1"));
    expect(await screen.findByRole("dialog", {}, { timeout: 2000 })).toHaveTextContent(
      "config.yaml",
    );
  });
});

describe("RepoDetailContent header storage backend (#918)", () => {
  const original = repository.storage_backend;
  beforeEach(() => cleanup());
  afterEach(() => {
    cleanup();
    repository.storage_backend = original;
  });

  it.each([true, false])(
    "shows a human label for a known backend (standalone=%s)",
    (standalone) => {
      repository.storage_backend = { known: true, value: "s3" };
      render(<RepoDetailContent repoKey="demo" standalone={standalone} />);
      expect(screen.getByText("Storage: S3")).toBeInTheDocument();
    },
  );

  it("renders an unknown backend verbatim", () => {
    repository.storage_backend = { known: false, value: "minio-legacy" };
    render(<RepoDetailContent repoKey="demo" />);
    expect(screen.getByText("Storage: minio-legacy")).toBeInTheDocument();
  });

  it("shows nothing when the backend does not report one", () => {
    repository.storage_backend = undefined;
    render(<RepoDetailContent repoKey="demo" standalone />);
    expect(screen.queryByText(/^Storage:/)).not.toBeInTheDocument();
  });
});

describe("RepoDetailContent header Cache-only badge (#1094)", () => {
  const originalType = repository.repo_type;
  const CACHE_ONLY = { repository_key: "demo", upstream_mode: "online", effective_upstream_mode: "cache_only" };
  beforeEach(() => cleanup());
  afterEach(() => {
    cleanup();
    repository.repo_type = originalType;
    h.upstreamMode = undefined;
    h.upstreamModeEnabled = undefined;
  });

  it.each([true, false])(
    "badges a Remote whose effective mode is cache-only (standalone=%s)",
    (standalone) => {
      repository.repo_type = "remote";
      h.upstreamMode = CACHE_ONLY;
      render(<RepoDetailContent repoKey="demo" standalone={standalone} />);
      const badge = screen.getByText("Cache-only");
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveAccessibleName(/cache miss returns 404/);
    },
  );

  it("shows nothing for an online Remote or a backend without upstream mode", () => {
    repository.repo_type = "remote";
    h.upstreamMode = { ...CACHE_ONLY, effective_upstream_mode: "online" };
    render(<RepoDetailContent repoKey="demo" standalone />);
    expect(screen.queryByText("Cache-only")).not.toBeInTheDocument();
    cleanup();
    h.upstreamMode = null;
    render(<RepoDetailContent repoKey="demo" standalone />);
    expect(screen.queryByText("Cache-only")).not.toBeInTheDocument();
  });

  it("does not read the mode of a non-Remote", () => {
    h.upstreamMode = CACHE_ONLY;
    render(<RepoDetailContent repoKey="demo" standalone />);
    expect(h.upstreamModeEnabled).toBe(false);
    expect(screen.queryByText("Cache-only")).not.toBeInTheDocument();
  });
});

describe("RepoDetailContent allowlist summary (#971)", () => {
  beforeEach(() => cleanup());
  afterEach(() => cleanup());

  it("opens the Settings tab, where admins edit the allowlist", async () => {
    render(<RepoDetailContent repoKey="demo" />);
    expect(screen.getByRole("tab", { name: /settings/i })).toHaveAttribute("aria-selected", "false");
    await userEvent.click(screen.getByRole("button", { name: "Allowlist: on, 2 entries" }));
    expect(screen.getByRole("tab", { name: /settings/i })).toHaveAttribute("aria-selected", "true");
  });
});

/**
 * A proxy-cached Maven row carries no `version`: the cache catalog has no
 * column for one, so every file in a mirrored Maven repository showed a dash
 * where the version belongs. The column falls back to the GAV coordinates,
 * which prefer the backend-parsed metadata (#482) and parse the path second.
 */
describe("RepoDetailContent flat Maven version column", () => {
  beforeEach(() => {
    cleanup();
    h.searchParams = new URLSearchParams("view=flat");
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
    artifactFixture.path = "team/config.yaml";
    delete (artifactFixture as { version?: string }).version;
    delete (artifactFixture as { metadata?: Record<string, unknown> }).metadata;
    h.searchParams = new URLSearchParams();
  });

  async function renderFlat() {
    render(<RepoDetailContent repoKey="demo" />);
    await userEvent.click(screen.getByRole("tab", { name: /artifacts/i }));
  }

  it("falls back to the Maven path version when the row carries none", async () => {
    repository.format = "maven";
    artifactFixture.path = "com/example/lib/1.0/lib-1.0.jar";
    await renderFlat();

    expect(screen.getByTestId("stub-cell-version-a1")).toHaveTextContent("1.0");
    // The cell renders the fallback too, not just the sort key.
    expect(screen.getByTestId("stub-version-cell-a1")).toHaveTextContent("1.0");
  });

  it("prefers the backend-parsed metadata over the path", async () => {
    repository.format = "maven";
    artifactFixture.path = "com/example/lib/1.0/lib-1.0.jar";
    (artifactFixture as { metadata?: Record<string, unknown> }).metadata = {
      groupId: "com.example",
      artifactId: "lib",
      version: "2.0",
    };
    await renderFlat();

    expect(screen.getByTestId("stub-cell-version-a1")).toHaveTextContent("2.0");
  });

  it("keeps the row's own version when the backend sent one", async () => {
    repository.format = "maven";
    artifactFixture.path = "com/example/lib/1.0/lib-1.0.jar";
    (artifactFixture as { version?: string }).version = "9.9";
    await renderFlat();

    expect(screen.getByTestId("stub-cell-version-a1")).toHaveTextContent("9.9");
  });

  it("leaves a non-Maven repository's version empty", async () => {
    repository.format = "generic";
    await renderFlat();

    expect(screen.getByTestId("stub-cell-version-a1")).toBeEmptyDOMElement();
    expect(screen.getByTestId("stub-version-cell-a1")).toHaveTextContent("-");
  });

  it("shows a dash for a Maven path with no parseable version", async () => {
    repository.format = "maven";
    artifactFixture.path = "notes.txt";
    await renderFlat();

    expect(screen.getByTestId("stub-version-cell-a1")).toHaveTextContent("-");
  });
});

describe("RepoDetailContent - untrusted repository description (#1107)", () => {
  beforeEach(() => cleanup());
  afterEach(() => {
    cleanup();
    delete (repository as { description?: string }).description;
  });

  it("shows hidden and bidi characters in the description visibly", () => {
    (repository as { description?: string }).description =
      "RT15 repo \u202efdp.exe \u200bzw \u0007";
    const { container } = render(<RepoDetailContent repoKey="demo" />);

    expect(screen.getAllByText("RT15 repo [U+202E]fdp.exe [U+200B]zw [U+0007]").length).toBeGreaterThan(0);
    expect(container.textContent).not.toMatch(/[\u202e\u200b\u0007]/);
  });

  it("cuts an over-long description and keeps the whole text in a tooltip", () => {
    const long = Array.from({ length: 100 }, () => "a long description").join(" ");
    (repository as { description?: string }).description = long;
    render(<RepoDetailContent repoKey="demo" />);

    const shown = screen.getAllByTitle(long);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown[0].textContent?.endsWith("…")).toBe(true);
  });
});

describe("RepoDetailContent - Environments tab (#1037)", () => {
  const envsTab = () => screen.queryByRole("tab", { name: /environments/i });

  beforeEach(() => {
    cleanup();
    h.environments = undefined;
    h.environmentsEnabled = [];
  });
  afterEach(() => {
    cleanup();
    repository.format = "generic";
    h.environments = undefined;
  });

  it.each(["maven", "gradle", "docker", "helm", "debian", "rpm", "nuget", "go", "generic", "yarn", "pnpm", "bower"])(
    "hides the tab on a %s repository that has no registered environment",
    (format) => {
      repository.format = format;
      render(<RepoDetailContent repoKey="demo" />);
      expect(envsTab()).toBeNull();
    },
  );

  it.each(["conda", "conda_native", "npm", "cargo", "pypi", "poetry", "jupyter"])(
    "shows the tab on a %s repository",
    (format) => {
      repository.format = format;
      render(<RepoDetailContent repoKey="demo" />);
      expect(envsTab()).not.toBeNull();
    },
  );

  it("keeps the tab on an unrelated repository that already holds an environment", () => {
    repository.format = "maven";
    h.environments = [{ id: "env-1", name: "pinned" }];
    render(<RepoDetailContent repoKey="demo" />);
    expect(envsTab()).not.toBeNull();
  });

  it("only looks up the stored environments when the format does not already decide it", () => {
    repository.format = "npm";
    render(<RepoDetailContent repoKey="demo" />);
    expect(h.environmentsEnabled.every((e) => e === false)).toBe(true);

    cleanup();
    h.environmentsEnabled = [];
    repository.format = "maven";
    render(<RepoDetailContent repoKey="demo" />);
    expect(h.environmentsEnabled.some((e) => e === true)).toBe(true);
  });
});
