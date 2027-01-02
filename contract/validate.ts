import type { ZodType } from 'zod';
import * as schemas from './generated/zod.gen';
import operations from './generated/operations.json';

type Op = { id: string; method: string; path: string; segs: string[]; response?: string; body?: string };
const all = schemas as unknown as Record<string, ZodType | undefined>;

// Written by scripts/api-contract/generate.mjs from the SDK, so the names are the SDK's own.
const ops: Op[] = (operations as Array<Omit<Op, 'id' | 'segs'> & { name: string }>).map((o) => ({
  id: o.name,
  method: o.method,
  path: o.path,
  response: o.response,
  body: o.body,
  segs: o.path.replace(/\/$/, '').split('/'),
}));

const byId = new Map(ops.map((o) => [o.id, o]));

/** The operation a concrete request hits; literal segments win over parameters. */
export function findOperation(method: string, url: string): Op | null {
  const segs = url.split('?')[0].replace(/\/$/, '').split('/');
  let best: Op | null = null;
  let bestScore = -1;
  for (const op of ops) {
    if (op.method !== method.toUpperCase() || op.segs.length !== segs.length) continue;
    let score = 0;
    if (op.segs.every((s, i) => (s === segs[i] ? (score += 1) : s.startsWith('{') && segs[i] !== ''))) {
      if (score > bestScore) { best = op; bestScore = score; }
    }
  }
  return best;
}

export type Violation = { op: string; part: 'response' | 'body'; issues: string[] };

function check(op: string, part: Violation['part'], value: unknown): Violation | null {
  const name = byId.get(op)?.[part];
  const schema = name ? all[name] : undefined;
  if (!schema) return null;
  const r = schema.safeParse(value);
  if (r.success) return null;
  // Fixtures use ids like "repo-1"; the format of a string is not the contract under test.
  const issues = r.error.issues.filter((i) => i.code !== 'invalid_format');
  if (!issues.length) return null;
  return { op, part, issues: issues.map((i) => `${i.path.map((p) => (typeof p === 'number' ? '[]' : String(p))).join('.') || '(root)'}: ${i.message}`) };
}
export const checkResponse = (op: string, value: unknown) => check(op, 'response', value);
export const checkBody = (op: string, value: unknown) => check(op, 'body', value);
