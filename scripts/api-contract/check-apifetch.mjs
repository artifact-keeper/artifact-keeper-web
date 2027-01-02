// Fails on an apiFetch or fetch call to an operation the SDK has, or to one the OpenAPI document lacks,
// unless apifetch-allowlist.json counts it. Entries that are no longer needed fail too.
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
  for (const [k, n] of Object.entries(now[side])) if (n > (allow[side][k] ?? 0)) errors.push(`${side === 'inSdk' ? 'the SDK has this operation' : 'not in the OpenAPI document'}: ${where[k].join(', ')}${allow[side][k] ? ` (${n} calls, ${allow[side][k]} allowed)` : ''}`);
  for (const [k, n] of Object.entries(allow[side])) if (n > (now[side][k] ?? 0)) errors.push(`stale allowlist entry, lower or remove it: ${k}`);
}
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
console.log(`apiFetch: ${sum(now.inSdk)} calls the SDK could make, ${sum(now.notInSdk)} outside the document`);
if (errors.length) {
  console.error(errors.join('\n'));
  console.error(
    '\nUse the SDK function where there is one. If the call has to stay, for example because the endpoint is not in an SDK release yet,\n' +
      'run npm run contract:allow, commit the change and say why in the pull request. See contract/README.md.',
  );
  process.exit(1);
}
