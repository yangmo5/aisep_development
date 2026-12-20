# Generated Mechanical runtime

`generated-runtime.mjs` executes a checked, self-contained model-generated Mechanical CLI. The existing image observer, image storage, replacement invalidation, human-review state machine, HTTP boundary and translated interface remain trusted platform services. No native DSL interpreter produces runtime classifications in this adapter.

Create a deployment wrapper outside the mutable engineering workspace. Copy the published revision and its exact adopted input, release, hard-check report, original grading draft, original Mechanical contract and source bundle into that directory. Build the separately versioned platform description with `await buildPhoneInspectionRuntimeContract()`, then store it there too. Preserve the generated service and generated-contract bytes.

The manifest is `galaxy-deployment.json`:

```json
{
  "schema": "galaxy-mechanical-deployment/1",
  "identity": {
    "revision": "rev_1",
    "specHash": "<64 lowercase hex characters>",
    "inputHash": "<semantic development input hash>",
    "releaseHash": "<adopted release hash>"
  },
  "artifacts": {
    "service": "rdl/generated/business-service.mjs",
    "generatedContract": "rdl/generated/generated-contract.json",
    "developmentInput": "pins/development-input.json",
    "release": "pins/release.json",
    "checks": "pins/rdl-checks.json",
    "gradingDraft": "pins/grading-draft.json",
    "gradingContract": "pins/grading-contract.json",
    "sourceBundle": "pins/source-bundle.json",
    "runtimeContract": "pins/runtime-contract.json"
  },
  "files": [{"path": "<relative path>", "sha256": "<exact SHA-256>", "bytes": 123}],
  "initialWorld": {"field.inspection.mechanicalReports": []}
}
```

`files` must list every regular file in the wrapper, including static files and snapshot metadata, except the manifest itself. Every declaration needs a positive exact byte length and SHA-256. All paths are confined, normalized relative paths. Symlinks, directory junctions, unlisted files and mismatched evidence identities are rejected. Compute the exact manifest SHA-256 separately and supply it as the trusted startup pin. The manifest is an engineering deployment authorization; it does not approve inspection judgments.

The platform contract hashes the actual server dependencies, applicable tests and served UI/shared resources, including their transitive static imports. The launcher verifies these bytes before every HTTP request and the assessor verifies all deployment/platform pins before and after each CLI call. The original Mechanical interface must match the separately pinned platform interface. Mutable workspace files are never executed.

```js
const adapter = await createGeneratedMechanicalAdapter({
  revisionDirectory, expectedManifestSha256, archiveDirectory,
});
const service = await createPhoneInspectionService({
  dataRoot, assessCandidate: adapter.assessCandidate,
});
```

The generated service follows the existing command/query file protocol. It receives the intact observation adapter input, explicit initial state and actor roles. It must preserve device and evidence identities, append exactly one result, and expose that same row through its read-only query. Only `Y`, `N` or `unknown` with a bounded English reason may enter a new pending review state. Every result requires actual human review, including `unknown`.

Each assessment creates a unique external archive containing the exact generated entry bytes, deployment manifest, command/query input and output, stdout/stderr, candidate and success/failure receipt (`galaxy-generated-runtime-invocation/1`). Node execution has a timeout, file/output byte bounds, restricted filesystem access and a builtin-only module loader. These controls support a reviewed local generated application; they are not an operating-system sandbox.

Launch the service with `agent-v1/scripts/serve-generated-phone-inspection.mjs`, supplying `--revision-dir`, `--manifest-sha256`, `--archive-dir`, `--data-root`, `--launch-receipt` and optionally `--port`. Every path must be absolute; writable state stays outside the deployment. The default port is ephemeral, and production port 5185 is rejected.

The launch receipt schema is `galaxy-generated-local-launch/1`. It records the observed `launched` event, actual URL/port, process ID, immutable revision, manifest/check/generated-contract/runtime hashes and writable data/archive paths. It is suitable as local-launch task evidence. A receipt is historical evidence of startup; continued process availability must be observed separately.

Run focused verification:

```powershell
node --test agent-v1/tests/phone-inspection-generated-runtime.test.mjs
```
