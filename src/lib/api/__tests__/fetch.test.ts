import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRenewSession = vi.fn();
const mockGoToPasswordChange = vi.fn();
vi.mock("@/lib/sdk-client", () => ({
  getActiveInstanceBaseUrl: () => "http://localhost:8080",
  CSRF_HEADER_NAME: "X-Requested-With",
  CSRF_HEADER_VALUE: "XMLHttpRequest",
  goToPasswordChange: (url: string) => mockGoToPasswordChange(url),
  renewSession: (...args: unknown[]) => mockRenewSession(...args),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import {
  ApiError,
  apiErrorMessage,
  apiFetch,
  assertData,
  queryString,
} from "../fetch";

function mockResponse(options: {
  ok?: boolean;
  status?: number;
  json?: unknown;
  text?: string;
  textRejects?: boolean;
}): Response {
  const {
    ok = true,
    status = 200,
    json,
    text,
    textRejects = false,
  } = options;

  // When `json` is provided but `text` is not, serialize the JSON value so
  // both `.json()` and `.text()` return consistent data. The implementation
  // reads the body via `.text()` + `JSON.parse()` to safely handle empty
  // response bodies.
  const resolvedText = text ?? (json !== undefined ? JSON.stringify(json) : "");

  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(json),
    text: textRejects
      ? vi.fn().mockRejectedValue(new Error("body read failed"))
      : vi.fn().mockResolvedValue(resolvedText),
    headers: new Headers(),
  } as unknown as Response;
}

describe("apiFetch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ---- Successful JSON response ----

  it("returns parsed JSON on successful 200 response", async () => {
    const data = { id: "123", name: "test-artifact" };
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: data }));

    const result = await apiFetch<{ id: string; name: string }>("/api/v1/artifacts");

    expect(result).toEqual(data);
  });

  it("constructs the full URL from base URL and path", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: {} }));

    await apiFetch("/api/v1/repositories");

    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/repositories",
      expect.any(Object)
    );
  });

  // ---- 204 No Content ----

  it("returns undefined for 204 No Content response", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 204 }));

    const result = await apiFetch<void>("/api/v1/service-accounts/sa-1");

    expect(result).toBeUndefined();
  });

  // ---- 200 with empty body (e.g. DELETE rewritten from 204 by proxy) ----

  it("returns undefined for 200 response with empty body", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, text: "" }));

    const result = await apiFetch<void>("/api/v1/service-accounts/sa-1", {
      method: "DELETE",
    });

    expect(result).toBeUndefined();
  });

  // ---- 200 with whitespace-only body ----

  it("returns undefined for 200 response with whitespace-only body", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, text: "  \n\t  " }));

    const result = await apiFetch<void>("/api/v1/service-accounts/sa-1", {
      method: "DELETE",
    });

    expect(result).toBeUndefined();
  });

  // ---- Non-ok response error handling ----

  it("throws an error with status and body for non-ok response", async () => {
    mockFetch.mockResolvedValue(
      mockResponse({ ok: false, status: 404, text: "Not Found" })
    );

    await expect(apiFetch("/api/v1/missing")).rejects.toThrow(
      "API error 404: Not Found"
    );
  });

  it("throws an error with status 500 and server error body", async () => {
    mockFetch.mockResolvedValue(
      mockResponse({
        ok: false,
        status: 500,
        text: '{"error":"Internal Server Error"}',
      })
    );

    await expect(apiFetch("/api/v1/broken")).rejects.toThrow(
      'API error 500: {"error":"Internal Server Error"}'
    );
  });

  it("throws with empty body when response.text() fails", async () => {
    mockFetch.mockResolvedValue(
      mockResponse({ ok: false, status: 502, textRejects: true })
    );

    await expect(apiFetch("/api/v1/bad-gateway")).rejects.toThrow(
      "API error 502: "
    );
  });

  it("repeats a request once after the session was refreshed (#1381)", async () => {
    mockRenewSession.mockResolvedValue(true);
    mockFetch
      .mockResolvedValueOnce(new Response("expired", { status: 401 }))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));

    const init = { method: "POST", body: '{"a":1}' };
    await expect(apiFetch("/api/v1/things", init)).resolves.toEqual({ ok: true });

    expect(mockRenewSession).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/things",
      "expired",
      expect.any(Number)
    );
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[1]).toEqual(mockFetch.mock.calls[0]);
  });

  it("leads to the password form on a 428 and does not repeat (#1408)", async () => {
    mockFetch.mockImplementation(async () => new Response("rotate", { status: 428 }));

    await expect(apiFetch("/api/v1/things")).rejects.toThrow("API error 428: rotate");
    expect(mockGoToPasswordChange).toHaveBeenCalledWith("http://localhost:8080/api/v1/things");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("does not repeat a second time when the 401 stays", async () => {
    mockRenewSession.mockResolvedValue(true);
    mockFetch.mockImplementation(async () => new Response("still", { status: 401 }));

    await expect(apiFetch("/api/v1/things")).rejects.toThrow("API error 401: still");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("does not repeat a mutation for any other status", async () => {
    for (const status of [403, 408, 500, 502, 503]) {
      mockFetch.mockReset();
      mockFetch.mockImplementation(async () => new Response("", { status }));
      await expect(apiFetch("/api/v1/things", { method: "POST" })).rejects.toThrow();
      expect(mockFetch).toHaveBeenCalledTimes(1);
    }
  });

  it("throws with status 401 when the session cannot be refreshed", async () => {
    mockRenewSession.mockResolvedValue(false);
    mockFetch.mockResolvedValue(new Response("Unauthorized", { status: 401 }));

    await expect(apiFetch("/api/v1/protected")).rejects.toThrow(
      "API error 401: Unauthorized"
    );
  });

  it("throws an ApiError carrying the status and raw body", async () => {
    mockFetch.mockResolvedValue(
      mockResponse({ ok: false, status: 404, text: '{"code":"NOT_FOUND","message":"gone"}' })
    );

    const err = await apiFetch("/api/v1/missing").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
    expect((err as ApiError).body).toBe('{"code":"NOT_FOUND","message":"gone"}');
  });

  it("keeps the thrown value an Error with the original message format", async () => {
    mockFetch.mockResolvedValue(
      mockResponse({ ok: false, status: 404, text: "Not Found" })
    );

    // versions.ts (and possibly others) regex-match this exact message, so the
    // format is part of the contract, not an implementation detail.
    const err = await apiFetch("/api/v1/missing").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("API error 404: Not Found");
    expect(/^API error 404\b/.test((err as Error).message)).toBe(true);
  });

  // ---- Credentials and headers ----

  it("includes credentials: include in the request", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: {} }));

    await apiFetch("/api/v1/test");

    const callArgs = mockFetch.mock.calls[0];
    expect(callArgs[1]).toMatchObject({ credentials: "include" });
  });

  it("includes Content-Type: application/json header by default", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: {} }));

    await apiFetch("/api/v1/test");

    const callArgs = mockFetch.mock.calls[0];
    const headers: Headers = callArgs[1].headers;
    expect(headers).toBeInstanceOf(Headers);
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  // ---- Custom headers merge ----

  it("merges custom headers from init with defaults", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: {} }));

    await apiFetch("/api/v1/test", {
      headers: { Authorization: "Bearer token-123" },
    });

    // apiFetch builds a Headers object with defaults, then merges caller
    // headers on top, so both the default Content-Type and the custom
    // Authorization header should be present.
    const callArgs = mockFetch.mock.calls[0];
    const headers: Headers = callArgs[1].headers;
    expect(headers).toBeInstanceOf(Headers);
    expect(headers.get("Authorization")).toBe("Bearer token-123");
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("allows overriding Content-Type header via init", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: {} }));

    await apiFetch("/api/v1/upload", {
      headers: { "Content-Type": "multipart/form-data" },
    });

    const callArgs = mockFetch.mock.calls[0];
    const headers: Headers = callArgs[1].headers;
    expect(headers).toBeInstanceOf(Headers);
    expect(headers.get("Content-Type")).toBe("multipart/form-data");
  });

  // ---- Pass-through of init options ----

  it("passes through method from init options", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: {} }));

    await apiFetch("/api/v1/service-accounts", { method: "POST" });

    const callArgs = mockFetch.mock.calls[0];
    expect(callArgs[1].method).toBe("POST");
  });

  it("passes through body from init options", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: {} }));

    const body = JSON.stringify({ name: "test" });
    await apiFetch("/api/v1/service-accounts", { method: "POST", body });

    const callArgs = mockFetch.mock.calls[0];
    expect(callArgs[1].body).toBe(body);
  });

  it("passes through DELETE method from init options", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 204 }));

    await apiFetch("/api/v1/service-accounts/sa-1", { method: "DELETE" });

    const callArgs = mockFetch.mock.calls[0];
    expect(callArgs[1].method).toBe("DELETE");
  });

  it("passes through PATCH method and body from init options", async () => {
    const body = JSON.stringify({ is_active: false });
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: { is_active: false } }));

    await apiFetch("/api/v1/service-accounts/sa-1", {
      method: "PATCH",
      body,
    });

    const callArgs = mockFetch.mock.calls[0];
    expect(callArgs[1].method).toBe("PATCH");
    expect(callArgs[1].body).toBe(body);
  });

  // ---- Default behavior without init ----

  it("works correctly when no init argument is provided", async () => {
    mockFetch.mockResolvedValue(mockResponse({ ok: true, status: 200, json: { items: [] } }));

    const result = await apiFetch<{ items: unknown[] }>("/api/v1/repos");

    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/repos",
      expect.objectContaining({
        credentials: "include",
      })
    );
    const callArgs = mockFetch.mock.calls[0];
    const headers: Headers = callArgs[1].headers;
    expect(headers).toBeInstanceOf(Headers);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(result).toEqual({ items: [] });
  });
});

