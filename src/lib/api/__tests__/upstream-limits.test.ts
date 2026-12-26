import { describe, it, expect, vi, beforeEach } from "vitest";

const mockApiFetch = vi.fn();
vi.mock("../fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

import { parseUpstreamLimits, upstreamLimitsApi } from "../upstream-limits";

const LIMITS = {
  repository_key: "npm-remote",
  max_object_bytes: 2147483648,
  bytes_per_day: 536870912000,
  bytes_today: 1234,
  resets_at: "2026-12-09T00:00:00Z",
};

const apiError = (status: number) => Object.assign(new Error(`API error ${status}: `), { status, body: "" });

describe("upstreamLimitsApi (#1285)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads the limits", async () => {
    mockApiFetch.mockResolvedValue(LIMITS);
    expect(await upstreamLimitsApi.get("a/b")).toEqual({ ...LIMITS });
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/repositories/a%2Fb/upstream-limits");
  });

  it.each([404, 405, 501])("answers null when the backend has no route (%i)", async (status) => {
    mockApiFetch.mockRejectedValue(apiError(status));
    expect(await upstreamLimitsApi.get("npm-remote")).toBeNull();
  });

  it("answers null for a body that is not JSON", async () => {
    mockApiFetch.mockRejectedValue(new SyntaxError("Unexpected token <"));
    expect(await upstreamLimitsApi.get("npm-remote")).toBeNull();
  });

  it("still throws a real failure", async () => {
    mockApiFetch.mockRejectedValue(apiError(500));
    await expect(upstreamLimitsApi.get("npm-remote")).rejects.toThrow("API error 500");
  });

  it("always sends both limits with PUT, null to clear one", async () => {
    mockApiFetch.mockResolvedValue({ ...LIMITS, bytes_per_day: null });
    const limits = await upstreamLimitsApi.set("npm-remote", { max_object_bytes: 2147483648, bytes_per_day: null });
    expect(limits.bytes_per_day).toBeNull();
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/repositories/npm-remote/upstream-limits", {
      method: "PUT",
      body: JSON.stringify({ max_object_bytes: 2147483648, bytes_per_day: null }),
    });
  });

  it("refuses an unconfirmed set", async () => {
    mockApiFetch.mockResolvedValue(undefined);
    await expect(
      upstreamLimitsApi.set("npm-remote", { max_object_bytes: null, bytes_per_day: null })
    ).rejects.toThrow(/did not confirm/);
  });
});

describe("parseUpstreamLimits", () => {
  it.each([null, "x", {}, { ...LIMITS, bytes_today: "1" }, { ...LIMITS, resets_at: undefined }])(
    "answers null for %j",
    (raw) => {
      expect(parseUpstreamLimits(raw)).toBeNull();
    }
  );

  it.each([null, 0, -1, "5"])("reads a limit of %j as none", (value) => {
    expect(parseUpstreamLimits({ ...LIMITS, max_object_bytes: value })?.max_object_bytes).toBeNull();
  });
});
