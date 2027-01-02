"use client";

import { useQuery } from "@tanstack/react-query";

import type { Repository, RepositoryType } from "@/types";

import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/components/ui/tabs";
import { CopyButton } from "@/components/common/copy-button";
import { Skeleton } from "@/components/ui/skeleton";
import { signingApi } from "@/lib/api/signing";
import { useAuth } from "@/providers/auth-provider";
import { repodataRootExample } from "@/lib/rpm-repodata";
import { resolveVisibility } from "@/lib/repo-visibility";
import { isRemoteMcpRepo, mcpRegistryBaseUrl } from "@/lib/mcp/format";

// -- types --

export interface SetupStep {
  title: string;
  /** Omitted for a plain note (e.g. a feature that is unavailable for this repo type). */
  code?: string;
  description?: string;
  /** An upload, or its preparation: shown only where the server accepts it (#1454). */
  publish?: boolean;
}

/** A single client variant for a repository format (e.g. Maven vs. Gradle for a
 *  JVM repo). The Setup dialog renders one tab per variant when present. */
export interface SetupClientVariant {
  key: string;
  label: string;
  steps: SetupStep[];
}

/** Setup content for a repository — either a flat list of steps (most formats)
 *  or a set of client-tool variants (e.g. JVM repos serve Maven, Gradle Groovy,
 *  Gradle Kotlin DSL, and SBT clients from the same wire format). */
export type RepoSetupContent =
  | { kind: "steps"; steps: SetupStep[] }
  | { kind: "variants"; variants: SetupClientVariant[]; defaultKey: string };

// -- helpers --

// SSR-safe placeholders that are obviously non-functional so the prerendered
// HTML doesn't ship with a real-looking domain (`artifacts.example.com`)
// that a user might copy into a config file before the client hydrates and
// rewrites them. After hydration `typeof window !== "undefined"` flips and
// the snippets contain the live origin (#362).
const REGISTRY_URL_PLACEHOLDER = "__REPLACE_WITH_REGISTRY_URL__";
const REGISTRY_HOST_PLACEHOLDER = "__REPLACE_WITH_REGISTRY_HOST__";

const REGISTRY_URL =
  typeof window !== "undefined"
    ? window.location.origin
    : REGISTRY_URL_PLACEHOLDER;

const REGISTRY_HOST =
  typeof window !== "undefined"
    ? window.location.host
    : REGISTRY_HOST_PLACEHOLDER;

/**
 * Sanitize a repo key into a Gradle/SBT-friendly camelCase identifier for
 * property names. Repo keys like `my-jvm-repo` are legal in `gradle.properties`
 * (the file format permits hyphens and dots), but they look wrong to readers
 * who assume identifier rules apply. Convert kebab/dot/underscore-case to
 * camelCase and strip any remaining non-alphanumerics. URLs and `<id>` slots
 * keep the raw key — only property names need this. (#362)
 */
export function repoKeyToGradleId(key: string): string {
  if (!key) return "repo";
  const camel = key.replace(/[-._\s]+(.)/g, (_, c: string) => c.toUpperCase());
  const cleaned = camel.replace(/[^a-zA-Z0-9]/g, "");
  return cleaned.length > 0 ? cleaned : "repo";
}

/** Build the JVM client variants (Maven, Gradle Groovy DSL, Gradle Kotlin DSL,
 *  SBT). All four clients consume the same Maven-format wire repository, so we
 *  surface tabs for each. */
function getJvmClientVariants(repoKey: string): SetupClientVariant[] {
  const repoUrl = `${REGISTRY_URL}/maven/${repoKey}/`;
  // Keep `repoKey` in URLs and `<id>` slots; sanitize for Gradle property
  // names so `my-jvm-repo` doesn't emit `my-jvm-repoUsername` (#362).
  const gradleId = repoKeyToGradleId(repoKey);
  const gradleCredentials: SetupStep = {
    title: "Configure credentials",
    description: "Add to ~/.gradle/gradle.properties:",
    code: `${gradleId}Username=YOUR_USERNAME
${gradleId}Password=YOUR_TOKEN`,
  };
  const gradlePublish: SetupStep = { title: "Publish artifacts", code: "gradle publish", publish: true };

  return [
    {
      key: "maven",
      label: "Maven",
      steps: [
        {
          title: "Configure settings.xml",
          description: "Add to ~/.m2/settings.xml:",
          code: `<settings>
  <servers>
    <server>
      <id>${repoKey}</id>
      <username>YOUR_USERNAME</username>
      <password>YOUR_TOKEN</password>
    </server>
  </servers>
</settings>`,
        },
        {
          title: "Add repository to pom.xml",
          code: `<repositories>
  <repository>
    <id>${repoKey}</id>
    <url>${repoUrl}</url>
  </repository>
</repositories>
<dependency>
  <groupId>com.example</groupId>
  <artifactId>your-artifact</artifactId>
  <version>1.0.0</version>
</dependency>`,
        },
        { title: "Deploy artifacts", code: "mvn deploy", publish: true },
      ],
    },
    {
      key: "gradle-groovy",
      label: "Gradle (Groovy)",
      steps: [
        gradleCredentials,
        {
          title: "Add repository to build.gradle",
          code: `repositories {
    maven {
        url '${repoUrl}'
        credentials {
            username = project.findProperty('${gradleId}Username')
            password = project.findProperty('${gradleId}Password')
        }
    }
}
dependencies {
    implementation 'com.example:your-artifact:1.0.0'
}`,
        },
        gradlePublish,
      ],
    },
    {
      key: "gradle-kotlin",
      label: "Gradle (Kotlin)",
      steps: [
        gradleCredentials,
        {
          title: "Add repository to build.gradle.kts",
          code: `repositories {
    maven {
        url = uri("${repoUrl}")
        credentials {
            username = project.findProperty("${gradleId}Username") as String?
            password = project.findProperty("${gradleId}Password") as String?
        }
    }
}
dependencies {
    implementation("com.example:your-artifact:1.0.0")
}`,
        },
        gradlePublish,
      ],
    },
    {
      key: "sbt",
      label: "SBT",
      steps: [
        {
          title: "Configure credentials",
          description: "Add to ~/.sbt/.credentials:",
          code: `realm=Artifact Keeper
host=${REGISTRY_HOST}
user=YOUR_USERNAME
password=YOUR_TOKEN`,
        },
        {
          title: "Add resolver to build.sbt",
          code: `credentials += Credentials(Path.userHome / ".sbt" / ".credentials")
resolvers += "${repoKey}" at "${repoUrl}"
libraryDependencies += "com.example" %% "your-artifact" % "1.0.0"`,
        },
        { title: "Publish artifacts", code: "sbt publish", publish: true },
      ],
    },
  ];
}

/** Default JVM-variant tab keyed by the repo's declared format. A "Gradle" repo
 *  opens on Gradle (Groovy DSL is the more common variant in the wild) so the
 *  user doesn't have to click an extra tab to reach their tooling. */
const JVM_DEFAULT_VARIANT: Record<"maven" | "gradle" | "sbt", string> = {
  maven: "maven",
  gradle: "gradle-groovy",
  sbt: "sbt",
};

/** Build the npm-registry client variants (Npm, Yarn (v2+), Pnpm, Bun). All
 *  consume the same npm-registry wire format. Yarn Classic (v1) reads `.npmrc`
 *  like npm/pnpm/Bun, so v1 users can follow the Npm tab.
 *
 *  The config shape depends on the repo type:
 *    - remote/virtual: the repo proxies (or aggregates) upstream registries,
 *      so we configure it as the *default* registry. Every install — scoped
 *      or not — flows through it. Scoped routing (`@foo:registry=...`) would
 *      only catch `@foo/*` packages and miss everything else.
 *    - local/staging: the repo hosts packages you publish, typically under a
 *      scope. Scoped routing leaves public packages to the public npm
 *      registry while routing `@scope/*` to the artifact keeper.
 */
