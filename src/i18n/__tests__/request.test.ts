import { describe, it, expect, vi } from "vitest";

let cookie: string | undefined;
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "NEXT_LOCALE" && cookie !== undefined ? { value: cookie } : undefined,
  }),
}));
// A second locale, so the cookie has something to choose.
vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config")>()),
  isLocale: (value: unknown) => value === "en" || value === "xx",
}));

import requestConfig from "../request";

const resolve = async (value: string | undefined) => {
  cookie = value;
  return (await requestConfig({ requestLocale: Promise.resolve(undefined) })).locale;
};

describe("request config", () => {
  it("takes the locale from the NEXT_LOCALE cookie", async () => {
    expect(await resolve("xx")).toBe("xx");
  });

  it("falls back to English without a cookie or for an unsupported one", async () => {
    expect(await resolve(undefined)).toBe("en");
    expect(await resolve("../../etc")).toBe("en");
  });
});
