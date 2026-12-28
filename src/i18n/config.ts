/**
 * Locale registry. Adding a language means adding its code here, mirroring the
 * `locales/en/` tree under `locales/<code>/`, and registering the files in
 * `load-messages.ts`. `scripts/check-i18n.mjs` fails CI when those drift.
 */
export const LOCALES = ["en"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/**
 * The locale lives in a cookie, not in the URL, so routes, deep links and the
 * Playwright specs stay exactly as they are.
 */
export const LOCALE_COOKIE = "NEXT_LOCALE";

export function isLocale(value: unknown): value is Locale {
  return (
    typeof value === "string" && (LOCALES as readonly string[]).includes(value)
  );
}
