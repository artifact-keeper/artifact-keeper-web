import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** artifactsApi through the real SDK client with its interceptors; only `fetch` is replaced. */
describe("artifact requests as the server receives them", () => {
  let received: { method: string; url: URL; body: string }[];
  let api: typeof import("@/lib/api/artifacts").artifactsApi;

  beforeEach(async () => {
    vi.resetModules();
    received = [];
    vi.stubGlobal("window", {
      location: { origin: "http://localhost:3000", pathname: "/", href: "/" },
      addEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
    const fetchMock = vi.fn(async (input: Request) => {
      const url = new URL(input.url);
      received.push({ method: input.method, url, body: await input.text() });
      const body = { ticket: "tk", items: [{ id: "a1", path: "docs/c#1.txt" }], pagination: {}, members: [] };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-AK-Virtual-Members-Notice": "No member is readable by you.",
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { client } = await import("@artifact-keeper/sdk/client");
    ({ artifactsApi: api } = await import("@/lib/api/artifacts"));
    client.setConfig({ baseUrl: "http://localhost:3000", fetch: fetchMock as typeof fetch });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("binds a ticket to the exact path of the download that carries it (#1403)", async () => {
    for (const path of ["docs/c#1.txt", "a?b.txt", "lib++ 1.tgz", "@s/p/-/p.tgz"]) {
      received = [];
      await api.createDownloadTicket("g", path);
      const bound = JSON.parse(received[0].body).resource_path;
      const download = new URL(`${api.getDownloadUrl("g", path)}?ticket=tk`, "http://localhost:3000");
      expect(download.pathname).toBe(bound);
      expect(decodeURIComponent(bound)).toBe(`/api/v1/repositories/g/download/${path}`);
    }
  });

  it("looks a listing row up by its path (#1364)", async () => {
    expect((await api.findRow("g", "docs/c#1.txt"))?.id).toBe("a1");
    expect(received[0].url.pathname).toBe("/api/v1/repositories/g/artifacts");
    expect(received[0].url.searchParams.get("path_prefix")).toBe("docs/c#1.txt");
  });

  it("reads the notice header of an empty member list (#1412)", async () => {
    const { repositoriesApi } = await import("@/lib/api/repositories");
    expect(await repositoriesApi.listMembers("v")).toEqual({
      members: [],
      notice: "No member is readable by you.",
    });
  });
});
