import { describe, it, expect } from "vitest";
import {
  MAX_FORWARDED_QUERY_PARAMS,
  isGenericRemote,
  isReservedQueryParam,
  validateForwardedQueryParam,
} from "../generic-query-params";

describe("validateForwardedQueryParam", () => {
  it.each(["mode", "include", "os.arch", "page_size", "a-b", "A9", "x".repeat(64), "X-Amz", "x-goo", "keys", "tokens"])(
    "accepts %s",
    (name) => {
      expect(validateForwardedQueryParam(name, [])).toBeNull();
    }
  );

  it("refuses an empty name", () => {
    expect(validateForwardedQueryParam("", [])).toMatch(/enter a parameter name/i);
  });

  it("refuses a name over 64 characters", () => {
    expect(validateForwardedQueryParam("x".repeat(65), [])).toMatch(/at most 64 characters/);
  });

  it.each(["mo de", "a/b", "a=b", "a&b", "%74icket", "é", "a+b"])("refuses %s for its characters", (name) => {
    expect(validateForwardedQueryParam(name, [])).toMatch(/only letters, digits/);
  });

  it.each([
    "ticket", "version", "token", "access_token", "api_key", "apikey", "key", "auth", "password",
    "sig", "signature", "sv", "se", "sp", "Token", "TICKET", "X-Amz-Signature", "x-amz-credential",
    "X-Goog-Credential", "x-goog-signature",
  ])("refuses the reserved name %s", (name) => {
    expect(isReservedQueryParam(name)).toBe(true);
    expect(validateForwardedQueryParam(name, [])).toMatch(/never forwarded/);
  });

  it(`refuses a name past ${MAX_FORWARDED_QUERY_PARAMS}`, () => {
    const full = Array.from({ length: MAX_FORWARDED_QUERY_PARAMS }, (_, i) => `p${i}`);
    expect(validateForwardedQueryParam("one-more", full.slice(1))).toBeNull();
    expect(validateForwardedQueryParam("one-more", full)).toMatch(/at most 16 parameters/i);
  });
});

describe("isGenericRemote", () => {
  it.each([
    ["generic", "remote", true],
    ["generic", "local", false],
    ["generic", "virtual", false],
    ["npm", "remote", false],
  ])("%s %s: %s", (format, type, expected) => {
    expect(isGenericRemote(format, type)).toBe(expected);
  });
});
