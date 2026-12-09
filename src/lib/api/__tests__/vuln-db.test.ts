import { describe, it, expect, vi, beforeEach } from "vitest";

const mockApiFetch = vi.fn();
vi.mock("../fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../fetch")>()),
  apiFetch: (...a: unknown[]) => mockApiFetch(...a),
}));

import { ApiError } from "../fetch";
import { vulnDbApi, VULN_DB_QUERY_KEY } from "../vuln-db";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("vulnDbApi", () => {
  it("reads the admin report", async () => {
    const report = {
      checked_at: "2026-11-23T12:00:00Z",
      max_age_seconds: null,
      any_stale: false,
      affects_verdicts: false,
      engines: [],
    };
    mockApiFetch.mockResolvedValue(report);
    await expect(vulnDbApi.getStatus()).resolves.toBe(report);
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/admin/security/vuln-db");
  });

  it("reads a 404 as a backend without the report", async () => {
    mockApiFetch.mockRejectedValue(new ApiError(404, ""));
    await expect(vulnDbApi.getStatus()).resolves.toBeNull();
  });

  it("reads a 403 as a caller who may not see it", async () => {
    mockApiFetch.mockRejectedValue(new ApiError(403, "forbidden"));
    await expect(vulnDbApi.getStatus()).resolves.toBeNull();
  });

  it("does not hide a server failure", async () => {
    mockApiFetch.mockRejectedValue(new ApiError(500, "boom"));
    await expect(vulnDbApi.getStatus()).rejects.toBeInstanceOf(ApiError);
  });

  it("lives under the security key prefix, so a security refresh refetches it", () => {
    expect(VULN_DB_QUERY_KEY[0]).toBe("security");
  });
});
