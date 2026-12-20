# Galaxy SQLite storage dependency

`galaxy-database.mjs` is a reusable engineering dependency for a generated
application. It is not wired into `application-service.mjs` or `batch-service.mjs`.
Copy the module and its adjacent `migrations/` directory together. They import
only Node builtins and require a Node runtime providing `node:sqlite`; verification
uses Node 24.15.0. No npm database package is required.

```js
import {openGalaxyDatabase} from './storage/galaxy-database.mjs';
const db = await openGalaxyDatabase({databasePath: './data/galaxy.sqlite'});
console.log(db.contract);
```

The returned contract has schema `galaxy-sqlite-storage/1`, database schema
version 3, the names and SHA-256 values of all SQL migrations, and a canonical
SHA-256 of those contract fields. Pin the module file hash and all migration
hashes in the generated application's dependency manifest. Apply future schema
changes as new migrations; a changed applied migration is rejected.

## API

All methods are synchronous except opening, legacy import and legacy archive
reads. Returned JSON values are independent copies.

| Method | Input / result |
| --- | --- |
| `createInspection` | `{metadata, initialReview, httpReceipt?}`; atomically inserts metadata, revision-zero snapshot, head and optional HTTP receipt; returns the initial snapshot |
| `getInspectionMetadata` | Inspection ID string; returns original metadata or `INSPECTION_NOT_FOUND` |
| `listInspections` | Returns metadata in descending creation order |
| `readReview` | `{inspectionId, revision?}`; returns the requested immutable snapshot or current head snapshot |
| `commitInspection` | Input below; returns the supplied receipt, or the new snapshot when receipt is omitted |
| `getOperation` | `{inspectionId, operationId}`; returns the saved exact receipt or `null` |
| `getHttpReceipt` | `{actorId, method, route, key, requestFingerprint}`; returns the exact saved `{status, body}` or `null`; changed request fingerprints reject |
| `getArtifact` | `{inspectionId, kind, artifactId}`; returns the value or `null` |
| `listArtifacts` | `{inspectionId, kind?}`; returns `{kind, artifactId, value}` rows ordered by kind and identifier |
| `readOriginal` | `{inspectionId, imageId}`; returns `{name, type, sha256, bytes: Buffer}` after verifying the byte hash |
| `createBatch` | `{record, httpReceipt?}`; persists original batch JSON, normalized member foreign keys and optional HTTP receipt in one transaction |
| `getBatch` | `{batchId}`; returns original batch JSON |
| `listBatches` | Returns original batch records in descending creation order |
| `importLegacyJson` | `{dataRoot}`; imports the stopped existing JSON store atomically and returns its manifest and row counts |
| `readLegacyFile` | `{dataRoot, relativePath}`; returns hash-verified exact archived source bytes |
| `close` | Releases the database connection; repeated calls are harmless |

Metadata is finite plain JSON containing a safe `inspectionId`, the original
nonempty `deviceId` of at most 180 characters, and a valid `createdAt` timestamp.
An initial review is finite plain JSON with matching `inspectionId`, matching
`deviceId`, and integer `revision: 0`. Other review fields belong to the
application's adopted review contract and remain unchanged in storage.

```js
db.commitInspection({
  inspectionId,
  expectedRevision: oldState.revision,
  operationId: stableOperationId,
  reviewState: {...nextState, revision: oldState.revision + 1},
  artifacts: [{kind: 'evidence', artifactId: record.recordId, value: record}],
  originals: [{imageId, name, type: 'image/png', bytes, sha256}],
  receipt: domainOperationResult,
  httpReceipt: {
    actorId: authenticatedActor.id,
    method: 'POST',
    route: `/api/phone-inspection-v2/${inspectionId}/evidence`,
    key: idempotencyKey,
    requestFingerprint,
    response: {status: 201, body: exactResponseBody}
  }
});
```

A commit runs under `BEGIN IMMEDIATE`. It compares the current review revision,
inserts all artifacts and original image bytes, appends the new snapshot,
advances the head, and records the receipt in a single transaction. Each commit
must advance exactly one review revision. A failed step rolls back every step.
Model calls and other asynchronous work take place before this transaction.
Writers use SQLite's five-second busy timeout; a remaining lock is reported as
`STORAGE_BUSY`.

An operation identifier is scoped to its inspection. Repeating the identical
commit returns its original receipt even after later commits. Reusing the
identifier with different commit content raises `STORAGE_OPERATION_CONFLICT`.
A new operation with an old revision raises `STALE_REVIEW_REVISION`. Reusing an
artifact or image identifier with changed content raises
`STORAGE_RECORD_CONFLICT`. Exact retries do not duplicate records.

