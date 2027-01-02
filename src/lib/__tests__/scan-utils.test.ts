import { describe, it, expect, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), info: vi.fn() } }));
vi.mock("sonner", () => ({ toast }));

import { isScanIncomplete, isScanFailed, isScanClean, isScanNotCataloged, isScanRowVisible, toastScanTriggered } from "../scan-utils";

describe("toastScanTriggered (artifact-keeper#7663)", () => {
  it("shows the server's message when nothing was queued", () => {
    toastScanTriggered({ artifacts_queued: 0, message: "A scan is already running" });
    expect(toast.info).toHaveBeenCalledWith("A scan is already running");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says why a whole repository queued nothing (#1461)", () => {
    toast.info.mockClear();
    toastScanTriggered(
      { artifacts_queued: 0, message: "Repository scan queued for 7d1f (0 artifacts)" },
      { repository_id: "7d1f" },
    );
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringMatching(/^Nothing was queued: this repository has no stored artifacts/),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says how many artifacts were queued", () => {
    toastScanTriggered({ artifacts_queued: 2, message: "x" });
    expect(toast.success).toHaveBeenCalledWith("Scan queued for 2 artifact(s).");
  });
});

describe("isScanIncomplete", () => {
  it("returns false for completed scans", () => {
    expect(isScanIncomplete("completed")).toBe(false);
  });

  it("returns true for failed scans", () => {
    expect(isScanIncomplete("failed")).toBe(true);
  });

  it("returns true for error scans", () => {
    expect(isScanIncomplete("error")).toBe(true);
  });

  it("returns true for pending scans", () => {
    expect(isScanIncomplete("pending")).toBe(true);
  });

  it("returns true for running scans", () => {
    expect(isScanIncomplete("running")).toBe(true);
  });

  it("returns true for unknown status values", () => {
    expect(isScanIncomplete("cancelled")).toBe(true);
    expect(isScanIncomplete("unknown")).toBe(true);
    expect(isScanIncomplete("")).toBe(true);
  });
});

describe("isScanFailed", () => {
  it("returns true for failed status", () => {
    expect(isScanFailed("failed")).toBe(true);
  });

  it("returns true for error status", () => {
    expect(isScanFailed("error")).toBe(true);
  });

  it("returns false for completed status", () => {
    expect(isScanFailed("completed")).toBe(false);
  });

  it("returns false for running status", () => {
    expect(isScanFailed("running")).toBe(false);
  });

  it("returns false for pending status", () => {
    expect(isScanFailed("pending")).toBe(false);
  });

  it("returns false for unknown status values", () => {
    expect(isScanFailed("cancelled")).toBe(false);
  });
});

describe("isScanClean", () => {
  it("returns true when completed with zero findings", () => {
    expect(isScanClean("completed", 0)).toBe(true);
  });

  it("returns false when completed with findings", () => {
    expect(isScanClean("completed", 5)).toBe(false);
  });

  it("returns false when failed with zero findings", () => {
    expect(isScanClean("failed", 0)).toBe(false);
  });

  it("returns false when running with zero findings", () => {
    expect(isScanClean("running", 0)).toBe(false);
  });

  it("returns false for unknown status even with zero findings", () => {
    expect(isScanClean("cancelled", 0)).toBe(false);
  });
});

describe("isScanNotCataloged (#4154)", () => {
  it("is a completed scan whose completeness is not_cataloged", () => {
    expect(isScanNotCataloged("completed", "not_cataloged")).toBe(true);
    expect(isScanNotCataloged("completed", "complete")).toBe(false);
    expect(isScanNotCataloged("completed", undefined)).toBe(false);
    expect(isScanNotCataloged("failed", "not_cataloged")).toBe(false);
  });

  it("is never clean", () => {
    expect(isScanClean("completed", 0, "not_cataloged")).toBe(false);
    expect(isScanClean("completed", 0, "complete")).toBe(true);
    expect(isScanClean("completed", 0)).toBe(true);
  });
});

describe("isScanRowVisible", () => {
  it("hides not_applicable rows on the default view", () => {
    expect(isScanRowVisible("not_applicable", "__all__")).toBe(false);
  });

  it("shows them when that status is selected explicitly", () => {
    expect(isScanRowVisible("not_applicable", "not_applicable")).toBe(true);
  });

  it("hides them under any other status, which the backend filtered anyway", () => {
    expect(isScanRowVisible("not_applicable", "completed")).toBe(false);
  });

  it("never hides a real scan row", () => {
    for (const filter of ["__all__", "completed", "failed", "not_applicable"]) {
      for (const status of ["completed", "running", "pending", "failed", "error"]) {
        expect(isScanRowVisible(status, filter)).toBe(true);
      }
    }
  });
});
