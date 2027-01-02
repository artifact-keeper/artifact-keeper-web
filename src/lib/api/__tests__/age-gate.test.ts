import { describe, it, expect, vi, beforeEach } from "vitest";

const mockApiFetch = vi.fn();
// Real ApiError so the capability guard's `instanceof` check is the production
// one; only the transport is stubbed.
vi.mock("../fetch", async () => {
  const actual = await vi.importActual<typeof import("../fetch")>("../fetch");
  return {
    ApiError: actual.ApiError,
    assertData: <T,>(d: T) => d,
    apiFetch: (...a: unknown[]) => mockApiFetch(...a),
  };
});
vi.mock("@/lib/sdk-client", () => ({}));

const m = {
  listReviews: vi.fn(),
  getReview: vi.fn(),
  approveReview: vi.fn(),
  rejectReview: vi.fn(),
  getRepoAgeGate: vi.fn(),
  updateRepoAgeGate: vi.fn(),
};
vi.mock("@artifact-keeper/sdk", () => ({
  listReviews: (...a: unknown[]) => m.listReviews(...a),
  getReview: (...a: unknown[]) => m.getReview(...a),
  approveReview: (...a: unknown[]) => m.approveReview(...a),
  rejectReview: (...a: unknown[]) => m.rejectReview(...a),
  getRepoAgeGate: (...a: unknown[]) => m.getRepoAgeGate(...a),
  updateRepoAgeGate: (...a: unknown[]) => m.updateRepoAgeGate(...a),
}));

import { ApiError } from "../fetch";
import {
  ageGateApi,
  ReopenUnsupportedError,
  isReopenSupported,
  resetReopenSupport,
} from "../age-gate";

/** The adapted (camelCase) shape the composite status change takes. */
const LOCAL_REVIEW = {
  id: "rv1",
  packageName: "leftpad-clone",
  packageVersion: "0.0.1",
  repositoryKey: "npm-remote",
  status: "pending",
  requestCount: 4,
  requestedAt: "2026-07-15T00:00:00Z",
  lastRequestedAt: "2026-07-20T00:00:00Z",
  upstreamPublishedAt: "2026-07-10T00:00:00Z",
  ageDaysAtRequest: 5,
  reviewReason: null,
  reviewedAt: null,
  reviewedBy: null,
};

const REVIEW = {
  id: "rv1",
  package_name: "leftpad-clone",
  package_version: "0.0.1",
  repository_key: "npm-remote",
  status: "pending",
  request_count: 4,
  requested_at: "2026-07-15T00:00:00Z",
  last_requested_at: "2026-07-20T00:00:00Z",
  review_reason: null,
  reviewed_at: null,
  reviewed_by: null,
  upstream_published_at: "2026-07-10T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  resetReopenSupport();
});