function getNpmClientVariants(
  repoKey: string,
  repoType: RepositoryType,
): SetupClientVariant[] {
  const registryUrl = `${REGISTRY_URL}/npm/${repoKey}/`;
  const authLine = `//${REGISTRY_HOST}/npm/${repoKey}/:_authToken=YOUR_TOKEN`;
  const isProxy = repoType === "remote" || repoType === "virtual";

  // .npmrc — read by pnpm and Bun. For proxies we set the *default* registry
  // (every install flows through the repo); for hosted repos we scope-route
  // so only `@key/*` packages hit the artifact keeper.
  const npmrcConfig = isProxy
    ? `registry=${registryUrl}
${authLine}`
    : `@${repoKey}:registry=${registryUrl}
${authLine}`;

  // npm CLI form — same proxy-vs-scope split, expressed as `npm config set`.
  const npmCliConfig = isProxy
    ? `npm config set registry ${registryUrl}
npm config set //${REGISTRY_HOST}/npm/${repoKey}/:_authToken YOUR_TOKEN`
    : `npm config set @${repoKey}:registry ${registryUrl}
npm config set //${REGISTRY_HOST}/npm/${repoKey}/:_authToken YOUR_TOKEN`;

  // .yarnrc.yml — same proxy-vs-scope reasoning as .npmrc.
  const yarnrcConfig = isProxy
    ? `npmRegistryServer: "${registryUrl}"

npmRegistries:
  "${registryUrl}":
    npmAlwaysAuth: true
    npmAuthToken: "YOUR_TOKEN"`
    : `npmScopes:
  ${repoKey}:
    npmRegistryServer: "${registryUrl}"

npmRegistries:
  "${registryUrl}":
    npmAlwaysAuth: true
    npmAuthToken: "YOUR_TOKEN"`;

  const installExample = isProxy ? "<package-name>" : `@${repoKey}/<package-name>`;

  return [
    {
      key: "npm",
      label: "Npm",
      steps: [
        {
          title: "Configure registry",
          description: "Run:",
          code: npmCliConfig,
        },
        { title: "Install a package", code: `npm install ${installExample}` },
        { title: "Publish a package", code: `npm publish --registry ${registryUrl}`, publish: true },
      ],
    },
    {
      key: "yarn-berry",
      label: "Yarn (v2+)",
      steps: [
        {
          title: "Configure registry",
          description: "Add to .yarnrc.yml (project root):",
          code: yarnrcConfig,
        },
        { title: "Install a package", code: `yarn add ${installExample}` },
        { title: "Publish a package", code: "yarn npm publish", publish: true },
      ],
    },
    {
      key: "pnpm",
      label: "Pnpm",
      steps: [
        {
          title: "Configure registry",
          description: "Add to ~/.npmrc:",
          code: npmrcConfig,
        },
        { title: "Install a package", code: `pnpm add ${installExample}` },
        { title: "Publish a package", code: `pnpm publish --registry ${registryUrl}`, publish: true },
      ],
    },
    {
      key: "bun",
      label: "Bun",
      steps: [
        {
          title: "Configure registry",
          description: "Add to ~/.npmrc:",
          code: npmrcConfig,
        },
        { title: "Install a package", code: `bun add ${installExample}` },
        { title: "Publish a package", code: `bun publish --registry ${registryUrl}`, publish: true },
      ],
    },
  ];
}

/** Default npm-variant tab keyed by the repo's declared format. */
const NPM_DEFAULT_VARIANT: Record<"npm" | "yarn" | "pnpm", string> = {
  npm: "npm",
  yarn: "yarn-berry",
  pnpm: "pnpm",
};

/** Build the PyPI-Simple client variants (pip, Poetry, uv, Pipenv, twine,
 *  JupyterLab). All consume the same PyPI Simple wire format; twine is
 *  upload-only with its own .pypirc config so it gets its own tab rather than
 *  being mixed into pip, and JupyterLab adds the Extension Manager config line
 *  (#833) — shown as a secondary tab on plain `pypi` repos too. */
function getPypiClientVariants(
  repoKey: string,
  repoType: RepositoryType,
): SetupClientVariant[] {
  const simpleUrl = `${REGISTRY_URL}/pypi/${repoKey}/simple/`;
  const uploadUrl = `${REGISTRY_URL}/pypi/${repoKey}/`;
  const extensionManagerUrl = `${REGISTRY_URL}/pypi/${repoKey}/pypi`;

  const pipIndexStep: SetupStep = {
    title: "Configure index",
    description: "Add to ~/.pip/pip.conf:",
    code: `[global]
index-url = ${simpleUrl}
trusted-host = ${REGISTRY_HOST}`,
  };

  // JupyterLab 4's Extension Manager sidebar talks to the legacy PyPI JSON
  // API and XML-RPC `browse` under `<base>/pypi/<repo>/pypi`
  // (artifact-keeper#3783, implemented in #3788). `browse` answers only for
  // hosted repositories and virtual repositories over hosted members; on a
  // remote repository the backend returns an XML-RPC fault (-32001), so the
  // config line would point the sidebar at a catalogue that never lists
  // anything — replace the step with a note there. The manager also has no
  // credential setting, so the repository must allow anonymous read.
  const anonymousReadNote =
    "The Extension Manager has no credential setting, so this repository must allow anonymous read for the sidebar catalogue to load.";
  const extensionManagerStep: SetupStep =
    repoType === "remote"
      ? {
          title: "Extension Manager sidebar",
          description:
            "The sidebar catalogue is not available on remote repositories — use a hosted or virtual repository for the Extension Manager (pip install above still works).",
        }
      : {
          title: "Point the Extension Manager at this repository",
          description:
            `Add to jupyter_lab_config.py (jupyter lab --generate-config). ${anonymousReadNote}` +
            (repoType === "virtual"
              ? " Members must be hosted repositories for the sidebar catalogue."
              : ""),
          code: `c.PyPIExtensionManager.base_url = "${extensionManagerUrl}"`,
        };
  // uv reads UV_INDEX_<NAME>_USERNAME/PASSWORD where <NAME> uppercases the
  // index name and non-alphanumerics become underscores (e.g. "my-pypi" → MY_PYPI).
  const uvEnvName = repoKey.toUpperCase().replace(/[^A-Z0-9]/g, "_");

  return [
    {
      key: "pip",
      label: "Pip",
      steps: [
        pipIndexStep,
        {
          title: "Install a package",
          code: `pip install --index-url ${simpleUrl} <package-name>`,
        },
      ],
    },
    {
      key: "poetry",
      label: "Poetry",
      steps: [
        {
          title: "Configure source",
          description:
            "Run. Use `__token__` as the username for access tokens not scoped to a user; otherwise use your login:",
          code: `poetry source add ${repoKey} ${simpleUrl}
poetry config http-basic.${repoKey} __token__ YOUR_TOKEN`,
        },
        {
          title: "Install a package",
          code: `poetry add --source ${repoKey} <package-name>`,
        },
        {
          title: "Publish a package",
          publish: true,
          code: `poetry publish --repository ${repoKey}`,
        },
      ],
    },
    {
      key: "uv",
      label: "Uv",
      steps: [
        {
          title: "Configure index",
          description: "Add to pyproject.toml:",
          code: `[[tool.uv.index]]
name = "${repoKey}"
url = "${simpleUrl}"`,
        },
        {
          title: "Set credentials",
          description:
            "uv reads credentials from environment variables (name uppercased, non-alphanumerics → _). Use `__token__` as the username for unscoped access tokens:",
          code: `export UV_INDEX_${uvEnvName}_USERNAME=__token__
export UV_INDEX_${uvEnvName}_PASSWORD=YOUR_TOKEN`,
        },
        { title: "Install a package", code: "uv add <package-name>" },
      ],
    },
    {
      key: "pipenv",
      label: "Pipenv",
      steps: [
        {
          title: "Configure source",
          description:
            "Add to Pipfile. Use `__token__` as the username for an access token; otherwise use your login:",
          code: `[[source]]
name = "${repoKey}"
url = "https://__token__:YOUR_TOKEN@${REGISTRY_HOST}/pypi/${repoKey}/simple/"
verify_ssl = true`,
        },
        { title: "Install a package", code: "pipenv install <package-name>" },
      ],
    },
    {
      key: "twine",
      label: "Twine",
      steps: [
        {
          title: "Configure repository",
          publish: true,
          description:
            "Add to ~/.pypirc. Use `__token__` as the username for an access token; otherwise use your login:",
          code: `[distutils]
index-servers =
    ${repoKey}

[${repoKey}]
repository = ${uploadUrl}
username = __token__
password = YOUR_TOKEN`,
        },
        {
          title: "Upload a distribution",
          publish: true,
          code: `twine upload --repository ${repoKey} dist/*`,
        },
      ],
    },
    {
      // Installs (from the sidebar or by hand) go through `/simple/` like pip,
      // so the credential story is pip's; see `extensionManagerStep` for the
      // sidebar catalogue itself.
      key: "jupyter",
      label: "JupyterLab",
      steps: [
        {
          ...pipIndexStep,
          description:
            "Add to ~/.pip/pip.conf (the Extension Manager installs through pip). For a private repository, embed an access token in the URL: https://__token__:YOUR_TOKEN@<host>/pypi/<repo>/simple/",
        },
        {
          title: "Install a prebuilt extension",
          description:
            "Prebuilt JupyterLab extensions are pip wheels served from the PyPI Simple index:",
          code: `pip install --index-url ${simpleUrl} <extension>`,
        },
        extensionManagerStep,
        {
          title: "Other extension kinds",
          description:
            "Source extensions come from an npm repository; classic nbextensions install via pip or conda.",
          code: `npm install <extension>   # source extension, via an npm repository
pip install <nbextension>  # or: conda install <nbextension>`,
        },
      ],
    },
  ];
}

