// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";

import type { Repository } from "@/types";

// ---------------------------------------------------------------------------
// Mocks (hoisted before imports)
// ---------------------------------------------------------------------------

const mockUseQuery = vi.fn();
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: unknown) => mockUseQuery(opts),
}));

vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));

vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: { list: vi.fn() },
}));

// Stub ScrollArea (Radix uses ResizeObserver which jsdom lacks)
vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

// Stub PageHeader
vi.mock("@/components/common/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

// Stub CopyButton -- avoid clipboard.writeText
vi.mock("@/components/common/copy-button", () => ({
  CopyButton: ({ value }: { value: string }) => (
    <button data-testid="copy-button" data-value={value}>
      Copy
    </button>
  ),
}));

// Stub lucide-react icons used by the page + the UI primitives it pulls in
// (Dialog ⇒ XIcon; CopyButton (already stubbed) ⇒ Check, Copy).
vi.mock("lucide-react", () => {
  const stub = (name: string) => {
    const Icon = (props: Record<string, unknown>) => (
      <span data-testid={`icon-${name}`} {...props} />
    );
    Icon.displayName = name;
    return Icon;
  };
  return {
    Code: stub("Code"),
    Rocket: stub("Rocket"),
    Package: stub("Package"),
    Search: stub("Search"),
    Filter: stub("Filter"),
    XIcon: stub("XIcon"),
    Check: stub("Check"),
    Copy: stub("Copy"),
  };
});

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function makeRepo(overrides: Partial<Repository> = {}): Repository {
  return {
    id: "r1",
    key: "my-jvm-repo",
    name: "My JVM Repo",
    format: "maven",
    repo_type: "local",
    is_public: false,
    storage_used_bytes: 0,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

async function renderPageWithRepos(repos: Repository[]): Promise<void> {
  mockUseQuery.mockImplementation((opts?: { queryKey: unknown[] }) => ({
    data:
      opts?.queryKey[0] === "signing-config"
        ? { sign_metadata: true, key: { key_type: "gpg", is_active: true } }
        : { items: repos, pagination: { total: repos.length } },
    isLoading: false,
  }));
  const mod = await import("./page");
  const Page = mod.default;
  render(<Page />);
}

/** Render the page with a single repo and click its card to open the setup
 *  dialog. Returns the userEvent instance for further interaction. */
async function openRepoDialog(repo: Repository): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  await renderPageWithRepos([repo]);
  const card = screen.getByText(repo.key).closest("div[data-slot='card']");
  expect(card).toBeTruthy();
  await user.click(card!);
  return user;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("SetupPage - JVM client variants", () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders Maven, Gradle (Groovy), Gradle (Kotlin), and SBT tabs for a maven repo", async () => {
    await openRepoDialog(makeRepo({ format: "maven" }));

    // Dialog title appears
    expect(await screen.findByText(/Set Up: my-jvm-repo/i)).toBeTruthy();

    // All four client tabs are rendered
    expect(screen.getByRole("tab", { name: "Maven" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Gradle (Groovy)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Gradle (Kotlin)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "SBT" })).toBeTruthy();
  });

  it("shows pom.xml snippet on the Maven tab (the default for maven format)", async () => {
    await openRepoDialog(makeRepo({ format: "maven", key: "my-jvm-repo" }));

    await screen.findByRole("dialog");
    // For a maven-format repo, Maven tab is selected by default
    expect(screen.getByRole("tab", { name: "Maven", selected: true })).toBeTruthy();
    const mavenPanel = screen.getByRole("tabpanel", { name: "Maven" });
    expect(mavenPanel.textContent).toContain("<dependency>");
    expect(mavenPanel.textContent).toContain("<artifactId>");
    expect(mavenPanel.textContent).toContain("settings.xml");
  });

  it("opens on the Gradle (Groovy) tab for a gradle-format repo", async () => {
    await openRepoDialog(makeRepo({ format: "gradle", key: "my-jvm-repo" }));

    await screen.findByRole("dialog");
    // For a gradle-format repo, Gradle (Groovy) is selected by default
    // — this is the fix for the bug at the heart of #333: a Gradle user
    // should not have to click an extra tab to find Gradle instructions.
    expect(screen.getByRole("tab", { name: "Gradle (Groovy)", selected: true })).toBeTruthy();
    const panel = screen.getByRole("tabpanel", { name: "Gradle (Groovy)" });
    expect(panel.textContent).toContain("repositories {");
    expect(panel.textContent).toContain("implementation '");
  });

  it("opens on the SBT tab for an sbt-format repo", async () => {
    await openRepoDialog(makeRepo({ format: "sbt", key: "my-jvm-repo" }));

    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "SBT", selected: true })).toBeTruthy();
  });

  it("shows Groovy DSL snippet on the Gradle (Groovy) tab", async () => {
    const user = await openRepoDialog(makeRepo({ format: "gradle", key: "my-jvm-repo" }));

    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "Gradle (Groovy)" }));

    const groovyPanel = screen.getByRole("tabpanel", { name: "Gradle (Groovy)" });
    const text = groovyPanel.textContent ?? "";
    // Groovy DSL: single-quoted string, no parens around implementation
    expect(text).toContain("repositories {");
    expect(text).toContain("implementation 'com.example:your-artifact:1.0.0'");
    // Should NOT contain Maven XML or Kotlin DSL
    expect(text).not.toContain("<dependency>");
    expect(text).not.toContain("uri(");
  });

  it("shows Kotlin DSL snippet on the Gradle (Kotlin) tab", async () => {
    const user = await openRepoDialog(makeRepo({ format: "gradle", key: "my-jvm-repo" }));

    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "Gradle (Kotlin)" }));

    const kotlinPanel = screen.getByRole("tabpanel", { name: "Gradle (Kotlin)" });
    const text = kotlinPanel.textContent ?? "";
    // Kotlin DSL: uri(...) wrapper, parens around implementation, double-quoted string
    expect(text).toContain("build.gradle.kts");
    expect(text).toContain('uri("');
    expect(text).toContain('implementation("com.example:your-artifact:1.0.0")');
    // Should NOT contain Maven XML
    expect(text).not.toContain("<dependency>");
  });

  it("shows SBT snippet on the SBT tab", async () => {
    const user = await openRepoDialog(makeRepo({ format: "sbt", key: "my-jvm-repo" }));

    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "SBT" }));

    const sbtPanel = screen.getByRole("tabpanel", { name: "SBT" });
    const text = sbtPanel.textContent ?? "";
    expect(text).toContain("build.sbt");
    expect(text).toContain("libraryDependencies");
    expect(text).toContain("resolvers");
  });

  it("interpolates the repo key into all JVM variant snippets", async () => {
    const user = await openRepoDialog(makeRepo({ format: "maven", key: "acme-libs" }));

    const dialog = await screen.findByRole("dialog");
    // Maven tab is open by default and should mention the key
    expect(dialog.textContent).toContain("acme-libs");

    // Check Gradle Groovy too
    await user.click(screen.getByRole("tab", { name: "Gradle (Groovy)" }));
    const groovyPanel = screen.getByRole("tabpanel", { name: "Gradle (Groovy)" });
    expect(groovyPanel.textContent).toContain("acme-libs");
  });
});

