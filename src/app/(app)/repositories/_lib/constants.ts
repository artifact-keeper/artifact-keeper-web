import type { RepositoryFormat, RepositoryType } from "@/types";

export const FORMAT_OPTIONS: { value: RepositoryFormat; label: string; group: string }[] = [
  // Core package managers
  { value: "maven", label: "Maven", group: "Core" },
  { value: "gradle", label: "Gradle", group: "Core" },
  { value: "npm", label: "NPM", group: "Core" },
  { value: "pypi", label: "PyPI", group: "Core" },
  { value: "nuget", label: "NuGet", group: "Core" },
  { value: "go", label: "Go", group: "Core" },
  { value: "cargo", label: "Cargo", group: "Core" },
  { value: "rubygems", label: "RubyGems", group: "Core" },
  { value: "conan", label: "Conan (C/C++)", group: "Core" },
  { value: "composer", label: "Composer (PHP)", group: "Core" },
  { value: "hex", label: "Hex (Erlang/Elixir)", group: "Core" },
  { value: "pub", label: "Pub (Dart)", group: "Core" },
  { value: "sbt", label: "SBT (Scala)", group: "Core" },
  { value: "cran", label: "CRAN (R)", group: "Core" },
  { value: "generic", label: "Generic", group: "Core" },
  // Container / OCI
  { value: "docker", label: "Docker", group: "Container" },
  { value: "helm", label: "Helm", group: "Container" },
  { value: "podman", label: "Podman", group: "Container" },
  { value: "buildx", label: "Buildx", group: "Container" },
  { value: "oras", label: "ORAS", group: "Container" },
  { value: "wasm_oci", label: "WASM OCI", group: "Container" },
  { value: "helm_oci", label: "Helm OCI", group: "Container" },
  { value: "incus", label: "Incus", group: "Container" },
  { value: "lxc", label: "LXC", group: "Container" },
  // Linux distro packages
  { value: "debian", label: "Debian/APT", group: "Linux" },
  { value: "rpm", label: "RPM/YUM", group: "Linux" },
  { value: "alpine", label: "Alpine APK", group: "Linux" },
  { value: "opkg", label: "OPKG", group: "Linux" },
  { value: "pacman", label: "Pacman (Arch Linux)", group: "Linux" },
  // Language ecosystem aliases
  { value: "poetry", label: "Poetry", group: "Ecosystem" },
  { value: "conda", label: "Conda", group: "Ecosystem" },
  { value: "conda_native", label: "Conda Native", group: "Ecosystem" },
  { value: "yarn", label: "Yarn", group: "Ecosystem" },
  { value: "pnpm", label: "PNPM", group: "Ecosystem" },
  { value: "bower", label: "Bower", group: "Ecosystem" },
  { value: "chocolatey", label: "Chocolatey", group: "Ecosystem" },
  { value: "powershell", label: "PowerShell", group: "Ecosystem" },
  { value: "cocoapods", label: "CocoaPods", group: "Ecosystem" },
  { value: "swift", label: "Swift", group: "Ecosystem" },
  // Infrastructure / IaC
  { value: "terraform", label: "Terraform", group: "Infrastructure" },
  { value: "opentofu", label: "OpenTofu", group: "Infrastructure" },
  { value: "chef", label: "Chef", group: "Infrastructure" },
  { value: "puppet", label: "Puppet", group: "Infrastructure" },
  { value: "ansible", label: "Ansible", group: "Infrastructure" },
  { value: "vagrant", label: "Vagrant", group: "Infrastructure" },
  // IDE extensions
  { value: "vscode", label: "VS Code Extensions", group: "Extensions" },
  { value: "jetbrains", label: "JetBrains Plugins", group: "Extensions" },
  // AI coding-agent plugin bundles (Claude Code, Cursor, Codex, VS Code /
  // Copilot), served on /agentplugins/* (artifact-keeper#5251). Hosted only.
  { value: "agentplugins", label: "Agent Plugins", group: "Extensions" },
  // Alias of the PyPI handler (artifact-keeper#3784): prebuilt JupyterLab
  // extensions are pip wheels, so a `jupyter` repo gets the PyPI tabs,
  // package rendering and routes.
  { value: "jupyter", label: "JupyterLab Extensions", group: "Extensions" },
  // MCP server registries (artifact-keeper#5253), served on /mcp/*. The
  // create dialog hides the option when GET /api/v1/formats does not list
  // `mcp` (a backend that predates the format).
  { value: "mcp", label: "MCP Registry", group: "AI Agents" },
  // ML/AI
  { value: "huggingface", label: "HuggingFace", group: "ML/AI" },
  { value: "mlmodel", label: "ML Model", group: "ML/AI" },
  // GitHub release mirrors share the generic download handler.
  { value: "github", label: "GitHub Releases", group: "Other" },
  { value: "mise", label: "mise", group: "Other" },
  { value: "aqua", label: "aqua", group: "Other" },
  // Other
  { value: "gitlfs", label: "Git LFS", group: "Other" },
  { value: "bazel", label: "Bazel", group: "Other" },
  { value: "p2", label: "P2 (Eclipse)", group: "Other" },
  { value: "protobuf", label: "Protobuf (BSR)", group: "Other" },
];

