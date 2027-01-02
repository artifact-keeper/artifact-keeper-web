import '@/lib/sdk-client';
import { holdsSummary, listQuarantine } from '@artifact-keeper/sdk';
import type { HoldsSummaryResponse, QuarantineHoldResponse } from '@artifact-keeper/sdk';
import { unwrap } from '@/lib/sdk-utils';

/**
 * Counts the released holds API actually returns. `policyBlocked` is absent
 * on backend 1.11.x (`HoldsSummaryResponse` has no such field); keep it
 * optional so a later endpoint can fill it without a type break.
 */
export interface HoldsSummary {
  ageGatePending: number;
  quarantineActive: number;
  quarantineRejected: number;
  policyBlocked?: number;
}

export type HoldKind = 'active' | 'expired' | 'rejected';

export const HOLD_KINDS: readonly HoldKind[] = ['active', 'expired', 'rejected'];

/** Currently-blocking kinds — matches the backend default when `kind` is omitted. */
export const DEFAULT_HOLD_KINDS: readonly HoldKind[] = ['active', 'rejected'];

export const HOLD_SUMMARY_QUERY_KEY = ['holds-summary'] as const;
export const QUARANTINE_HOLDS_QUERY_KEY = ['quarantine-holds'] as const;

export interface QuarantineHold {
  /** `hosted` or `proxy-cache`. */
  source: string;
  /** Hosted rows only. Proxy-cache holds have no `artifacts` id. */
  artifactId: string | null;
  name: string;
  version: string | null;
  path: string;
  repositoryKey: string;
  repositoryFormat: string;
  quarantineStatus: string;
  kind: HoldKind;
  quarantineUntil: string | null;
  remainingSeconds: number | null;
  quarantineReason: string | null;
  createdAt: string;
  isBlocked: boolean;
  /** `upload`, `admin`, or `scan_policy` when the backend reports it. */
  holdSource?: string;
}

export interface QuarantineHoldPage {
  items: QuarantineHold[];
  total: number;
}

/** Backend 1.11.x omitted `policy_blocked`; keep it optional. */
type HoldsSummaryDto = HoldsSummaryResponse & { policy_blocked?: number };

function adaptKind(raw: string): HoldKind {
  if (raw === 'expired' || raw === 'rejected') return raw;
  return 'active';
}

/** Stable React key. Proxy-cache rows share a null `artifact_id`. */
export function quarantineHoldKey(hold: Pick<QuarantineHold, 'source' | 'repositoryKey' | 'path' | 'artifactId'>): string {
  return `${hold.source}:${hold.repositoryKey}:${hold.path || hold.artifactId || ''}`;
}

function adaptHold(dto: QuarantineHoldResponse): QuarantineHold {
  return {
    source: dto.source ?? 'hosted',
    artifactId: dto.artifact_id ?? null,
    name: dto.name,
    version: dto.version ?? null,
    path: dto.path ?? '',
    repositoryKey: dto.repository_key,
    repositoryFormat: dto.repository_format,
    quarantineStatus: dto.quarantine_status,
    kind: adaptKind(dto.kind),
    quarantineUntil: dto.quarantine_until ?? null,
    remainingSeconds: dto.remaining_seconds ?? null,
    quarantineReason: dto.quarantine_reason ?? null,
    createdAt: dto.created_at,
    isBlocked: dto.is_blocked,
    ...(dto.hold_source ? { holdSource: dto.hold_source } : {}),
  };
}

/** Compact remaining-time label for a quarantine queue row. */
export function formatHoldRemaining(
  hold: Pick<QuarantineHold, 'kind' | 'remainingSeconds'>,
  elapsedSeconds = 0,
): string {
  if (hold.kind === 'rejected') return 'Permanent block';
  if (hold.kind === 'expired') return 'Expired — downloads allowed';
  if (hold.remainingSeconds == null) return 'Until released';
  const remaining = hold.remainingSeconds - elapsedSeconds;
  if (remaining <= 0) return 'Expired — downloads allowed';
  return `${formatDurationSeconds(remaining)} remaining`;
}

export function formatDurationSeconds(total: number): string {
  const abs = Math.max(0, Math.floor(total));
  const days = Math.floor(abs / 86_400);
  const hours = Math.floor((abs % 86_400) / 3_600);
  const minutes = Math.floor((abs % 3_600) / 60);
  const seconds = abs % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}

/** "active", "active or rejected", "active, expired or rejected". */
export function joinHoldKinds(kinds: readonly HoldKind[]): string {
  if (kinds.length <= 1) return kinds[0] ?? '';
  return `${kinds.slice(0, -1).join(', ')} or ${kinds[kinds.length - 1]}`;
}

export const holdsApi = {
  summary: async (): Promise<HoldsSummary> => {
    const dto = await unwrap(holdsSummary()) as HoldsSummaryDto;
    return {
      ageGatePending: dto.age_gate_pending,
      quarantineActive: dto.quarantine_active,
      quarantineRejected: dto.quarantine_rejected,
      ...(dto.policy_blocked === undefined ? {} : { policyBlocked: dto.policy_blocked }),
    };
  },

  listQuarantine: async (params: {
    kinds?: readonly HoldKind[];
    repositoryKey?: string;
    page?: number;
    perPage?: number;
  } = {}): Promise<QuarantineHoldPage> => {
    const dto = await unwrap(listQuarantine({
      query: {
        ...(params.kinds?.length ? { kind: params.kinds.join(',') } : {}),
        ...(params.repositoryKey ? { repository_key: params.repositoryKey } : {}),
        ...(params.page ? { page: params.page } : {}),
        per_page: params.perPage ?? 100,
      },
    }));
    return { items: dto.items.map(adaptHold), total: dto.pagination.total };
  },
};