/** Default PyPI-variant tab keyed by the repo's declared format. */
const PYPI_DEFAULT_VARIANT: Record<"pypi" | "poetry" | "jupyter", string> = {
  pypi: "pip",
  poetry: "poetry",
  jupyter: "jupyter",
};

/** Build the conda-channel client variants (conda, mamba/micromamba, and a
 *  curl upload tab for writable repos). `conda` and `conda_native` repos are
 *  served by the same channel routes (`/conda/<key>/<subdir>/repodata.json`,
 *  artifact-keeper `handlers/conda.rs`), so both formats get this content.
 *
 *  Credentials ride in the channel URL as HTTP Basic auth
 *  (`https://USER:TOKEN@host/conda/<key>`). conda, mamba and micromamba all
 *  turn that into an `Authorization: Basic` header, and the backend's format
 *  routes accept an API token as the Basic password (`allow_basic_api_token`,
 *  `middleware/auth.rs`), as the pip and twine tabs rely on.
 *
 *  The backend also serves anaconda.org-style token channels
 *  (`/conda/t/<token>/<key>`), and this guide used to recommend them, but they
 *  do not work with real Artifact Keeper tokens. A token is `<8 hex>_<32 hex>`
 *  and conda's token parser (`conda.common.url.split_anaconda_token`, regex
 *  `/t/([a-zA-Z0-9-]*)`) stops at the underscore: conda 26.x then requests
 *  `/t/<8 hex>/conda_<32 hex>/<key>/<subdir>/repodata.json`, which 404s.
 *  mamba and micromamba happen to send the path unchanged, which is why the
 *  breakage was not caught. The `/t/` form is therefore not offered at all.
 *
 *  Remote and virtual channels reject writes, so the upload tab is only
 *  offered for local/staging repos. `channel_alias` is deliberately not
 *  suggested: it re-roots every short channel name (e.g. `conda-forge`) onto
 *  this server, which only resolves if a repo has that key. */
function getCondaClientVariants(
  repoKey: string,
  repoType: RepositoryType,
): SetupClientVariant[] {
  const authenticatedOrigin = REGISTRY_URL.replace("://", "://YOUR_USERNAME:YOUR_TOKEN@");
  const channelUrl = `${authenticatedOrigin}/conda/${repoKey}`;
  const isProxy = repoType === "remote" || repoType === "virtual";
  const tokenNote =
    "YOUR_TOKEN is an API access token (percent-encode any @ or : in the username). For a public channel, drop YOUR_USERNAME:YOUR_TOKEN@.";
  const condarcStep: SetupStep = {
    title: "Configure channel",
    description: isProxy
      ? `Add to ~/.condarc. Listing only this channel routes every install through the repository. ${tokenNote}`
      : `Add to ~/.condarc, ahead of the channels you already use. ${tokenNote}`,
    code: `channels:
  - ${channelUrl}`,
  };

  const variants: SetupClientVariant[] = [
    {
      key: "conda",
      label: "Conda",
      steps: [
        condarcStep,
        {
          title: "Install a package",
          code: `conda install -c ${channelUrl} <package-name>`,
        },
      ],
    },
    {
      key: "mamba",
      label: "Mamba / Micromamba",
      steps: [
        {
          ...condarcStep,
          description: `mamba and micromamba read ~/.condarc (micromamba also reads ~/.mambarc) and send the same credentials. ${tokenNote}`,
        },
        {
          title: "Install a package",
          code: `mamba install -c ${channelUrl} <package-name>
micromamba install -c ${channelUrl} <package-name>`,
        },
      ],
    },
  ];

  if (!isProxy) {
    variants.push({
      key: "upload",
      label: "Upload",
      steps: [
        {
          title: "Upload a package",
          description:
            "PUT the built .conda or .tar.bz2 file under its platform subdir (noarch, linux-64, osx-arm64, ...). The token needs the write:artifacts scope.",
          code: `curl -X PUT -H "Authorization: Bearer YOUR_TOKEN" \\
  --data-binary @my-package-1.0.0-py_0.conda \\
  ${REGISTRY_URL}/conda/${repoKey}/noarch/my-package-1.0.0-py_0.conda`,
        },
      ],
    });
  }

  return variants;
}

/** Marketplace names Claude Code reserves for itself; the backend appends
 *  `-ak` to a repository key that collides with one (artifact-keeper#5251). */
const CLAUDE_RESERVED_MARKETPLACE_NAMES = new Set([
  "claude-plugins-official",
  "claude-code-plugins",
  "anthropic-marketplace",
  "knowledge-work-plugins",
  "first-party-plugins",
  "claude-community",
  "inline",
  "builtin",
  "skills-dir",
  "synced",
  "claude-plugin-test",
  "npm",
  "pip",
  "uv",
  "cargo",
  "github",
  "gh",
]);

/** The `name` the backend gives a repository's Claude Code marketplace
 *  (artifact-keeper#5251); `claude plugin install` addresses a plugin as
 *  `<plugin>@<marketplace name>`. Validated repository keys pass through
 *  unchanged, except that a key not starting with a letter or digit gets an
 *  `ak-` prefix and a key Claude Code reserves (or one starting `claudeai-`)
 *  gets an `-ak` suffix. Characters outside `[A-Za-z0-9._-]` and `..` become
 *  `-`, for keys that predate key validation. */
export function claudeMarketplaceName(repoKey: string): string {
  let name = repoKey.replace(/[^A-Za-z0-9._-]/g, "-").replace(/\.{2,}/g, "-");
  if (!/^[A-Za-z0-9]/.test(name)) name = `ak-${name}`;
  if (CLAUDE_RESERVED_MARKETPLACE_NAMES.has(name) || name.startsWith("claudeai-")) {
    name = `${name}-ak`;
  }
  return name;
}

/** Agent Plugins client variants (artifact-keeper#5251): Claude Code reads the
 *  repository's marketplace document directly; Cursor, Codex and VS Code /
 *  Copilot accept no hosted marketplace URL, so they install through the
 *  `ak` CLI; the Publish tab covers `ak` and a plain `curl -T`. */
