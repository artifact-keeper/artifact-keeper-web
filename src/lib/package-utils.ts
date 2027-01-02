import { buildPomDependencySnippet, parseMavenPackageName } from "./maven";

/**
 * Where the package lives, for formats whose client addresses a package by
 * registry location (OCI images, OCI artifacts, Helm charts). Without it those
 * commands fall back to the bare package name, which a client resolves
 * against its default registry (Docker Hub for `docker pull`), not this one.
 */
export interface InstallLocation {
  /** Registry host as the client sees it, e.g. `window.location.host`. */
  host?: string;
  repoKey?: string;
  /** Scheme the host is reached on, `https:` unless given. */
  protocol?: string;
}

/** The registry host the browser reached the UI on, or undefined server-side. */
export function currentRegistryHost(): string | undefined {
  return typeof window !== "undefined" ? window.location.host : undefined;
}

/**
 * Names and versions come from uploaded files. A command that puts them into a
 * shell line is only offered when they consist of the characters that the
 * format itself allows, none of which the shell or the client interprets.
 */
function isShellSafe(...values: string[]): boolean {
  return values.every((value) => /^[A-Za-z0-9_][\w.+~^/-]*$/.test(value));
}

export function getInstallCommand(
  packageName: string,
  version: string | undefined,
  format: string,
  location: InstallLocation = {}
): string | null {
  const v = version || "latest";
  const { host, repoKey, protocol = "https:" } = location;
  // `host/repoKey/name` is how the OCI surface addresses a repository's image;
  // the Setup Guide emits the same shape for `docker pull` and `helm push`.
  const ociRef =
    host && repoKey ? `${host}/${repoKey}/${packageName}` : packageName;
  switch (format) {
    case "npm":
    case "yarn":
    case "pnpm":
      return `npm install ${packageName}@${v}`;
    case "pypi":
    case "poetry":
    // JupyterLab prebuilt extensions are pip wheels served by the PyPI
    // handler (artifact-keeper#3784), so they install like any PyPI project.
    case "jupyter":
      return `pip install ${packageName}==${v}`;
    case "maven": {
      // Maven package names arrive colon-joined as `groupId:artifactId`
      // (issue: the full string used to be emitted as the artifactId with a
      // `...` placeholder groupId). Split on the colon delimiter; when the
      // name carries no groupId, keep the `...` placeholder.
      const gav = parseMavenPackageName(packageName);
      return buildPomDependencySnippet({
        groupId: gav.groupId ?? "...",
        artifactId: gav.artifactId,
        version: gav.version ?? v,
      });
    }
    case "gradle": {
      const gav = parseMavenPackageName(packageName);
      const group = gav.groupId ?? "GROUP";
      return `implementation '${group}:${gav.artifactId}:${gav.version ?? v}'`;
    }
    case "sbt": {
      const gav = parseMavenPackageName(packageName);
      const group = gav.groupId ?? "GROUP";
      return `libraryDependencies += "${group}" % "${gav.artifactId}" % "${gav.version ?? v}"`;
    }
    case "cargo":
      return `cargo add ${packageName}@${v}`;
    case "nuget":
      return `dotnet add package ${packageName} --version ${v}`;
    case "go":
      if (!isShellSafe(packageName, v)) return null;
      // The backend stores Go versions with their leading `v`.
      return `go get ${packageName}@${!version || v.startsWith("v") ? v : `v${v}`}`;
    case "rubygems":
      return `gem install ${packageName} -v ${v}`;
    case "docker":
    case "podman":
    case "buildx":
      return `docker pull ${ociRef}:${v}`;
    case "incus":
    case "lxc":
      return `incus image copy ${packageName} local: --alias ${packageName}`;
    case "helm":
      // Assumes the repository was added under its key, as the Setup Guide's
      // `helm repo add <repoKey> ...` does.
      return repoKey
        ? `helm install ${packageName} ${repoKey}/${packageName} --version ${v}`
        : `helm install ${packageName} --version ${v}`;
    case "helm_oci":
      return host && repoKey
        ? `helm install ${packageName} oci://${ociRef} --version ${v}`
        : `helm install ${packageName} --version ${v}`;
    case "composer":
      return `composer require ${packageName}:${v}`;
    case "hex":
      return `mix deps.get ${packageName} ${v}`;
    case "cocoapods":
      return `pod '${packageName}', '${v}'`;
    case "swift":
      return `.package(url: "${packageName}", from: "${v}")`;
    case "terraform":
    case "opentofu":
      return `terraform {\n  required_providers {\n    ${packageName} = { version = "${v}" }\n  }\n}`;
    case "conda":
    case "conda_native":
      return `conda install ${packageName}=${v}`;
    case "alpine":
      return `apk add ${packageName}=${v}`;
    case "pub":
      return `dart pub add ${packageName}:${v}`;
    case "ansible":
      return `ansible-galaxy collection install ${packageName}:${v}`;
    case "cran":
      return `install.packages("${packageName}")`;
    case "vagrant":
      return `vagrant box add ${packageName} --box-version ${v}`;
    case "puppet":
      return `puppet module install ${packageName} --version ${v}`;
    case "chef":
      return `knife supermarket install ${packageName} ${v}`;
    case "conan":
      return `conan install ${packageName}/${v}@`;
    case "vscode": {
      // `code --install-extension <id>` asks the gallery that VS Code is set up
      // for, by default the public Marketplace. Only a public repository can be
      // such a gallery, so the file is downloaded from this one and installed.
      const [publisher, ...rest] = packageName.split(".");
      const name = rest.join(".");
      if (!version || !isShellSafe(publisher, name, version) || /\//.test(packageName + version)) return null;
      const base = host && repoKey
        ? `${protocol}//${host}/vscode/${encodeURIComponent(repoKey)}`
        : "https://<registry>/vscode/<repo>";
      const file = `${packageName}-${version}.vsix`;
      const url = `${base}/extensions/${publisher}/${name}/${encodeURIComponent(version)}/download`;
      return (
        `curl -fL -H "Authorization: Bearer $AK_TOKEN" -o ${file} ${url} &&\n` +
        `code --install-extension ${file}`
      );
    }
    case "agentplugins": {
      // `ak agent plugins install` resolves the version itself; pin it only
      // when one is known (artifact-keeper#5251).
      const repoFlag = repoKey ? ` --repo ${repoKey}` : " --repo <repo>";
      const versionFlag = version ? ` --version ${version}` : "";
      return `ak agent plugins install ${packageName}${repoFlag} --harness claude${versionFlag}`;
    }
    case "mcp": {
      // An MCP server entry is a recipe, not a package: the copyable one-liner
      // is the registry read of the exact version, whose served document
      // carries the Artifact Keeper coordinates (artifact-keeper#5253). The
      // per-client snippets live in the server's Install panel.
      const base = host && repoKey ? `https://${host}/mcp/${repoKey}` : `<registry>/mcp/${repoKey ?? "<repo>"}`;
      return `curl ${base}/v0.1/servers/${encodeURIComponent(packageName)}/versions/${encodeURIComponent(v)}`;
    }
    case "chocolatey":
      return `choco install ${packageName} --version ${v}`;
    case "powershell":
      return `Install-Module ${packageName} -RequiredVersion ${v}`;
    case "huggingface": {
      // `hf` downloads from huggingface.co unless HF_ENDPOINT points it at
      // this repository, so the endpoint is part of the command, not optional
      // client config (artifact-keeper#5290). `huggingface-cli` is the
      // deprecated name of the same CLI.
      const endpoint =
        host && repoKey
          ? `https://${host}/huggingface/${repoKey}`
          : "https://<registry>/huggingface/<repo>";
      const revision = version ? ` --revision ${version}` : "";
      return (
        `HF_ENDPOINT=${endpoint} hf download ${packageName}${revision}\n` +
        "# If the download fails with a 404 on xet-read-token, add HF_HUB_DISABLE_XET=1"
      );
    }
    case "bazel":
      return `bazel_dep(name = "${packageName}", version = "${v}")`;
    case "rpm":
      if (!isShellSafe(packageName, v)) return null;
      // dnf finds the architecture itself, in the repository of the Setup Guide.
      // The stored version is `version-release`.
      return version ? `sudo dnf install ${packageName}-${v}` : `sudo dnf install ${packageName}`;
    case "debian":
      return `apt-get install ${packageName}=${v}`;
    case "oras":
    case "wasm_oci":
      return `oras pull ${ociRef}:${v}`;
    case "bower":
      return `bower install ${packageName}#${v}`;
    case "gitlfs":
      return `git lfs pull ${packageName}`;
    case "opkg":
      return `opkg install ${packageName}`;
    default:
      // No client command: callers must resolve the version's actual files.
      return null;
  }
}

export function getPackageDownloadCommand(
  baseUrl: string,
  repoKey: string,
  path: string,
): string {
  const segments = path.split("/");
  if (segments.some((part) => !part || part === "." || part === "..") || /[\\\x00-\x1f\x7f]/.test(path)) {
    throw new Error("Unsafe artifact path");
  }
  const url = `${baseUrl.replace(/\/$/, "")}/api/v1/repositories/${encodeURIComponent(repoKey)}/download/${segments.map(encodeURIComponent).join("/")}`;
  // -O would name the file from the encoded URL (`a%2Bb.tgz`), so name it explicitly.
  const name = segments[segments.length - 1].replaceAll("'", "'\\''");
  return `curl -fL -H "Authorization: Bearer $AK_TOKEN" -o '${name}' '${url.replaceAll("'", "%27")}'`;
}

export const FORMAT_OPTIONS: string[] = [
  "maven",
  "gradle",
  "npm",
  "pypi",
  "nuget",
  "go",
  "rubygems",
  "docker",
  "helm",
  "rpm",
  "debian",
  "conan",
  "cargo",
  "generic",
  "github",
  "mise",
  "aqua",
  "podman",
  "buildx",
  "oras",
  "wasm_oci",
  "helm_oci",
  "poetry",
  "jupyter",
  "conda",
  "yarn",
  "bower",
  "pnpm",
  "chocolatey",
  "powershell",
  "terraform",
  "opentofu",
  "alpine",
  "conda_native",
  "composer",
  "hex",
  "cocoapods",
  "swift",
  "pub",
  "sbt",
  "chef",
  "puppet",
  "ansible",
  "gitlfs",
  "vscode",
  "jetbrains",
  "agentplugins",
  "mcp",
  "huggingface",
  "mlmodel",
  "cran",
  "vagrant",
  "opkg",
  "pacman",
  "p2",
  "bazel",
  "protobuf",
  "incus",
  "lxc",
];