/**
 * Format values the create dialog offers but the list's format filter leaves
 * out (#814). `gradle` is a real, stored format value, but the backend serves
 * it with the Maven handler (`handler_key()` maps Gradle to `maven`, and
 * `GET /api/v1/formats` lists a single Maven entry), the wire format is
 * identical, and Gradle clients normally use a `maven` repository. A separate
 * "Gradle" filter therefore looked like it should list the Maven repositories
 * and instead matched almost nothing. The list endpoint filters on exactly one
 * stored value, so a repository created as `gradle` still appears under
 * "All formats".
 */
export const FILTER_HIDDEN_FORMATS: ReadonlySet<RepositoryFormat> = new Set<RepositoryFormat>([
  "gradle",
]);

/** Grouped format options for the Repositories list filter. */
export const FORMAT_GROUPS = Array.from(
  FORMAT_OPTIONS.filter((o) => !FILTER_HIDDEN_FORMATS.has(o.value)).reduce((map, o) => {
    if (!map.has(o.group)) map.set(o.group, []);
    map.get(o.group)!.push(o);
    return map;
  }, new Map<string, typeof FORMAT_OPTIONS>())
);

/**
 * The list filter's groups, without the `mcp` option when the backend does
 * not advertise the format (artifact-keeper#5253), so an old backend shows
 * no filter for a format it cannot hold. A group left empty is dropped.
 */
export function formatGroupsFor(
  mcpSupported: boolean,
): (readonly [string, typeof FORMAT_OPTIONS])[] {
  if (mcpSupported) return FORMAT_GROUPS;
  return FORMAT_GROUPS.map(([group, options]) => [group, options.filter((o) => o.value !== "mcp")] as const)
    .filter(([, options]) => options.length > 0);
}

export const TYPE_OPTIONS: { value: RepositoryType; label: string }[] = [
  { value: "local", label: "Local" },
  { value: "staging", label: "Staging" },
  { value: "remote", label: "Remote" },
  { value: "virtual", label: "Virtual" },
];

// ---------------------------------------------------------------------------
// 1.6.0 format-specific config gating (#602)
//
// Centralised predicates so the create dialog and the settings tab show the
// same sections for the same repositories. Each maps to a distinct backend
// feature; see `format-config-fields.tsx` for the field groups themselves.
// ---------------------------------------------------------------------------

/** RPM curation trusted GPG key (#2568) — RPM-format repositories. */
export function hasRpmTrustedKeyConfig(format: string): boolean {
  return format === "rpm";
}

/**
 * Advanced Debian/APT config (#2407/#2460/#2489/#2459): Release metadata on a
 * hosted repository, proxy filters on a Remote. A Virtual has neither (#1415).
 */
export function hasDebianConfig(format: string, repoType: string): boolean {
  return format === "debian" && repoType !== "virtual";
}

/**
 * npm scope policy (#2424) — npm **Remote** repositories only.
 *
 * #602 called this the "npm virtual-repo scope policy", which reads as though
 * the policy lives on the virtual repository. It does not: the policy is stored
 * on and read from each Remote *member*, and the npm virtual resolver consults
 * the member's policy during candidate selection (backend #2327/#2424). The
 * backend rejects a write against any other repository type — the value would
 * have no consumer — so offering the section for `virtual` produced a create
 * request that always failed with
 * "npm scope policy is only configurable on remote (proxy) repositories".
 */
export function hasNpmScopePolicy(format: string, repoType: string): boolean {
  return format === "npm" && repoType === "remote";
}