function getAgentPluginsClientVariants(repo: Repository): SetupClientVariant[] {
  const repoKey = repo.key;
  const base = `${REGISTRY_URL}/agentplugins`;
  const marketplace = claudeMarketplaceName(repoKey);
  const httpsNote =
    "Claude Code downloads plugin archives over HTTPS only; behind a TLS-terminating proxy the backend needs AK_EXTERNAL_URL set so the marketplace lists https:// URLs.";

  const claudeAddSteps: SetupStep[] = repo.is_public
    ? [
        {
          title: "Add the marketplace",
          description: `This repository is public, so Claude Code reads the marketplace without credentials. ${httpsNote}`,
          code: `claude plugin marketplace add ${base}/${repoKey}/claude-marketplace.json`,
        },
      ]
    : [
        {
          title: "Create a read token for this repository",
          description:
            "On the Access Tokens page, create a token with only the read:artifacts scope, restricted to this repository, with an expiry.",
        },
        {
          title: "Option 1 (recommended): register the marketplace in Claude Code settings",
          description: `Add this to ~/.claude/settings.json, replacing YOUR_READ_TOKEN. Claude Code sends these headers when it fetches the marketplace and when it downloads each plugin zip from the same origin, so the token stays out of the URL. ${httpsNote}`,
          code: `{
  "extraKnownMarketplaces": {
    "${marketplace}": {
      "source": {
        "source": "url",
        "url": "${base}/${repoKey}/claude-marketplace.json",
        "headers": { "Authorization": "Bearer YOUR_READ_TOKEN" }
      }
    }
  }
}`,
        },
        {
          title: "Option 2: add the marketplace with the token in the URL",
          description:
            "No settings edit, but the token is stored in Claude Code's marketplace record (known_marketplaces.json) and appears in server access logs, so use a read-only token scoped to this repository with an expiry.",
          code: `claude plugin marketplace add ${base}/t/YOUR_READ_TOKEN/${repoKey}/claude-marketplace.json`,
        },
      ];

  const akInstall = (harness: string) =>
    `ak agent plugins install <plugin> --repo ${repoKey} --harness ${harness}`;
  const akNote =
    "These agents cannot add a hosted marketplace URL, so the ak CLI downloads the plugin, verifies its SHA-256 and installs it where the agent loads plugins from, using the credential ak has stored for this instance.";

  return [
    {
      key: "claude",
      label: "Claude Code",
      steps: [
        ...claudeAddSteps,
        {
          title: "Install a plugin",
          description: `The marketplace is named ${marketplace}. Run claude plugin marketplace update ${marketplace} to pick up newly published versions. Inside a Claude Code session, the same commands are /plugin marketplace add, /plugin install and /plugin marketplace update.`,
          code: `claude plugin install <plugin>@${marketplace}`,
        },
      ],
    },
    {
      key: "other-agents",
      label: "Cursor / Codex / VS Code",
      steps: [
        { title: "Cursor", description: akNote, code: akInstall("cursor") },
        { title: "Codex", code: akInstall("codex") },
        { title: "VS Code / GitHub Copilot", code: akInstall("vscode") },
      ],
    },
    {
      key: "publish",
      label: "Publish",
      steps: [
        {
          title: "Publish with the ak CLI",
          description:
            "Checks the plugin's manifests, zips the directory and uploads it. The credential needs the write:artifacts scope.",
          code: `ak agent plugins publish ./my-plugin --repo ${repoKey}`,
        },
        {
          title: "Or upload a zip with curl",
          description:
            "The path is <name>/<version>/<name>-<version>.zip, and the version must match the one in the plugin's manifest. Versions are plain SemVer without build metadata (1.0.0+build is refused). A published version cannot be overwritten; after deleting a version it can be re-published only with identical content, otherwise publish a new version number.",
          code: `curl -T my-plugin-1.0.0.zip -H "Authorization: Bearer YOUR_TOKEN" \\
  ${base}/${repoKey}/my-plugin/1.0.0/my-plugin-1.0.0.zip`,
        },
      ],
    },
  ];
}

/** MCP registry client variants (artifact-keeper#5253). The registry is
 *  read by clients that know the registry API (the VS Code gallery, GitHub
 *  Copilot's registry policy, any /v0.1 reader); Claude Code has no registry
 *  subscription, so its tab points at the per-server Install panel instead. */
function getMcpClientVariants(repo: Repository): SetupClientVariant[] {
  const base = mcpRegistryBaseUrl(REGISTRY_URL, repo.key);
  const visibility = resolveVisibility(repo);
  const isPublic = visibility === "public";
  const anonymousNote = `This repository is ${visibility}, and these clients read the registry without an Artifact Keeper credential, so they would see it as empty. Make the repository public to use it here, or install servers one by one from their Install panel in Artifact Keeper.`;

  const vscodeSteps: SetupStep[] = isPublic
    ? [
        {
          title: "Point the VS Code MCP gallery at this registry",
          description:
            "Add this to your VS Code user settings (settings.json), or deploy the same URL through the McpGalleryServiceUrl enterprise policy. The gallery reads /v0.1/servers and /versions/latest from it.",
          code: `{
  "chat.mcp.gallery.serviceUrl": "${base}"
}`,
        },
      ]
    : [
        {
          title: "The VS Code gallery needs a public repository",
          description: `The VS Code gallery (chat.mcp.gallery.serviceUrl, or the McpGalleryServiceUrl policy) sends no credential. ${anonymousNote}`,
        },
      ];

  const copilotSteps: SetupStep[] = [
    {
      title: "Set the organization's MCP registry URL",
      description:
        "In the GitHub organization (or enterprise) Copilot policies, set the MCP registry URL to this value. Copilot appends /v0.1/servers itself and checks the CORS headers, which the registry's read routes send.",
      code: base,
    },
    ...(isPublic ? [] : [{ title: "Visibility", description: anonymousNote }]),
  ];

  const claudeSteps: SetupStep[] = [
    {
      title: "Install servers one at a time",
      description:
        "Claude Code has no registry subscription: it does not read /v0.1/servers. Browse this repository's servers in Artifact Keeper and use Install on a server for its claude mcp add command, which runs the package through Artifact Keeper. Add --scope project to write the entry to the project's .mcp.json so everyone working in the project gets it.",
      code: "claude mcp add --scope project <alias> -- <command from the Install panel>",
    },
  ];

  // Both policies resolve and gate every package. `open` only accepts one that
  // names another registry as well.
  const open = repo.mcp_package_policy === "open";
  const policyStep: SetupStep = {
    title: "Publish the package first",
    description: `Every package must already be in Artifact Keeper: publish (or pull through a Remote) your package to Artifact Keeper first, then publish the server.json. ${
      open
        ? "This repository's package policy is open: an entry may also name another registry. The package is still looked up by name and version in the backing repository, served from there and gated, so the same name has to mean the same package."
        : "The package policy of this repository is own-repos: an entry may not name another registry."
    } A refused publish answers 422 with one line naming the entry and the fix: mcp_external_registry (no backing repository for the registryType, mcpb included, or ${
      open
        ? "another registry than the upstream of the Remote that holds the package"
        : "a registryBaseUrl or image host outside this instance"
    }), mcp_package_not_found (that exact version, tag or digest is not in the backing repository; pull it through first), mcp_package_version_unpinned (an npm, PyPI, NuGet or Cargo entry without version), mcp_oci_floating_tag (:latest or no tag), mcp_oci_legacy_fields (version, registryBaseUrl or fileSha256 on an OCI entry) and mcp_oci_not_an_image.`,
  };

  const publishVariant: SetupClientVariant = isRemoteMcpRepo(repo)
    ? {
        key: "publish",
        label: "Approvals",
        steps: [
          {
            title: "Remote repositories are read-only",
            description:
              "A Remote MCP repository serves servers from its upstream registry and accepts no publishes. Deny by default: an upstream server stays invisible to clients until an administrator approves it in the curation queue.",
          },
        ],
      }
    : {
        key: "publish",
        label: "Publish",
        steps: [
          {
            title: "Publish a server.json with curl",
            description:
              "Needs repository write; an API token also needs the write:artifacts scope. Any Artifact Keeper credential works, there is no separate registry login.",
            code: `curl -X POST ${base}/v0.1/publish \\
  -H "Authorization: Bearer $AK_TOKEN" \\
  -H "Content-Type: application/json" \\
  --data @server.json`,
          },
          {
            title: "Or publish with mcp-publisher",
            description:
              "Write mcp-publisher's token file yourself with an Artifact Keeper API token instead of running mcp-publisher login.",
            code: `mkdir -p ~/.config/mcp-publisher
cat > ~/.config/mcp-publisher/token.json <<EOF
{"token": "$AK_TOKEN", "method": "none", "registry": "${base}"}
EOF
mcp-publisher publish`,
          },
          policyStep,
          {
            title: "Versions are write-once",
            description:
              "Republishing a version answers 409; publish a new version instead, and deprecate or delete old ones through the status route. Server versions enter only through /v0.1/publish: the generic artifact upload routes refuse MCP repositories.",
            code: `curl -X PATCH ${base}/v0.1/servers/<namespace>%2F<name>/versions/<version>/status \\
  -H "Authorization: Bearer $AK_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"status": "deprecated", "statusMessage": "Use 2.0.0"}'`,
          },
        ],
      };

  const auth = isPublic ? "" : ` \\\n  -H "Authorization: Bearer $AK_TOKEN"`;
  const apiVariant: SetupClientVariant = {
    key: "api",
    label: "Registry API",
    steps: [
      {
        title: "Search the registry",
        description: `Any client of the MCP registry API reads ${base}/v0.1/servers (/v0 is an alias). search needs at least 3 characters.${isPublic ? "" : " This repository is not public, so send a credential."}`,
        code: `curl "${base}/v0.1/servers?search=weather&version=latest"${auth}`,
      },
      {
        title: "Read one server's latest version",
        code: `curl "${base}/v0.1/servers/<namespace>%2F<name>/versions/latest"${auth}`,
      },
    ],
  };

  return [
    { key: "vscode", label: "VS Code", steps: vscodeSteps },
    { key: "copilot", label: "GitHub Copilot", steps: copilotSteps },
    { key: "claude", label: "Claude Code", steps: claudeSteps },
    publishVariant,
    apiVariant,
  ];
}

