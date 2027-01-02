// Wraps API calls in the code under test and records answers that break the contract.
import { checkBody, checkResponse, findOperation, type Violation } from './validate';

type State = { checked: number; found: Violation[] };
const g = globalThis as unknown as { __contract?: State };
export const state = (): State => (g.__contract ??= { checked: 0, found: [] });
export const reset = () => { g.__contract = undefined; };

function add(s: State, v: Violation | null) {
  s.checked++;
  if (v) s.found.push(v);
}

/** Hands the mocked answer to `check`, whether the mock returned a promise or the value itself. */
function observe(out: unknown, check: (answer: unknown) => void) {
  if (out instanceof Promise) out.then(check, () => {});
  else check(out);
}

export function wrapSdk(op: string, call: (...a: unknown[]) => unknown) {
  return (...args: unknown[]) => {
    // Taken now, so an answer that arrives late is never blamed on the next test.
    const s = state();
    const body = (args[0] as { body?: unknown } | undefined)?.body;
    if (body !== undefined && !(body instanceof Blob)) add(s, checkBody(op, JSON.parse(JSON.stringify(body))));
    const out = call(...args);
    observe(out, (answer) => {
      const r = answer as { data?: unknown; error?: unknown } | undefined;
      if (r && !r.error && r.data !== undefined) add(s, checkResponse(op, r.data));
    });
    return out;
  };
}

export function wrapFetch(call: (...a: unknown[]) => unknown) {
  return (...args: unknown[]) => {
    const s = state();
    const [path, init] = args as [string, RequestInit | undefined];
    const op = typeof path === 'string' ? findOperation(init?.method ?? 'GET', path)?.id : undefined;
    if (op && typeof init?.body === 'string') {
      let body: unknown;
      try { body = JSON.parse(init.body); } catch { body = undefined; }
      if (body !== undefined) add(s, checkBody(op, body));
    }
    const out = call(...args);
    if (op) observe(out, (answer) => { if (answer !== undefined) add(s, checkResponse(op, answer)); });
    return out;
  };
}