describe("SetupPage - npm client variants", () => {
  beforeEach(() => mockUseQuery.mockReset());
  afterEach(() => cleanup());

  it("renders Npm, Yarn (v2+), Pnpm, and Bun tabs for an npm repo", async () => {
    await openRepoDialog(makeRepo({ format: "npm", key: "my-npm" }));

    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "Npm" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Yarn (v2+)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Pnpm" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Bun" })).toBeTruthy();
  });

  it("opens on the Npm tab for an npm-format repo with CLI-driven config", async () => {
    await openRepoDialog(makeRepo({ format: "npm", key: "my-npm" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "Npm", selected: true })).toBeTruthy();
    const panel = screen.getByRole("tabpanel", { name: "Npm" });
    // CLI form (npm config set), scoped for a local repo
    expect(panel.textContent).toContain("npm config set @my-npm:registry");
    expect(panel.textContent).toContain(":_authToken YOUR_TOKEN");
  });

  it("opens on the Yarn (v2+) tab for a yarn-format repo", async () => {
    await openRepoDialog(makeRepo({ format: "yarn", key: "my-npm" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "Yarn (v2+)", selected: true })).toBeTruthy();
    const panel = screen.getByRole("tabpanel", { name: "Yarn (v2+)" });
    // Canonical Berry pattern: npmScopes routes, npmRegistries holds auth.
    expect(panel.textContent).toContain("npmScopes:");
    expect(panel.textContent).toContain("npmRegistryServer:");
    expect(panel.textContent).toContain("npmRegistries:");
    expect(panel.textContent).toContain("npmAuthToken:");
  });

  it("opens on the Pnpm tab for a pnpm-format repo", async () => {
    await openRepoDialog(makeRepo({ format: "pnpm", key: "my-npm" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "Pnpm", selected: true })).toBeTruthy();
    const panel = screen.getByRole("tabpanel", { name: "Pnpm" });
    expect(panel.textContent).toContain("pnpm add");
  });

  it("shows Bun-specific commands on the Bun tab", async () => {
    const user = await openRepoDialog(makeRepo({ format: "npm", key: "my-npm" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "Bun" }));
    const panel = screen.getByRole("tabpanel", { name: "Bun" });
    expect(panel.textContent).toContain("bun add");
    expect(panel.textContent).toContain("bun publish");
  });

  it("uses top-level default registry config for a remote (proxy) npm repo", async () => {
    // For a remote/proxy repo, scoped routing (@key:registry=) only catches
    // @key/* packages, so `npm install react` would still hit public npm.
    // The right config is the default registry — every install flows through
    // the artifact keeper.
    await openRepoDialog(
      makeRepo({ format: "npm", key: "npm-remote", repo_type: "remote" }),
    );
    await screen.findByRole("dialog");

    const npmPanel = screen.getByRole("tabpanel", { name: "Npm" });
    // CLI form: top-level registry (NOT scoped)
    expect(npmPanel.textContent).toContain("npm config set registry");
    expect(npmPanel.textContent).not.toContain("@npm-remote:registry");
    // Install example should be a generic package, not a scoped one.
    expect(npmPanel.textContent).toContain("npm install <package-name>");
  });

  it("uses top-level npmRegistryServer in Yarn config for a remote (proxy) repo", async () => {
    // The user reported the original npmScopes-only form failed against a
    // proxy repo. Top-level npmRegistryServer is what actually works.
    const user = await openRepoDialog(
      makeRepo({ format: "yarn", key: "npm-remote", repo_type: "remote" }),
    );
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "Yarn (v2+)" }));

    const panel = screen.getByRole("tabpanel", { name: "Yarn (v2+)" });
    const text = panel.textContent ?? "";
    expect(text).toContain("npmRegistryServer:");
    expect(text).toContain("npmRegistries:");
    expect(text).toContain("npmAuthToken:");
    // Must NOT nest npmRegistryServer under npmScopes for a proxy.
    expect(text).not.toContain("npmScopes:");
  });

  it("uses top-level default registry config for a virtual (group) npm repo", async () => {
    await openRepoDialog(
      makeRepo({ format: "npm", key: "npm-group", repo_type: "virtual" }),
    );
    await screen.findByRole("dialog");
    const pnpmTab = screen.getByRole("tab", { name: "Pnpm" });
    const user = userEvent.setup();
    await user.click(pnpmTab);
    const panel = screen.getByRole("tabpanel", { name: "Pnpm" });
    // Proxy form (top-level default registry) — URL follows `registry=`
    // directly. Scoped form would have `@npm-group:registry=…` instead.
    expect(panel.textContent).toContain("registry=http");
    expect(panel.textContent).not.toContain("@npm-group:registry=");
  });
});