describe("ageGateApi", () => {
  it("listReviews sends the status filter and maps results, computing age at request", async () => {
    m.listReviews.mockResolvedValue({
      data: { items: [REVIEW], pagination: { page: 1, per_page: 100, total: 1 } },
      error: undefined,
    });
    const out = await ageGateApi.listReviews({ statuses: ["pending"], perPage: 100 });
    expect(m.listReviews).toHaveBeenCalledWith({
      query: { status: "pending", repository_key: undefined, page: undefined, per_page: 100 },
    });
    expect(out.items[0]).toMatchObject({
      id: "rv1",
      packageName: "leftpad-clone",
      packageVersion: "0.0.1",
      repositoryKey: "npm-remote",
      status: "pending",
      ageDaysAtRequest: 5,
    });
    expect(out.total).toBe(1);
  });

  it("listReviews surfaces the server-reported total so callers can spot truncation", async () => {
    m.listReviews.mockResolvedValue({
      data: { items: [REVIEW], pagination: { page: 1, per_page: 100, total: 240 } },
      error: undefined,
    });
    const out = await ageGateApi.listReviews({ perPage: 100 });
    expect(out.items).toHaveLength(1);
    expect(out.total).toBe(240);
  });

  it("listReviews throws on error", async () => {
    m.listReviews.mockResolvedValue({ data: undefined, error: { status: 400 } });
    await expect(ageGateApi.listReviews()).rejects.toEqual({ status: 400 });
  });

  it("listReviews counts completed days only (#1467)", async () => {
    m.listReviews.mockResolvedValue({
      data: {
        items: [{ ...REVIEW, upstream_published_at: "2026-07-08T10:00:00Z", requested_at: "2026-07-15T00:00:00Z" }],
        pagination: { page: 1, per_page: 20, total: 1 },
      },
      error: undefined,
    });
    const out = await ageGateApi.listReviews();
    expect(out.items[0].ageDaysAtRequest).toBe(6);
  });

  it("listReviews leaves ageDaysAtRequest null when the upstream publish date is unknown", async () => {
    m.listReviews.mockResolvedValue({
      data: { items: [{ ...REVIEW, upstream_published_at: null }], pagination: { page: 1, per_page: 20, total: 1 } },
      error: undefined,
    });
    const out = await ageGateApi.listReviews();
    expect(out.items[0].ageDaysAtRequest).toBeNull();
  });

  it("getReview / approveReview / rejectReview pass the id path param and an optional reason", async () => {
    m.getReview.mockResolvedValue({ data: REVIEW, error: undefined });
    m.approveReview.mockResolvedValue({ data: REVIEW, error: undefined });
    m.rejectReview.mockResolvedValue({ data: REVIEW, error: undefined });
    await ageGateApi.getReview("rv1");
    await ageGateApi.approveReview("rv1", "known-good release");
    await ageGateApi.rejectReview("rv1");
    expect(m.getReview).toHaveBeenCalledWith({ path: { id: "rv1" } });
    expect(m.approveReview).toHaveBeenCalledWith({ path: { id: "rv1" }, body: { reason: "known-good release" } });
    expect(m.rejectReview).toHaveBeenCalledWith({ path: { id: "rv1" }, body: { reason: null } });
  });

  it("approveReview throws on error", async () => {
    m.approveReview.mockResolvedValue({ data: undefined, error: { status: 500 } });
    await expect(ageGateApi.approveReview("rv1")).rejects.toEqual({ status: 500 });
  });

  it("listReviews joins several statuses into one comma-separated filter", async () => {
    m.listReviews.mockResolvedValue({ data: { items: [], pagination: { page: 1, per_page: 20, total: 0 } }, error: undefined });
    await ageGateApi.listReviews({ statuses: ["approved", "rejected"] });
    expect(m.listReviews).toHaveBeenCalledWith({
      query: { status: "approved,rejected", repository_key: undefined, page: undefined, per_page: undefined },
    });
  });

  it("listReviews omits the status filter entirely when no statuses are given", async () => {
    m.listReviews.mockResolvedValue({ data: { items: [], pagination: { page: 1, per_page: 20, total: 0 } }, error: undefined });
    await ageGateApi.listReviews({ statuses: [] });
    expect(m.listReviews.mock.calls[0][0].query.status).toBeUndefined();
  });

  it("reopenReview posts the required reason to the reopen endpoint", async () => {
    mockApiFetch.mockResolvedValue({ ...REVIEW, status: "pending", review_reason: "wrong package" });
    const out = await ageGateApi.reopenReview("rv1", "  wrong package  ");
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/admin/age-gate/reviews/rv1/reopen", {
      method: "POST",
      body: JSON.stringify({ reason: "wrong package" }),
    });
    expect(out.status).toBe("pending");
    expect(out.reviewReason).toBe("wrong package");
  });

  it("reopenReview refuses a blank reason without calling the API", async () => {
    await expect(ageGateApi.reopenReview("rv1", "   ")).rejects.toThrow(/reason is required/i);
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("changeReviewStatus decides a pending review with a single call", async () => {
    m.approveReview.mockResolvedValue({ data: { ...REVIEW, status: "approved" }, error: undefined });
    const out = await ageGateApi.changeReviewStatus(LOCAL_REVIEW, "approved", "known good");
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(m.approveReview).toHaveBeenCalledWith({ path: { id: "rv1" }, body: { reason: "known good" } });
    expect(out.status).toBe("approved");
  });

  it("changeReviewStatus re-decides a decided review with a single direct call, no reopen", async () => {
    m.rejectReview.mockResolvedValue({ data: { ...REVIEW, status: "rejected" }, error: undefined });
    const out = await ageGateApi.changeReviewStatus(
      { ...LOCAL_REVIEW, status: "approved" },
      "rejected",
      "cve landed",
    );
    // Never a pending halfway state: the version is never un-gated mid-flip.
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(m.approveReview).not.toHaveBeenCalled();
    expect(m.rejectReview).toHaveBeenCalledTimes(1);
    expect(m.rejectReview).toHaveBeenCalledWith({ path: { id: "rv1" }, body: { reason: "cve landed" } });
    expect(out.status).toBe("rejected");
  });

  it("changeReviewStatus re-decides rejected back to approved directly", async () => {
    m.approveReview.mockResolvedValue({ data: { ...REVIEW, status: "approved" }, error: undefined });
    const out = await ageGateApi.changeReviewStatus(
      { ...LOCAL_REVIEW, status: "rejected" },
      "approved",
      "false positive",
    );
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(m.approveReview).toHaveBeenCalledWith({ path: { id: "rv1" }, body: { reason: "false positive" } });
    expect(out.status).toBe("approved");
  });

  it("changeReviewStatus goes through reopen only when the target is pending", async () => {
    mockApiFetch.mockResolvedValue({ ...REVIEW, status: "pending" });
    const out = await ageGateApi.changeReviewStatus(
      { ...LOCAL_REVIEW, status: "approved" },
      "pending",
      "needs another look",
    );
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/admin/age-gate/reviews/rv1/reopen", {
      method: "POST",
      body: JSON.stringify({ reason: "needs another look" }),
    });
    expect(m.approveReview).not.toHaveBeenCalled();
    expect(m.rejectReview).not.toHaveBeenCalled();
    expect(out.status).toBe("pending");
  });

  it("changeReviewStatus surfaces a failed re-decide as an ordinary error, with no state change", async () => {
    m.rejectReview.mockResolvedValue({ data: undefined, error: { status: 500 } });
    await expect(
      ageGateApi.changeReviewStatus({ ...LOCAL_REVIEW, status: "approved" }, "rejected", "cve landed"),
    ).rejects.toEqual({ status: 500 });
    // A single failed call means the review is still approved; nothing to
    // reconcile and no halfway state to report.
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("changeReviewStatus surfaces a failed reopen as an ordinary error", async () => {
    mockApiFetch.mockRejectedValue(new Error("API error 403: forbidden"));
    await expect(
      ageGateApi.changeReviewStatus({ ...LOCAL_REVIEW, status: "approved" }, "pending", "needs another look"),
    ).rejects.toThrow(/403/);
  });

  it("changeReviewStatus approves again while a newer file waits (#1377)", async () => {
    m.listReviews.mockResolvedValue({
      data: {
        items: [{ ...REVIEW, status: "approved", newer_file_waiting: true }],
        pagination: { page: 1, per_page: 20, total: 1 },
      },
      error: undefined,
    });
    m.approveReview.mockResolvedValue({ data: REVIEW, error: undefined });
    const [review] = (await ageGateApi.listReviews()).items;
    expect(review.newerFileWaiting).toBe(true);
    await ageGateApi.changeReviewStatus(review, "approved", "");
    expect(m.approveReview).toHaveBeenCalledWith({ path: { id: "rv1" }, body: { reason: null } });
  });

  it("changeReviewStatus refuses a no-op transition to the status already recorded", async () => {
    await expect(
      ageGateApi.changeReviewStatus({ ...LOCAL_REVIEW, status: "approved" }, "approved", "why not"),
    ).rejects.toThrow(/already approved/i);
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  describe("reopen capability detection", () => {
    /** Framework default 404 for a path that was never routed: empty body. */
    const missingEndpoint = () => new ApiError(404, "");
    /** The handler's own 404 for an id that is not in the table. */
    const missingReview = () =>
      new ApiError(404, '{"code":"NOT_FOUND","message":"Age gate review not found"}');

    it("reads a 404 with no error envelope as the endpoint being absent", async () => {
      mockApiFetch.mockRejectedValue(missingEndpoint());
      await expect(ageGateApi.reopenReview("rv1", "wrong package")).rejects.toBeInstanceOf(
        ReopenUnsupportedError,
      );
      expect(isReopenSupported()).toBe(false);
    });

    it("stops calling the endpoint once it is known to be absent", async () => {
      mockApiFetch.mockRejectedValue(missingEndpoint());
      await expect(ageGateApi.reopenReview("rv1", "first try")).rejects.toBeInstanceOf(
        ReopenUnsupportedError,
      );
      expect(mockApiFetch).toHaveBeenCalledTimes(1);

      await expect(ageGateApi.reopenReview("rv2", "second try")).rejects.toBeInstanceOf(
        ReopenUnsupportedError,
      );
      expect(mockApiFetch).toHaveBeenCalledTimes(1); // no re-probe
    });

    it("does not latch on a 404 for an unknown review id", async () => {
      mockApiFetch.mockRejectedValue(missingReview());
      const err = await ageGateApi.reopenReview("nope", "wrong package").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).not.toBeInstanceOf(ReopenUnsupportedError);
      expect(isReopenSupported()).toBe(true);
    });

    it("does not latch on a non-404 failure", async () => {
      mockApiFetch.mockRejectedValue(new ApiError(500, ""));
      await expect(ageGateApi.reopenReview("rv1", "wrong package")).rejects.toBeInstanceOf(ApiError);
      expect(isReopenSupported()).toBe(true);
    });

    it("blocks a return to pending without touching the endpoint once it is known to be absent", async () => {
      mockApiFetch.mockRejectedValue(missingEndpoint());
      await ageGateApi.reopenReview("rv1", "probe").catch(() => {});
      mockApiFetch.mockClear();

      await expect(
        ageGateApi.changeReviewStatus({ ...LOCAL_REVIEW, status: "approved" }, "pending", "needs another look"),
      ).rejects.toBeInstanceOf(ReopenUnsupportedError);
      // Nothing was attempted: the review is still exactly where the operator
      // found it.
      expect(mockApiFetch).not.toHaveBeenCalled();
      expect(m.approveReview).not.toHaveBeenCalled();
      expect(m.rejectReview).not.toHaveBeenCalled();
    });

    it("still re-decides a decided review directly when reopen is unsupported", async () => {
      mockApiFetch.mockRejectedValue(missingEndpoint());
      await ageGateApi.reopenReview("rv1", "probe").catch(() => {});
      expect(isReopenSupported()).toBe(false);

      // The direct decide endpoints exist on every backend; only a backend
      // old enough to lack reopen also rejects the re-decide server-side,
      // and that error surfaces as an ordinary failure.
      m.rejectReview.mockResolvedValue({ data: { ...REVIEW, status: "rejected" }, error: undefined });
      const out = await ageGateApi.changeReviewStatus(
        { ...LOCAL_REVIEW, status: "approved" },
        "rejected",
        "cve landed",
      );
      expect(out.status).toBe("rejected");
      expect(mockApiFetch).toHaveBeenCalledTimes(1); // the probe only
    });

    it("still decides a pending review when reopen is unsupported", async () => {
      mockApiFetch.mockRejectedValue(missingEndpoint());
      await ageGateApi.reopenReview("rv1", "probe").catch(() => {});
      expect(isReopenSupported()).toBe(false);

      m.approveReview.mockResolvedValue({ data: { ...REVIEW, status: "approved" }, error: undefined });
      m.rejectReview.mockResolvedValue({ data: { ...REVIEW, status: "rejected" }, error: undefined });

      await expect(ageGateApi.changeReviewStatus(LOCAL_REVIEW, "approved", "known good")).resolves
        .toMatchObject({ status: "approved" });
      await expect(ageGateApi.changeReviewStatus(LOCAL_REVIEW, "rejected", "")).resolves
        .toMatchObject({ status: "rejected" });
    });

    it("treats a successful reopen as proof the endpoint is there", async () => {
      mockApiFetch.mockResolvedValue({ ...REVIEW, status: "pending" });
      await ageGateApi.reopenReview("rv1", "wrong package");
      expect(isReopenSupported()).toBe(true);
    });
  });

  it("getRepoConfigs dedupes keys and returns a map keyed by repository_key", async () => {
    m.getRepoAgeGate.mockResolvedValue({
      data: { repository_key: "npm-remote", enabled: true, min_age_days: 14 },
      error: undefined,
    });
    const out = await ageGateApi.getRepoConfigs(["npm-remote", "npm-remote"]);
    expect(m.getRepoAgeGate).toHaveBeenCalledTimes(1);
    expect(m.getRepoAgeGate).toHaveBeenCalledWith({ path: { key: "npm-remote" } });
    expect(out).toEqual({ "npm-remote": { repositoryKey: "npm-remote", enabled: true, minAgeDays: 14 } });
  });

  it("getRepoConfigs omits repositories whose policy lookup errors", async () => {
    m.getRepoAgeGate.mockResolvedValue({ data: undefined, error: { status: 404 } });
    const out = await ageGateApi.getRepoConfigs(["no-policy-repo"]);
    expect(out).toEqual({});
  });

  it("getRepoConfig fetches one repository's policy and adapts it to camelCase", async () => {
    m.getRepoAgeGate.mockResolvedValue({
      data: { repository_key: "npm-remote", enabled: true, min_age_days: 14 },
      error: undefined,
    });
    const out = await ageGateApi.getRepoConfig("npm-remote");
    expect(m.getRepoAgeGate).toHaveBeenCalledWith({ path: { key: "npm-remote" } });
    expect(out).toEqual({ repositoryKey: "npm-remote", enabled: true, minAgeDays: 14 });
  });

  it("getRepoConfig throws the SDK error instead of swallowing it", async () => {
    m.getRepoAgeGate.mockResolvedValue({ data: undefined, error: { status: 500 } });
    await expect(ageGateApi.getRepoConfig("npm-remote")).rejects.toEqual({ status: 500 });
  });

  it("updateRepoConfig PUTs the snake_case body and adapts the echoed config", async () => {
    m.updateRepoAgeGate.mockResolvedValue({
      data: { repository_key: "npm-remote", enabled: false, min_age_days: 0 },
      error: undefined,
    });
    const out = await ageGateApi.updateRepoConfig("npm-remote", { enabled: false, minAgeDays: 0 });
    expect(m.updateRepoAgeGate).toHaveBeenCalledWith({
      path: { key: "npm-remote" },
      body: { enabled: false, min_age_days: 0 },
    });
    expect(out).toEqual({ repositoryKey: "npm-remote", enabled: false, minAgeDays: 0 });
  });

  describe("instance-admin lock (#1038)", () => {
    const raw = (over: object = {}) => ({
      data: { repository_key: "npm-remote", enabled: true, min_age_days: 7, ...over },
      error: undefined,
    });

    it("reads instance_locked from the policy", async () => {
      m.getRepoAgeGate.mockResolvedValue(raw({ instance_locked: true }));
      expect((await ageGateApi.getRepoConfig("npm-remote")).instanceLocked).toBe(true);
      m.getRepoAgeGate.mockResolvedValue(raw({ instance_locked: false }));
      expect((await ageGateApi.getRepoConfig("npm-remote")).instanceLocked).toBe(false);
    });

    it("leaves it undefined when the backend does not report it, or reports something else", async () => {
      m.getRepoAgeGate.mockResolvedValue(raw());
      expect((await ageGateApi.getRepoConfig("npm-remote")).instanceLocked).toBeUndefined();
      m.getRepoAgeGate.mockResolvedValue(raw({ instance_locked: "yes" }));
      expect((await ageGateApi.getRepoConfig("npm-remote")).instanceLocked).toBeUndefined();
    });

    it("sends instance_locked on PUT when given, including false", async () => {
      m.updateRepoAgeGate.mockResolvedValue(raw({ instance_locked: false }));
      await ageGateApi.updateRepoConfig("npm-remote", { enabled: true, minAgeDays: 7, instanceLocked: false });
      expect(m.updateRepoAgeGate).toHaveBeenCalledWith({
        path: { key: "npm-remote" },
        body: { enabled: true, min_age_days: 7, instance_locked: false },
      });
    });

    it("does not send the field at all when it is not given, because omitting it is the only safe request for a non-instance admin", async () => {
      m.updateRepoAgeGate.mockResolvedValue(raw());
      await ageGateApi.updateRepoConfig("npm-remote", { enabled: true, minAgeDays: 7 });
      const body = m.updateRepoAgeGate.mock.calls.at(-1)?.[0].body;
      expect(body).toEqual({ enabled: true, min_age_days: 7 });
      expect(Object.keys(body)).not.toContain("instance_locked");
    });

    it("carries the echoed lock state back", async () => {
      m.updateRepoAgeGate.mockResolvedValue(raw({ instance_locked: true }));
      const out = await ageGateApi.updateRepoConfig("npm-remote", { enabled: true, minAgeDays: 7, instanceLocked: true });
      expect(out.instanceLocked).toBe(true);
    });
  });
});
