import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The real SDK client; only `fetch` is replaced. */
describe("search requests on the wire", () => {
  let sent: URL[];

  beforeEach(async () => {
    vi.resetModules();
    sent = [];
    vi.stubGlobal("window", {
      location: { origin: "http://localhost:3000", pathname: "/", href: "/" },
      addEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
    const fetchMock = vi.fn(async (input: Request) => {
      sent.push(new URL(input.url));
      return new Response(
        JSON.stringify({
          items: [],
          pagination: { page: 1, per_page: 20, total: 0, total_pages: 0 },
          facets: { formats: [], repositories: [], content_types: [] },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    const { client } = await import("@artifact-keeper/sdk/client");
    await import("@/lib/sdk-client");
    client.setConfig({
      baseUrl: "http://localhost:3000",
      fetch: fetchMock as unknown as typeof fetch,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the path of a GAVC search and leaves out what is not set (#1366)", async () => {
    const { searchApi } = await import("../search");
    const { buildMavenSearchParams } = await import("@/lib/maven");
    await searchApi.advancedSearch({
      page: 1,
      per_page: 20,
      format: "maven",
      repository_key: undefined,
      ...buildMavenSearchParams({ groupId: "com.example", artifactId: "demo" }),
    });

    expect(sent).toHaveLength(1);
    expect(sent[0].pathname).toBe("/api/v1/search/advanced");
    expect(Object.fromEntries(sent[0].searchParams)).toEqual({
      page: "1",
      per_page: "20",
      format: "maven",
      path: "com/example/demo",
    });
  });
});
