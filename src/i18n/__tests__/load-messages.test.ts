import { describe, it, expect, vi } from "vitest";

// `server-only` throws outside a server bundle.
vi.mock("server-only", () => ({}));

import { loadMessages } from "../load-messages";

describe("loadMessages", () => {
  it("returns each namespace's catalog keyed by namespace", async () => {
    const messages = await loadMessages("en", ["app/(app)/(admin)/format-handlers/page"]);
    expect(messages["app/(app)/(admin)/format-handlers/page"].title).toBe("Format Handlers");
  });

  it("rejects an unregistered namespace instead of rendering raw keys", async () => {
    await expect(loadMessages("en", ["nope"])).rejects.toThrow(
      'Unknown i18n namespace "nope"',
    );
  });
});
