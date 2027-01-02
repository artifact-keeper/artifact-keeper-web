// Rewrites contract/mock-baseline.json from a full run: npm run contract:baseline
// Pass log files to merge runs that were sharded by hand.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let logs = process.argv.slice(2);
let dir;
if (!logs.length) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-contract-'));
  logs = [path.join(dir, 'log.jsonl')];
  const run = spawnSync('npx', ['vitest', 'run', '--config', 'vitest.contract.config.ts'], {
    stdio: 'inherit',
    env: { ...process.env, CONTRACT_LOG: logs[0] },
  });
  if (run.status) process.exit(run.status);
}
const byFile = {};
for (const log of logs) {
  for (const line of fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)) {
    const { file, test, found } = JSON.parse(line);
    if (found.length) (byFile[file] ??= new Set()).add(test);
  }
}
if (dir) fs.rmSync(dir, { recursive: true });
const sorted = Object.fromEntries(Object.keys(byFile).sort().map((f) => [f, [...byFile[f]].sort()]));
fs.writeFileSync('contract/mock-baseline.json', `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`${Object.values(sorted).flat().length} tests in ${Object.keys(sorted).length} files break the document`);
