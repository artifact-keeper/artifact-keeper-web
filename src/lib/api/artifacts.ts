import '@/lib/sdk-client';
import {
  listArtifacts,
  deleteArtifact,
  createDownloadTicket,
  getArtifactStats,
  getArtifact,
} from '@artifact-keeper/sdk';
import type {
  ArtifactResponse,
  ArtifactListResponse,
  ArtifactStatsResponse,
} from '@artifact-keeper/sdk';
import {
  getActiveInstanceBaseUrl,
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  renewSession,
} from '@/lib/sdk-client';
import type {
  Artifact,
  ArtifactOrigin,
  ArtifactOriginKind,
  DockerTag,
  GroupedArtifactListResponse,
  MavenComponent,
  PaginatedResponse,
} from '@/types';
import { apiFetch, assertData, fetchWithSession, narrowEnum } from '@/lib/api/fetch';
import { bodyMessage } from '@/lib/api/overload';
import { unwrap } from '@/lib/sdk-utils';
import { quotaRefusalFrom } from '@/lib/quota';
import { encodeArtifactPath } from '@/lib/artifact-download';

export interface ListArtifactsParams {
  page?: number;
  per_page?: number;
  path_prefix?: string;
  q?: string;
  /** @deprecated Use `q` instead */
  search?: string;
  /**
   * Server-side grouping mode.
   *
   * - `'maven_component'` (backend ak#701, issue #254): on a Maven/Gradle
   *   repo the response includes a `components` array of GAV-grouped
   *   entries alongside (an empty) `items` array.
   * - `'docker_tag'` (backend ak#1336, issue ak#1193): on a Docker/OCI repo
   *   the response includes a `docker_tags` array of per-tag rollups
   *   (digest, true total size, last push, scan status) alongside (an
   *   empty) `items` array.
   */
  group_by?: 'maven_component' | 'docker_tag';
  /**
   * Total-count mode (backend ak#2520/#2519/#2518).
   *
   * The keyset-paged listings default to a *lower bound* for
   * `pagination.total`: rows seen so far plus one when another page exists.
   * On a `per_page=20` listing that renders as "1-20 of 21", then
   * "21-40 of 41" on page 2 — the count grows with the page instead of
   * describing the repository.
   *
   * Pass `'exact'` on any surface that shows a total or a page count; it
   * costs one extra COUNT query per page. Leave unset when only `has_more`
   * matters (infinite scroll, prefetch, "give me up to N rows").
   */
  count?: 'exact';
}

const ORIGIN_KINDS: ReadonlySet<ArtifactOriginKind> = new Set<ArtifactOriginKind>([
  'hosted',
  'proxy',
  'virtual',
  'migration',
]);

/**
 * Adapt the artifact's `origin` document. The field is not in the generated
 * SDK yet (backend 1.11.0, artifact-keeper#4135), so it is read off the
 * runtime object. The backend shape is `{ v, kind, repository_key, upstream_url? }`;
 * listings serialize `null` and an older backend omits the field, both of
 * which come back as `null` / `undefined` so the dialog shows nothing. A
 * document missing its kind or repository is treated as absent rather than
 * half-rendered. An unrecognised kind degrades to `'unknown'` with the raw
 * value kept for display.
 */
export function adaptArtifactOrigin(raw: unknown): ArtifactOrigin | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object') return null;
  const doc = raw as Record<string, unknown>;
  const rawKind = doc.kind;
  const repositoryKey = doc.repository_key;
  if (typeof rawKind !== 'string' || !rawKind) return null;
  if (typeof repositoryKey !== 'string' || !repositoryKey) return null;
  const upstream = doc.upstream_url;
  return {
    kind: narrowEnum(rawKind, ORIGIN_KINDS, 'unknown', `Unknown artifact origin kind: ${rawKind}`),
    raw_kind: rawKind,
    repository_key: repositoryKey,
    upstream_url: typeof upstream === 'string' && upstream ? upstream : undefined,
  };
}

