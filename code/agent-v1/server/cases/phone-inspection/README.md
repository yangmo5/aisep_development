# Galaxy phone inspection case runtime

Every new agent judgment for an applicable standard/check requires human review. The runtime preserves original observations, evidence, classifications and review history. The current isolated Web application implements the `ecoatm.mechanical` slice: device registration, original-image upload, real model observation, unchanged generated-DSL assessment, conversation-based human review, explicit image replacement and reviewed-report download. LCD and CTIA checks are not implemented by this slice.

`human-review.mjs` provides the pure, JSON-serializable state machine without model, HTTP or UI dependencies. `review-service.mjs` persists immutable snapshots and an atomic hashed head pointer. All mutations require the current revision and an exclusive session lock; a held lock is rejected rather than stolen. `application-service.mjs` composes those services with image storage and the versioned observation/DSL adapters. `http.mjs` exposes the application, and `agent-v1/ui/phone-inspection/` contains its service-backed conversation interface using the shared SE design tokens.

## Run the isolated application

From the repository root:

```powershell
node agent-v1/scripts/serve-phone-inspection.mjs --port=62077 --data-root=C:\Users\MoreYoung\Desktop\aisep\experiments\yinhe-phone-inspection\2026-11-23-runtime-check\data
```

Open `http://127.0.0.1:62077/phone-inspection`. The normal interface uses Chinese display resources; append `?lang=en` for English. Code, prompts, canonical states and rule descriptions remain English, while original user notes and actual device identifiers are preserved. The launcher defaults to an available random port when `--port` is omitted or set to `0`; its default data directory is `agent-v1/data/phone-inspection`. The command above identifies the current development data directory, separate from AISEP's existing server on port 5185.

The launcher configures a server-owned `local.operator` reviewer. This is a local operator boundary, not enterprise login, multiuser identity verification or a generated-delivery claim. Runtime inspection actions remain separate from AISEP's requirements conversation, release adoption, engineering generation and deployment services.

## Conversation and evidence behavior

1. Register a device, then attach one original image. The observer records the actual model request/response and passes validated observations to the saved generated Mechanical DSL.
2. The candidate judgment appears with its evidence and source/rule identity. Every current result, including `Y`, `N` and `unknown`, requires an explicit confirmation, reasoned amendment or request for more evidence. A high-confidence result does not bypass review.
3. Image notes and normalized circles are preserved for the human reviewer. They are not sent as visual-model instructions, burned into original pixels or treated as physical-test evidence. Review corrections never rewrite the original observations or agent judgment.
4. Uploading another image explicitly replaces the current Mechanical evidence basis. The application does not merge photographs or silently infer multi-image conclusions. It retains prior images, judgments and reviews, invalidates the affected review before asynchronous reassessment, and requires a fresh review of the replacement judgment. A failed replacement remains visible and keeps current reporting blocked.
5. Report export requires every required current check to be reviewed. Confirmed unknown stays unknown; review is not business acceptance. Reports pin their inspection revision, and previously exported reports remain downloadable with an explicit historical label when the inspection changes.

The service rechecks the review revision after assembling a projection and retries or rejects reads that span a revision change. The interface also checks the active inspection, request sequence and revision before applying responses, so a late GET cannot overwrite a newer mutation or restore another inspection's state.

## HTTP boundary

All API paths use `/api/phone-inspection`:

| Method and suffix | Behavior |
|---|---|
| `GET /session` | Establish/read the local operator session and receive its CSRF token and actual model availability. |
| `GET /` / `POST /` | List inspections / register a device. |
| `GET /:inspectionId` | Read the current inspection projection and conversation history. |
| `POST /:inspectionId/images` | Submit a bounded original image with `expectedRevision` and explicit `evidenceMode: "replace"`. |
| `POST /:inspectionId/reviews` | Review the exact current judgment with revision and judgment identity checks. |
| `POST /:inspectionId/report` | Export the currently reviewed revision; blocked reports return an error. |
| `GET /:inspectionId/images/:imageId` | Retrieve the inspection's saved original image. |
| `GET /:inspectionId/reports/:filename` | Download a saved report, including a historical revision. |

