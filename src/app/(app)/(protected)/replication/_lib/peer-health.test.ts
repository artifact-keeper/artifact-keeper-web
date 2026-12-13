import { describe, it, expect } from "vitest";
import { peerHealth, consecutiveFailuresLabel } from "./peer-health";

const NOW = new Date("2026-12-13T12:00:00Z");

describe("peerHealth (#1289)", () => {
  it("a healthy peer is not failing and not backing off", () => {
    expect(
      peerHealth(
        { consecutive_failures: 0, backoff_until: null, transfer_failures_total: 4 },
        NOW,
      ),
    ).toEqual({
      consecutiveFailures: 0,
      backoffUntil: null,
      transferFailuresTotal: 4,
      failing: false,
    });
  });

  it("a peer with failures in a row is failing", () => {
    const h = peerHealth(
      { consecutive_failures: 3, backoff_until: null, transfer_failures_total: 9 },
      NOW,
    );
    expect(h.failing).toBe(true);
    expect(h.consecutiveFailures).toBe(3);
    expect(h.backoffUntil).toBeNull();
  });

  it("a backoff that ends after now is reported", () => {
    const h = peerHealth(
      {
        consecutive_failures: 5,
        backoff_until: "2026-12-13T12:05:00Z",
        transfer_failures_total: 5,
      },
      NOW,
    );
    expect(h.backoffUntil?.toISOString()).toBe("2026-12-13T12:05:00.000Z");
  });

  it("a backoff that already ended, or ends right now, is not", () => {
    for (const backoff_until of ["2026-12-13T11:55:00Z", "2026-12-13T12:00:00Z"]) {
      expect(
        peerHealth(
          { consecutive_failures: 0, backoff_until, transfer_failures_total: 5 },
          NOW,
        ).backoffUntil,
      ).toBeNull();
    }
  });

  it("an unparseable backoff is ignored", () => {
    expect(
      peerHealth(
        { consecutive_failures: 1, backoff_until: "soon", transfer_failures_total: 1 },
        NOW,
      ).backoffUntil,
    ).toBeNull();
  });

  it("an older backend without the fields reports nothing", () => {
    expect(peerHealth({}, NOW)).toEqual({
      consecutiveFailures: null,
      backoffUntil: null,
      transferFailuresTotal: null,
      failing: false,
    });
  });
});

describe("consecutiveFailuresLabel", () => {
  it("says failure for one and failures for more", () => {
    expect(consecutiveFailuresLabel(1)).toBe("1 failure in a row");
    expect(consecutiveFailuresLabel(7)).toBe("7 failures in a row");
  });
});
