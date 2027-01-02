# API contract checks

`npm run test:contract` compares the web with the OpenAPI document that the
installed `@artifact-keeper/sdk` was generated from. CI runs it as "API
Contract". Nothing here ships: in production the web keeps accepting answers
from older backends.

- **`apiFetch` calls** (`scripts/api-contract/check-apifetch.mjs`). Use the SDK
  for an operation it has. A call to an operation the document lacks needs an
  entry in `apifetch-allowlist.json`.
- **Mocked data** (`vitest.contract.config.ts`). The unit suite runs with every
  mocked answer and request body checked against the document. Test files in
  `mock-baseline.json` broke it when the check was added. Once a file follows
  the contract, CI asks for its entry to be removed.

A test that sends an older backend's answer or a malformed one on purpose calls
`offContract(...)` from `contract/off-contract.ts`.

Both lists only shrink. After removing calls, run
`node scripts/api-contract/check-apifetch.mjs --update` and review the diff.

After an SDK bump, run `npm run contract:generate`. It rewrites
`contract/generated/` from the document tagged with the same version.
