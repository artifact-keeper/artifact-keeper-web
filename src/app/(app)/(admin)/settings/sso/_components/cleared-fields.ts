import { useQuery } from "@tanstack/react-query";

import { adminApi } from "@/lib/api/admin";
import { backendAtLeast, SSO_CLEAR_FIELDS_MIN } from "@/lib/backend-version";

/** What to send for an optional field: omitted keeps the stored value, "" clears it. */
export function optionalField(value: string, stored: string | null | undefined) {
  return value.trim() ? value : stored ? "" : undefined;
}

/**
 * Names the emptied fields that this server cannot clear (#1361). Before
 * 1.13.12 it stores the empty text as a value: an empty admin group takes the
 * administrator flag from everyone at the next login, and an empty bind DN
 * next to a stored password makes every login fail. So these are not sent
 * unless the server is known to clear them.
 */
export function useUnclearableFields() {
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
  });
  const supported = backendAtLeast(health?.version, SSO_CLEAR_FIELDS_MIN);
  return (fields: Record<string, string | undefined>) =>
    supported ? [] : Object.keys(fields).filter((label) => fields[label] === "");
}

export function unclearableMessage(labels: string[]) {
  return `This server cannot clear: ${labels.join(", ")}. It needs Artifact Keeper ${SSO_CLEAR_FIELDS_MIN} or later. Nothing was saved.`;
}
