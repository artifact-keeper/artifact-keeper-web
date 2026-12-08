/**
 * What "Block on policy violation" and "Severity threshold" do (#1255).
 *
 * Both settings feed the backend's proxy scan gate only
 * (`ProxySeverityGate::from_config` and `proxy_severity_gate_for_row` in
 * artifact-keeper, the same in 1.12.x and main):
 *
 * - proxy scan action `record_only`: nothing is blocked, and both settings
 *   are ignored;
 * - switch off (the default): a scanned proxied download with any Low or
 *   higher finding is blocked, and the threshold is ignored;
 * - switch on: only a finding at or above the threshold blocks. A finding
 *   with no recorded severity still blocks.
 *
 * Hosted artifacts (uploads and their downloads) are blocked by scan
 * policies, which these settings do not touch. A Virtual repository applies
 * the stricter of its own settings and the member's.
 *
 * Shared by the Settings tab and the Security tab so the two cannot drift.
 */

/** Whether the backend uses the stored severity threshold, and if not, why. */
export type SeverityThresholdState = "applied" | "switch_off" | "record_only";

export function severityThresholdState(
  blockOnPolicyViolation: boolean,
  proxyScanAction: string | undefined,
): SeverityThresholdState {
  if (proxyScanAction === "record_only") return "record_only";
  return blockOnPolicyViolation ? "applied" : "switch_off";
}

/** Shown under the switch whatever its state. */
export const SCAN_GATE_SCOPE =
  "Applies to proxied downloads only. Uploaded artifacts are blocked by scan policies, not by this setting.";

/** Help text for "Block on policy violation" in its current state. */
export function describeBlockOnPolicyViolation(
  blockOnPolicyViolation: boolean,
  proxyScanAction: string | undefined,
): string {
  if (proxyScanAction === "record_only") {
    return "Not used: the proxy scan action is Record only, so no proxied download is blocked.";
  }
  return blockOnPolicyViolation
    ? "On: a proxied download is blocked only if a finding is at or above the severity threshold."
    : "Off: a proxied download with any Low, Medium, High or Critical finding is blocked; the severity threshold is not used. Turn this on to block only at or above the threshold. To scan without blocking, set the proxy scan action to Record only.";
}

/** Help text for "Severity threshold" in a given state. */
export function describeSeverityThreshold(
  state: SeverityThresholdState,
  switchLabel = "Block on policy violation",
): string {
  switch (state) {
    case "applied":
      return "Findings at or above this severity block the download; lower ones are let through. A finding with no recorded severity always blocks.";
    case "switch_off":
      return `Not used while “${switchLabel}” is off: any finding blocks. Turn it on to use the threshold.`;
    case "record_only":
      return "Not used: the proxy scan action is Record only, which never blocks.";
  }
}

/** Shown on a Virtual repository. */
export const SCAN_GATE_VIRTUAL_NOTE =
  "On a virtual repository, the stricter of its own settings and the member repository's applies.";