The session uses an opaque `HttpOnly`, `SameSite=Strict` cookie. Data APIs require a valid session; mutations also require its `X-CSRF-Token`. The server binds to loopback, requires the exact listening `Host`, rejects cross-site requests and mismatched supplied origins, limits JSON request bodies to 12 MiB, and restricts accepted body fields. Reviewer identity is never accepted from a request body. Static assets are confined to the case and shared UI directories. These controls establish the local application boundary; they do not authenticate a company employee.

## Application integration

The conversation application maps an explicit human action to `reviewJudgment`. It supplies authenticated reviewer context separately from the action body. A model, generated argument, file or message body must never establish that context. The service's role check validates the supplied context shape; actual authentication remains the caller's responsibility.

```js
import {
  initializeReviewSession, readReviewSession, reviewJudgment,
  invalidateReviewEvidence, recordReplacementJudgment, exportFinalReport,
} from './review-service.mjs';

// Seed a newly evaluated candidate. initialState has no human decisions.
await initializeReviewSession({directory, state: initialState});
const current = await readReviewSession({directory});

// Execute only after the conversation has received the human's explicit decision.
const reviewed = await reviewJudgment({
  directory,
  expectedRevision: current.revision,
  checkId,
  expectedJudgmentId,
  decision: 'amend',
  reason: humanReason,
  amendedJudgment: {result: 'N', rationale: humanReason},
}, {reviewer: authenticatedReviewer});

const {report, file} = await exportFinalReport({
  directory, expectedRevision: reviewed.revision,
});
```

The other decisions are `confirm` and `request_evidence`. Only an amendment supplies `amendedJudgment`. A human correction changes the effective classification and is labelled `human_review`; it never rewrites physical facts or pretends to be the DSL's original result.

`request_evidence` blocks finalization. After new evidence has been acquired and evaluated, `recordReplacementJudgment` records a fresh judgment with a new ID and returns the check to pending review. If existing evidence is replaced, call `invalidateReviewEvidence` with its exact references. It invalidates every current dependent check; unrelated checks retain their reviews. Derived judgments must list all evidence they depend on.

`exportFinalReport` throws `FINAL_REPORT_BLOCKED` until every required check has a current confirmation or amendment. Confirmed unknown results stay unknown. A reviewed report is not an automatic business acceptance decision. Exported reports pin the inspection revision; after a later change, a historical export remains historical and must not be presented as the current report.

## Development evidence and remaining boundaries

The historical v1 standard-image experiment used these modules after executing the saved generated Mechanical DSL. Its two valid actual candidates are stored under `experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/review-sessions/`, indexed by `review-session-index.json`. They have no human review events, and final export was verified to be blocked. These frozen v1 records remain historical and unchanged.

The separately versioned observer v2 development run is archived under the same probe's `runs/live-v2-01/`. All four responses validated and reached candidate assessment; all four remain pending human review. The independent evaluation is `evaluation-live-v2-01.json`. Schema validity and this small development sample do not establish inspection accuracy.

The real standard-image browser check for `GAL-ECOATM-F3-18` produced a current Mechanical `N` candidate and remains pending review. A separate synthetic browser session exercised correction, report download, evidence replacement, evidence request, another replacement, confirmation of an unknown result and another report export. Synthetic interactions validate the workflow only; they do not approve real model candidates or establish device-level accuracy.

The latest combined scoped verification passed 153/153 tests, including the revision-consistent projection and late-GET regressions. This isolated application has actual HTTP/UI and persistence integration; it has not been delivered through AISEP's production requirements-release, code-generation and deployment workflow. Those existing services continue to own their versioned boundaries.

Run focused verification:

```powershell
node --test agent-v1/tests/phone-inspection-*.test.mjs
```
