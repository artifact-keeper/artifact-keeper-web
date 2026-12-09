import { describe, it, expect, vi } from "vitest";
import {
  DEFAULT_RETRY_DELAY_MS,
  isOverloadError,
  overloadRetryAfter,
  overloadRetryDelay,
  retryOverloaded,
  sessionRetryDelay,
  shouldRetryQuery,
  withOverloadInfo,
} from "../overload";

function res(status: number, body: unknown = "", headers: Record<string, string> = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, { status, headers });
}
const POOL = { code: "POOL_EXHAUSTED", message: "Server busy" };
const ok = () => res(200, { ok: true });

describe("overloadRetryDelay", () => {
  it("reads Retry-After in seconds on a 503 or 429", async () => {
    expect(await overloadRetryDelay(res(503, POOL, { "Retry-After": "3" }))).toBe(3000);
    expect(await overloadRetryDelay(res(429, "slow down", { "Retry-After": "2" }))).toBe(2000);
  });

  it("waits a second for a POOL_EXHAUSTED or DATABASE_UNAVAILABLE body without Retry-After", async () => {
    expect(await overloadRetryDelay(res(503, POOL))).toBe(DEFAULT_RETRY_DELAY_MS);
    expect(
      await overloadRetryDelay(res(503, { code: "DATABASE_UNAVAILABLE", message: "db" })),
    ).toBe(DEFAULT_RETRY_DELAY_MS);
  });

  it("does not retry a 503 with neither, a 429 without Retry-After, or other statuses", async () => {
    expect(await overloadRetryDelay(res(503, "<html>maintenance</html>"))).toBeNull();
    expect(await overloadRetryDelay(res(429, "slow down"))).toBeNull();
    expect(await overloadRetryDelay(res(500, POOL, { "Retry-After": "1" }))).toBeNull();
  });

  it("leaves the body readable for the caller", async () => {
    const r = res(503, POOL);
    await overloadRetryDelay(r);
    expect(await r.json()).toEqual(POOL);
  });
});

describe("retryOverloaded", () => {
  const sleep = vi.fn(async () => {});

  it("retries a GET after Retry-After and returns the success", async () => {
    sleep.mockClear();
    const send = vi.fn().mockResolvedValueOnce(ok());
    const r = await retryOverloaded(res(503, POOL, { "Retry-After": "2" }), send, { sleep });
    expect(r.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(2000, undefined);
  });

  it("stops after two retries and returns the last 503", async () => {
    const send = vi.fn(async () => res(503, POOL, { "Retry-After": "1" }));
    const r = await retryOverloaded(res(503, POOL, { "Retry-After": "1" }), send, { sleep });
    expect(send).toHaveBeenCalledTimes(2);
    expect(r.status).toBe(503);
  });

  it("never resends a mutation", async () => {
    const send = vi.fn();
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const r = await retryOverloaded(res(503, POOL, { "Retry-After": "1" }), send, { method, sleep });
      expect(r.status).toBe(503);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("retries HEAD like GET", async () => {
    const send = vi.fn().mockResolvedValueOnce(ok());
    const r = await retryOverloaded(res(503, POOL), send, { method: "head", sleep });
    expect(r.status).toBe(200);
  });

  it("does not wait out a Retry-After longer than the per-attempt cap", async () => {
    const send = vi.fn();
    await retryOverloaded(res(503, POOL, { "Retry-After": "30" }), send, { sleep });
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps the total wait under the limit", async () => {
    // 8 s, then another 8 s would pass the 15 s total, so only one retry.
    const send = vi.fn(async () => res(503, POOL, { "Retry-After": "8" }));
    await retryOverloaded(res(503, POOL, { "Retry-After": "8" }), send, { sleep });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("stops when the caller aborts", async () => {
    const controller = new AbortController();
    const send = vi.fn();
    const abortingSleep = vi.fn(async () => controller.abort());
    const r = await retryOverloaded(res(503, POOL), send, {
      signal: controller.signal,
      sleep: abortingSleep,
    });
    expect(send).not.toHaveBeenCalled();
    expect(r.status).toBe(503);
  });

  it("waits with real timers when no sleep is given", async () => {
    const send = vi.fn().mockResolvedValueOnce(ok());
    const r = await retryOverloaded(res(503, POOL, { "Retry-After": "0" }), send);
    expect(r.status).toBe(200);
  });
});

describe("withOverloadInfo", () => {
  it("puts status and Retry-After on an SDK error body", () => {
    const e = withOverloadInfo(POOL, res(503, POOL, { "Retry-After": "4" }));
    expect(e).toEqual({ ...POOL, status: 503, retryAfter: 4 });
    expect(isOverloadError(e)).toBe(true);
    expect(overloadRetryAfter(e)).toBe(4);
  });

  it("wraps a plain-text body and handles a missing Retry-After", () => {
    expect(withOverloadInfo("slow down", res(429, "slow down"))).toEqual({
      message: "slow down",
      status: 429,
    });
  });

  it("keeps a body's own status field (the degraded /health body)", () => {
    const health = { status: "unhealthy", version: "1.13.0" };
    expect(withOverloadInfo(health, res(503, health))).toMatchObject({ status: "unhealthy" });
  });

  it("leaves other errors and network failures alone", () => {
    const body = { code: "NOT_FOUND", message: "gone" };
    expect(withOverloadInfo(body, res(404, body))).toBe(body);
    const network = new TypeError("Failed to fetch");
    expect(withOverloadInfo(network, undefined)).toBe(network);
  });
});

describe("shouldRetryQuery", () => {
  it("keeps one retry for ordinary failures and none for an overload error", () => {
    expect(shouldRetryQuery(0, new Error("x"))).toBe(true);
    expect(shouldRetryQuery(1, new Error("x"))).toBe(false);
    expect(shouldRetryQuery(0, { status: 503, code: "POOL_EXHAUSTED" })).toBe(false);
    expect(shouldRetryQuery(0, { status: 429 })).toBe(false);
  });
});

describe("sessionRetryDelay", () => {
  it("uses Retry-After when sent, else backs off, within 1 to 30 seconds", () => {
    expect(sessionRetryDelay(5, 0)).toBe(5);
    expect(sessionRetryDelay(0, 0)).toBe(1);
    expect(sessionRetryDelay(120, 0)).toBe(30);
    expect(sessionRetryDelay(undefined, 0)).toBe(2);
    expect(sessionRetryDelay(undefined, 2)).toBe(8);
    expect(sessionRetryDelay(undefined, 9)).toBe(30);
  });
});
