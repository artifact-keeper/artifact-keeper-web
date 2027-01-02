import { useMemo } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  repositoriesApi,
  type ListRepositoriesParams,
} from "@/lib/api/repositories";
import { QUERY_KEYS } from "@/lib/query-keys";
import type { PaginatedResponse, Repository } from "@/types";

/** The backend caps `per_page` at 100. */
const MAX_PAGE_SIZE = 100;

/**
 * Canonical key factory for repository-list queries (#669).
 *
 * Every repository-list variant lives under the single `["repositories"]`
 * prefix, param-scoped by the list params: pages that request the same
 * params share one cache entry, and prefix invalidation on
 * `QUERY_KEYS.REPOSITORIES` catches every variant — no more enumerating
 * per-page key strings in the invalidation registry.
 *
 * TanStack Query hashes object key segments deterministically (object keys
 * are sorted), so `useRepositories({ per_page: 1000 })` at different call
 * sites resolves to the same cache entry.
 */
export function repositoryListKey(params: ListRepositoriesParams = {}) {
  return [...QUERY_KEYS.REPOSITORIES, params] as const;
}

export interface UseRepositoriesOptions {
  /** Passed through to `useQuery`; defaults to `true` when omitted. */
  enabled?: boolean;
}

/**
 * Shared query for the repository list (`repositoriesApi.list`).
 *
 * Replaces the ad-hoc `["repositories-all"]` / `["admin-repositories"]` /
 * `["repositories-for-scan"]` / `["repositories-list"]` query declarations
 * that duplicated the same fetch under different cache keys (#669).
 */
export function useRepositories(
  params: ListRepositoriesParams = {},
  options?: UseRepositoriesOptions,
): UseQueryResult<PaginatedResponse<Repository>, Error> {
  return useQuery({
    queryKey: repositoryListKey(params),
    queryFn: () => repositoriesApi.list(params),
    enabled: options?.enabled,
  });
}

/**
 * Every repository that matches the filters, across all pages. For pickers,
 * which must not silently stop at one page.
 */
export function useAllRepositories(
  params: Omit<ListRepositoriesParams, "page" | "per_page"> = {},
  options?: UseRepositoriesOptions,
): UseQueryResult<Repository[], Error> {
  return useQuery({
    queryKey: [...QUERY_KEYS.REPOSITORIES, "all", params],
    queryFn: async () => {
      const all: Repository[] = [];
      for (let page = 1; ; page++) {
        const res = await repositoriesApi.list({ ...params, page, per_page: MAX_PAGE_SIZE });
        all.push(...res.items);
        if (page >= (res.pagination?.total_pages ?? 1) || res.items.length === 0) return all;
      }
    },
    enabled: options?.enabled,
  });
}

export type RepositoryScope = Pick<ListRepositoriesParams, "format" | "repo_type">;

const EVERY_REPOSITORY: readonly RepositoryScope[] = [{}];

/**
 * Repositories whose key or name contains `q`, searched on the server and read
 * page by page. The listing takes one format and one type, so a choice of
 * several ("local or staging") is one scope each, read side by side.
 */
export function useRepositorySearch(
  q: string,
  scopes: readonly RepositoryScope[] = EVERY_REPOSITORY,
  options?: UseRepositoriesOptions,
) {
  const query = useInfiniteQuery({
    queryKey: [...QUERY_KEYS.REPOSITORIES, "search", scopes, q],
    queryFn: async ({ pageParam: page }) => {
      const results = await Promise.all(
        scopes.map((scope) =>
          repositoriesApi.list({ ...scope, q: q || undefined, page, per_page: MAX_PAGE_SIZE }),
        ),
      );
      return {
        items: results.flatMap((r) => r.items),
        next: results.some((r) => page < (r.pagination?.total_pages ?? 1)) ? page + 1 : undefined,
      };
    },
    initialPageParam: 1,
    getNextPageParam: (last) => last.next,
    // Keep the list on screen while the next search loads, but never offer
    // repositories of another scope.
    placeholderData: (previous, previousQuery) =>
      JSON.stringify(previousQuery?.queryKey[2]) === JSON.stringify(scopes) ? previous : undefined,
    enabled: options?.enabled,
  });
  const repositories = useMemo(() => {
    const byId = new Map<string, Repository>();
    for (const r of query.data?.pages.flatMap((p) => p.items) ?? []) byId.set(r.id, r);
    return [...byId.values()];
  }, [query.data]);
  return { ...query, repositories };
}

/** A lookup gives up after this many pages; the caller then shows the id. */
const MAX_LOOKUP_PAGES = 20;

/**
 * The repositories with these ids (or keys), for rows that carry nothing else.
 * The backend has no lookup by id, so this reads the listing page by page and
 * stops as soon as all of them are found. The pages are shared between lookups
 * for a minute, and limited: the id of a deleted repository is on none of them.
 */
export function useRepositoryLookup(
  values: readonly (string | null | undefined)[],
  by: "id" | "key" = "id",
): ReadonlyMap<string, Repository> {
  const wanted = [...new Set(values.filter((v): v is string => !!v))].sort();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: [...QUERY_KEYS.REPOSITORIES, "lookup", by, wanted],
    queryFn: async () => {
      const found = new Map<string, Repository>();
      for (let page = 1; ; page++) {
        const res = await queryClient.fetchQuery({
          queryKey: [...QUERY_KEYS.REPOSITORIES, "lookup-page", page],
          queryFn: () => repositoriesApi.list({ page, per_page: MAX_PAGE_SIZE }),
          staleTime: 60_000,
        });
        for (const r of res.items) if (wanted.includes(r[by])) found.set(r[by], r);
        const last =
          page >= Math.min(res.pagination?.total_pages ?? 1, MAX_LOOKUP_PAGES) ||
          res.items.length === 0;
        if (last || found.size === wanted.length) return found;
      }
    },
    enabled: wanted.length > 0,
    placeholderData: keepPreviousData,
  });
  return data ?? NO_REPOSITORIES;
}

const NO_REPOSITORIES: ReadonlyMap<string, Repository> = new Map();