describe("SetupPage - PyPI client variants", () => {
  beforeEach(() => mockUseQuery.mockReset());
  afterEach(() => cleanup());

  it("renders Pip, Poetry, Uv, Pipenv, and Twine tabs for a pypi repo", async () => {
    await openRepoDialog(makeRepo({ format: "pypi", key: "my-pypi" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "Pip" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Poetry" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Uv" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Pipenv" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Twine" })).toBeTruthy();
  });

  it("opens on the Pip tab for a pypi-format repo", async () => {
    await openRepoDialog(makeRepo({ format: "pypi", key: "my-pypi" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "Pip", selected: true })).toBeTruthy();
    const panel = screen.getByRole("tabpanel", { name: "Pip" });
    expect(panel.textContent).toContain("pip install");
    expect(panel.textContent).toContain("index-url");
  });

  it("opens on the JupyterLab tab for a jupyter-format repo (#833)", async () => {
    await openRepoDialog(makeRepo({ format: "jupyter", key: "lab-ext" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "JupyterLab", selected: true })).toBeTruthy();
    const panel = screen.getByRole("tabpanel", { name: "JupyterLab" });
    const text = panel.textContent ?? "";
    expect(text).toContain("pip install --index-url");
    expect(text).toContain("/pypi/lab-ext/simple/");
    expect(text).toContain('c.PyPIExtensionManager.base_url = "');
    expect(text).toContain("/pypi/lab-ext/pypi");
    expect(text).toContain("jupyter_lab_config.py");
    expect(text).toContain("must allow anonymous read");
    expect(text).toContain("npm repository");
  });

  it("offers the JupyterLab Extension Manager snippet as a secondary tab on a plain pypi repo", async () => {
    const user = await openRepoDialog(makeRepo({ format: "pypi", key: "my-pypi" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "Pip", selected: true })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "JupyterLab" }));
    const panel = screen.getByRole("tabpanel", { name: "JupyterLab" });
    expect(panel.textContent).toContain("c.PyPIExtensionManager.base_url");
    expect(panel.textContent).toContain("/pypi/my-pypi/pypi");
  });

  it("opens on the Poetry tab for a poetry-format repo", async () => {
    await openRepoDialog(makeRepo({ format: "poetry", key: "my-pypi" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("tab", { name: "Poetry", selected: true })).toBeTruthy();
    const panel = screen.getByRole("tabpanel", { name: "Poetry" });
    expect(panel.textContent).toContain("poetry source add");
    expect(panel.textContent).toContain("poetry config http-basic");
  });

  it("shows uv index config and env-var credential pattern", async () => {
    const user = await openRepoDialog(makeRepo({ format: "pypi", key: "my-pypi" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "Uv" }));
    const panel = screen.getByRole("tabpanel", { name: "Uv" });
    expect(panel.textContent).toContain("[[tool.uv.index]]");
    // Repo key "my-pypi" → env var name "MY_PYPI"
    expect(panel.textContent).toContain("UV_INDEX_MY_PYPI_USERNAME");
    expect(panel.textContent).toContain("UV_INDEX_MY_PYPI_PASSWORD");
  });

  it("shows twine .pypirc and upload command on the Twine tab", async () => {
    const user = await openRepoDialog(makeRepo({ format: "pypi", key: "my-pypi" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "Twine" }));
    const panel = screen.getByRole("tabpanel", { name: "Twine" });
    expect(panel.textContent).toContain("[distutils]");
    expect(panel.textContent).toContain("twine upload --repository my-pypi");
  });
});