/** Generate repo-specific setup content based on format. JVM, npm, PyPI, and
 *  conda formats return a set of client variants (rendered as tabs); all other
 *  formats return a flat list of steps. `aptSigned` says whether a Debian
 *  repository has a signing key; leave it out when that is not known. */
export function getRepoSetupContent(repo: Repository, aptSigned?: boolean): RepoSetupContent {
  const content = getAllSetupContent(repo, aptSigned);
  if (acceptsPublish(repo)) return content;
  if (content.kind === "steps") {
    return { kind: "steps", steps: replacePublishSteps(content.steps, repo) };
  }
  return {
    ...content,
    variants: content.variants.map((v) => {
      // The Publish tab of an agent plugin or MCP repository is about nothing
      // else. A remote MCP repository has an Approvals tab under this key.
      const steps = v.label === "Publish" ? v.steps.map((s) => ({ ...s, publish: true })) : v.steps;
      return { ...v, steps: replacePublishSteps(steps, repo) };
    }),
  };
}

/**
 * The server answers an upload to a remote repository with 405 and to a
 * virtual one with 400. The exception is an npm virtual repository, which
 * passes a publish on to its first hosted member that the user may write.
 */
function acceptsPublish(repo: Repository): boolean {
  if (repo.repo_type === "virtual") return ["npm", "yarn", "pnpm"].includes(repo.format);
  return repo.repo_type !== "remote";
}

/** Put one note in the place of the publish steps. */
function replacePublishSteps(steps: SetupStep[], repo: Repository): SetupStep[] {
  const first = steps.findIndex((s) => s.publish);
  if (first < 0) return steps;
  const note: SetupStep = {
    title: "Publish to a hosted repository",
    description: `This ${repo.repo_type} repository refuses uploads. Publish to a local or staging repository instead and follow the setup guide of that repository.`,
  };
  return steps.flatMap((s, i) => (i === first ? [note] : s.publish ? [] : [s]));
}

function getAllSetupContent(repo: Repository, aptSigned?: boolean): RepoSetupContent {
  if (repo.format === "maven" || repo.format === "gradle" || repo.format === "sbt") {
    return {
      kind: "variants",
      variants: getJvmClientVariants(repo.key),
      defaultKey: JVM_DEFAULT_VARIANT[repo.format],
    };
  }
  if (repo.format === "npm" || repo.format === "yarn" || repo.format === "pnpm") {
    return {
      kind: "variants",
      variants: getNpmClientVariants(repo.key, repo.repo_type),
      defaultKey: NPM_DEFAULT_VARIANT[repo.format],
    };
  }
  if (repo.format === "pypi" || repo.format === "poetry" || repo.format === "jupyter") {
    return {
      kind: "variants",
      variants: getPypiClientVariants(repo.key, repo.repo_type),
      defaultKey: PYPI_DEFAULT_VARIANT[repo.format],
    };
  }
  if (repo.format === "conda" || repo.format === "conda_native") {
    return {
      kind: "variants",
      variants: getCondaClientVariants(repo.key, repo.repo_type),
      defaultKey: "conda",
    };
  }
  if (repo.format === "agentplugins") {
    return {
      kind: "variants",
      variants: getAgentPluginsClientVariants(repo),
      defaultKey: "claude",
    };
  }
  if (repo.format === "mcp") {
    return { kind: "variants", variants: getMcpClientVariants(repo), defaultKey: "vscode" };
  }
  return { kind: "steps", steps: getRepoSetupSteps(repo, aptSigned) };
}

/**
 * apt refuses a repository without a signature it can check. A remote
 * repository passes the signed Release of its upstream on unchanged. Any other
 * has a signature only if a key is set up (`signed`, undefined if not known).
 */
function getAptSetupSteps(repo: Repository, signed?: boolean): SetupStep[] {
  const url = `${REGISTRY_URL}/debian/${repo.key}`;
  const isPublic = resolveVisibility(repo) === "public";
  const isRemote = repo.repo_type === "remote";
  const unsigned = !isRemote && signed === false;
  const keyring = isRemote
    ? "/usr/share/keyrings/debian-archive-keyring.gpg"
    : "/etc/apt/keyrings/artifact-keeper.gpg.asc";
  const upstreamKeyNote =
    repo.repo_type === "virtual"
      ? " An index that comes from a remote member is signed by its upstream, so apt needs the key of that upstream instead."
      : "";

  const steps: SetupStep[] = [];
  if (!isPublic) {
    steps.push({
      title: "Give apt your credentials",
      description:
        "This repository is not public. Create /etc/apt/auth.conf.d/artifact-keeper.conf, readable by root only (chmod 600), with this line:",
      code: `machine ${url}/ login YOUR_USERNAME password YOUR_TOKEN`,
    });
  }
  if (isRemote) {
    steps.push({
      title: "Use the signing key of the upstream",
      description: `This repository passes on the index that its upstream signed, so apt needs the key of the upstream. The steps below use the key of the Debian archive, which Debian installs with the package debian-archive-keyring. For another upstream, put in the path of its key.`,
    });
  } else if (unsigned) {
    steps.push({
      title: "This repository has no signing key",
      description: `apt refuses a repository without a signature. An administrator can add a GPG key under Repository Signing in the Settings tab of this repository; this page then shows how to install it.${upstreamKeyNote} The steps below work without a key, but they switch the signature check of apt off for this repository: apt then installs, with root rights, whatever it is sent, and cannot notice a package that was changed on the way or on the server. Use them only for a test.`,
    });
  } else {
    steps.push({
      title: "Add repository signing key",
      description: `The download fails with error 404 if no signing key is set up for this repository. apt then refuses the repository until an administrator adds one.${upstreamKeyNote}`,
      code: `sudo mkdir -m 0755 -p /etc/apt/keyrings
sudo curl -fL ${isPublic ? "" : "-u YOUR_USERNAME:YOUR_TOKEN "}-o ${keyring} ${url}/gpg-key.asc`,
    });
  }
  const noCheck = unsigned ? " This switches the signature check off." : "";
  return [
    ...steps,
    {
      title: "Add APT repository (single-line, old)",
      description: `Add to /etc/apt/sources.list.d/artifact-keeper.list:${noCheck}`,
      code: `deb [${unsigned ? "trusted=yes" : `signed-by=${keyring}`}] ${url}/ stable main`,
    },
    {
      title: "Add APT repository (DEB822, modern)",
      description: `Instead of the single line, add to /etc/apt/sources.list.d/artifact-keeper.sources:${noCheck}`,
      code: `Types: deb
URIs: ${url}
Suites: stable
Components: main
${unsigned ? "Trusted: yes" : `Signed-By: ${keyring}`}`,
    },
    {
      title: "Update and install",
      code: `sudo apt update
sudo apt install <package-name>`,
    },
  ];
}

