// Fails a unit test whose mocked API answer, or request body, breaks the backend's OpenAPI document.
import fs from 'node:fs';
import { afterAll, afterEach, expect } from 'vitest';
import baseline from './mock-baseline.json';
import { reset, state } from './record';

const LOG = process.env.CONTRACT_LOG;
const g = globalThis as { __offContract?: string };
let file = '';
const ran = new Map<string, number>();

afterEach(async () => {
  // Let answers that are already resolved reach the recorder.
  for (let i = 0; i < 5; i++) await Promise.resolve();
  const { checked, found: all } = state();
  const found = g.__offContract ? [] : all;
  reset();
  delete g.__offContract;
  const { testPath = '', currentTestName: test = '' } = expect.getState();
  file = testPath.slice(testPath.lastIndexOf('/src/') + 1);
  if (LOG) {
    if (checked) fs.appendFileSync(LOG, `${JSON.stringify({ file, test, checked, found })}\n`);
    return;
  }
  ran.set(test, (ran.get(test) ?? 0) + found.length);
  if (found.length && !known().includes(test)) {
    throw new Error(
      `Mocked API data breaks the OpenAPI document. Correct the mock, or call offContract() if it is meant to (contract/README.md).\n${JSON.stringify(found, null, 2)}`,
    );
  }
});

const known = () => (baseline as unknown as Record<string, string[]>)[file] ?? [];

afterAll(() => {
  if (LOG) return;
  // Only in CI: a local run may be filtered to some tests.
  const gone = process.env.CI ? known().filter((test) => !ran.has(test)) : [];
  if (gone.length) {
    throw new Error(`contract/mock-baseline.json lists tests that ${file} does not run. Rename or remove them:\n${gone.join('\n')}`);
  }
  const fixed = known().filter((test) => ran.get(test) === 0);
  if (fixed.length) {
    throw new Error(`These tests now follow the OpenAPI document. Remove them from contract/mock-baseline.json under ${file}:\n${fixed.join('\n')}`);
  }
});
