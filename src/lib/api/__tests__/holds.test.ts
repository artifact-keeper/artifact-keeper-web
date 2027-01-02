import { describe, it, expect, vi, beforeEach } from "vitest";

const sdk = vi.hoisted(() => ({
  holdsSummary: vi.fn(),
  listQuarantine: vi.fn(),
}));
vi.mock("@artifact-keeper/sdk", () => sdk);
vi.mock("@/lib/sdk-client", () => ({}));

import {
  holdsApi,
  formatHoldRemaining,
  formatDurationSeconds,
  joinHoldKinds,
} from "../holds";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("holdsApi.summary", () => {
  it("adapts snake_case counts", async () => {
    sdk.holdsSummary.mockResolvedValue({
      data: {
        age_gate_pending: 2,
        quarantine_active: 3,
        quarantine_rejected: 1,
      },
      error: undefined,
    });

    const summary = await holdsApi.summary();

    expect(sdk.holdsSummary).toHaveBeenCalledWith();
    expect(summary).toEqual({
      ageGatePending: 2,
      quarantineActive: 3,
      quarantineRejected: 1,
    });
    expect(summary.policyBlocked).toBeUndefined();
  });
});

describe("holdsApi.listQuarantine", () => {
  it("sends kind and per_page and adapts rows", async () => {
    sdk.listQuarantine.mockResolvedValue({
      data: {
        items: [
          {
            source: "hosted",
            artifact_id: "a1",
            name: "leftpad",
            version: "1.0.0",
            path: "leftpad-1.0.0.tgz",
            repository_key: "npm-local",
            repository_format: "npm",
            quarantine_status: "quarantined",
            kind: "active",
            quarantine_until: "2026-09-17T00:00:00Z",
            remaining_seconds: 3600,
            quarantine_reason: "upload hold",
            created_at: "2026-09-16T00:00:00Z",
            is_blocked: true,
            hold_source: "upload",
          },
        ],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      },
      error: undefined,
    });

    const page = await holdsApi.listQuarantine({
      kinds: ["active", "rejected"],
      perPage: 100,
    });

    expect(sdk.listQuarantine).toHaveBeenCalledWith({
      query: { kind: "active,rejected", per_page: 100 },
    });
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      source: "hosted",
      artifactId: "a1",
      path: "leftpad-1.0.0.tgz",
      name: "leftpad",
      kind: "active",
      remainingSeconds: 3600,
      isBlocked: true,
      holdSource: "upload",
    });
  });

  it("sends page and repository_key and leaves holdSource unset when omitted", async () => {
    sdk.listQuarantine.mockResolvedValue({
      data: {
        items: [
          {
            source: "hosted",
            artifact_id: "a1",
            name: "leftpad",
            version: "1.0.0",
            path: "leftpad-1.0.0.tgz",
            repository_key: "npm-local",
            repository_format: "npm",
            quarantine_status: "quarantined",
            kind: "active",
            quarantine_until: null,
            remaining_seconds: null,
            quarantine_reason: null,
            created_at: "2026-09-16T00:00:00Z",
            is_blocked: true,
          },
        ],
        pagination: { page: 2, per_page: 100, total: 1, total_pages: 1 },
      },
      error: undefined,
    });

    const page = await holdsApi.listQuarantine({
      kinds: ["active"],
      repositoryKey: "npm-local",
      page: 2,
      perPage: 100,
    });

    expect(sdk.listQuarantine).toHaveBeenCalledWith({
      query: {
        kind: "active",
        repository_key: "npm-local",
        page: 2,
        per_page: 100,
      },
    });
    expect(page.items[0].holdSource).toBeUndefined();
  });

  it("falls unknown kinds back to active", async () => {
    sdk.listQuarantine.mockResolvedValue({
      data: {
        items: [
          {
            source: "proxy-cache",
            artifact_id: null,
            path: "simple/x/x-1.0.whl",
            name: "x",
            version: null,
            repository_key: "generic",
            repository_format: "generic",
            quarantine_status: "quarantined",
            kind: "mystery",
            quarantine_until: null,
            remaining_seconds: null,
            quarantine_reason: null,
            created_at: "2026-09-16T00:00:00Z",
            is_blocked: true,
          },
        ],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      },
      error: undefined,
    });

    const page = await holdsApi.listQuarantine();
    expect(page.items[0].kind).toBe("active");
    expect(page.items[0].artifactId).toBeNull();
    expect(page.items[0].source).toBe("proxy-cache");
    expect(page.items[0].path).toBe("simple/x/x-1.0.whl");
  });
});

describe("formatDurationSeconds", () => {
  it("picks the coarsest useful unit", () => {
    expect(formatDurationSeconds(12)).toBe("12s");
    expect(formatDurationSeconds(90)).toBe("1m");
    expect(formatDurationSeconds(3600)).toBe("1h");
    expect(formatDurationSeconds(3660)).toBe("1h 1m");
    expect(formatDurationSeconds(86_400)).toBe("1d");
    expect(formatDurationSeconds(90_000)).toBe("1d 1h");
  });
});

describe("formatHoldRemaining", () => {
  it("labels rejected, expired, permanent, and timed holds", () => {
    expect(formatHoldRemaining({ kind: "rejected", remainingSeconds: null })).toBe(
      "Permanent block",
    );
    expect(formatHoldRemaining({ kind: "expired", remainingSeconds: -10 })).toBe(
      "Expired — downloads allowed",
    );
    expect(formatHoldRemaining({ kind: "active", remainingSeconds: null })).toBe(
      "Until released",
    );
    expect(formatHoldRemaining({ kind: "active", remainingSeconds: 120 })).toBe(
      "2m remaining",
    );
    expect(formatHoldRemaining({ kind: "active", remainingSeconds: 120 }, 120)).toBe(
      "Expired — downloads allowed",
    );
  });
});

describe("joinHoldKinds", () => {
  it("joins with or", () => {
    expect(joinHoldKinds([])).toBe("");
    expect(joinHoldKinds(["active"])).toBe("active");
    expect(joinHoldKinds(["active", "rejected"])).toBe("active or rejected");
    expect(joinHoldKinds(["active", "expired", "rejected"])).toBe(
      "active, expired or rejected",
    );
  });
});
