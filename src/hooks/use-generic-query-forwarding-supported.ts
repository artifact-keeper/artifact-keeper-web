"use client";

import { useQuery } from "@tanstack/react-query";
import { adminApi } from "@/lib/api/admin";
import { backendAtLeast, GENERIC_QUERY_FORWARDING_MIN } from "@/lib/backend-version";

/**
 * Whether the connected backend stores the query parameters a Generic Remote
 * forwards (`GENERIC_QUERY_FORWARDING_MIN`). Reads the shared, cached
 * `/health` query and fails closed on an unknown or pre-release version.
 */
export function useGenericQueryForwardingSupported(): boolean {
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
  });
  return backendAtLeast(health?.version, GENERIC_QUERY_FORWARDING_MIN);
}
