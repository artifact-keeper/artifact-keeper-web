import { apiFetch } from '@/lib/api/fetch';

/**
 * A Remote's upstream transfer limits (artifact-keeper#6400). `null` is no
 * limit.
 */
export interface UpstreamLimits {
  repository_key: string;
  /** Largest object read from the upstream, in bytes. */
  max_object_bytes: number | null;
  /** Bytes the Remote may read from its upstream per UTC day. */
  bytes_per_day: number | null;
  /** Bytes counted against the budget today (UTC), only while a budget is set. */
  bytes_today: number;
  /** When today's count starts over, the next UTC midnight. */
  resets_at: string;
}

/** What a `PUT` sends. Both fields always: the `PUT` replaces both, `null` clears one. */
export interface UpstreamLimitsPayload {
  max_object_bytes: number | null;
  bytes_per_day: number | null;
}

function limit(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/** Narrow a response, or `null` when it is not one. */
export function parseUpstreamLimits(raw: unknown): UpstreamLimits | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.bytes_today !== 'number' || typeof r.resets_at !== 'string') return null;
  return {
    repository_key: typeof r.repository_key === 'string' ? r.repository_key : '',
    max_object_bytes: limit(r.max_object_bytes),
    bytes_per_day: limit(r.bytes_per_day),
    bytes_today: r.bytes_today,
    resets_at: r.resets_at,
  };
}

function path(repoKey: string): string {
  return `/api/v1/repositories/${encodeURIComponent(repoKey)}/upstream-limits`;
}

/** Not in the SDK yet */
export const upstreamLimitsApi = {
  /**
   * Readable by anyone who may read the repository configuration. Resolves
   * `null` when the backend has no route (404, 405, 501, or a page that is not
   * JSON) or answers something else, so callers hide the limits rather than
   * show them wrong.
   */
  get: async (repoKey: string): Promise<UpstreamLimits | null> => {
    let raw: unknown;
    try {
      raw = await apiFetch<unknown>(path(repoKey));
    } catch (err) {
      const status = (err as { status?: unknown } | null)?.status;
      if (status === 404 || status === 405 || status === 501) return null;
      if (err instanceof SyntaxError) return null;
      throw err;
    }
    return parseUpstreamLimits(raw);
  },

  /**
   * Replace both limits. Needs `write:repositories` and repository
   * administration, any other repository than a Remote answers 400.
   */
  set: async (repoKey: string, payload: UpstreamLimitsPayload): Promise<UpstreamLimits> => {
    const raw = await apiFetch<unknown>(path(repoKey), {
      method: 'PUT',
      body: JSON.stringify({
        max_object_bytes: payload.max_object_bytes,
        bytes_per_day: payload.bytes_per_day,
      }),
    });
    const limits = parseUpstreamLimits(raw);
    if (!limits) throw new Error('The backend did not confirm the upstream limits.');
    return limits;
  },
};
