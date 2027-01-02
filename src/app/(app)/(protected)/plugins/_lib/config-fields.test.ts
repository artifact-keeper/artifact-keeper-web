import { describe, expect, it } from "vitest";
import { applyConfigEdits, configFields } from "./config-fields";

const RESPONSE = {
  config: { room: "r1", retries: 3, hooks: { a: { url: "https://x" } } },
  schema: {
    type: "object",
    properties: {
      room: { type: "string", description: "Chat room" },
      retries: { type: "integer" },
      verbose: { type: "boolean", default: false },
      token: { type: "string" },
    },
  },
};

describe("configFields (#1425)", () => {
  it("lists the settings of the schema and of the stored config", () => {
    const fields = configFields(RESPONSE);
    expect(fields.map((f) => [f.key, f.text])).toEqual([
      ["room", "r1"],
      ["retries", "3"],
      ["verbose", "false"],
      ["token", ""],
      ["hooks", '{"a":{"url":"https://x"}}'],
    ]);
    expect(fields[0].description).toBe("Chat room");
  });

  it.each([{}, { config: null, schema: null }, { config: {}, schema: "odd" }])(
    "has no fields for %o",
    (response) => expect(configFields(response)).toEqual([]),
  );
});

describe("applyConfigEdits (#1425)", () => {
  const apply = (edits: Record<string, string>) =>
    applyConfigEdits(RESPONSE, configFields(RESPONSE), edits);

  it("keeps untouched values and their types", () => {
    expect(apply({ room: "r2" })).toEqual({ ...RESPONSE.config, room: "r2" });
  });

  it("stores numbers, booleans and objects as such, and drops a cleared one", () => {
    expect(apply({ retries: "5", verbose: "true", hooks: "" })).toEqual({
      room: "r1",
      retries: 5,
      verbose: true,
    });
  });

  it("keeps a text that looks like a number a text", () => {
    expect(apply({ token: "123" }).token).toBe("123");
  });

  it.each([
    [{ retries: "many" }, '"retries" must be a valid integer'],
    [{ verbose: "1" }, '"verbose" must be a valid boolean'],
    [{ hooks: "{" }, '"hooks" must be valid JSON'],
  ])("refuses %o", (edits, message) => {
    expect(() => apply(edits as unknown as Record<string, string>)).toThrow(message);
  });
});
