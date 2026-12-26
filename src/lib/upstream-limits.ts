/**
 * Byte sizes of a Remote's upstream limits (artifact-keeper#6400) as a value
 * and a binary unit, for the settings form.
 */

export type LimitUnit = "MiB" | "GiB" | "TiB";

export const LIMIT_UNITS: readonly LimitUnit[] = ["MiB", "GiB", "TiB"];

const UNIT_BYTES: Record<LimitUnit, number> = {
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
  TiB: 1024 ** 4,
};

/** A limit as the form holds it. An empty value is no limit. */
export interface LimitInput {
  value: string;
  unit: LimitUnit;
}

/**
 * A stored limit in the largest unit that keeps it whole, or in MiB with up
 * to three decimals when no unit does (a value set through the API).
 */
export function bytesToLimitInput(bytes: number | null): LimitInput {
  if (bytes == null || bytes <= 0) return { value: "", unit: "GiB" };
  for (const unit of [...LIMIT_UNITS].reverse()) {
    if (bytes % UNIT_BYTES[unit] === 0) return { value: String(bytes / UNIT_BYTES[unit]), unit };
  }
  return { value: String(Number((bytes / UNIT_BYTES.MiB).toFixed(3))), unit: "MiB" };
}

/**
 * The bytes a form value means: `null` for no limit (empty or 0), a whole
 * number of bytes, or an error message.
 */
export function limitInputToBytes(input: LimitInput): { bytes: number | null } | { error: string } {
  const text = input.value.trim();
  if (text === "") return { bytes: null };
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) return { error: "Enter a positive number, or leave it empty for no limit" };
  const bytes = Math.round(n * UNIT_BYTES[input.unit]);
  if (bytes === 0) return { bytes: null };
  if (bytes > Number.MAX_SAFE_INTEGER) return { error: "Too large, enter at most 8191 TiB" };
  return { bytes };
}
