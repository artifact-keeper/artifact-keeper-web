import type { ComponentProps } from "react";
import type { RepositoryPicker as RealPicker } from "../repository-picker";
import { served } from "@/hooks/__mocks__/served-repositories";

/**
 * A native select in place of the picker, for tests of pages that use it:
 * `vi.mock("@/components/common/repository-picker")`. It offers what
 * `serveRepositories` was given and applies the scopes as the server would. With
 * several choices, choosing one toggles it.
 */
export function RepositoryPicker({
  id,
  "aria-label": ariaLabel,
  value,
  valueKind = "id",
  valueLabel,
  onSelect,
  noneLabel,
  scopes = [{}],
  filter = () => true,
  getLabel = (r) => r.key,
  emptyMessage,
  disabled,
}: ComponentProps<typeof RealPicker>) {
  const offered = served.repositories.filter(
    (r) =>
      filter(r) &&
      scopes.some(
        (s) => (!s.format || s.format === r.format) && (!s.repo_type || s.repo_type === r.repo_type),
      ),
  );
  const single = typeof value === "string" ? value : "";
  return (
    <>
      <select
        id={id}
        aria-label={ariaLabel}
        value={single}
        disabled={disabled}
        onChange={(e) => onSelect(offered.find((r) => r[valueKind] === e.target.value) ?? null)}
      >
        <option value="">{noneLabel ?? ""}</option>
        {single && !offered.some((r) => r[valueKind] === single) && (
          <option value={single}>{valueLabel ?? single}</option>
        )}
        {offered.map((r) => (
          <option key={r.id} value={r[valueKind]}>
            {getLabel(r)}
          </option>
        ))}
      </select>
      {offered.length === 0 && emptyMessage}
    </>
  );
}
