import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const script = join(__dirname, "../../../scripts/check-i18n.mjs");

let root: string;

function write(rel: string, content: string) {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function loader(files: string[]) {
  const entries = files
    .map((f) => `"${f}": () => import("./locales/${f}.json")`)
    .join(",\n");
  return `import "server-only";\nconst catalogs = { ${entries} };\n`;
}

function setup(locales: string[], files: Record<string, object | string>) {
  write(
    "src/i18n/config.ts",
    `export const LOCALES = [${locales.map((l) => `"${l}"`).join(", ")}] as const;\n`,
  );
  for (const [rel, data] of Object.entries(files)) {
    write(
      `src/i18n/locales/${rel}.json`,
      typeof data === "string" ? data : JSON.stringify(data),
    );
  }
  write("src/i18n/load-messages.ts", loader(Object.keys(files)));
}

function run(): { status: number; output: string } {
  try {
    const out = execFileSync(process.execPath, [script], {
      env: { ...process.env, I18N_CHECK_ROOT: root },
      encoding: "utf-8",
      stdio: "pipe",
    });
    return { status: 0, output: out };
  } catch (e) {
    const err = e as { status: number; stderr: string };
    return { status: err.status, output: err.stderr };
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "check-i18n-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("scripts/check-i18n.mjs", () => {
  it("accepts well-formed catalogs", () => {
    setup(["en"], {
      "en/page": { title: "Hello {name}", count: "{n, plural, one {# item} other {# items}}" },
    });
    expect(run().status).toBe(0);
  });

  it("rejects a message ICU cannot parse (the literal-brace JSX leftover)", () => {
    setup(["en"], { "en/page": { hint: '{"{0}"}' } });
    const { status, output } = run();
    expect(status).toBe(1);
    expect(output).toContain("not valid ICU MessageFormat");
  });

  it("rejects nested values and dotted keys", () => {
    setup(["en"], { "en/page": { a: { b: "x" }, "c.d": "y" } });
    const { output } = run();
    expect(output).toContain("must be a string");
    expect(output).toContain('must not contain "."');
  });

  it("rejects a translation whose placeholders differ from English", () => {
    setup(["en", "xx"], {
      "en/page": { greeting: "Hello {name}" },
      "xx/page": { greeting: "Hallo {user}" },
    });
    const { status, output } = run();
    expect(status).toBe(1);
    expect(output).toContain("placeholders differ");
  });

  it("rejects missing and extra keys against English", () => {
    setup(["en", "xx"], {
      "en/page": { a: "A", b: "B" },
      "xx/page": { a: "A", c: "C" },
    });
    const { output } = run();
    expect(output).toContain('missing key "b"');
    expect(output).toContain('extra key "c"');
  });

  it("rejects a catalog file missing from load-messages.ts", () => {
    setup(["en"], { "en/page": { a: "A" } });
    write("src/i18n/load-messages.ts", 'import "server-only";\n');
    expect(run().output).toContain("not registered in load-messages.ts");
  });

  it("rejects a locale directory missing from LOCALES", () => {
    setup(["en"], { "en/page": { a: "A" }, "xx/page": { a: "A" } });
    expect(run().output).toContain('"xx" is not in LOCALES');
  });

  it("rejects an unknown namespace used in source", () => {
    setup(["en"], { "en/page": { a: "A" } });
    write("src/app/x.tsx", 'const t = useTranslations("nope/page");\n');
    expect(run().output).toContain('unknown i18n namespace "nope/page"');
  });
});
