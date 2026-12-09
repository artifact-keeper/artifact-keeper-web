import { apiFetch, ApiError } from '@/lib/api/fetch';

/** Where an engine's database facts came from (artifact-keeper#5177). */
export type VulnDbSource = 'scanner' | 'adapter' | 'scan_history';

/** `ok` (within the limit, or no limit set), `stale` or `unknown`. */
export type VulnDbState = 'ok' | 'stale' | 'unknown';

/** One scanner engine's installed vulnerability database. */
export interface VulnDbEngineStatus {
  /** `trivy` or `grype`. */
  engine: string;
  /** The scan types this engine grades. */
  scan_types: string[];
  version: string | null;
  /** When the database was built upstream. */
  published_at: string | null;
  age_seconds: number | null;
  /** When the engine's own updater considers the database due (trivy). */
  next_update: string | null;
  /** The adapter runs with `SCANNER_OFFLINE`. */
  offline: boolean | null;
  source: VulnDbSource | null;
  state: VulnDbState;
}

/** `GET /api/v1/admin/security/vuln-db`. */
export interface VulnDbStatusReport {
  checked_at: string;
  /** `SCAN_VULN_DB_MAX_AGE_HOURS` in seconds; `null` while no limit is set. */
  max_age_seconds: number | null;
  any_stale: boolean;
  /** Always `false`: a stale database is reported, verdicts are unchanged. */
  affects_verdicts: boolean;
  engines: VulnDbEngineStatus[];
}

const PATH = '/api/v1/admin/security/vuln-db';

/**
 * Under the ["security", ...] prefix, so the dashboard's refresh button and
 * the scan events refetch it. The backend reuses one report for 60 seconds.
 */
export const VULN_DB_QUERY_KEY = ['security', 'vuln-db'] as const;

export const vulnDbApi = {
  /**
   * Null when the report is not available to this caller: 404 on a backend
   * before 1.13.0, 403 for a non-admin. Callers then hide the panel.
   */
  getStatus: async (): Promise<VulnDbStatusReport | null> => {
    try {
      return await apiFetch<VulnDbStatusReport>(PATH);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
        return null;
      }
      throw e;
    }
  },
};
