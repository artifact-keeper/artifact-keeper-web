// Fails a unit test whose mocked API answer, or request body, breaks the backend's OpenAPI document.
import fs from 'node:fs';
import { afterAll, afterEach, expect } from 'vitest';
import baseline from './mock-baseline.json';
import { reset, state } from './record';

const LOG = process.env.CONTRACT_LOG;
const known = new Set<string>(baseline);
let file = '';
let violations = 0;

afterEach(async () => {
  await Promise.resolve();
  const { checked, found: all } = state();
  reset();
  const g = globalThis as { __offContract?: string };
  const found = g.__offContract ? [] : all;
  delete g.__offContract;
  const { testPath = '', currentTestName } = expect.getState();
  file = testPath.slice(testPath.lastIndexOf('/src/') + 1);
  violations += found.length;
  if (LOG) {
    if (checked) fs.appendFileSync(LOG, `${JSON.stringify({ file, test: currentTestName, checked, found })}\n`);
    return;
  }
  if (found.length && !known.has(file)) {
    throw new Error(`Mocked API data breaks the contract:\n${JSON.stringify(found, null, 2)}`);
  }
});

// Whole files only, which is how CI runs: with `-t` a listed file can look clean.
afterAll(() => {
  if (process.env.CI && !LOG && known.has(file) && violations === 0) {
    throw new Error(`${file} now follows the contract: remove it from contract/mock-baseline.json`);
  }
});
