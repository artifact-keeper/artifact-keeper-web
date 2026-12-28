import { vi } from "vitest";
import type { ReactNode } from "react";
import type { Messages } from "./load-messages";

/**
 * Global next-intl mock for unit tests. Components under test render without a
 * provider, so `useTranslations` resolves against the real English catalogs.
 * Formatting is next-intl's own translator, and so the real
 * `intl-messageformat`: a malformed message, an unknown key or a missing
 * argument throws in the test instead of being papered over by a regex.
 */
type Translator = ReturnType<typeof import("next-intl").useTranslations>;

const translators = vi.hoisted(() => async () => {
  const { createTranslator } =
    await vi.importActual<typeof import("next-intl")>("next-intl");
  const files = import.meta.glob<Messages[string]>("./locales/en/**/*.json", {
    import: "default",
  });
  const messages: Messages = {};
  for (const [path, load] of Object.entries(files)) {
    messages[path.slice("./locales/en/".length, -".json".length)] = await load();
  }
  // Cached because the real hook also returns a stable function.
  const cache = new Map<string | undefined, Translator>();
  return (namespace?: string): Translator => {
    let t = cache.get(namespace);
    if (!t) {
      t = createTranslator({
        locale: "en",
        messages,
        namespace: namespace as never,
        onError: (error) => {
          throw error;
        },
      }) as Translator;
      cache.set(namespace, t);
    }
    return t;
  };
});

vi.mock("next-intl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next-intl")>()),
  useTranslations: await translators(),
  useLocale: () => "en",
  NextIntlClientProvider: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock("next-intl/server", async () => {
  const translator = await translators();
  return {
    getTranslations: async (namespace?: string) => translator(namespace),
    getLocale: async () => "en",
    getMessages: async () => ({}),
    getRequestConfig: (config: unknown) => config,
  };
});
