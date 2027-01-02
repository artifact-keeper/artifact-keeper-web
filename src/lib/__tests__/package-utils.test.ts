import { describe, it, expect } from "vitest";
import { getInstallCommand, getPackageDownloadCommand, FORMAT_OPTIONS } from "../package-utils";

const pkg = "my-package";
const ver = "1.2.3";

// Data-driven test: [format, expected substring or exact match]
// Using "contains" for multi-line outputs, exact match for single-line commands.
const FORMAT_EXPECTATIONS: [string, string, "exact" | "contains"][] = [
  // JavaScript ecosystem
  ["npm", "npm install my-package@1.2.3", "exact"],
  ["yarn", "npm install my-package@1.2.3", "exact"],
  ["pnpm", "npm install my-package@1.2.3", "exact"],
  // Python
  ["pypi", "pip install my-package==1.2.3", "exact"],
  ["poetry", "pip install my-package==1.2.3", "exact"],
  ["jupyter", "pip install my-package==1.2.3", "exact"],
  // JVM — each format gets its own client snippet (#361). Pre-#361 all
  // three returned Maven XML, which was wrong for gradle/sbt repos.
  ["maven", "<artifactId>my-package</artifactId>", "contains"],
  ["gradle", "implementation 'GROUP:my-package:1.2.3'", "exact"],
  ["sbt", `libraryDependencies += "GROUP" % "my-package" % "1.2.3"`, "exact"],
  // Rust
  ["cargo", "cargo add my-package@1.2.3", "exact"],
  // .NET
  ["nuget", "dotnet add package my-package --version 1.2.3", "exact"],
  // Go
  ["go", "go get my-package@v1.2.3", "exact"],
  // Ruby
  ["rubygems", "gem install my-package -v 1.2.3", "exact"],
  // Container images
  ["docker", "docker pull my-package:1.2.3", "exact"],
  ["podman", "docker pull my-package:1.2.3", "exact"],
  ["buildx", "docker pull my-package:1.2.3", "exact"],
  // Incus/LXC containers
  ["incus", "incus image copy", "contains"],
  ["lxc", "incus image copy", "contains"],
  // Helm charts
  ["helm", "helm install my-package --version 1.2.3", "exact"],
  ["helm_oci", "helm install my-package --version 1.2.3", "exact"],
  // PHP
  ["composer", "composer require my-package:1.2.3", "exact"],
  // Elixir
  ["hex", "mix deps.get my-package 1.2.3", "exact"],
  // Apple
  ["cocoapods", "pod 'my-package', '1.2.3'", "exact"],
  ["swift", '.package(url: "my-package", from: "1.2.3")', "exact"],
  // Infrastructure
  ["terraform", "required_providers", "contains"],
  ["opentofu", "required_providers", "contains"],
  // Conda
  ["conda", "conda install my-package=1.2.3", "exact"],
  ["conda_native", "conda install my-package=1.2.3", "exact"],
  // Linux packages
  ["alpine", "apk add my-package=1.2.3", "exact"],
  ["debian", "apt-get install my-package=1.2.3", "exact"],
  ["rpm", "sudo dnf install my-package-1.2.3", "exact"],
  // Dart
  ["pub", "dart pub add my-package:1.2.3", "exact"],
  // Automation
  ["ansible", "ansible-galaxy collection install my-package:1.2.3", "exact"],
  ["vagrant", "vagrant box add my-package --box-version 1.2.3", "exact"],
  ["puppet", "puppet module install my-package --version 1.2.3", "exact"],
  ["chef", "knife supermarket install my-package 1.2.3", "exact"],
  // C/C++
  ["conan", "conan install my-package/1.2.3@", "exact"],
  // R
  ["cran", 'install.packages("my-package")', "exact"],
  // IDE extensions
  // AI agent plugins (artifact-keeper#5251)
  ["agentplugins", "ak agent plugins install my-package --repo <repo> --harness claude --version 1.2.3", "exact"],
  // Windows
  ["chocolatey", "choco install my-package --version 1.2.3", "exact"],
  ["powershell", "Install-Module my-package -RequiredVersion 1.2.3", "exact"],
  // ML/AI
  ["huggingface", "HF_ENDPOINT=https://<registry>/huggingface/<repo> hf download my-package --revision 1.2.3", "contains"],
  // Build systems
  ["bazel", 'bazel_dep(name = "my-package", version = "1.2.3")', "exact"],
  // OCI/WASM
  ["oras", "oras pull my-package:1.2.3", "exact"],
  ["wasm_oci", "oras pull my-package:1.2.3", "exact"],
  // Legacy/Other
  ["bower", "bower install my-package#1.2.3", "exact"],
  ["gitlfs", "git lfs pull my-package", "exact"],
  ["opkg", "opkg install my-package", "exact"],
];

