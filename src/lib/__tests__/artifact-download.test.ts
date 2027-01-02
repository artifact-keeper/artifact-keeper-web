import { describe, it, expect } from "vitest";
import {
  encodeArtifactPath,
  formatRouteDownloadPath,
  formatRouteDownloadPathFor,
} from "../artifact-download";

describe("encodeArtifactPath (#1403)", () => {
  it.each([
    ["docs/c#1.txt", "docs/c%231.txt"],
    ["a?b.txt", "a%3Fb.txt"],
    ["50%.txt", "50%25.txt"],
    // `%20` and `%3a` are characters of the stored name here, not encodings.
    ["c%20d.txt", "c%2520d.txt"],
    ["pool/foo_1%3a2.0-1_amd64.deb", "pool/foo_1%253a2.0-1_amd64.deb"],
    ["libstdc++ 6.tgz", "libstdc%2B%2B%206.tgz"],
    ["@types/node/-/node-20.0.0.tgz", "@types/node/-/node-20.0.0.tgz"],
    ["a%40b.txt", "a%2540b.txt"],
  ])("encodes %s once, and the server decodes it back", (path, encoded) => {
    expect(encodeArtifactPath(path)).toBe(encoded);
    expect(decodeURIComponent(encoded)).toBe(path);
    // The browser requests exactly these bytes, which a ticket is compared to.
    expect(new URL(`/download/${encoded}?ticket=t`, "http://ak.test").pathname).toBe(
      `/download/${encoded}`,
    );
  });
});

describe("formatRouteDownloadPath", () => {
  it("maps an npm tarball, scoped or not, onto the npm route", () => {
    expect(formatRouteDownloadPath("npm", "r", "is-number/-/is-number-7.0.0.tgz")).toBe(
      "/npm/r/is-number/-/is-number-7.0.0.tgz",
    );
    expect(formatRouteDownloadPath("npm", "r", "@types/node/-/node-20.0.0.tgz")).toBe(
      "/npm/r/@types/node/-/node-20.0.0.tgz",
    );
  });

  it("maps a tarball stored under its version onto the npm tarball URL", () => {
    expect(formatRouteDownloadPath("npm", "r", "is-number/7.0.0/is-number-7.0.0.tgz")).toBe(
      "/npm/r/is-number/-/is-number-7.0.0.tgz",
    );
    expect(formatRouteDownloadPath("npm", "r", "@types/node/20.0.0/node-20.0.0.tgz")).toBe(
      "/npm/r/@types/node/-/node-20.0.0.tgz",
    );
  });

  it("encodes the file path in every format route (#1403)", () => {
    expect(formatRouteDownloadPath("npm", "r", "@s/p/-/p-1.0.0+b.tgz")).toBe(
      "/npm/r/@s/p/-/p-1.0.0%2Bb.tgz",
    );
    expect(formatRouteDownloadPath("pypi", "r", "simple/six/six 1.tar.gz")).toBe(
      "/pypi/r/simple/six/six%201.tar.gz",
    );
    expect(formatRouteDownloadPath("maven", "r", "org/x/1/x-1#a.jar")).toBe(
      "/maven/r/org/x/1/x-1%23a.jar",
    );
  });

  it("knows no npm route for a path that is not a tarball", () => {
    expect(formatRouteDownloadPath("npm", "r", "is-number")).toBeNull();
    expect(formatRouteDownloadPath("npm", "r", "is-number/-/package.json")).toBeNull();
    expect(formatRouteDownloadPath("npm", "r", "a/b/-/c.tgz")).toBeNull();
  });

  it("maps a PyPI file under simple/ onto the PyPI route", () => {
    expect(formatRouteDownloadPath("pypi", "r", "simple/six/six-1.16.0.tar.gz")).toBe(
      "/pypi/r/simple/six/six-1.16.0.tar.gz",
    );
    expect(formatRouteDownloadPath("pypi", "r", "six/1.16.0/six-1.16.0.tar.gz")).toBeNull();
  });

  it("maps a Maven layout path onto the Maven route", () => {
    expect(formatRouteDownloadPath("maven", "r", "org/x/y/1.0/y-1.0.jar")).toBe(
      "/maven/r/org/x/y/1.0/y-1.0.jar",
    );
  });

  it("follows the handler an alias format is served by", () => {
    expect(formatRouteDownloadPath("yarn", "r", "is-odd/-/is-odd-3.0.1.tgz")).toBe(
      "/npm/r/is-odd/-/is-odd-3.0.1.tgz",
    );
    expect(formatRouteDownloadPath("poetry", "r", "simple/six/six-1.16.0.tar.gz")).toBe(
      "/pypi/r/simple/six/six-1.16.0.tar.gz",
    );
    expect(formatRouteDownloadPath("gradle", "r", "org/x/y/1.0/y-1.0.jar")).toBe(
      "/maven/r/org/x/y/1.0/y-1.0.jar",
    );
  });

  it("refuses a path with empty, dot or dot-dot segments", () => {
    expect(formatRouteDownloadPath("maven", "r", "org/../../admin")).toBeNull();
    expect(formatRouteDownloadPath("maven", "r", "org/./x.jar")).toBeNull();
    expect(formatRouteDownloadPath("maven", "r", "org//x.jar")).toBeNull();
  });

  it("knows no route for other formats", () => {
    expect(formatRouteDownloadPath("cargo", "r", "crates/x/1.0.0/download")).toBeNull();
    expect(formatRouteDownloadPath("generic", "r", "is-number/-/is-number-7.0.0.tgz")).toBeNull();
  });
});

describe("formatRouteDownloadPathFor", () => {
  const TARBALL = "is-odd/-/is-odd-3.0.1.tgz";

  it("uses the format route on a Remote or Virtual of an enforced format", () => {
    expect(formatRouteDownloadPathFor({ key: "r", format: "npm", repo_type: "remote" }, TARBALL)).toBe(
      `/npm/r/${TARBALL}`,
    );
    expect(formatRouteDownloadPathFor({ key: "v", format: "npm", repo_type: "virtual" }, TARBALL)).toBe(
      `/npm/v/${TARBALL}`,
    );
  });

  it("leaves a hosted repository on the generic route", () => {
    expect(formatRouteDownloadPathFor({ key: "l", format: "npm", repo_type: "local" }, TARBALL)).toBeNull();
    expect(formatRouteDownloadPathFor({ key: "s", format: "npm", repo_type: "staging" }, TARBALL)).toBeNull();
  });

  it("follows the backend's report of which formats enforce scan on proxy", () => {
    const maven = { key: "m", format: "maven", repo_type: "remote" };
    const path = "org/x/y/1.0/y-1.0.jar";
    expect(formatRouteDownloadPathFor(maven, path)).toBeNull();
    expect(
      formatRouteDownloadPathFor(maven, path, [
        { format_key: "maven", scan_on_proxy: "enforced" } as never,
      ]),
    ).toBe(`/maven/m/${path}`);
    expect(
      formatRouteDownloadPathFor({ key: "r", format: "npm", repo_type: "remote" }, TARBALL, [
        { format_key: "npm", scan_on_proxy: "accepted" } as never,
      ]),
    ).toBeNull();
  });

  it("keeps the generic route without a repository or a known route", () => {
    expect(formatRouteDownloadPathFor(undefined, TARBALL)).toBeNull();
    expect(
      formatRouteDownloadPathFor({ key: "r", format: "npm", repo_type: "remote" }, "is-odd"),
    ).toBeNull();
  });
});