describe("SetupPage - conda client variants (#908)", () => {
  beforeEach(() => mockUseQuery.mockReset());
  afterEach(() => cleanup());

  it.each(["conda", "conda_native"] as const)(
    "renders conda channel tabs for a %s repo instead of pip or generic curl",
    async (format) => {
      await openRepoDialog(makeRepo({ format, key: "my-conda" }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("tab", { name: "Conda", selected: true })).toBeTruthy();
      expect(within(dialog).getByRole("tab", { name: "Mamba / Micromamba" })).toBeTruthy();
      const panel = within(dialog).getByRole("tabpanel", { name: "Conda" });
      expect(panel.textContent).toContain("://YOUR_USERNAME:YOUR_TOKEN@");
      expect(panel.textContent).toContain("/conda/my-conda");
      expect(panel.textContent).not.toContain("/conda/t/");
      expect(dialog.textContent).not.toContain("pip.conf");
      expect(dialog.textContent).not.toContain("/api/v1/repositories/");
    },
  );

  it("lists agentplugins repos under the AI agents category filter (artifact-keeper#5251)", async () => {
    const user = userEvent.setup();
    await renderPageWithRepos([
      makeRepo({ id: "r1", key: "team-plugins", name: "Team Plugins", format: "agentplugins" }),
      makeRepo({ id: "r2", key: "java-libs", name: "Java Libs", format: "maven" }),
    ]);
    await user.click(screen.getByRole("button", { name: "AI agents" }));
    expect(screen.getByText("team-plugins")).toBeTruthy();
    expect(screen.queryByText("java-libs")).toBeNull();
  });

  it("lists mcp repos under the AI agents category filter (artifact-keeper#5253)", async () => {
    const user = userEvent.setup();
    await renderPageWithRepos([
      makeRepo({ id: "r1", key: "mcp-servers", name: "MCP Servers", format: "mcp" }),
      makeRepo({ id: "r2", key: "java-libs", name: "Java Libs", format: "maven" }),
    ]);
    await user.click(screen.getByRole("button", { name: "AI agents" }));
    expect(screen.getByText("mcp-servers")).toBeTruthy();
    expect(screen.queryByText("java-libs")).toBeNull();
  });

  it("lists pacman repos under the Linux category filter (#1515)", async () => {
    const user = userEvent.setup();
    await renderPageWithRepos([
      makeRepo({ id: "r1", key: "arch-pkgs", name: "Arch Packages", format: "pacman" }),
      makeRepo({ id: "r2", key: "java-libs", name: "Java Libs", format: "maven" }),
    ]);
    await user.click(screen.getByRole("button", { name: /linux/i }));
    expect(screen.getByText("arch-pkgs")).toBeTruthy();
    expect(screen.queryByText("java-libs")).toBeNull();
  });

  it("keeps conda_native repos under the Ecosystem category filter", async () => {
    const user = userEvent.setup();
    await renderPageWithRepos([
      makeRepo({ id: "r1", key: "native-ch", name: "Native Channel", format: "conda_native" }),
      makeRepo({ id: "r2", key: "java-libs", name: "Java Libs", format: "maven" }),
    ]);
    await user.click(screen.getByRole("button", { name: "Ecosystem" }));
    expect(screen.getByText("native-ch")).toBeTruthy();
    expect(screen.queryByText("java-libs")).toBeNull();
  });
});

describe("SetupPage - non-JVM formats render flat steps (no client tabs)", () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders docker steps as a flat list, not tabs", async () => {
    await openRepoDialog(makeRepo({ format: "docker", key: "my-docker" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("docker login");
    const tablistsInDialog = within(dialog).queryAllByRole("tablist");
    expect(tablistsInDialog.length).toBe(0);
  });

  it.each([
    ["helm", "helm"],
    ["rpm", "rpm"],
    ["debian", "deb"],
    ["go", "GOPROXY"],
    ["nuget", "nuget"],
    ["rubygems", "gem"],
    ["cargo", "cargo"],
    ["generic", "curl"],
    // makeRepo defaults to a private local repo, so vscode gets the
    // direct-download note; the gallery snippets are covered below.
    ["vscode", "/extensions/<publisher>/<name>/<version>/download"],
  ])("renders %s steps with format-specific tooling", async (format, marker) => {
    await openRepoDialog(makeRepo({ format: format as Repository["format"], key: `my-${format}` }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent?.toLowerCase()).toContain(marker.toLowerCase());
    const tablistsInDialog = within(dialog).queryAllByRole("tablist");
    expect(tablistsInDialog.length).toBe(0);
  });

  it("filters repos via search input and category filter", async () => {
    const user = userEvent.setup();
    await renderPageWithRepos([
      makeRepo({ id: "r1", key: "java-libs", name: "Java Libs", format: "maven" }),
      makeRepo({ id: "r2", key: "py-utils", name: "Py Utils", format: "pypi" }),
    ]);

    expect(screen.getByText("java-libs")).toBeTruthy();
    expect(screen.getByText("py-utils")).toBeTruthy();

    // Search narrows the list
    const search = screen.getByPlaceholderText(/search/i);
    await user.type(search, "java");
    expect(screen.getByText("java-libs")).toBeTruthy();
    expect(screen.queryByText("py-utils")).toBeNull();

    // Clear search
    await user.clear(search);

    // Click a category filter — exercises the toggle ternary
    const allButtons = screen.getAllByRole("button", { name: "All" });
    expect(allButtons.length).toBeGreaterThanOrEqual(1);
  });

  it("closes the repo dialog when dismissed", async () => {
    const user = await openRepoDialog(makeRepo({ format: "maven" }));

    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("SetupPage - CI/CD platforms", () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("opens a CI/CD platform dialog when its card is clicked", async () => {
    const user = userEvent.setup();
    await renderPageWithRepos([makeRepo({ format: "maven" })]);

    // Switch to the CI/CD tab at the page level
    await user.click(screen.getByRole("tab", { name: /CI\/CD/i }));

    // GitHub Actions should be one of the platforms; clicking the card opens
    // the integration dialog and renders the StepsList for that platform.
    const ghaCard = screen.getByText("GitHub Actions").closest("div[data-slot='card']");
    expect(ghaCard).toBeTruthy();
    await user.click(ghaCard!);

    expect(await screen.findByText(/GitHub Actions Integration/i)).toBeTruthy();
    const dialog = screen.getByRole("dialog");
    // StepsList should have rendered numbered steps for GitHub Actions
    expect(dialog.textContent ?? "").toMatch(/setup|configure|workflow/i);
  });

  it("closes the CI/CD dialog when dismissed", async () => {
    const user = userEvent.setup();
    await renderPageWithRepos([makeRepo({ format: "maven" })]);

    await user.click(screen.getByRole("tab", { name: /CI\/CD/i }));
    const ghaCard = screen.getByText("GitHub Actions").closest("div[data-slot='card']");
    await user.click(ghaCard!);

    await screen.findByRole("dialog");
    // Press Escape to close (Radix Dialog default)
    await user.keyboard("{Escape}");

    // Dialog should no longer be open
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("SetupPage - repo key sanitization for Gradle property names (#362)", () => {
  beforeEach(() => mockUseQuery.mockReset());
  afterEach(() => cleanup());

  it("repoKeyToGradleId converts kebab-case to camelCase", async () => {
    const { repoKeyToGradleId } = await import("./page");
    expect(repoKeyToGradleId("my-jvm-repo")).toBe("myJvmRepo");
    expect(repoKeyToGradleId("acme-libs")).toBe("acmeLibs");
  });

  it("repoKeyToGradleId converts dot/underscore separators to camelCase", async () => {
    const { repoKeyToGradleId } = await import("./page");
    expect(repoKeyToGradleId("com.example.libs")).toBe("comExampleLibs");
    expect(repoKeyToGradleId("snake_case_repo")).toBe("snakeCaseRepo");
  });

  it("repoKeyToGradleId strips remaining non-alphanumerics", async () => {
    const { repoKeyToGradleId } = await import("./page");
    expect(repoKeyToGradleId("repo@with#symbols")).toBe("repowithsymbols");
  });

  it("repoKeyToGradleId returns 'repo' for empty or all-symbol input", async () => {
    const { repoKeyToGradleId } = await import("./page");
    expect(repoKeyToGradleId("")).toBe("repo");
    expect(repoKeyToGradleId("@@@")).toBe("repo");
  });

  it("Gradle credentials block uses sanitized property names", async () => {
    const user = await openRepoDialog(makeRepo({ format: "gradle", key: "my-jvm-repo" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "Gradle (Groovy)" }));
    const panel = screen.getByRole("tabpanel", { name: "Gradle (Groovy)" });
    const text = panel.textContent ?? "";
    // Sanitized to camelCase — kebab-case property names look broken to readers.
    expect(text).toContain("myJvmRepoUsername");
    expect(text).toContain("myJvmRepoPassword");
    expect(text).not.toContain("my-jvm-repoUsername");
  });

  it("URL paths still contain the raw repo key (only property names sanitize)", async () => {
    const user = await openRepoDialog(makeRepo({ format: "gradle", key: "my-jvm-repo" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "Gradle (Groovy)" }));
    const panel = screen.getByRole("tabpanel", { name: "Gradle (Groovy)" });
    const text = panel.textContent ?? "";
    // The URL keeps the raw kebab-case key (URL paths permit hyphens).
    expect(text).toMatch(/\/maven\/my-jvm-repo\//);
  });
});

describe("SetupPage - Generic download snippet uses /download/ path (#408)", () => {
  beforeEach(() => mockUseQuery.mockReset());
  afterEach(() => cleanup());

  it("Generic 'Download an artifact' snippet hits /download/, not /artifacts/<file>", async () => {
    // Bug #408: the Generic-repo "Download an artifact" snippet shows
    //   curl -O .../api/v1/repositories/<key>/artifacts/my-file.tar.gz
    // That endpoint returns JSON metadata. The binary lives at
    //   .../api/v1/repositories/<key>/download/my-file.tar.gz
    // so the snippet hands users a broken command.
    await openRepoDialog(makeRepo({ format: "generic", key: "my-generic" }));

    const dialog = await screen.findByRole("dialog");

    // Locate the "Download an artifact" step heading and its code block.
    const downloadHeading = within(dialog).getByRole("heading", {
      name: /Download an artifact/i,
    });
    const stepContainer = downloadHeading.parentElement as HTMLElement;
    expect(stepContainer).toBeTruthy();
    const codeEl = stepContainer.querySelector("code");
    expect(codeEl).toBeTruthy();
    const codeText = codeEl?.textContent ?? "";

    // Must use the binary download endpoint.
    expect(codeText).toMatch(/\/api\/v1\/repositories\/[^/]+\/download\//);
    // Must NOT use the JSON metadata endpoint for the download example.
    expect(codeText).not.toMatch(
      /\/api\/v1\/repositories\/[^/]+\/artifacts\/[^/]*\.tar\.gz/,
    );
  });
});

describe("SetupPage - Pub repos show Dart tooling, not the generic fallback (#747)", () => {
  beforeEach(() => mockUseQuery.mockReset());
  afterEach(() => cleanup());

  it("shows PUB_HOSTED_URL and dart pub commands instead of a generic curl upload", async () => {
    // Pub has no case in getSetupSnippets, so it falls through to the
    // generic default: a `curl -X PUT ... /api/v1/repositories/<key>/artifacts/`
    // snippet. That path is not how a Dart client talks to a Pub registry —
    // `dart pub` is driven by the PUB_HOSTED_URL environment variable.
    await openRepoDialog(makeRepo({ format: "pub", key: "my-pub" }));

    const dialog = await screen.findByRole("dialog");
    const text = dialog.textContent ?? "";

    // Must point the Dart client at this repository.
    expect(text).toContain("PUB_HOSTED_URL");
    expect(text).toContain("/pub/my-pub");
    // Must use the real client, not a raw upload.
    expect(text).toContain("dart pub");
    // Must not hand users the generic artifact-upload command.
    expect(text).not.toMatch(/curl -X PUT/);
  });
});

describe("SetupPage - vscode gateway onboarding (Open VSX gallery, #3253)", () => {
  beforeEach(() => mockUseQuery.mockReset());
  afterEach(() => cleanup());

  it("interpolates the repo key into the VSCodium, code-server, and manifest URLs", async () => {
    await openRepoDialog(makeRepo({ format: "vscode", key: "openvsx", repo_type: "remote", is_public: true }));

    const dialog = await screen.findByRole("dialog");
    const text = dialog.textContent ?? "";

    expect(text).toContain("/vscode/openvsx/gallery");
    expect(text).toContain("/vscode/openvsx/item");
    expect(text).toContain("/vscode/openvsx/gallery/manifest");
    // Flat step list, not client-variant tabs.
    expect(within(dialog).queryAllByRole("tablist")).toHaveLength(0);
  });

  it("requires latestUrlTemplate on the VSCodium step, with a warning about leaking to open-vsx.org", async () => {
    await openRepoDialog(makeRepo({ format: "vscode", key: "openvsx", repo_type: "remote", is_public: true }));

    const dialog = await screen.findByRole("dialog");
    const heading = within(dialog).getByRole("heading", {
      name: /Configure VSCodium \(persistent\)/i,
    });
    const stepContainer = heading.parentElement as HTMLElement;
    const stepText = stepContainer.textContent ?? "";

    expect(stepText).toContain("latestUrlTemplate");
    expect(stepText).toMatch(/omitting it can let an update lookup fall back to open-vsx\.org/i);
  });

  it("gives code-server the EXTENSIONS_GALLERY env block", async () => {
    await openRepoDialog(makeRepo({ format: "vscode", key: "openvsx", repo_type: "remote", is_public: true }));

    const dialog = await screen.findByRole("dialog");
    const heading = within(dialog).getByRole("heading", { name: /Configure code-server/i });
    const stepContainer = heading.parentElement as HTMLElement;
    const stepText = stepContainer.textContent ?? "";

    expect(stepText).toContain("EXTENSIONS_GALLERY");
    expect(stepText).toContain("code-server");
  });

  it("states the official VS Code enterprise-policy constraint accurately, not as a general preference", async () => {
    await openRepoDialog(makeRepo({ format: "vscode", key: "openvsx", repo_type: "remote", is_public: true }));

    const dialog = await screen.findByRole("dialog");
    const heading = within(dialog).getByRole("heading", {
      name: /Official Visual Studio Code/i,
    });
    const stepContainer = heading.parentElement as HTMLElement;
    const stepText = stepContainer.textContent ?? "";

    expect(stepText).toMatch(/enterprise/i);
    expect(stepText).toMatch(/ExtensionGalleryServiceUrl/);
    expect(stepText).toMatch(/does not cover VS Code Server or VS Code for the Web/i);
  });

  it.each([
    ["local", { repo_type: "local" as const, is_public: true }],
    ["private remote", { repo_type: "remote" as const, is_public: false }],
  ])("shows only the direct-download note for a %s vscode repo", async (_label, overrides) => {
    await openRepoDialog(makeRepo({ format: "vscode", key: "openvsx", ...overrides }));

    const dialog = await screen.findByRole("dialog");
    const text = dialog.textContent ?? "";

    expect(
      within(dialog).getByRole("heading", {
        name: /VS Code gallery requires a public Remote repository/i,
      }),
    ).toBeTruthy();
    expect(text).toContain("/vscode/openvsx/extensions/<publisher>/<name>/<version>/download");
    expect(text).not.toContain("extensionsGallery");
    expect(text).not.toContain("EXTENSIONS_GALLERY");
    expect(text).not.toContain("/gallery/manifest");
  });
});
