// Wraps API calls in the code under test and records answers that break the contract.
import { checkBody, checkResponse, findOperation, type Violation } from './validate';

type State = { checked: number; found: Violation[]; ops: Set<string> };
const g = globalThis as unknown as { __contract?: State };
export const state = (): State => (g.__contract ??= { checked: 0, found: [], ops: new Set() });
export const reset = () => { g.__contract = undefined; };

function add(op: string, v: Violation | null) { const s = state(); s.checked++; s.ops.add(op); if (v) s.found.push(v); }

export function wrapSdk(op: string, call: (...a: unknown[]) => unknown) {
  return (...args: unknown[]) => {
    const body = (args[0] as { body?: unknown } | undefined)?.body;
    if (body !== undefined && !(body instanceof Blob)) add(op, checkBody(op, JSON.parse(JSON.stringify(body))));
    const out = call(...args);
    if (out instanceof Promise) out.then((r: { data?: unknown; error?: unknown } | undefined) => {
      if (r && !r.error && r.data !== undefined && r.data !== null) add(op, checkResponse(op, r.data));
    }, () => {});
    return out;
  };
}

export function wrapFetch(call: (...a: unknown[]) => unknown) {
  return (...args: unknown[]) => {
    const [path, init] = args as [string, RequestInit | undefined];
    const op = typeof path === 'string' ? findOperation(init?.method ?? 'GET', path)?.id : undefined;
    if (op && typeof init?.body === 'string') add(op, checkBody(op, JSON.parse(init.body)));
    const out = call(...args);
    if (op && out instanceof Promise) out.then((r: unknown) => { if (r !== undefined && r !== null) add(op, checkResponse(op, r)); }, () => {});
    return out;
  };
}
