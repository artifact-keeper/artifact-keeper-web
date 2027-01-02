import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiToken, installFromZip, listRepositories } from "@artifact-keeper/sdk";

/** The real SDK client with the interceptors of sdk-client.ts; only `fetch` is replaced. */
describe("repeating a request after a session refresh (#1380)", () => {
  /** What the server would have received, in order, without the refresh itself. */
  let received: { method: string; contentType: string | null; body: string; form?: FormData }[];

  beforeEach(async () => {
    vi.resetModules();
    received = [];
    vi.stubGlobal("window", {
      location: { origin: "http://localhost:3000", pathname: "/", href: "/" },
      addEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });

    const fetchMock = vi.fn(async (input: Request | string) => {
      if (typeof input === "string") return new Response("{}", { status: 200 }); // the refresh
      const contentType = input.headers.get("Content-Type");
      const isForm = contentType?.startsWith("multipart/form-data");
      received.push({
        method: input.method,
        contentType,
        ...(isForm
          ? { body: "", form: await input.formData() }
          : { body: await input.text() }),
      });
      return received.length === 1
        ? new Response("Invalid or expired token", { status: 401 })
        : new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { client } = await import("@artifact-keeper/sdk/client");
    await import("../sdk-client");
    client.setConfig({ baseUrl: "http://localhost:3000", fetch: fetchMock as typeof fetch });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends the JSON body again", async () => {
    const { client } = await import("@artifact-keeper/sdk/client");
    await createApiToken({
      client,
      body: { name: "ci", scopes: ["read:artifacts"] },
    } as Parameters<typeof createApiToken>[0]);

    expect(received).toHaveLength(2);
    expect(JSON.parse(received[1].body)).toEqual({ name: "ci", scopes: ["read:artifacts"] });
    expect(received[1]).toEqual(received[0]);
  });

  it("sends the file of a form again", async () => {
    const { client } = await import("@artifact-keeper/sdk/client");
    const file = new File(["PK-zip"], "plugin.zip", { type: "application/zip" });
    await installFromZip({
      client,
      body: { file },
    } as unknown as Parameters<typeof installFromZip>[0]);

    expect(received).toHaveLength(2);
    const repeated = received[1].form?.get("file") as File;
    expect(repeated.name).toBe("plugin.zip");
    expect(await repeated.text()).toBe("PK-zip");
  });

  it("repeats a request without a body", async () => {
    const { client } = await import("@artifact-keeper/sdk/client");
    const { error } = await listRepositories({ client });

    expect(error).toBeUndefined();
    expect(received.map((r) => r.method)).toEqual(["GET", "GET"]);
  });

  it("does not copy requests before sending them", async () => {
    const { client } = await import("@artifact-keeper/sdk/client");
    const clone = vi.spyOn(Request.prototype, "clone");
    await listRepositories({ client });

    expect(clone).not.toHaveBeenCalled();
  });
});