/** Generate repo-specific setup steps for non-JVM formats. */
function getRepoSetupSteps(repo: Repository, aptSigned?: boolean): SetupStep[] {
  const repoKey = repo.key;

  switch (repo.format) {
    case "github":
    case "mise":
    case "aqua": {
      const authenticatedOrigin = REGISTRY_URL.replace("://", "://YOUR_USERNAME:YOUR_TOKEN@");
      if (repo.repo_type !== "remote") {
        return [{
          title: "Create a remote GitHub mirror",
          description: "For mise downloads, create a remote repository with this format and https://github.com as its upstream. Keep it private. Local repositories store files without fetching GitHub releases.",
        }];
      }
      return [
        {
          title: "Restrict mirror access",
          description: "Keep this repository private and authenticate with an Artifact Keeper token. If you configure a GitHub token for upstream requests, every reader of the mirror must be trusted to access everything that token can read. These formats do not restrict upstream paths.",
        },
        {
          title: "Configure mise URL replacements",
          description: "Add to your private mise configuration and trust that file. Replace the username and token placeholders with URL-encoded Artifact Keeper credentials; do not commit them. The upstream should be https://github.com.",
          code: `[settings]
experimental = true
lockfile = true

[settings.url_replacements]
'regex:^https://github\\.com/([^/]+)/([^/]+)/releases/download/(.+)' = '${authenticatedOrigin}/general/${repoKey}/$1/$2/releases/download/$3'`,
        },
        {
          title: "Lock and install tools",
          description: "Use mise with lockfile support (2026.3 or newer). Resolve the lockfile online, commit mise.toml and mise.lock, then warm the mirror with a locked install. Locked installs avoid GitHub API lookups. Without a lockfile, API requests need a separate mirror or direct GitHub access.",
          code: `mise use aqua:jqlang/jq@1.7.1
mise lock
mise install --locked`,
        },
        {
          title: "Cache lifetime",
          description: "Release downloads and checksum files are cached for seven days by default, then checked for upstream changes. A repository cache setting can override this. Outage coverage depends on remaining freshness and the existing error fallback, not seven days from the start of an outage. The aqua format name does not add standalone aqua CLI integration.",
        },
      ];
    }
    case "docker":
    case "podman":
    case "buildx":
    case "oras":
      return [
        {
          title: "Login to registry",
          code: `docker login ${REGISTRY_HOST}`,
        },
        {
          title: "Tag an image",
          publish: true,
          code: `docker tag my-image:latest ${REGISTRY_HOST}/${repoKey}/my-image:latest`,
        },
        {
          title: "Push an image",
          publish: true,
          code: `docker push ${REGISTRY_HOST}/${repoKey}/my-image:latest`,
        },
        {
          title: "Pull an image",
          code: `docker pull ${REGISTRY_HOST}/${repoKey}/my-image:latest`,
        },
      ];
    case "incus":
    case "lxc":
      return [
        {
          title: "Add as SimpleStreams remote",
          code: `incus remote add ${repoKey} ${REGISTRY_URL}/incus/${repoKey} \\
  --protocol simplestreams --public`,
        },
        {
          title: "Upload an image",
          publish: true,
          code: `curl -X PUT -u admin:password \\
  -H "Content-Type: application/x-xz" \\
  --data-binary @image.tar.xz \\
  ${REGISTRY_URL}/incus/${repoKey}/images/ubuntu-noble/20240215/incus.tar.xz`,
        },
        {
          title: "List images",
          code: `incus image list ${repoKey}:`,
        },
        {
          title: "Launch a container",
          code: `incus launch ${repoKey}:ubuntu-noble my-container`,
        },
      ];
    case "cargo":
      return [
        {
          title: "Configure Cargo",
          description: "Add to ~/.cargo/config.toml:",
          code: `[registries.${repoKey}]
index = "sparse+${REGISTRY_URL}/cargo/${repoKey}/"
token = "YOUR_TOKEN"`,
        },
        {
          title: "Publish a crate",
          publish: true,
          code: `cargo publish --registry ${repoKey}`,
        },
        {
          title: "Add a dependency",
          description: "In Cargo.toml:",
          code: `[dependencies]
my-crate = { version = "0.1", registry = "${repoKey}" }`,
        },
      ];
    case "helm":
      // The index and the ChartMuseum upload. The backend refuses an OCI push
      // to this format (artifact-keeper#3150).
      return [
        {
          title: "Add Helm repository",
          code: `helm repo add ${repoKey} ${REGISTRY_URL}/helm/${repoKey}/
helm repo update`,
        },
        {
          title: "Push a chart",
          publish: true,
          description: "helm push works only with Helm OCI repositories. Upload the packaged chart here:",
          code: `curl --fail-with-body -u YOUR_USERNAME:YOUR_TOKEN \\
  -F "chart=@my-chart-0.1.0.tgz" \\
  ${REGISTRY_URL}/helm/${repoKey}/api/charts`,
        },
        {
          title: "Install a chart",
          code: `helm install my-release ${repoKey}/my-chart`,
        },
      ];
    case "helm_oci":
      // No `helm repo add`: the backend serves no index.yaml for this format.
      return [
        {
          title: "Login to registry",
          code: `helm registry login ${REGISTRY_HOST}`,
        },
        {
          title: "Push a chart",
          publish: true,
          code: `helm push my-chart-0.1.0.tgz oci://${REGISTRY_HOST}/${repoKey}/`,
        },
        {
          title: "Install a chart",
          code: `helm install my-release oci://${REGISTRY_HOST}/${repoKey}/my-chart --version 0.1.0`,
        },
      ];
    case "nuget":
      return [
        {
          title: "Add NuGet source",
          code: `dotnet nuget add source ${REGISTRY_URL}/nuget/${repoKey}/v3/index.json \\
  --name ${repoKey} --username YOUR_USERNAME --password YOUR_TOKEN`,
        },
        {
          title: "Push a package",
          publish: true,
          code: `dotnet nuget push MyPackage.1.0.0.nupkg --source ${repoKey} --api-key YOUR_TOKEN`,
        },
        {
          title: "Install a package",
          code: `dotnet add package MyPackage --source ${repoKey}`,
        },
      ];
    case "pub":
      return [
        {
          title: "Point the Dart client at this repository",
          description:
            "dart and flutter read the registry location from PUB_HOSTED_URL:",
          code: `export PUB_HOSTED_URL=${REGISTRY_URL}/pub/${repoKey}`,
        },
        {
          title: "Authenticate",
          code: `dart pub token add ${REGISTRY_URL}/pub/${repoKey}`,
        },
        {
          title: "Add a dependency",
          description: "In pubspec.yaml:",
          code: `dependencies:
  my_package:
    hosted: ${REGISTRY_URL}/pub/${repoKey}
    version: ^1.0.0`,
        },
        {
          title: "Resolve dependencies",
          code: `dart pub get   # or: flutter pub get`,
        },
        {
          title: "Publish a package",
          publish: true,
          code: `dart pub publish`,
        },
      ];
    case "go":
      return [
        {
          title: "Configure Go proxy",
          code: `export GOPROXY=${REGISTRY_URL}/go/${repoKey},direct
export GONOSUMCHECK=*`,
        },
        {
          title: "Add a dependency",
          code: "go get example.com/my-module@latest",
        },
      ];
    case "rubygems":
      return [
        {
          title: "Configure Bundler",
          description: "In your Gemfile:",
          code: `source "${REGISTRY_URL}/gems/${repoKey}/"`,
        },
        {
          title: "Push a gem",
          publish: true,
          code: `gem push my-gem-0.1.0.gem --host ${REGISTRY_URL}/gems/${repoKey}/`,
        },
      ];
    case "debian":
      return getAptSetupSteps(repo, aptSigned);
    case "rpm":
      if ((repo.repodata_depth ?? 0) > 0) {
        const depth = repo.repodata_depth ?? 0;
        const root = repodataRootExample(depth);
        const baseUrl = `${REGISTRY_URL}/rpm/${repoKey}/${root}/`;
        const rpmFilename = "foo-1.2.3-1.x86_64.rpm";
        return [
          {
            title: `Repodata Depth: ${depth}`,
            description: `Choose a metadata root with exactly ${depth} directories. Packages below it, including deeper descendants, belong to that root; sibling roots such as build-a and build-b are independent, not child repositories with separate permissions. Upload paths require at least ${depth} directories before the filename. ${depth > 2 ? `Replace ${root} with your actual ${depth}-directory root; the paths below are illustrative placeholders. ` : ""}The repository root does not aggregate these roots. Changes to depth require an eligible empty repository, including no deleted artifact history.`,
          },
          {
            title: "Add YUM/DNF repository",
            description: "Create /etc/yum.repos.d/artifact-keeper.repo for your chosen metadata root. Configure credentials separately for private repositories:",
            code: `[${repoKey}]
name=Artifact Keeper - ${repo.name}
baseurl=${baseUrl}
enabled=1
gpgcheck=0`,
          },
          {
            title: "Metadata location",
            code: `${baseUrl}repodata/repomd.xml`,
          },
          ...(repo.repo_type === "local" ? [{
            title: "Publish an RPM to this metadata root",
            description: "Use your access token and an RPM filename in name-version-release.arch.rpm form, matching the local file and URL basename. Keep the complete relative artifact path in the URL; the server enforces path safety and length limits.",
            code: `curl --fail-with-body -X PUT -H "Authorization: Bearer YOUR_TOKEN" \\
  --upload-file ${rpmFilename} \\
  "${baseUrl}${rpmFilename}"`,
          }] : []),
          {
            title: "Install a package",
            code: "sudo dnf install <package-name>",
          },
        ];
      }
      return [
        {
          title: "Add YUM/DNF repository",
          description: "Create /etc/yum.repos.d/artifact-keeper.repo:",
          code: `[${repoKey}]
name=Artifact Keeper - ${repo.name}
baseurl=${REGISTRY_URL}/rpm/${repoKey}/
enabled=1
gpgcheck=0`,
        },
        {
          title: "Install a package",
          code: `sudo dnf install <package-name>`,
        },
      ];
    case "terraform":
    case "opentofu":
      return [
        {
          title: "Configure provider mirror",
          description: "In ~/.terraformrc:",
          code: `provider_installation {
  network_mirror {
    url = "${REGISTRY_URL}/terraform/${repoKey}/"
  }
}`,
        },
      ];
    case "composer":
      return [
        {
          title: "Add Composer repository",
          code: `composer config repositories.${repoKey} composer ${REGISTRY_URL}/composer/${repoKey}/`,
        },
        {
          title: "Require a package",
          code: `composer require vendor/package`,
        },
      ];
    case "alpine":
      return [
        {
          title: "Add APK repository",
          description: "Add to /etc/apk/repositories:",
          code: `${REGISTRY_URL}/alpine/${repoKey}/`,
        },
        {
          title: "Install a package",
          code: `apk add <package-name>`,
        },
      ];
    case "pacman": {
      if (repo.repo_type === "remote" || repo.repo_type === "virtual") {
        return [
          {
            title: "pacman needs a hosted repository",
            description: `The server serves pacman packages from local and staging repositories only. This ${repo.repo_type} repository answers pacman with an error.`,
          },
        ];
      }
      const isPublic = resolveVisibility(repo) === "public";
      const url = `${REGISTRY_URL}/pacman/${repoKey}`;
      const serverUrl = isPublic ? url : url.replace("://", "://YOUR_USERNAME:YOUR_TOKEN@");
      const curlAuth = isPublic ? "" : "-u YOUR_USERNAME:YOUR_TOKEN ";
      const packageFile = "my-package-1.0.0-1-x86_64.pkg.tar.zst";
      const upload = `curl --fail-with-body -H "Authorization: Bearer YOUR_TOKEN" \\\n  -T`;
      return [
        {
          title: "Trust the signing key of the repository",
          description:
            "Only for a repository with a signing key, which signs the package database. The download fails with error 404 if there is none: skip this step then. The second command shows the key ID to put into the last one.",
          code: `curl -fL ${curlAuth}-o artifact-keeper.asc ${url}/gpg-key.asc
gpg --show-keys artifact-keeper.asc
sudo pacman-key --add artifact-keeper.asc
sudo pacman-key --lsign-key <key-id>`,
        },
        {
          title: "Add the repository",
          description: `Add to /etc/pacman.conf. ${isPublic ? "" : "This repository is not public, so the address carries your credentials (percent-encode any @ or : in them). Every user of the machine can read this file, so use a token that can only read. "}With this SigLevel, pacman refuses a package without a signature. Import the public key of whoever signs your packages with pacman-key as well. SigLevel = Optional would accept packages without a signature: pacman then installs them with root rights and cannot notice that one was changed.`,
          code: `[${repoKey}]
SigLevel = Required DatabaseOptional
Server = ${serverUrl}/$arch`,
        },
        {
          title: "Upload a package",
          publish: true,
          description:
            "Keep the file name that makepkg gave the package; the server refuses any other. Upload the package first, then its signature (makepkg --sign).",
          code: `${upload} ${packageFile} ${url}/${packageFile}
${upload} ${packageFile}.sig ${url}/${packageFile}.sig`,
        },
        {
          title: "Install a package",
          code: "sudo pacman -Syu <package-name>",
        },
      ];
    }
    case "vscode": {
      // The gateway serves the VSCodium/code-server gallery-service contract
      // under /vscode/<repoKey>/... ; official VS Code additionally exposes
      // a /gallery/manifest endpoint for its enterprise policy. The backend
      // only serves gallery routes for public Remote repositories (501 for
      // non-Remote, 403 for private), since gallery clients cannot send
      // credentials; everything else gets the direct download route.
      if (repo.repo_type !== "remote" || !repo.is_public) {
        return [
          {
            title: "VS Code gallery requires a public Remote repository",
            description:
              "The gallery gateway (/vscode/<key>/gallery) only serves public Remote repositories that proxy an Open VSX gallery, because gallery clients cannot send credentials. For this repository, download extensions with the direct download route instead (add -u <username>:<api-token> when the repository is private):",
            code: `curl -O ${REGISTRY_URL}/vscode/${repoKey}/extensions/<publisher>/<name>/<version>/download`,
          },
        ];
      }
      const galleryUrl = `${REGISTRY_URL}/vscode/${repoKey}/gallery`;
      const itemUrl = `${REGISTRY_URL}/vscode/${repoKey}/item`;
      const latestUrlTemplate = `${galleryUrl}/{publisher}/{name}/latest`;
      const manifestUrl = `${galleryUrl}/manifest`;
      return [
        {
          title: "Configure VSCodium (persistent)",
          description:
            "Public Remote repositories only. Create product.json in VSCodium's user configuration directory: ~/.config/VSCodium on Linux ($XDG_CONFIG_HOME/VSCodium when that is set), ~/Library/Application Support/VSCodium on macOS, or %APPDATA%\\VSCodium on Windows. latestUrlTemplate is required alongside extensionUrlTemplate: omitting it can let an update lookup fall back to open-vsx.org directly, bypassing this repository. Restart VSCodium after editing.",
          code: `{
  "extensionsGallery": {
    "serviceUrl": "${galleryUrl}",
    "itemUrl": "${itemUrl}",
    "extensionUrlTemplate": "${latestUrlTemplate}",
    "latestUrlTemplate": "${latestUrlTemplate}",
    "controlUrl": ""
  }
}`,
        },
        {
          title: "Configure code-server",
          description:
            "Set EXTENSIONS_GALLERY before starting code-server (shell, container env, or systemd unit), then restart the process:",
          code: `export EXTENSIONS_GALLERY='{
  "serviceUrl": "${galleryUrl}",
  "itemUrl": "${itemUrl}",
  "extensionUrlTemplate": "${latestUrlTemplate}"
}'
code-server`,
        },
        {
          title: "Official Visual Studio Code (desktop, enterprise policy only)",
          description:
            "Official VS Code cannot be pointed at a third-party gallery without administrative setup: it requires the enterprise ExtensionGalleryServiceUrl policy, VS Code 1.99+, a signed-in account with the matching entitlement, and a supported desktop policy deployment (Windows Group Policy, a macOS configuration profile, or a Linux policy file). It does not cover VS Code Server or VS Code for the Web. Deploy the policy with this manifest URL, then run Developer: Policy Diagnostics to confirm it applied:",
          code: manifestUrl,
        },
      ];
    }
    case "protobuf":
      // The backend serves the buf CLI's binary Connect codec on hosted
      // (local, staging) repositories; a remote or virtual one answers it with Connect
      // `unimplemented` (artifact-keeper#5066 / #5074).
      if (repo.repo_type === "remote" || repo.repo_type === "virtual") {
        return [
          {
            title: "buf CLI needs a hosted repository",
            description: `The buf CLI can push to and resolve modules from a local or staging protobuf repository only. This ${repo.repo_type} repository answers the buf CLI with "unimplemented", so point buf at a local protobuf repository, or at the upstream registry directly.`,
          },
        ];
      }
      return [
        {
          title: "Point a hostname at this repository",
          // A buf module name is exactly registry/owner/name, and buf only
          // prepends a scheme to the registry segment before appending the RPC
          // path -- there is nowhere to put the /proto/<repo> prefix this
          // server serves BSR under. So the repository needs a host of its own
          // whose root maps onto that prefix; nothing the CLI accepts can
          // stand in for it.
          // buf only speaks HTTPS, and nginx's 1 MiB default body limit
          // answers a larger buf push with 413; the backend's protobuf routes
          // accept up to 256 MiB (#1193).
          description: `A buf module name is always registry/owner/name, so it cannot carry this repository's /proto/${repoKey} path. Give the repository a hostname whose root maps onto ${REGISTRY_URL}/proto/${repoKey}/, then use that hostname below. The buf CLI only connects over HTTPS, so the hostname needs a TLS certificate.`,
          code: `# nginx, on the host serving bsr.example.com
server {
    listen 443 ssl;
    server_name bsr.example.com;
    ssl_certificate     /etc/ssl/certs/bsr.example.com.pem;
    ssl_certificate_key /etc/ssl/private/bsr.example.com.key;

    # nginx's 1 MiB default rejects a larger buf push with 413
    client_max_body_size 256m;

    location / {
        proxy_pass ${REGISTRY_URL}/proto/${repoKey}/;
    }
}`,
        },
        {
          title: "Configure buf.yaml",
          description: "Name the module after that hostname:",
          code: `# buf.yaml
version: v2
modules:
  - path: proto
    name: bsr.example.com/myorg/mymodule`,
        },
        {
          title: "Authenticate with buf CLI",
          // Not `buf registry login`: it validates the token through
          // buf.alpha AuthnService/GetCurrentUser, which the backend does not
          // serve, so it always reports an invalid token.
          description: "buf reads the token from BUF_TOKEN (buf registry login does not work against Artifact Keeper):",
          code: `export BUF_TOKEN=YOUR_TOKEN@bsr.example.com`,
        },
        {
          title: "Push a module",
          description: "buf push reads its destination from buf.yaml:",
          code: `buf push --create`,
        },
        {
          title: "Add a dependency",
          description: "In buf.yaml, add deps and run update:",
          code: `# buf.yaml
deps:
  - bsr.example.com/owner/module

# Then resolve:
buf dep update`,
        },
      ];
    default:
      return [
        {
          title: "Upload an artifact",
          publish: true,
          code: `curl -X PUT -H "Authorization: Bearer YOUR_TOKEN" \\
  -T ./my-file.tar.gz \\
  ${REGISTRY_URL}/api/v1/repositories/${repoKey}/artifacts/my-file.tar.gz`,
        },
        {
          title: "Download an artifact",
          code: `curl -O ${REGISTRY_URL}/api/v1/repositories/${repoKey}/download/my-file.tar.gz`,
        },
      ];
  }
}

