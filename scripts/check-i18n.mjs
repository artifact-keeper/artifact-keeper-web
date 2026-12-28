#!/usr/bin/env node
/**
 * Validates the message catalogs under src/i18n/locales. Run by `npm run
 * check:i18n` and by the Lint job in CI.
 *
 * - every catalog is a flat JSON object of string messages (keys have no dots,
 *   because next-intl reads a dot as nesting);
 * - every message parses as ICU MessageFormat, using the same parser the app
 *   uses at runtime, so a malformed message fails here instead of in the UI;
 * - every locale has exactly the files and keys of the default locale, and each
 *   message uses the same placeholders as its English original;
 * - the locale directories match LOCALES in config.ts, and the file table in
 *   load-messages.ts matches the files on disk;
 * - every literal namespace passed to useTranslations/getTranslations exists.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep, posix } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// next-intl formats through use-intl, which brings its own intl-messageformat.
// Resolve that copy instead of depending on the package directly: a separate
// dependency could drift to a version whose parser differs from the app's.
let runtimeRequire = createRequire(import.meta.url);
for (const pkg of ["next-intl", "use-intl"]) {
  runtimeRequire = createRequire(runtimeRequire.resolve(pkg));
}
const { IntlMessageFormat } = await import(
  pathToFileURL(runtimeRequire.resolve("intl-messageformat")).href
);

// I18N_CHECK_ROOT lets the unit test run the script against a fixture tree.
const root =
  process.env.I18N_CHECK_ROOT ?? join(fileURLToPath(import.meta.url), "..", "..");
const i18nDir = join(root, "src", "i18n");
const localesDir = join(i18nDir, "locales");
const DEFAULT_LOCALE = "en";

// Element types of the intl-messageformat AST.
const ARGUMENT_TYPES = new Set([1, 2, 3, 4, 5, 6]); // argument, number, date, time, select, plural
const TAG = 8;

const errors = [];
const fail = (msg) => errors.push(msg);

function walk(dir, accept) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, accept));
    else if (accept(full)) out.push(full);
  }
  return out;
}

const toPosix = (p) => p.split(sep).join(posix.sep);

function placeholders(ast, into = new Set()) {
  for (const el of ast) {
    if (ARGUMENT_TYPES.has(el.type)) into.add(el.value);
    if (el.type === TAG) into.add(`<${el.value}>`);
    if (el.options) {
      for (const option of Object.values(el.options)) {
        placeholders(option.value, into);
      }
    }
    if (el.type === TAG && el.children) placeholders(el.children, into);
  }
  return into;
}

// --- locales on disk vs LOCALES in config.ts --------------------------------
const configSource = readFileSync(join(i18nDir, "config.ts"), "utf-8");
const declared = [
  ...(/LOCALES\s*=\s*\[([^\]]*)\]/.exec(configSource)?.[1] ?? "").matchAll(
    /"([^"]+)"/g,
  ),
].map((m) => m[1]);
const onDisk = readdirSync(localesDir).filter((n) =>
  statSync(join(localesDir, n)).isDirectory(),
);
for (const l of declared) {
  if (!onDisk.includes(l)) fail(`config.ts declares locale "${l}" with no locales/${l}/ directory`);
}
for (const l of onDisk) {
  if (!declared.includes(l)) fail(`locales/${l}/ exists but "${l}" is not in LOCALES (config.ts)`);
}
if (!declared.includes(DEFAULT_LOCALE)) fail(`LOCALES must include "${DEFAULT_LOCALE}"`);

// --- read and validate every catalog ----------------------------------------
/** locale -> namespace -> { key: message } */
const catalogs = {};
for (const locale of onDisk) {
  catalogs[locale] = {};
  const dir = join(localesDir, locale);
  for (const file of walk(dir, () => true)) {
    const rel = toPosix(relative(dir, file));
    if (!rel.endsWith(".json")) {
      fail(`${locale}/${rel}: catalogs must be .json files`);
      continue;
    }
    const namespace = rel.slice(0, -".json".length);
    let data;
    try {
      data = JSON.parse(readFileSync(file, "utf-8"));
    } catch (e) {
      fail(`${locale}/${rel}: invalid JSON (${e.message})`);
      continue;
    }
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      fail(`${locale}/${rel}: must be a JSON object`);
      continue;
    }
    for (const [key, message] of Object.entries(data)) {
      const where = `${locale}/${rel} "${key}"`;
      if (key.includes(".")) fail(`${where}: keys must not contain "."`);
      if (typeof message !== "string") {
        fail(`${where}: must be a string (catalogs are flat)`);
        continue;
      }
      try {
        new IntlMessageFormat(message, locale);
      } catch (e) {
        fail(`${where}: not valid ICU MessageFormat (${e.message}): ${message}`);
      }
    }
    catalogs[locale][namespace] = data;
  }
}

