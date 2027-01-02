import '@/lib/sdk-client';
import { quickSearch, advancedSearch, checksumSearch } from '@artifact-keeper/sdk';
import type {
  SearchResultItem,
  AdvancedSearchResponse,
  ChecksumArtifact,
  FacetValue as SdkFacetValue,
  FacetsResponse as SdkFacetsResponse,
} from '@artifact-keeper/sdk';
import type { Artifact, PaginatedResponse } from '@/types';
import { assertData, narrowEnum } from '@/lib/api/fetch';
import type { QuarantineFields } from '@/lib/quarantine';
import { unwrap } from '@/lib/sdk-utils';

export interface SearchResult {
  id: string;
  type: 'artifact' | 'package' | 'repository';
  name: string;
  path?: string;
  repository_key: string;
  format?: string;
  version?: string;
  size_bytes?: number;
  quarantine_status?: string | null;
  quarantine_until?: string | null;
  created_at: string;
  highlights?: string[];
}

export interface QuickSearchParams {
  query: string;
  limit?: number;
  types?: ('artifact' | 'package' | 'repository')[];
}

export interface AdvancedSearchParams {
  page?: number;
  per_page?: number;
  query?: string;
  repository_key?: string;
  format?: string;
  name?: string;
  path?: string;
  version?: string;
  min_size?: number;
  max_size?: number;
  created_after?: string;
  created_before?: string;
  sort_by?: string;
  sort_order?: 'asc' | 'desc';
}

export interface ChecksumSearchParams {
  checksum: string;
  algorithm?: 'sha256' | 'sha1' | 'md5';
}

/**
 * A single facet bucket. `count` covers every artifact the caller can see, not
 * the current results, so it must not be shown as a number of results.
 */
export interface SearchFacet {
  value: string;
  count: number;
}

/**
 * Aggregations returned alongside advanced search results, independent of the
 * query and its filters (backend 1.13). Each array holds at most 20 values,
 * sorted by the backend in descending count order.
 */
export interface SearchFacets {
  formats: SearchFacet[];
  repositories: SearchFacet[];
  content_types: SearchFacet[];
}

/**
 * Advanced search response: a paginated result set plus the facet
 * aggregations. This is `PaginatedResponse<SearchResult>` widened with
 * `facets` so callers that only need items keep working unchanged.
 */
export interface AdvancedSearchResult extends PaginatedResponse<SearchResult> {
  facets: SearchFacets;
}

const SEARCH_RESULT_TYPES = new Set<SearchResult['type']>(['artifact', 'package', 'repository']);

// SDK's SearchResultItem.type is `string`; narrow to the local union, falling
// back to 'artifact' for unrecognized values rather than throwing — search
// UIs should still render unknown items.
function adaptSearchResult(sdk: SearchResultItem): SearchResult {
  // The SDK type does not model the quarantine fields yet. Every 1.13 backend
  // sends the status, and the end of a timed hold; the reason is never listed.
  const quarantine = sdk as SearchResultItem & QuarantineFields;
  return {
    id: sdk.id,
    type: narrowEnum(sdk.type, SEARCH_RESULT_TYPES, 'artifact'),
    name: sdk.name,
    path: sdk.path ?? undefined,
    repository_key: sdk.repository_key,
    format: sdk.format ?? undefined,
    version: sdk.version ?? undefined,
    size_bytes: sdk.size_bytes ?? undefined,
    quarantine_status: quarantine.quarantine_status,
    quarantine_until: quarantine.quarantine_until,
    created_at: sdk.created_at,
    highlights: sdk.highlights ?? undefined,
  };
}

function adaptChecksumArtifact(sdk: ChecksumArtifact): Artifact {
  return {
    id: sdk.id,
    repository_key: sdk.repository_key,
    path: sdk.path,
    name: sdk.name,
    version: sdk.version ?? undefined,
    size_bytes: sdk.size_bytes,
    checksum_sha256: sdk.checksum_sha256,
    content_type: sdk.content_type,
    download_count: sdk.download_count,
    created_at: sdk.created_at,
  };
}

function adaptFacet(f: SdkFacetValue): SearchFacet {
  return { value: f.value, count: f.count };
}

function adaptFacets(f: SdkFacetsResponse | undefined): SearchFacets {
  return {
    formats: (f?.formats ?? []).map(adaptFacet),
    repositories: (f?.repositories ?? []).map(adaptFacet),
    content_types: (f?.content_types ?? []).map(adaptFacet),
  };
}

function adaptAdvancedSearch(sdk: AdvancedSearchResponse): AdvancedSearchResult {
  return {
    items: sdk.items.map(adaptSearchResult),
    pagination: sdk.pagination,
    facets: adaptFacets(sdk.facets),
  };
}

export const searchApi = {
  quickSearch: async (params: QuickSearchParams): Promise<SearchResult[]> => {
    const data = await unwrap(quickSearch({
      query: {
        q: params.query,
        limit: params.limit,
        types: params.types?.join(','),
      },
    }));
    return assertData(data, 'searchApi.quickSearch').results.map(adaptSearchResult);
  },

  advancedSearch: async (
    params: AdvancedSearchParams
  ): Promise<AdvancedSearchResult> => {
    const data = await unwrap(advancedSearch({ query: params }));
    return adaptAdvancedSearch(assertData(data, 'searchApi.advancedSearch'));
  },

  checksumSearch: async (params: ChecksumSearchParams): Promise<Artifact[]> => {
    const data = await unwrap(checksumSearch({
      query: {
        checksum: params.checksum,
        algorithm: params.algorithm || 'sha256',
      },
    }));
    return assertData(data, 'searchApi.checksumSearch').artifacts.map(adaptChecksumArtifact);
  },
};

