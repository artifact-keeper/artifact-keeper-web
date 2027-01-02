// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { PackageDependencies } from "./package-dependencies";

afterEach(cleanup);

function rows() {
  return screen.getAllByRole("row").slice(1).map((row) =>
    within(row).getAllByRole("cell").map((cell) =>
      Array.from(cell.children, (child) => child.textContent).join(" "),
    ),
  );
}

describe("PackageDependencies", () => {
  it("keeps PyPI extras, ranges, and environment markers attached to the right fields", () => {
    render(
      <PackageDependencies
        format="pypi"
        metadata={{
          requires_dist: [
            "lib>=1",
            "epoch>=1!2.0,<2!0 ; os_name == 'posix'",
            "other >= 1, < 3",
            "Test_Pkg[foo,bar] (>=1,<2) ; python_version < '3.12'",
            "helper; extra == 'dev'",
            "plain",
          ],
        }}
      />,
    );

    expect(rows()).toEqual([
      ["lib", ">=1", "runtime"],
      ["epoch", ">=1!2.0,<2!0", "conditional os_name == 'posix'"],
      ["other", ">= 1, < 3", "runtime"],
      ["Test_Pkg[foo,bar]", ">=1,<2", "conditional python_version < '3.12'"],
      ["helper", "*", "conditional extra == 'dev'"],
      ["plain", "*", "runtime"],
    ]);
    expect(screen.getByText("6 dependencies across 2 scopes")).toBeInTheDocument();
  });

  it("shows a direct reference as plain text and preserves semicolons in its URL", () => {
    render(
      <PackageDependencies
        format="pypi"
        metadata={{ requires_dist: "tool @ https://example.org/a;b#sha256=123 ; os_name == 'posix'" }}
      />,
    );
    expect(rows()).toEqual([
      ["tool", "@ https://example.org/a;b#sha256=123", "conditional os_name == 'posix'"],
    ]);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each(["requires_dist", "dependencies"])("skips malformed entries in %s", (key) => {
    render(
      <PackageDependencies
        format="pypi"
        metadata={{ [key]: [null, 42, {}, " ", "???", "no version", "bad>=", "bad[", "ok~=1.2"] }}
      />,
    );
    expect(rows()).toEqual([["ok", "~=1.2", "runtime"]]);
  });

  it.each([{ requires_dist: [] }, { requires_dist: [null, "bad>="] }, { requires_dist: " " }])("falls back from unusable PyPI requirements (%j)", ({ requires_dist }) => {
    render(
      <PackageDependencies
        format="pypi"
        metadata={{ requires_dist, dependencies: ["lib>=1"], requires: ["older"] }}
      />,
    );
    expect(rows()).toEqual([["lib", ">=1", "runtime"]]);
  });

  it.each(["dependencies", "requires", "deps"])("preserves structured PyPI entries in %s", (key) => {
    render(
      <PackageDependencies
        format="pypi"
        metadata={{ [key]: [
          { name: "foo", version: "1" },
          { id: "bar", scope: "dev" },
          null, {}, { name: 7 }, "baz~=2.0",
        ] }}
      />,
    );
    expect(rows()).toEqual([
      ["foo", "1", "runtime"],
      ["bar", "*", "dev"],
      ["baz", "~=2.0", "runtime"],
    ]);
  });

  it("keeps PyPI dependency maps ahead of lower-priority arrays", () => {
    render(<PackageDependencies format="pypi" metadata={{ dependencies: { lib: ">=1" }, deps: ["old"] }} />);
    expect(rows()).toEqual([["lib", ">=1", "runtime"]]);
  });

  it("keeps the empty state when all PyPI requirements are unusable", () => {
    render(<PackageDependencies format="pypi" metadata={{ dependencies: [null, ""] }} />);
    expect(screen.getByText("No dependency information available")).toBeInTheDocument();
  });

  it.each([
    {
      format: "npm",
      metadata: { devDependencies: { typescript: "^5" } },
      row: ["typescript", "^5", "dev"],
    },
    {
      format: "cargo",
      metadata: { build_dependencies: { cc: "1" } },
      row: ["cc", "1", "build"],
    },
    {
      format: "nuget",
      metadata: { dependencies: [{ id: "Lib", version: "[1,2)", targetFramework: "net9.0" }] },
      row: ["Lib", "[1,2)", "net9.0"],
    },
    {
      format: "rubygems",
      metadata: { dependencies: [{ name: "rack", version: "~> 3", type: "runtime" }] },
      row: ["rack", "~> 3", "runtime"],
    },
    {
      format: "debian",
      metadata: { dependencies: [{ name: "init", scope: "pre_depends" }] },
      row: ["init", "*", "pre_depends"],
    },
    {
      format: "rpm",
      metadata: { dependencies: [{ name: "openssl", version: "GE 1:3.0-1" }] },
      row: ["openssl", "GE 1:3.0-1", "runtime"],
    },
    {
      format: "helm",
      metadata: { dependencies: [{ name: "redis", version: "1", condition: "redis.enabled" }] },
      row: ["redis", "1", "conditional"],
    },
    {
      format: "composer",
      metadata: { "require-dev": { "vendor/test": "~1" } },
      row: ["vendor/test", "~1", "dev"],
    },
  ])("renders catalog metadata for $format", ({ format, metadata, row }) => {
    render(<PackageDependencies format={format} metadata={metadata} />);
    expect(rows()).toEqual([row]);
  });
});
