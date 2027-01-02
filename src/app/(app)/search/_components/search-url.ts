/**
 * The search page keeps the search it shows in its URL, and only there, so a
 * reload, the browser's Back and a shared link all lead to the same results.
 */

const SEARCH_TABS = ["package", "gavc", "checksum"] as const;
export type SearchTab = (typeof SEARCH_TABS)[number];

// Sort fields accepted by the /search/advanced endpoint. `relevance` maps to
// no explicit sort_by, so the backend uses its own order.
const SORT_FIELDS = ["relevance", "name", "created_at", "size_bytes", "download_count"] as const;
export type SortField = (typeof SORT_FIELDS)[number];
export type SortOrder = "asc" | "desc";

const CHECKSUM_TYPES = ["sha256", "sha1", "md5"] as const;

export interface PackageSearchValues {
  name: string;
  version: string;
  repository: string;
  format: string;
}

export interface GavcSearchValues {
  groupId: string;
  artifactId: string;
  version: string;
  classifier: string;
  extension: string;
}

export interface ChecksumSearchValues {
  value: string;
  type: (typeof CHECKSUM_TYPES)[number];
}

export interface SearchForm {
  package: PackageSearchValues;
  gavc: GavcSearchValues;
  checksum: ChecksumSearchValues;
}

export interface SearchState {
  /** False for the bare page: the form without a search. */
  searched: boolean;
  tab: SearchTab;
  /** What was searched for. Only the fields of `tab` are part of the URL. */
  form: SearchForm;
  page: number;
  sortField: SortField;
  sortOrder: SortOrder;
  /** Refine chips, applied on top of the form. */
  facetFormat: string | null;
  facetRepository: string | null;
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return allowed.find((a) => a === value);
}

export function parseSearchUrl(params: Pick<URLSearchParams, "get">): SearchState {
  const tab = oneOf(params.get("tab"), SEARCH_TABS);
  const text = (name: string, of: SearchTab) =>
    (of === (tab ?? "package") && params.get(name)) || "";
  const page = Number(params.get("page"));
  return {
    searched: tab !== undefined || Boolean(params.get("q")),
    tab: tab ?? "package",
    form: {
      package: {
        name: text("q", "package"),
        version: text("version", "package"),
        repository: text("repository", "package"),
        format: text("format", "package"),
      },
      gavc: {
        groupId: text("group", "gavc"),
        artifactId: text("artifact", "gavc"),
        version: text("version", "gavc"),
        classifier: text("classifier", "gavc"),
        extension: text("extension", "gavc"),
      },
      checksum: {
        value: text("checksum", "checksum"),
        type: oneOf(params.get("algorithm"), CHECKSUM_TYPES) ?? "sha256",
      },
    },
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    sortField: oneOf(params.get("sort"), SORT_FIELDS) ?? "relevance",
    sortOrder: params.get("order") === "asc" ? "asc" : "desc",
    facetFormat: params.get("facet_format") || null,
    facetRepository: params.get("facet_repository") || null,
  };
}

/** The URL of a search. Empty fields and defaults are left out. */
export function searchUrl({ tab, form, ...state }: Omit<SearchState, "searched">): string {
  const fields: Record<SearchTab, Record<string, string>> = {
    package: {
      q: form.package.name,
      version: form.package.version,
      repository: form.package.repository,
      format: form.package.format,
    },
    gavc: {
      group: form.gavc.groupId,
      artifact: form.gavc.artifactId,
      version: form.gavc.version,
      classifier: form.gavc.classifier,
      extension: form.gavc.extension,
    },
    checksum: {
      checksum: form.checksum.value,
      algorithm: form.checksum.type === "sha256" ? "" : form.checksum.type,
    },
  };
  const params = new URLSearchParams({ tab });
  for (const [name, value] of Object.entries({
    ...fields[tab],
    facet_format: state.facetFormat,
    facet_repository: state.facetRepository,
    sort: state.sortField === "relevance" ? "" : state.sortField,
    order: state.sortOrder === "desc" ? "" : state.sortOrder,
    page: state.page === 1 ? "" : String(state.page),
  })) {
    if (value) params.set(name, value);
  }
  return `/search?${params.toString()}`;
}
