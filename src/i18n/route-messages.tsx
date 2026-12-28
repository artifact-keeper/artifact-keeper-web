import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { isLocale } from "./config";
import { loadMessages } from "./load-messages";

/**
 * Makes a route's catalogs available to the client components below it, on top
 * of the core namespaces the root layout already provides. Put it in the
 * route's own `layout.tsx` so the route ships only the messages it renders.
 */
export async function RouteMessages({
  namespaces,
  children,
}: {
  namespaces: readonly string[];
  children: ReactNode;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) throw new Error(`Unsupported locale "${locale}"`);
  const inherited = await getMessages();
  const own = await loadMessages(locale, namespaces);
  return (
    <NextIntlClientProvider locale={locale} messages={{ ...inherited, ...own }}>
      {children}
    </NextIntlClientProvider>
  );
}
