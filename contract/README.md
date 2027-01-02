# API contract checks

`npm run test:contract` compares the web with the OpenAPI document that the
installed `@artifact-keeper/sdk` was generated from. CI runs it as "API
Contract". Nothing here ships: in production the web keeps accepting answers
from older backends.

- **Calls that bypass the SDK** (`scripts/api-contract/check-apifetch.mjs`). Use
  the SDK for an operation it has. An `apiFetch` or `fetch` call to an operation
  the document lacks, for example because it is newer than the SDK, is fine too:
  run `npm run contract:allow`, commit the change and say why in the pull request.
- **Mocked data** (`vitest.contract.config.ts`). The unit suite runs with mocked
  answers and request bodies checked against the document. Unknown fields are
  reported too. Tests in `mock-baseline.json` broke it when the check was added.
  Once a test follows the document, the check asks for its entry to be removed.

If the check fails on your test, correct the mock. If the test sends an older
backend's answer or a malformed one on purpose, call `offContract(...)` from
`contract/off-contract.ts`.

Both lists are meant to shrink, but the commands that rewrite them,
`npm run contract:allow` and `npm run contract:baseline`, also add entries.
Review the diff. A renamed test needs its entry renamed.

A pull request that was opened before these checks may fail them after an update
from main. The same steps apply.

What it does not see: operations without a documented JSON answer, answers the
document describes only as free-form JSON, calls through the raw client
(`client.get`), and modules a test mocks as a whole. It knows one backend
version, the SDK's.

After an SDK bump:

1. `npm run contract:generate` rewrites `contract/generated/` from the document
   tagged with the same version.
2. `npm run test:contract` shows what the new document changes for the web.
   Correct the code and the mocks.
3. `npm run contract:allow` and `npm run contract:baseline` for what has to stay.
