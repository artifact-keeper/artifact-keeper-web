/**
 * Call this in a unit test that sends an answer the document does not allow on
 * purpose: an older backend's, or a malformed one. `npm run test:contract`
 * then skips that test's data. It does nothing in the normal unit run.
 */
export function offContract(reason: 'older backend' | 'malformed answer'): void {
  (globalThis as { __offContract?: string }).__offContract = reason;
}
