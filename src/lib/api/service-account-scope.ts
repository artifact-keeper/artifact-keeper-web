import { z } from 'zod';
import { apiFetch } from './fetch';

/**
 * `GET /api/v1/service-accounts/{id}/tokens/{token_id}/scope-analysis`
 * (backend #4215, on 1.12.x): the members of a virtual repository a
 * service-account token cannot read through it, and why. Kept in its own
 * module, next to `service-accounts.ts`, so it can be used without touching
 * that wrapper.
 */

export type UnreachableReason = 'out_of_token_scope' | 'no_grant';

export interface UnreachableMember {
  repo_key: string;
  /** Unknown future reasons are kept as strings rather than dropped. */
  reason: UnreachableReason | string;
}

export interface UnreachableVirtual {
  virtual_repo_key: string;
  members: UnreachableMember[];
}

export interface TokenScopeAnalysis {
  unreachable: UnreachableVirtual[];
  unreachable_member_count: number;
}

const schema = z.object({
  unreachable: z
    .array(
      z.object({
        virtual_repo_key: z.string(),
        members: z.array(z.object({ repo_key: z.string(), reason: z.string() })),
      }),
    )
    .default([]),
  unreachable_member_count: z.number().optional(),
});

export async function getTokenScopeAnalysis(
  accountId: string,
  tokenId: string,
): Promise<TokenScopeAnalysis> {
  const raw = await apiFetch<unknown>(
    `/api/v1/service-accounts/${accountId}/tokens/${tokenId}/scope-analysis`,
  );
  const parsed = schema.parse(raw);
  return {
    unreachable: parsed.unreachable,
    unreachable_member_count:
      parsed.unreachable_member_count ??
      parsed.unreachable.reduce((n, v) => n + v.members.length, 0),
  };
}
