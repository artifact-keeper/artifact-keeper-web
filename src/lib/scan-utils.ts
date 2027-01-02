/**
 * Shared scan status utilities used by both the scan list and scan detail pages.
 */
import { toast } from "sonner";
import type { TriggerScanRequest, TriggerScanResponse } from "@/types/security";

/**
 * Report a scan request. With nothing queued, for example because a scan of
 * the artifact is already running, the server's message says why. For a whole
 * repository it only repeats the zero, so the reason is given here (#1461).
 */
export function toastScanTriggered(
  res: TriggerScanResponse,
  request?: TriggerScanRequest,
): void {
  if (res.artifacts_queued === 0) {
    toast.info(
      request?.repository_id
        ? "Nothing was queued: this repository has no stored artifacts to scan. Cached files of a remote repository are not part of a repository scan."
        : res.message,
    );
    return;
  }
  toast.success(`Scan queued for ${res.artifacts_queued} artifact(s).`);
}

/**
 * Whether a scan status means findings data should not be trusted.
 *
 * Returns true for failed, error, pending, and running scans. Also returns
 * true for any unknown status value to avoid falsely reporting "Clean" when
 * the status is something the frontend does not recognize.
 */
export function isScanIncomplete(status: string): boolean {
  return status !== "completed";
}

/**
 * Whether the scan ended in an error or failure state (as opposed to still
 * being in progress).
 */
export function isScanFailed(status: string): boolean {
  return status === "failed" || status === "error";
}

/** Whether the scan has not ended yet, so its row will still change. */
export function isScanInProgress(status: string): boolean {
  return status === "pending" || status === "running";
}

/**
 * Whether the scan completed successfully with zero findings, which is the
 * only condition under which we can confidently show "Clean".
 */
export function isScanClean(
  status: string,
  findingsCount: number,
  completeness?: string | null,
): boolean {
  return (
    status === "completed" &&
    findingsCount === 0 &&
    !isScanNotCataloged(status, completeness)
  );
}

/**
 * Whether a completed scan cataloged nothing although the format expects a
 * catalog (backend artifact-keeper#4154, `scan_completeness:
 * "not_cataloged"`). Its zero findings mean "nothing was assessed", never
 * "clean". Older backends send no completeness and read as false.
 */
export function isScanNotCataloged(
  status: string,
  completeness?: string | null,
): boolean {
  return status === "completed" && completeness === "not_cataloged";
}

/** Short user-facing explanation for a not-cataloged scan. */
export const NOT_CATALOGED_EXPLANATION =
  "The scanner could not catalog this package's contents, so nothing was assessed. Zero findings here is not a clean result.";

/** The status a scanner records when it does not apply to an artifact's format. */
export const SCAN_STATUS_NOT_APPLICABLE = "not_applicable";

/**
 * Whether a scan row belongs on the list under the active status filter.
 *
 * `not_applicable` rows are noise on the default view (one per scanner that
 * does not handle the format), so they are opt-in: hidden unless the user picks
 * that status explicitly.
 */
export function isScanRowVisible(status: string, statusFilter: string): boolean {
  return (
    statusFilter === SCAN_STATUS_NOT_APPLICABLE ||
    status !== SCAN_STATUS_NOT_APPLICABLE
  );
}