// -- CodeBlock component --

function CodeBlock({ code }: { code: string }) {
  return (
    <div className="relative group">
      <pre className="rounded-lg bg-muted border p-4 text-sm overflow-x-auto whitespace-pre-wrap break-all">
        <code>{code}</code>
      </pre>
      <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
        <CopyButton value={code} />
      </div>
    </div>
  );
}

// -- StepsList component (numbered step list with code blocks) --

export function StepsList({ steps }: { steps: SetupStep[] }) {
  return (
    <div className="space-y-6">
      {steps.map((step, i) => (
        <div key={i} className="space-y-2">
          <h4 className="text-sm font-semibold flex items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-bold">
              {i + 1}
            </span>
            {step.title}
          </h4>
          {step.description && (
            <p className="text-sm text-muted-foreground ml-8">
              {step.description}
            </p>
          )}
          {step.code !== undefined && (
            <div className="ml-8">
              <CodeBlock code={step.code} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// -- RepoSetupGuide component --

/** Format-aware client-setup instructions for one repository: client-variant
 *  tabs (JVM/npm/PyPI) or a flat step list. Used by the Setup page and the
 *  per-repo Setup tab (#560). */
export function RepoSetupGuide({ repo }: { repo: Repository }) {
  if (repo.format === "debian" && repo.repo_type !== "remote") {
    return <AptSetupGuide repo={repo} />;
  }
  return <SetupContent content={getRepoSetupContent(repo)} />;
}

/** Asks the server whether the repository has a key that apt can use. */
function AptSetupGuide({ repo }: { repo: Repository }) {
  // The signing settings need a session, the guide of a public repository does not.
  const { isAuthenticated } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ["signing-config", repo.id],
    queryFn: () => signingApi.getRepoConfig(repo.id),
    enabled: isAuthenticated,
  });
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  const signed = data && !!(data.sign_metadata && data.key?.is_active && data.key.key_type === "gpg");
  return <SetupContent content={getRepoSetupContent(repo, signed)} />;
}

function SetupContent({ content }: { content: RepoSetupContent }) {
  if (content.kind === "variants") {
    return (
      <Tabs defaultValue={content.defaultKey}>
        {/* h-auto + flex-wrap: 4 JVM client labels overflow at ~360px;
            let them wrap to a second row on narrow viewports. */}
        <TabsList className="h-auto flex-wrap">
          {content.variants.map((variant) => (
            <TabsTrigger key={variant.key} value={variant.key}>
              {variant.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {content.variants.map((variant) => (
          <TabsContent key={variant.key} value={variant.key} className="mt-4">
            <StepsList steps={variant.steps} />
          </TabsContent>
        ))}
      </Tabs>
    );
  }

  return <StepsList steps={content.steps} />;
}