// Local Artifact extends ArtifactResponse with quarantine fields the SDK
// doesn't model yet. Every artifact surface (listing, by-id, by-path)
// serializes `quarantine_status` — and `quarantine_until` for timed holds —
// since artifact-keeper#2966; the reason is never on the listing and is
// disclosed only by GET /api/v1/quarantine/{id}.
function adaptArtifact(sdk: ArtifactResponse): Artifact {
  // The backend ships new optional fields (cache_cached_at, cache_expires_at)
  // via artifact-keeper#1541, but the generated SDK type doesn't carry them
  // until the SDK regenerates from the upgraded OpenAPI spec. Read them off
  // the runtime object via a narrowed cast so the fields plumb through as
  // soon as the backend rolls out, without blocking on SDK regen. Once the
  // SDK is regenerated with the new fields, this cast can collapse to a
  // direct property access.
  const sdkAny = sdk as ArtifactResponse & {
    cache_cached_at?: string | null;
    cache_expires_at?: string | null;
    analyzable?: boolean;
    quarantine_status?: string | null;
    quarantine_until?: string | null;
    origin?: unknown;
    uploaded_by_username?: string | null;
  };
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
    metadata: sdk.metadata ?? undefined,
    cache_cached_at: sdkAny.cache_cached_at ?? undefined,
    cache_expires_at: sdkAny.cache_expires_at ?? undefined,
    // Copied through verbatim, including absence. `??` is deliberately not
    // used: coercing a missing status to a state here is exactly the collapse
    // that made the quarantine banner unreachable (#650). Absent stays absent
    // and `@/lib/quarantine` reads it as "the server did not look" (older
    // backend), never as "clear".
    quarantine_status: sdkAny.quarantine_status,
    quarantine_until: sdkAny.quarantine_until,
    // Default to `true` when the backend omits the field (older responses /
    // not-yet-regenerated SDK): only an explicit `false` disables SBOM/scan
    // for an artifact (artifact-keeper#2292). Matches the backend's safe
    // default so hosted artifacts always stay analyzable.
    analyzable: sdkAny.analyzable ?? true,
    origin: adaptArtifactOrigin(sdkAny.origin),
    uploaded_by_username: sdkAny.uploaded_by_username ?? undefined,
  };
}

function adaptArtifactList(sdk: ArtifactListResponse): PaginatedResponse<Artifact> {
  return {
    items: sdk.items.map(adaptArtifact),
    pagination: sdk.pagination,
  };
}

/**
 * Raw shape returned by the backend when `?group_by=` is used. The SDK types
 * haven't been regenerated for ak#701 / ak#1336 yet, so we model it here.
 */
interface RawGroupedArtifactListResponse {
  items: ArtifactResponse[];
  pagination: ArtifactListResponse['pagination'];
  components?: MavenComponent[];
  docker_tags?: DockerTag[];
}

/**
 * Build the path-and-query portion of the artifacts listing URL.  Used by
 * `listGrouped` which routes through the shared `apiFetch` helper instead
 * of the generated SDK (the SDK has no `group_by` parameter yet — see #254
 * / ak#701).  `apiFetch` prepends the active instance base URL itself.
 */
function buildArtifactsListPath(repoKey: string, params: ListArtifactsParams): string {
  const search = new URLSearchParams();
  if (params.page != null) search.set('page', String(params.page));
  if (params.per_page != null) search.set('per_page', String(params.per_page));
  if (params.path_prefix) search.set('path_prefix', params.path_prefix);
  const q = params.q || params.search;
  if (q) search.set('q', q);
  if (params.group_by) search.set('group_by', params.group_by);
  if (params.count) search.set('count', params.count);
  const qs = search.toString();
  const base = `/api/v1/repositories/${encodeURIComponent(repoKey)}/artifacts`;
  return qs ? `${base}?${qs}` : base;
}