describe("assertData", () => {
  it("throws with the context name when data is undefined", () => {
    expect(() => assertData(undefined, "ctx")).toThrow(
      /Empty response body for ctx/
    );
  });

  it("throws when data is null", () => {
    expect(() => assertData(null as unknown as undefined, "ctx")).toThrow(
      /Empty response body for ctx/
    );
  });

  it("throws when data is an empty string", () => {
    // An empty string body is almost always a misconfigured proxy or a 200
    // with no JSON; treat it as an empty response and refuse to silently
    // hand `""` to downstream consumers.
    expect(() => assertData("" as unknown as undefined, "ctx")).toThrow(
      /Empty response body for ctx/
    );
  });

  it("returns 0 unchanged (zero is valid data)", () => {
    expect(assertData(0, "ctx")).toBe(0);
  });

  it("returns false unchanged (boolean false is valid data)", () => {
    expect(assertData(false, "ctx")).toBe(false);
  });

  it("returns objects unchanged", () => {
    const obj = { foo: 1 };
    expect(assertData(obj, "ctx")).toBe(obj);
  });

  it("returns empty arrays unchanged", () => {
    const arr: number[] = [];
    expect(assertData(arr, "ctx")).toBe(arr);
  });
});

// ---------------------------------------------------------------------------
// apiErrorMessage — the backend's own text out of an ApiError body
// ---------------------------------------------------------------------------

