// Fails when apiFetch calls an operation the SDK already has, unless allowlisted, and when it calls one
// the SDK does not have, unless listed with a reason. Stale entries fail too, so the lists only shrink.
import fs from 'node:fs';
import { apiFetchCalls, matchOperation, sdkOperations } from './lib.mjs';
const FILE = new URL('./apifetch-allowlist.json', import.meta.url);
const ops = sdkOperations(process.cwd());
const now = { inSdk: {}, notInSdk: {} };
const where = {};
for (const c of apiFetchCalls(process.cwd())) {
  const method = c.method === 'DYNAMIC' ? 'GET|PUT|DELETE' : c.method;
  const op = matchOperation({ ...c, method }, ops);
  const key = `${c.file} ${op ? `${op.method} ${op.path}` : `${c.method} ${c.path}`}`;
  const side = op ? now.inSdk : now.notInSdk;
  side[key] = (side[key] ?? 0) + 1;
  (where[key] ??= []).push(`${c.file}:${c.line}${op ? ` (use ${op.name})` : ''}`);
}
if (process.argv.includes('--update')) { fs.writeFileSync(FILE, JSON.stringify(now, null, 2) + '\n'); process.exit(0); }
const allow = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const errors = [];
const sdk = JSON.parse(fs.readFileSync('node_modules/@artifact-keeper/sdk/package.json', 'utf8')).version;
const generated = JSON.parse(fs.readFileSync('contract/generated/version.json', 'utf8')).sdk;
if (sdk !== generated) errors.push(`contract/generated is from SDK ${generated}, installed is ${sdk}: run npm run contract:generate`);
for (const side of ['inSdk', 'notInSdk']) {
  for (const [k, n] of Object.entries(now[side])) if (n > (allow[side][k] ?? 0)) errors.push(`${side === 'inSdk' ? 'the SDK has this operation' : 'not in the OpenAPI document'}: ${where[k].join(', ')}`);
  for (const [k, n] of Object.entries(allow[side])) if (n > (now[side][k] ?? 0)) errors.push(`stale allowlist entry, lower or remove it: ${k}`);
}
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
console.log(`apiFetch: ${sum(now.inSdk)} calls the SDK could make, ${sum(now.notInSdk)} outside the document`);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