The optional `httpReceipt` is supported by `createInspection`, `createBatch` and
`commitInspection`. Its scope is the exact tuple of authenticated `actorId`,
uppercase mutation `method`, application `route`, and `key` from the HTTP
`Idempotency-Key` header. Its separate `requestFingerprint` is SHA-256 of the
validated canonical incoming request. Compute it before generating identifiers,
timestamps, model results or response fields. Preserve that fingerprint across
retries of the same incoming request.

Call `getHttpReceipt` with this scope and fingerprint before model work. It
returns the original exact `{status, body}` on replay or `null` for a new
request. Reusing the same scoped key with a changed fingerprint raises
`STORAGE_HTTP_RECEIPT_CONFLICT`. Authenticated actors and routes have separate
key spaces. The caller supplies the actual actor identity and enforces CSRF and
request validation.

On a new request, pass the same scope and fingerprint plus
`response: {status, body}` into the domain mutation. SQLite stores the domain
result, all writes, any per-inspection operation receipt and the global HTTP
receipt in the same transaction. If receipt insertion fails, all domain writes
roll back. If another request committed that scoped key concurrently, the
method returns the saved original domain result; retrieve its exact HTTP
outcome through `getHttpReceipt` before sending the response. This replay uses
the incoming request fingerprint and does not require reproducing generated
artifact identifiers or model output. Existing method return types are
unchanged when the optional HTTP receipt is used.

HTTP response status must be an integer from 200 through 599; body is finite
plain JSON. Failures with no durable side effects may remain unrecorded. An
application must send the saved HTTP outcome after a successful atomic write,
including when the connection was lost and the client retried after restart.

## Stored records and application responsibilities

Schema v1 owns STRICT tables `schema_migrations`, `inspections`,
`review_snapshots`, `review_heads`, `artifacts`, `originals`, `batches`,
`batch_members`, `request_receipts`, and `legacy_imports`. Schema v2 adds
`legacy_files` without changing existing inspection, snapshot or original rows.
Schema v3 adds immutable `http_receipts` for global creation, batch and revision
mutation outcomes in the same transaction as their domain writes.
Foreign keys bind snapshots, artifacts, originals and batch membership to
inspections. Batch members also retain the original inspection/device pair.
Update/delete triggers protect immutable tables. Only the review head changes.

Artifact kinds are `evidence`, `evidence_outcome`, `image`, `image_outcome`,
`assessment_attempt`, `note`, `grade`, `grade_failure`, `report`, and
`observation_archive`. Artifact values remain whole JSON records so original
observations, generated candidates, human amendments, provenance and source
references remain distinguishable. Image originals are immutable BLOBs with
SHA-256 verification on insertion and reading. JSON record content hashes use
UTF-16 sorted object keys, ordered arrays and UTF-8 SHA-256.

The storage layer validates persistence identity and revision contracts. The
application validates ecoATM records, generated adapter inputs and outputs,
authenticated human review transitions, dependency invalidation, compatibility,
grade eligibility, report/export authorization and the immutable source record
hashes. A generated application must explicitly adopt or implement those
semantics; copying this database module alone does not implement them.

## Existing JSON migration

Import accepts the current `GAL2-*/inspection.json`, review heads and snapshots,
evidence records/outcomes, image metadata/outcomes/originals, attempts, notes,
grades, grade failures, report exports, observation archives and
`batches/GALB-*/batch.json`. It verifies content hashes, head-to-snapshot byte
hashes, image byte hashes and device/batch bindings. Source files are preserved
byte-for-byte and also archived under `legacy_files`; no source is rewritten or
removed. Pending directories are ignored and held legacy lock files reject an
import. Stop the legacy writer while importing its store.

Parsing and byte verification precede one SQL import transaction. A conflict or
foreign-key failure rolls back all imported rows. Repeating an unchanged source
returns its original summary; changed source content raises
`STORAGE_LEGACY_CHANGED` or `STORAGE_LEGACY_CORRUPT`. Import is a one-time move of
ownership, not ongoing synchronization with JSON writers. Conflicting snapshots
for one committed revision fail closed; their original source files remain
available for recovery.

## Verification

```powershell
node --test tests/phone-inspection-v2-database.test.mjs
```

The suite verifies independent-process restart, racing-process revision checks,
atomic rollback, exact operation replay, immutable SQL records, populated
populated upgrades through all migrations, checksum/schema drift rejection, original source/image/report
bytes, human amendment history, real application-produced JSON data, and use
from an independently copied package. HTTP checks include lost-response replay
after process restart, changed-fingerprint conflict, racing creation requests,
and complete rollback when receipt insertion fails.
