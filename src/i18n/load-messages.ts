import "server-only";

import type { Locale } from "./config";

/** A catalog is a flat JSON object: message key -> ICU message string. */
export type Catalog = Record<string, string>;
export type Messages = Record<string, Catalog>;

/**
 * Every catalog file, keyed by its namespace: the file's path relative to
 * `locales/<locale>/`, without `.json`.
 *
 * Imports are written out (not built from a template string) so the bundler
 * can see every file. `scripts/check-i18n.mjs` fails when this table and the
 * files on disk disagree.
 */
const catalogs: Record<
  Locale,
  Record<string, () => Promise<{ default: Catalog }>>
> = {
  en: {
    "app/(app)/(admin)/format-handlers/page": () =>
      import("./locales/en/app/(app)/(admin)/format-handlers/page.json"),
  },
};

/**
 * Namespaces every route needs. Route-specific namespaces are added by the
 * route's own layout through `RouteMessages`.
 */
export const CORE_NAMESPACES: readonly string[] = [];

export async function loadMessages(
  locale: Locale,
  namespaces: readonly string[],
): Promise<Messages> {
  const entries = await Promise.all(
    namespaces.map(async (namespace) => {
      const load = catalogs[locale][namespace];
      if (!load) throw new Error(`Unknown i18n namespace "${namespace}"`);
      return [namespace, (await load()).default] as const;
    }),
  );
  return Object.fromEntries(entries);
}