describe("getInstallCommand", () => {
  it.each(FORMAT_EXPECTATIONS)(
    "returns correct command for %s format",
    (format, expected, matchType) => {
      const result = getInstallCommand(pkg, ver, format);
      if (matchType === "exact") {
        expect(result).toBe(expected);
      } else {
        expect(result).toContain(expected);
      }
    }
  );

  it.each(["generic", "github", "mise", "aqua", "jetbrains", "mlmodel", "p2", "protobuf", "pacman", "unknown-format"])(
    "%s needs real artifact paths instead of a copyable placeholder",
    (format) => expect(getInstallCommand(pkg, ver, format)).toBeNull(),
  );

  it("uses 'latest' when version is undefined", () => {
    expect(getInstallCommand(pkg, undefined, "npm")).toBe(
      "npm install my-package@latest"
    );
    expect(getInstallCommand(pkg, undefined, "docker")).toBe(
      "docker pull my-package:latest"
    );
  });

  it("keeps the v of a Go version instead of adding a second one (#1519)", () => {
    expect(getInstallCommand("example.com/demo", "v1.1.0", "go")).toBe("go get example.com/demo@v1.1.0");
    expect(getInstallCommand("example.com/demo", "v2.0.0+incompatible", "go")).toBe(
      "go get example.com/demo@v2.0.0+incompatible",
    );
    expect(getInstallCommand("example.com/demo", undefined, "go")).toBe("go get example.com/demo@latest");
  });

  it("names an RPM package for dnf without a file name (#1520)", () => {
    expect(getInstallCommand("demo", "1.10-1", "rpm")).toBe("sudo dnf install demo-1.10-1");
    expect(getInstallCommand("gtk2+", "1.0~rc1-1.el9", "rpm")).toBe("sudo dnf install gtk2+-1.0~rc1-1.el9");
    expect(getInstallCommand("demo", undefined, "rpm")).toBe("sudo dnf install demo");
  });

  it.each([
    ["rpm", "demo;id", "1.0-1"],
    ["rpm", "-x", "1.0-1"],
    ["rpm", "demo", "1.0-1 & id"],
    ["go", "example.com/demo;id", "v1.0.0"],
    ["go", "example.com/$(id)", "v1.0.0"],
    ["go", "-toolexec=id", "v1.0.0"],
    ["go", "example.com/demo", "v1.0.0`id`"],
    ["go", "example.com/demo\nid", "v1.0.0"],
  ])("offers no %s command for the name %s with version %s", (format, name, version) => {
    expect(getInstallCommand(name, version, format)).toBeNull();
  });

  describe("with a registry location", () => {
    const location = { host: "registry.example.com", repoKey: "images" };

    it.each(["docker", "podman", "buildx"])(
      "%s pulls from host/repoKey/name, not the client's default registry",
      (format) => {
        expect(getInstallCommand(pkg, ver, format, location)).toBe(
          "docker pull registry.example.com/images/my-package:1.2.3"
        );
      }
    );

    it.each(["oras", "wasm_oci"])("%s pulls from host/repoKey/name", (format) => {
      expect(getInstallCommand(pkg, ver, format, location)).toBe(
        "oras pull registry.example.com/images/my-package:1.2.3"
      );
    });

    it("helm_oci installs from the oci:// reference", () => {
      expect(getInstallCommand(pkg, ver, "helm_oci", location)).toBe(
        "helm install my-package oci://registry.example.com/images/my-package --version 1.2.3"
      );
    });

    it("helm installs the chart through the repo alias the Setup Guide adds", () => {
      expect(getInstallCommand(pkg, ver, "helm", location)).toBe(
        "helm install my-package images/my-package --version 1.2.3"
      );
    });

    it("keeps the bare name when the host is unknown", () => {
      expect(getInstallCommand(pkg, ver, "docker", { repoKey: "images" })).toBe(
        "docker pull my-package:1.2.3"
      );
    });

    it("agentplugins installs from the repository through the ak CLI", () => {
      expect(getInstallCommand(pkg, ver, "agentplugins", location)).toBe(
        "ak agent plugins install my-package --repo images --harness claude --version 1.2.3"
      );
      expect(getInstallCommand(pkg, undefined, "agentplugins", location)).toBe(
        "ak agent plugins install my-package --repo images --harness claude"
      );
    });

    it("mcp reads the exact version from the repository's registry API", () => {
      expect(getInstallCommand("com.acme/weather", ver, "mcp", location)).toBe(
        "curl https://registry.example.com/mcp/images/v0.1/servers/com.acme%2Fweather/versions/1.2.3"
      );
      expect(getInstallCommand("com.acme/weather", undefined, "mcp", { repoKey: "images" })).toBe(
        "curl <registry>/mcp/images/v0.1/servers/com.acme%2Fweather/versions/latest"
      );
    });

    it("huggingface points hf at this repository through HF_ENDPOINT", () => {
      // artifact-keeper#5290: without HF_ENDPOINT the command downloads from
      // huggingface.co and bypasses the registry.
      const [command, note] = getInstallCommand(pkg, ver, "huggingface", location)!.split("\n");
      expect(command).toBe(
        "HF_ENDPOINT=https://registry.example.com/huggingface/images hf download my-package --revision 1.2.3"
      );
      expect(note).toContain("HF_HUB_DISABLE_XET=1");
      expect(getInstallCommand(pkg, undefined, "huggingface", location)).toMatch(
        /^HF_ENDPOINT=https:\/\/registry\.example\.com\/huggingface\/images hf download my-package\n/
      );
    });

    it("huggingface uses placeholders, never huggingface.co, when the location is unknown", () => {
      const command = getInstallCommand(pkg, ver, "huggingface", { repoKey: "images" });
      expect(command).toContain("HF_ENDPOINT=https://<registry>/huggingface/<repo> hf download");
      expect(command).not.toContain("huggingface-cli");
    });

    it("leaves formats that resolve through client config unchanged", () => {
      expect(getInstallCommand(pkg, ver, "npm", location)).toBe(
        "npm install my-package@1.2.3"
      );
    });
  });

  describe("vscode (#1371)", () => {
    const location = { host: "registry.example.com", repoKey: "my-vscode" };

    it("downloads the extension from this repository and installs the file", () => {
      expect(getInstallCommand("example.demo", "1.0.0", "vscode", location)).toBe(
        'curl -fL -H "Authorization: Bearer $AK_TOKEN" -o example.demo-1.0.0.vsix ' +
          "https://registry.example.com/vscode/my-vscode/extensions/example/demo/1.0.0/download &&\n" +
          "code --install-extension example.demo-1.0.0.vsix",
      );
    });

    it("keeps the scheme of the registry and dots in the extension name", () => {
      const command = getInstallCommand("example.demo.tools", "1.0.0+b1", "vscode", {
        ...location,
        host: "localhost:3000",
        protocol: "http:",
      });
      expect(command).toContain(
        "http://localhost:3000/vscode/my-vscode/extensions/example/demo.tools/1.0.0%2Bb1/download",
      );
      expect(command).toContain("code --install-extension example.demo.tools-1.0.0+b1.vsix");
    });

    it("uses placeholders when the location is unknown, never the default gallery", () => {
      const command = getInstallCommand("example.demo", "1.0.0", "vscode");
      expect(command).toContain("https://<registry>/vscode/<repo>/extensions/example/demo/1.0.0/download");
      expect(command).not.toContain("example.demo@");
    });

    it.each([
      ["example.demo$(id)", "1.0.0"],
      ["example.demo", "1.0.0;id"],
      ["example.demo", "../1.0.0"],
      ["example.a/../../demo", "1.0.0"],
      ["no-publisher", "1.0.0"],
      ["example.demo", undefined],
    ])("offers no command for %s %s", (name, version) => {
      expect(getInstallCommand(name, version, "vscode", location)).toBeNull();
    });
  });

  it("maven output includes version element", () => {
    const result = getInstallCommand(pkg, ver, "maven");
    expect(result).toContain(`<version>${ver}</version>`);
  });

  it("terraform output includes version constraint", () => {
    const result = getInstallCommand(pkg, ver, "terraform");
    expect(result).toContain('terraform {');
    expect(result).toContain(`version = "${ver}"`);
  });
});

