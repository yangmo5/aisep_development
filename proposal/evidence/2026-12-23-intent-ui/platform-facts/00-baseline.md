# Platform-facts slice baseline

Captured before the product-review prompt change in the isolated workspace.

## Confirmed host boundaries

- `code/kernel/http.mjs:38-52` creates sessions only for actors supplied by the trusted host. The session is bound to `actor.id`, and there is no HTTP route that lets the page create an identity.
- `code/agent-v1/server/core/kernel-trial.mjs:44-47` creates trial actors with stable IDs for the declared roles. `kernel-trial.mjs:317-325` resolves the selected actor from that ID and runs capability, command, and query checks with that actor.
- `code/kernel/export/accounts.mjs:8-30` stores the trusted actor object with a local account and returns that actor after password authentication. The account login is not the business identity itself.
- `code/agent-v1/server/core/kernel-trial.mjs:119-132` treats passed scenarios as evidence about rules. It reports seeded fixtures separately and does not treat them as first-use business data.

These facts justify using a current operator identifier for attribution and repeated-operation checks. They do not prove a person's real name, business qualification, roster membership, unique incumbency, or protection against impersonation. A new trial and a newly exported application still need their own business records created through the product flow.

## Baseline prompt fingerprint

- File: `code/kernel/gen/product-review.mjs`
- Product-review prompt UTF-16 length: `1526`
- Product-review prompt SHA-256: `dd4bd255f31c34f52a0044b9103ce52ee009672cdffe0cd339f726f7454459c7`
- Supporting source SHA-256 values were captured from the same workspace without reading secrets.
  - `code/kernel/http.mjs`: `6f388858ba75fd98f9a4f5c55279dcb4d4c4218ac925f33a52c9c28b63012fee`
  - `code/agent-v1/server/core/kernel-trial.mjs`: `4047e1964d87cc4fcca3599a7f4d39bcdccfe5044e566f1c3ae469473205cb6e`
  - `code/kernel/export/accounts.mjs`: `d139e8ccf505953905726e71c08cf58eba10adc0ffa6a0065864e5e21d6c960b`

## Pre-change verification

`node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/product-review.test.mjs` passed `21/21` before this slice.