describe("apiErrorMessage", () => {
  it("extracts the message from the backend's {code, message} envelope", () => {
    const err = new ApiError(
      400,
      '{"code":"VALIDATION_ERROR","message":"expires_in_days (5000) violates this instance\'s token expiration policy: it must be between 7 and 365 days"}'
    );
    expect(apiErrorMessage(err)).toBe(
      "expires_in_days (5000) violates this instance's token expiration policy: it must be between 7 and 365 days"
    );
  });

  it("returns null for a body that is not the JSON error envelope", () => {
    expect(apiErrorMessage(new ApiError(502, "<html>bad gateway</html>"))).toBeNull();
    expect(apiErrorMessage(new ApiError(502, ""))).toBeNull();
    expect(apiErrorMessage(new ApiError(400, '{"code":"X"}'))).toBeNull();
    expect(apiErrorMessage(new ApiError(400, '{"message":""}'))).toBeNull();
    expect(apiErrorMessage(new ApiError(400, "null"))).toBeNull();
  });

  it("returns null for anything that is not an ApiError", () => {
    expect(apiErrorMessage(new Error('API error 400: {"message":"x"}'))).toBeNull();
    expect(apiErrorMessage({ status: 400, body: '{"message":"x"}' })).toBeNull();
    expect(apiErrorMessage(undefined)).toBeNull();
  });

  it("leaves ApiError.message's envelope intact for callers that match on it", () => {
    const err = new ApiError(400, '{"code":"X","message":"boom"}');
    expect(err.message).toBe('API error 400: {"code":"X","message":"boom"}');
    expect(apiErrorMessage(err)).toBe("boom");
  });
});

describe("apiFetch on an overloaded backend (#1281)", () => {
  const shed = (retryAfter: string | null = "0") =>
    new Response(JSON.stringify({ code: "POOL_EXHAUSTED", message: "busy" }), {
      status: 503,
      headers: retryAfter === null ? {} : { "Retry-After": retryAfter },
    });

  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("retries a shed GET after Retry-After and returns the data", async () => {
    mockFetch
      .mockResolvedValueOnce(shed("0"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    await expect(apiFetch("/api/v1/x")).resolves.toEqual({ ok: 1 });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("gives up after two retries and throws an ApiError carrying Retry-After", async () => {
    mockFetch.mockImplementation(async () => shed("0"));
    const err = (await apiFetch("/api/v1/x").catch((e) => e)) as ApiError;
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(503);
    expect(err.retryAfter).toBe(0);
  });

  it("never resends a mutation", async () => {
    mockFetch.mockResolvedValueOnce(shed("7"));
    const err = (await apiFetch("/api/v1/x", { method: "POST", body: "{}" }).catch((e) => e)) as ApiError;
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.retryAfter).toBe(7);
  });

  it("does not wait out a Retry-After past the cap", async () => {
    mockFetch.mockResolvedValueOnce(shed("30"));
    const err = (await apiFetch("/api/v1/x").catch((e) => e)) as ApiError;
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(err.retryAfter).toBe(30);
  });

  it("leaves retryAfter unset on other statuses", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response("nope", { status: 500, headers: { "Retry-After": "3" } }),
    );
    const err = (await apiFetch("/api/v1/x").catch((e) => e)) as ApiError;
    expect(err.retryAfter).toBeUndefined();
  });
});

describe("queryString", () => {
  it("returns an empty string when nothing is set", () => {
    expect(queryString({})).toBe("");
    expect(queryString({ page: undefined, state: "" })).toBe("");
  });

  it("drops unset params and keeps the rest, including zero", () => {
    expect(queryString({ state: "failed", kind: undefined, page: 0 })).toBe(
      "?state=failed&page=0",
    );
  });

  it("encodes values rather than pasting them into the path", () => {
    expect(queryString({ q: "a b&c=d" })).toBe("?q=a+b%26c%3Dd");
  });
});