describe("getPackageDownloadCommand", () => {
  it("downloads the actual version path from this instance under the file's own name", () => {
    expect(getPackageDownloadCommand("http://localhost:3000", "my-generic", "my-dataset/2026-08-28/data.tar.gz")).toBe(
      `curl -fL -H "Authorization: Bearer $AK_TOKEN" -o 'data.tar.gz' 'http://localhost:3000/api/v1/repositories/my-generic/download/my-dataset/2026-08-28/data.tar.gz'`,
    );
  });

  it("encodes URLs, quotes literal shell arguments and keeps an active-instance proxy prefix", () => {
    const command = getPackageDownloadCommand(
      "https://registry.example/api/v1/instances/remote/proxy/",
      "my repo",
      "dataset/1.0/O'Brien $5 (#3)?.zip",
    );
    expect(command).toContain("'https://registry.example/api/v1/instances/remote/proxy/api/v1/repositories/my%20repo/download/dataset/1.0/O%27Brien%20%245%20(%233)%3F.zip'");
    // The saved name is the decoded basename, not the encoded URL segment.
    expect(command).toContain(`-o 'O'\\''Brien $5 (#3)?.zip' `);
  });

  it.each(["/etc/passwd", "../escape", "dataset/../escape", "dataset/./file", "dataset//file"])(
    "refuses unsafe output path %s",
    (path) => expect(() => getPackageDownloadCommand("https://registry.example", "repo", path)).toThrow("Unsafe artifact path"),
  );
});

