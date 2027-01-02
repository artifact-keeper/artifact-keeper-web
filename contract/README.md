# API contract checks

`npm run test:contract` compares the web with the OpenAPI document that the
installed `@artifact-keeper/sdk` was generated from. CI runs it as "API
Contract". Nothing here ships: in production the web keeps accepting answers
from older backends.

- **Calls that bypass the SDK** (`scripts/api-contract/check-apifetch.mjs`). Use
  the SDK for an operation it has. An `apiFetch` or `fetch` call to an operation
  the document lacks needs an entry in `apifetch-allowlist.json`.
- **Mocked data** (`vitest.contract.config.ts`). The unit suite runs with mocked
  answers and request bodies checked against the document. Unknown fields are
  reported too. Tests in `mock-baseline.json` broke it when the check was added.
  Once a test follows the document, the check asks for its entry to be removed.

If the check fails on your test, correct the mock. If the test sends an older
backend's answer or a malformed one on purpose, call `offContract(...)` from
`contract/off-contract.ts`.

Both lists are meant to shrink. `npm run contract:baseline` and
`node scripts/api-contract/check-apifetch.mjs --update` rewrite them: review the
diff, because they also add entries.

What it does not see: operations without a documented JSON answer, answers the
document describes only as free-form JSON, calls through the raw client
(`client.get`), and modules a test mocks as a whole. It knows one backend
version, the SDK's.

After an SDK bump, run `npm run contract:generate`. It rewrites
`contract/generated/` from the document tagged with the same version.