// --- parity with the default locale -----------------------------------------
const reference = catalogs[DEFAULT_LOCALE] ?? {};
function placeholderSet(message, locale) {
  try {
    return placeholders(new IntlMessageFormat(message, locale).getAst());
  } catch {
    return null; // already reported as invalid
  }
}
for (const locale of onDisk) {
  if (locale === DEFAULT_LOCALE) continue;
  for (const ns of Object.keys(reference)) {
    if (!catalogs[locale][ns]) fail(`${locale}: missing catalog ${ns}.json`);
  }
  for (const [ns, data] of Object.entries(catalogs[locale])) {
    if (!reference[ns]) {
      fail(`${locale}/${ns}.json: no ${DEFAULT_LOCALE} counterpart`);
      continue;
    }
    for (const key of Object.keys(reference[ns])) {
      if (!(key in data)) fail(`${locale}/${ns}.json: missing key "${key}"`);
    }
    for (const [key, message] of Object.entries(data)) {
      const original = reference[ns][key];
      if (original === undefined) {
        fail(`${locale}/${ns}.json: extra key "${key}"`);
        continue;
      }
      if (typeof message !== "string" || typeof original !== "string") continue;
      const a = placeholderSet(original, DEFAULT_LOCALE);
      const b = placeholderSet(message, locale);
      if (!a || !b) continue;
      const missing = [...a].filter((p) => !b.has(p));
      const extra = [...b].filter((p) => !a.has(p));
      if (missing.length || extra.length) {
        fail(
          `${locale}/${ns}.json "${key}": placeholders differ from ${DEFAULT_LOCALE}` +
            ` (missing: ${missing.join(", ") || "none"}; extra: ${extra.join(", ") || "none"})`,
        );
      }
    }
  }
}

// --- load-messages.ts registers every file ----------------------------------
const loaderSource = readFileSync(join(i18nDir, "load-messages.ts"), "utf-8");
if (!/^import "server-only";/m.test(loaderSource)) {
  fail('src/i18n/load-messages.ts must start with import "server-only"');
}
const registered = new Set(
  [...loaderSource.matchAll(/import\(\s*"\.\/locales\/([^"]+)\.json"\s*\)/g)].map(
    (m) => m[1],
  ),
);
const existing = new Set(
  Object.entries(catalogs).flatMap(([l, nss]) =>
    Object.keys(nss).map((ns) => `${l}/${ns}`),
  ),
);
for (const f of existing) {
  if (!registered.has(f)) fail(`locales/${f}.json is not registered in load-messages.ts`);
}
for (const f of registered) {
  if (!existing.has(f)) fail(`load-messages.ts registers locales/${f}.json, which does not exist`);
}

// --- literal namespaces used in source exist --------------------------------
const sourceFiles = walk(join(root, "src"), (f) =>
  /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f),
);
const known = new Set(Object.keys(reference));
for (const file of sourceFiles) {
  const text = readFileSync(file, "utf-8");
  for (const m of text.matchAll(/\b(?:useTranslations|getTranslations)\(\s*"([^"]+)"\s*\)/g)) {
    if (!known.has(m[1])) {
      fail(`${toPosix(relative(root, file))}: unknown i18n namespace "${m[1]}"`);
    }
  }
}

if (errors.length) {
  console.error(`check-i18n: ${errors.length} problem(s)\n`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `check-i18n: ok (${onDisk.join(", ")}; ${existing.size} catalog file(s))`,
);