export const artifactsApi = {
  list: async (repoKey: string, params: ListArtifactsParams = {}): Promise<PaginatedResponse<Artifact>> => {
    // Map 'search' to 'q' for backwards compat
    const { search, group_by, ...rest } = params;
    if (group_by) {
      // Grouped variant — SDK doesn't model `group_by` yet, so go direct.
      // The caller should use `listGrouped` for the typed result; this branch
      // exists so existing callers that flip a single param still work.
      const grouped = await artifactsApi.listGrouped(repoKey, { ...params, group_by });
      return { items: grouped.items, pagination: grouped.pagination };
    }
    const query = { ...rest, q: params.q || search || undefined };
    const data = await unwrap(listArtifacts({ path: { key: repoKey }, query }));
    return adaptArtifactList(assertData(data, 'artifactsApi.list'));
  },

  /**
   * Same endpoint as `list`, but preserves the optional `components` array
   * returned when `group_by=maven_component` is set.  Used by the Maven
   * component grouping view (#254).  Goes through `apiFetch` instead of the
   * generated SDK because the SDK doesn't yet model `group_by`; once the
   * SDK is regenerated this can collapse back into `list`.
   */
  listGrouped: async (
    repoKey: string,
    params: ListArtifactsParams = {}
  ): Promise<GroupedArtifactListResponse> => {
    const path = buildArtifactsListPath(repoKey, params);
    const raw = await apiFetch<RawGroupedArtifactListResponse>(path);
    return {
      items: (raw.items ?? []).map(adaptArtifact),
      pagination: raw.pagination,
      components: raw.components,
      docker_tags: raw.docker_tags,
    };
  },

  get: async (repoKey: string, artifactPath: string): Promise<Artifact> => {
    // The SDK uses getRepositoryArtifactMetadata for GET /api/v1/repositories/{key}/artifacts/{path}
    // but the SDK's getArtifact uses /api/v1/artifacts/{id} which is a different endpoint, so we
    // fetch directly.
    //
    // The backend route is `/:key/artifacts/*path` (an Axum wildcard), so the
    // path segment separators must stay as literal slashes — encoding the
    // whole path with encodeURIComponent (turning `/` into `%2F`) breaks the
    // wildcard match and 404s.  Encode each segment individually instead so
    // slashes survive but other reserved characters are still escaped.  This
    // also matters for Maven grouped-mode detail lookups (#444, #445), where
    // the path is reconstructed as groupId/artifactId/version/filename.
    const baseUrl = getActiveInstanceBaseUrl();
    const response = await fetch(
      `${baseUrl}/api/v1/repositories/${repoKey}/artifacts/${encodeArtifactPath(artifactPath)}`,
      { credentials: 'include' }
    );
    if (!response.ok) {
      throw new Error(`Failed to fetch artifact: ${response.status}`);
    }
    const raw = (await response.json()) as Artifact & { origin?: unknown };
    return { ...raw, origin: adaptArtifactOrigin(raw.origin) };
  },

  /**
   * One artifact by id (`GET /api/v1/artifacts/{id}`). The artifact detail
   * dialog uses it for the `origin` record (#914), which the listing rows the
   * dialog opens from never carry. By id rather than by path on purpose: the
   * by-path route falls through to serving bytes for a path with no
   * `artifacts` row on remote and virtual repositories.
   */
  getById: async (artifactId: string): Promise<Artifact> => {
    const data = await unwrap(getArtifact({ path: { id: artifactId } }));
    return adaptArtifact(assertData(data, 'artifactsApi.getById'));
  },

  /**
   * The listing row of one file, or undefined when the listing has none. The
   * listing also describes proxied files and the files of a virtual
   * repository's members, which the by-path route of `get` does not (#1364).
   */
  findRow: async (repoKey: string, artifactPath: string): Promise<Artifact | undefined> => {
    // Sorted by path, so the file itself comes before e.g. its `.sha1`.
    const { items } = await artifactsApi.list(repoKey, {
      path_prefix: artifactPath,
      per_page: 10,
    });
    return items.find((a) => a.path === artifactPath);
  },

  delete: async (repoKey: string, artifactPath: string): Promise<void> => {
    await unwrap(deleteArtifact({ path: { key: repoKey, path: artifactPath } }));
  },

  /**
   * Invalidate a single cached artifact entry on a Remote (proxy) repository
   * (artifact-keeper#1539). Routes through `apiFetch` because the generated
   * SDK has not been regenerated against the new endpoint yet; once it is,
   * this can collapse to the typed SDK call.
   *
   * Idempotent on the backend: invalidating a path that was never cached
   * still resolves successfully, matching `ProxyService::invalidate_cache`.
   * Caller is responsible for invalidating any React-Query caches that
   * depend on the artifact (the artifacts list, the repository row).
   */
  invalidateCache: async (
    repoKey: string,
    artifactPath: string,
  ): Promise<{ repository_key: string; path: string; invalidated: boolean }> => {
    const url =
      `/api/v1/repositories/${encodeURIComponent(repoKey)}/cache/invalidate` +
      `?path=${encodeURIComponent(artifactPath)}`;
    return apiFetch<{ repository_key: string; path: string; invalidated: boolean }>(
      url,
      { method: 'POST' },
    );
  },

  /** Percent-encoded, so that `#`, `?` and `%` in a file name reach the server (#1403). */
  getDownloadUrl: (repoKey: string, artifactPath: string): string => {
    return `/api/v1/repositories/${repoKey}/download/${encodeArtifactPath(artifactPath)}`;
  },

  /**
   * The server's reason when its download gate refuses `url` (403 or 409), else
   * null. A browser download shows no error of its own (#1410). Asks with HEAD,
   * which neither sends the file nor counts as a download, and reads the reason
   * with a GET only once that is refused. Anything unclear is null, so that the
   * download itself decides.
   */
  downloadRefusal: async (url: string): Promise<string | null> => {
    const send = (method: string) =>
      fetchWithSession(url, () =>
        // A redirect leads to the object store: allowed, and not ours to follow.
        fetch(url, { method, credentials: 'include', redirect: 'manual' }),
      );
    const refused = (r: Response) => r.status === 403 || r.status === 409;
    try {
      if (!refused(await send('HEAD'))) return null;
      const response = await send('GET');
      if (!refused(response)) {
        await response.body?.cancel();
        return null;
      }
      return bodyMessage(await response.text()) ?? 'The server refused this download.';
    } catch {
      return null;
    }
  },

  /**
   * Download statistics for one artifact (issue #472): download count plus
   * first/last download timestamps. The artifact detail dialog renders the
   * "Last downloaded" row from this; a fetch failure simply hides the row.
   */
  getStats: async (artifactId: string): Promise<ArtifactStatsResponse> => {
    const data = await unwrap(getArtifactStats({ path: { id: artifactId } }));
    return assertData(data, 'artifactsApi.getStats');
  },

  /**
   * Returns the absolute download URL (origin + path) for an artifact.
   *
   * `getDownloadUrl` returns a host-less path, which works for issuing a
   * download against the current origin but is broken when copied and pasted
   * elsewhere (e.g. into a terminal or another browser). This resolves the
   * path against the configured API base URL, falling back to the current
   * window origin, so the copied value is a complete, working URL.
   */
  getAbsoluteDownloadUrl: (repoKey: string, artifactPath: string): string =>
    artifactsApi.getAbsoluteUrl(artifactsApi.getDownloadUrl(repoKey, artifactPath)),

  /** `path` resolved the same way, for a format route download (#1330) */
  getAbsoluteUrl: (path: string): string => {
    const apiBase = process.env.NEXT_PUBLIC_API_URL || "";
    const origin =
      apiBase ||
      (typeof window !== "undefined" ? window.location.origin : "");
    if (!origin) return path;
    try {
      return new URL(path, origin).toString();
    } catch {
      return `${origin.replace(/\/$/, "")}${path}`;
    }
  },

  createDownloadTicket: async (repoKey: string, artifactPath: string): Promise<string> => {
    // The backend binds the ticket to this exact path and, at consume time,
    // compares it against request.uri().path() by byte equality. It must be the
    // absolute path the subsequent download request will carry, which is the
    // same value getDownloadUrl produces.
    // The server refuses to bind a path with an encoded `%` (`%25`); callers
    // then download without a ticket, on the session cookie.
    return artifactsApi.createDownloadTicketForPath(
      artifactsApi.getDownloadUrl(repoKey, artifactPath),
    );
  },

  /**
   * A download ticket bound to `resourcePath`, the absolute path of the GET
   * that will carry it: the generic download route or a format route
   * (`/npm/{key}/...`), which accept a ticket the same way (#1330).
   */
  createDownloadTicketForPath: async (resourcePath: string): Promise<string> => {
    const data = await unwrap(createDownloadTicket({
      body: { purpose: 'download', resource_path: resourcePath },
    }));
    return assertData(data, 'artifactsApi.createDownloadTicket').ticket;
  },

  upload: async (
    repoKey: string,
    file: File,
    path?: string,
    onProgress?: (percent: number) => void,
    mayRepeat = true
  ): Promise<Artifact> => {
    // Keep using XMLHttpRequest for upload progress tracking since
    // fetch doesn't support upload progress callbacks. That also puts this
    // request outside every layer that attaches the CSRF header (the SDK
    // interceptor, `apiFetch`, and the hand-patched raw fetches), so it has to
    // set the header itself below — see #821.
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const formData = new FormData();
      formData.append('file', file);
      if (path) {
        formData.append('path', path);
      }

      const url = `${getActiveInstanceBaseUrl()}/api/v1/repositories/${repoKey}/artifacts`;
      const sentAt = performance.now();
      xhr.open('POST', url);
      xhr.withCredentials = true;
      // CSRF defense-in-depth (#821): this cookie-authenticated, browser-shaped
      // POST is exactly what the backend contract (artifact-keeper#3065) gates
      // on. Browsers never add `X-Requested-With` themselves, so without this
      // line small uploads were refused with 403 while chunked uploads — which
      // set it in `uploads.ts` — went through. Must follow `open()`; setting a
      // header before it throws InvalidStateError.
      xhr.setRequestHeader(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          const percent = Math.round((event.loaded * 100) / event.total);
          onProgress(percent);
        }
      };

      xhr.onload = async () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText) as Artifact);
        } else {
          // An expired access token: refresh and send the file once more (#1381).
          if (
            xhr.status === 401 &&
            mayRepeat &&
            (await renewSession(url, xhr.responseText, sentAt))
          ) {
            artifactsApi.upload(repoKey, file, path, onProgress, false).then(resolve, reject);
            return;
          }
          // Quota and size refusals (403 STORAGE_QUOTA_EXCEEDED / QUOTA_EXCEEDED,
          // 413 PAYLOAD_TOO_LARGE, 429 TRANSFER_QUOTA_EXCEEDED) carry the
          // server's own explanation; show it rather than a generic failure.
          const refusal = quotaRefusalFrom(xhr.status, xhr.responseText);
          if (refusal) {
            reject(refusal);
            return;
          }
          let detail = '';
          try {
            const body = JSON.parse(xhr.responseText);
            detail = body?.error || body?.message || '';
          } catch {
            // Some refusals are one line of plain text, such as "Cannot publish to
            // a virtual repository". A page of a proxy in between is no reason.
            const text = xhr.responseText.trim();
            if (xhr.status < 500 && text.length <= 300 && !text.startsWith('<')) detail = text;
          }
          reject(new Error(detail || `Upload failed with status ${xhr.status}`));
        }
      };

      xhr.onerror = () => reject(new Error('Upload failed. Check your network connection and try again.'));
      xhr.send(formData);
    });
  },
};

