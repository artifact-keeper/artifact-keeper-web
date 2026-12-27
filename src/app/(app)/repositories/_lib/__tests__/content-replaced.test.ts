import { describe, it, expect } from "vitest";
import type { Artifact } from "@/types";
import { isExpectedReplacement, reportsContentUpdates } from "../content-replaced";

const row = (extra: Partial<Artifact>): Artifact =>
  ({
    id: "1",
    repository_key: "r",
    path: "a/b.bin",
    name: "b.bin",
    size_bytes: 1,
    checksum_sha256: "a".repeat(64),
    content_type: "application/octet-stream",
    download_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    ...extra,
  }) as Artifact;

describe("reportsContentUpdates (#1042)", () => {
  it("needs the field, null included", () => {
    expect(reportsContentUpdates(row({}))).toBe(false);
    expect(reportsContentUpdates(row({ content_updated_at: null }))).toBe(true);
    expect(reportsContentUpdates(row({ content_updated_at: "2026-02-01T00:00:00Z" }))).toBe(true);
  });

  it("ignores proxy-cached rows", () => {
    expect(reportsContentUpdates(row({ content_updated_at: null, analyzable: false }))).toBe(
      false,
    );
  });
});

describe("isExpectedReplacement (#1042)", () => {
  it.each([
    ["com/acme/lib/1.0-SNAPSHOT/lib-1.0-SNAPSHOT.jar", "maven", true],
    ["com/acme/lib/1.0-snapshot/lib-1.0-snapshot.pom", "gradle", true],
    ["com/acme/lib/1.0-SNAPSHOT/lib-1.0-20260101.120000-3.jar", "maven", true],
    ["com/acme/lib/maven-metadata.xml", "maven", true],
    ["com/acme/lib/maven-metadata.xml.sha1", "maven", true],
    ["com/acme/lib/1.0-SNAPSHOT-rc1/lib-1.0-SNAPSHOT-rc1.jar", "maven", false],
    ["com/acme/lib/1.0/lib-1.0.jar", "maven", false],
    ["tools/1.0-SNAPSHOT/install.sh", "generic", false],
    ["v2/acme/app/manifests/latest", "docker", true],
    ["v2/acme/app/manifests/sha256:" + "a".repeat(64), "docker", false],
    ["modules/acme/api/_labels", "protobuf", true],
  ])("%s in %s: %s", (path, format, expected) => {
    expect(isExpectedReplacement(path, format, false)).toBe(expected);
  });

  it("treats every artifact of a repository with revisions as expected", () => {
    expect(isExpectedReplacement("tools/install.sh", "generic", true)).toBe(true);
  });

  it("is a release when the format is unknown", () => {
    expect(isExpectedReplacement("com/acme/lib/1.0-SNAPSHOT/x.jar", undefined, undefined)).toBe(
      false,
    );
  });
});
