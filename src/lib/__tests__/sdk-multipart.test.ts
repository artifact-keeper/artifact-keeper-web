// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { installFromZip } from "@artifact-keeper/sdk";

/**
 * The plugin page cannot see this with a mocked SDK (#1424): the SDK builds the
 * multipart form itself, from the properties of a plain object.
 */
describe("SDK multipart upload", () => {
  it("sends a file given as { file } as a file part", async () => {
    const fetchMock = vi.fn(async (request: Request) => {
      void request;
      return Response.json({ name: "demo" });
    });
    await installFromZip({
      baseUrl: "http://localhost",
      fetch: fetchMock,
      body: { file: new File(["zip-bytes"], "plugin.zip") },
    } as never);
    const sent = (await fetchMock.mock.calls[0][0].formData()).get("file") as File;
    expect(sent.name).toBe("plugin.zip");
    expect(await sent.text()).toBe("zip-bytes");
  });
});
