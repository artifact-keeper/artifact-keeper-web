// Regenerates contract/generated from the OpenAPI document that the installed
// @artifact-keeper/sdk was generated from. Run after every SDK bump:
//   npm run contract:generate
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sdkOperations } from './lib.mjs';

const OPENAPI_TS = '@hey-api/openapi-ts@0.99.0';
const { version } = JSON.parse(fs.readFileSync('node_modules/@artifact-keeper/sdk/package.json', 'utf8'));
const url = `https://raw.githubusercontent.com/artifact-keeper/artifact-keeper-api/v${version}/openapi.json`;
const res = await fetch(url);
if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
const text = await res.text();
const documented = JSON.parse(text).info.version;
if (documented !== version) throw new Error(`SDK ${version}, but its tag documents ${documented}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-contract-'));
try {
  const spec = path.join(dir, 'openapi.json');
  fs.writeFileSync(spec, text);
  execFileSync('npx', ['-y', OPENAPI_TS, '-f', 'contract/openapi-ts.config.mjs'], {
    stdio: 'inherit',
    env: { ...process.env, CONTRACT_SPEC: spec },
  });
} finally {
  fs.rmSync(dir, { recursive: true });
}

// JSON.parse gives numbers, so check int64 as one. The generated coercion
// would also accept a string.
const ZOD = 'contract/generated/zod.gen.ts';
// Objects are strict, so an invented or misspelt field is reported too.
const zod = fs
  .readFileSync(ZOD, 'utf8')
  .replace(/z\.coerce\.bigint\(\)(\.(min|max)\(BigInt\('-?\d+'\), \{ error: '[^']*' \}\))*/g, 'z.int()')
  .replace(/BigInt\('?(-?\d+)'?\)/g, '$1')
  .replaceAll('z.object(', 'z.strictObject(')
  // Two strict objects cannot be intersected: each rejects the other's fields.
  .replace(/\.and\(z\.strictObject\((\{[\s\S]*?\n\})\)\)/g, '.extend($1)');
if (/\.and\(/.test(zod)) throw new Error(`${ZOD}: unhandled intersection`);
if (/bigint/i.test(zod.replace(/\/\*[\s\S]*?\*\//g, ''))) throw new Error(`${ZOD}: unhandled bigint schema`);
fs.writeFileSync(ZOD, zod);

// A component schema named like an operation's answer (`CompleteResponse`)
// takes the plain name, and the operation's own schema gets the suffix 2.
const exported = new Set([...zod.matchAll(/^export const (z\w+) /gm)].map((m) => m[1]));
const spec = JSON.parse(text);
const components = new Set(Object.keys(spec.components.schemas));
function schemaName(operation, part) {
  const name = `${operation[0].toUpperCase()}${operation.slice(1)}${part}`;
  const schema = `z${name}${components.has(name) ? '2' : ''}`;
  return exported.has(schema) ? schema : undefined;
}
const operations = sdkOperations(process.cwd()).map((o) => {
  const documentedOp = spec.paths[o.path]?.[o.method.toLowerCase()];
  if (!documentedOp) throw new Error(`${o.method} ${o.path} is in the SDK but not in the document`);
  const response = schemaName(o.name, 'Response');
  const body = schemaName(o.name, 'Body');
  const answersJson = Object.entries(documentedOp.responses).some(
    ([status, r]) => status.startsWith('2') && r.content?.['application/json'],
  );
  if (answersJson && !response) throw new Error(`no answer schema for ${o.name}`);
  return { ...o, response, body };
});
fs.writeFileSync('contract/generated/operations.json', `${JSON.stringify(operations, null, 1)}\n`);
fs.writeFileSync('contract/generated/version.json', `${JSON.stringify({ sdk: version })}\n`);
