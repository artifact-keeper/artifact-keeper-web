import { describe, it, expect } from "vitest";
import { safeEndSessionUrl } from "../oidc-logout";

describe("safeEndSessionUrl (#1272)", () => {
  it("returns an absolute https end_session_url", () => {
    const url =
      "https://idp.example.com/realms/ak/protocol/openid-connect/logout?client_id=ak&id_token_hint=eyJ";
    expect(safeEndSessionUrl({ end_session_url: url })).toBe(url);
  });

  it("allows plain http only on a loopback host", () => {
    for (const host of ["localhost:8080", "127.0.0.1", "[::1]:8080"]) {
      const url = `http://${host}/logout?client_id=ak`;
      expect(safeEndSessionUrl({ end_session_url: url })).toBe(url);
    }
    expect(safeEndSessionUrl({ end_session_url: "http://idp.example.com/logout" })).toBeNull();
  });

  it.each([
    ["javascript:alert(1)"],
    ["data:text/html,hi"],
    ["//idp.example.com/logout"],
    ["/logout"],
    ["not a url"],
    ["https://user:pass@idp.example.com/logout"],
    [""],
  ])("rejects %s", (url) => {
    expect(safeEndSessionUrl({ end_session_url: url })).toBeNull();
  });

  it.each([
    ["an empty object (nothing to do)", {}],
    ["an empty body (backend 1.12.x)", undefined],
    ["an empty string body", ""],
    ["null", null],
    ["a non-string url", { end_session_url: 42 }],
  ])("is null for %s", (_label, body) => {
    expect(safeEndSessionUrl(body)).toBeNull();
  });
});