// Maven package names are stored colon-joined as `groupId:artifactId`
// (backend maven_package_name). Issue artifact-keeper#3136: the snippet
// emitted the full name as the artifactId with a `...` placeholder groupId.
describe("getInstallCommand with colon-joined Maven coordinates", () => {
  it("splits groupId and artifactId in the pom.xml dependency snippet (issue reproduction)", () => {
    expect(
      getInstallCommand(
        "com.example.team:team-spring-archetype",
        "4.2.1-0-SNAPSHOT",
        "maven"
      )
    ).toBe(
      "<dependency>\n" +
        "  <groupId>com.example.team</groupId>\n" +
        "  <artifactId>team-spring-archetype</artifactId>\n" +
        "  <version>4.2.1-0-SNAPSHOT</version>\n" +
        "</dependency>"
    );
  });

  it("splits on the colon, not on dots: dotted groupId with hyphenated artifactId", () => {
    const result = getInstallCommand("com.acme.sub:my-artifact", "1.0", "maven");
    expect(result).toContain("<groupId>com.acme.sub</groupId>");
    expect(result).toContain("<artifactId>my-artifact</artifactId>");
    expect(result).toContain("<version>1.0</version>");
  });

  it("keeps dots inside the artifactId intact", () => {
    const result = getInstallCommand("org.foo:bar.baz", "2.0-SNAPSHOT", "maven");
    expect(result).toContain("<groupId>org.foo</groupId>");
    expect(result).toContain("<artifactId>bar.baz</artifactId>");
    expect(result).toContain("<version>2.0-SNAPSHOT</version>");
  });

  it("never leaks the colon-joined name into the artifactId element", () => {
    const result = getInstallCommand(
      "com.example.team:team-spring-archetype",
      "4.2.1-0-SNAPSHOT",
      "maven"
    );
    expect(result).not.toContain("<groupId>...</groupId>");
    expect(result).not.toContain("<artifactId>com.example.team:");
  });

  it("positive control: a colon-free name still renders as the artifactId with the placeholder groupId", () => {
    expect(getInstallCommand("my-package", "1.2.3", "maven")).toBe(
      "<dependency>\n" +
        "  <groupId>...</groupId>\n" +
        "  <artifactId>my-package</artifactId>\n" +
        "  <version>1.2.3</version>\n" +
        "</dependency>"
    );
  });

  it("gradle snippet uses the real groupId instead of the GROUP placeholder", () => {
    expect(
      getInstallCommand("com.acme.sub:my-artifact", "1.0", "gradle")
    ).toBe("implementation 'com.acme.sub:my-artifact:1.0'");
  });

  it("sbt snippet uses the real groupId instead of the GROUP placeholder", () => {
    expect(getInstallCommand("org.foo:bar.baz", "2.0-SNAPSHOT", "sbt")).toBe(
      'libraryDependencies += "org.foo" % "bar.baz" % "2.0-SNAPSHOT"'
    );
  });
});

describe("FORMAT_OPTIONS", () => {
  it("is a non-empty array of unique strings", () => {
    expect(Array.isArray(FORMAT_OPTIONS)).toBe(true);
    expect(FORMAT_OPTIONS.length).toBeGreaterThan(0);
    expect(new Set(FORMAT_OPTIONS).size).toBe(FORMAT_OPTIONS.length);
    for (const option of FORMAT_OPTIONS) {
      expect(typeof option).toBe("string");
    }
  });

  it("contains all major formats", () => {
    const expected = [
      "maven", "npm", "pypi", "cargo", "docker", "helm",
      "go", "nuget", "rubygems", "composer", "terraform",
      "conda", "debian", "rpm", "conan",
    ];
    for (const format of expected) {
      expect(FORMAT_OPTIONS).toContain(format);
    }
  });
});
