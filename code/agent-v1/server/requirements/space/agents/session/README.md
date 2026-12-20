# Coordinated requirements sessions

An opt-in requirements and DSL service with one coordinator and three reusable model roles. This first delivery operates on local candidate snapshots. Studio routes, project persistence, business UI, application generation and deployment remain with their existing owners.

## Responsibilities

| Component | Responsibility |
| --- | --- |
| `coordinator.mjs` | Pin the source, baseline and edit authority; sequence roles; enforce the turn budget; withhold invalid or stale candidates. |
| `contracts.mjs` | Own canonical snapshots, provenance, decisions, Knowledge pins and scoped patches; compile and admit the native DSL. |
| `workers.mjs` | Dispatch fresh-context Knowledge advice, DSL modeling and semantic review with one shared provider selection and actual-call budget. |
| `behavior-checks.mjs` | Execute finite explicit native action/query journeys against the actual proposed assignment and retain exact check evidence. |

The small connected Galaxy case uses one DSL modeler. This implementation does not distribute fields and rules to separate agents. Multiple parallel business-area modelers are deferred until safe composition is demonstrated.

## Calling the service

The caller supplies the existing configured model client; this module never loads credentials or writes the project.

```js
import {createSessionWorkers} from './workers.mjs';
import {runRequirementsSession} from './coordinator.mjs';

const workers = createSessionWorkers({
  modelClient,
  selection: {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high'},
  limits: {maxCalls: 6, timeoutMs: 600000},
  onCall: persistExactSafeCall,
});

const first = await runRequirementsSession({
  id: 'session.galaxy',
  text: exactUserMessage,
  workers,
  limits: {maxCalls: 3},
  signal,
});
```

A successful result has `status: "candidate"`, `approvalGranted: false` and `candidateAccepted: false`. Success means native checks and the independent semantic model review passed for that candidate. It does not establish complete business conformance or authorize persistence, publication or deployment. The application must keep its own version check and acceptance policy. An `assertCurrent` callback can verify the pinned revision and hashes at every asynchronous boundary.

For a feedback turn, supply the successful baseline, exact new message and explicit scope. For example:

```js
const next = await runRequirementsSession({
  id: first.session.id,
  session: first.session,
  text: 'Allow inspectors to read the saved-photo query. Administrators retain read access.',
  scope: {
    updates: [{section: 'queries', id: photoQueryId, properties: ['allowedRoles']}],
    additions: [],
    decisionIds: activeChoicesBoundToPhotoQuery,
  },
  workers,
  limits: {maxCalls: 3},
  signal,
});
```

The model returns a closed patch, not a regenerated baseline. Code appends the exact feedback source, supplies the exact clause text, applies only authorized properties and runs the full native gate. Existing AI choices bound to a changed declaration require explicit supersession authority. Their original content remains in history with program-owned `status: "superseded"` and `supersededBy`. A new decision must have a new ID. Explicit feedback remains a user source, never an AI choice.

Scope is object/property authorization supplied by the caller. Inferring that scope from natural language and connecting it to Studio are not implemented here. No removal operation is available. Entity fields are canonical declarations and require explicit field identities for additions; action inputs and local record columns remain inside their parent declaration. Parent array replacements preserve child IDs and order; they cannot add or remove action inputs or entity fields. Existing-entity field additions use the separately scoped fields section.

Ordinary updates cannot edit native holes or alternatives. An optional `scope.choices:[{holeId}]` authorizes selection of an existing option through `patch.choices:[{holeId,optionId}]`; it never authorizes new holes or alternative rewrites. Every selected native model assumption requires an active ledger decision with a matching `choice:{holeId,optionId}`. A user selection supersedes its scoped AI decision and supplies exact program-authored provenance. Choice-session history pins earlier decision contents and selected options. Snapshot checks detect inconsistent retained data, but cannot authenticate a coordinated rewrite without a trusted external snapshot/hash.

The native explicit-source validator requires source kind `user_stated`. A choice feedback turn therefore stores the exact program-appended native source with that kind while its canonical session message remains `feedback`; ordinary feedback sources keep kind `feedback`. The exact source, latest choice-turn history, option and program rationale are checked together.

## Optional source-based native verification

`validation:{context,verify}` opts a caller into source-derived acceptance checks. Context is bounded plain JSON with unique `bindingNames`. The initial model returns exactly `{draft,decisions,bindings}`: generated IDs remain model-owned, and bindings instrument the requested semantics. `verify({session,bindings,phase,text,scope})` receives immutable candidate data before semantic review. It returns bounded `{ok,diagnostics,...evidence}`; explicit `SESSION_NATIVE_BEHAVIOR_FAILED` counterexamples may receive the same one correction, while adapter exceptions, malformed evidence, stale input and authority failures remain terminal.

Results retain context, generated bindings and exact check evidence under `result.validation`, outside the canonical session. Feedback callers must supply the original `validation.bindings`. Context, bindings and verifier identity remain pinned across asynchronous boundaries. The caller owns provenance and trust for these sidecars; no candidate is accepted by the callback.

Independent review receives the full native evidence for the current admitted candidate only. Earlier failed checks refer to a superseded proposal and remain in the result audit, together with the correction evidence; they are not repeated in the review packet.

Validation-mode reviewers must cite real clause indexes and an exact meaningful source quote for blocking findings. Optional `suggestions` never block. Quote occurrence is a reference check, not programmatic proof of semantic entailment. Full native candidate semantics remain available to the independent reviewer.

The local Galaxy adapter checks both human outcomes, actual saved content, current-photo findings, relevant input refusals and readiness when intake is skipped or its upstream summary is empty. A denied decision must preserve its outcome and history fields. It also tests a legitimately locked-photo implementation, rather than prescribing one editing policy. Identifier and model storage are verified separately; an immediate intake-history read proves the actual intake summary is already visible without demanding duplicate identity/model columns in that history.

Normal approval and rejection use identical initial state and submitted reason. Native history queries before and after each decision expose the actual new or changed records. Each branch needs a nonempty distinct outcome and the actual reason in its changed records; identical visible record contents fail. History may encode a decision differently from the scalar outcome. Different record contents, including differences only in sequence or time, are not semantic proof: exact unfiltered records and this limitation go to independent review without a fixed outcome vocabulary or guessed column meanings.

The adapter's 26 semantic bindings instrument finite single-phone journeys. They do not establish multiple-phone identity, routing or history isolation. Source requirements referring to each phone remain applicable and can block independent semantic review even when all finite checks pass. The model prompt makes that boundary explicit; a passing adapter is never a replacement for source-based review.

## Knowledge and decisions

Knowledge advice is optional. It runs only when the caller supplies a specific `knowledgeRequest` and hash-checked candidate records `{id,version,text,sha256}`. The advisor selects original IDs and supplies applicability reasons. The coordinator passes the original pinned bodies to the modeler. Selected records are append-only: a new version cannot silently replace a project pin.

Knowledge remains a referenced sidecar. It cannot become an imported native source, a user answer or approval. Engineering choices beyond explicit source requirements are proposed as `ai-selected` decisions with rationale, declared object IDs, cumulative clause indexes and applicable Knowledge IDs. The independent reviewer checks omissions, contradictions and unmarked defaults; programmatic validation cannot prove that every semantic default was identified.

## Bounds and evidence

- A turn reserves modeler and reviewer calls before dispatch, plus one advisor call if requested. It allows at most one correction using the exact original packet, complete diagnostics and the failed result. Authority, scope, stale-version, budget, cancellation and semantic-review failures cannot earn automatic corrections.
- In initial generation only, `SESSION_DECISION_REFERENCE_INVALID` may use that same single correction to fix a new decision's source annotation. Every decision object must occur in a cited clause's `objectRefs`, and every cited clause must link at least one bound object. Missing object links and clause links are diagnosed explicitly. Existing choices, feedback decisions and all other decision failures retain their terminal behavior.
- Worker instances share one lifetime and actual provider-call allowance across turns. Native HTTP retry is explicitly disabled with a single-attempt transport budget. No fallback model or hidden transcript is supplied.
- Create a worker instance for one session's bounded operation sequence. Do not share that instance between unrelated projects: correction state uses sequential turn IDs and intentionally rejects a duplicate initial turn.
- The default coordinator and worker allowance is five calls and ten minutes. The pilot shares six calls and ten minutes across initial generation and one feedback turn. A caller managing multiple turns must allocate the remaining allowance.
- Native input limits still apply, including eight source records and 64 cumulative clauses. The first delivery is bounded; it is not an unbounded conversation store.
- Feedback packets include the complete native baseline and dependencies. No context or token savings are claimed yet.
- Requests, raw content, raw reasoning, numeric provider usage, timings and transport counters are available through `onCall`. The evidence sink must succeed. Oversized content uses explicit bounded excerpts, original lengths and truncation markers.
- Correction context contains the exact failed proposal, not its raw reasoning or transport metadata. Those remain in the separate audit evidence. Strict syntax errors include the original parser type/message and a bounded untouched excerpt at the reported UTF-16 offset; missing offsets stay null. These diagnostics never repair or salvage output.
- A `needs-context` reply blocks the turn with `SESSION_DEPENDENCY_REQUIRED`; it cannot silently widen edit authority.

## Pilot and verification

Run from the repository root. Dry mode reads no credentials, dispatches no calls and creates no output directory:

```powershell
node agent-v1/scripts/requirements-session-pilot.mjs --run=run-01
```

An explicit live invocation requires configured official DeepSeek Flash/high. Output ownership is exclusive; use a new run name for every attempt:

```powershell
node agent-v1/scripts/requirements-session-pilot.mjs --live --run=run-01 --max-calls=6 --timeout-ms=600000
```

The pilot snapshots the supported literal module dependency closure before credentials or dispatch, then verifies its hashes around work. It retains every attempt and uses the existing author-created reduced Galaxy request without an accepted target draft. Regex-based closure collection does not cover computed imports, runtime-read assets, packages, environment values or remote provider internals; those limits are written into every source manifest.

From `agent-v1`:

```powershell
node --test tests/requirements-session-contracts.test.mjs tests/requirements-session-workers.test.mjs tests/requirements-session-coordinator.test.mjs tests/requirements-session-pilot.test.mjs
```

Tests inject the slow transport boundary while keeping native compilation, admission and photo-query behavior real. The fixture permissions test writes an actual photo row, proves inspector denial before feedback, and proves inspector/administrator readback after feedback. A synthetic transport replay is test evidence, not a successful live DeepSeek generation.

See the dated design and plan under `docs/development/`, and `experiments/requirements-session-2026-12-01/REPORT.md` for measured pilot outcomes and unresolved limitations.

The December 2 conformance CLI is separate from that historical pilot:

```powershell
node agent-v1/scripts/requirements-conformance-pilot.mjs --run=dev-01
node agent-v1/scripts/requirements-conformance-pilot.mjs --live --run=dev-01 --max-calls=9 --timeout-ms=1200000
```

It discloses caller-supplied criteria and a finite semantic binding interface; this is an instrumented experiment, not unassisted generation. It attempts initial generation, exact saved-photo query feedback and an existing native choice when available, preserving all failures and missing paths. New outputs live under `experiments/requirements-conformance-2026-12-02/`. Full live outcomes and repeatability limits are reported there; offline fixtures are never supplied as live target drafts.

The completed December 2 series is documented in `experiments/requirements-conformance-2026-12-02/REPORT.md`, with exact usage/object counts in `measurements.json` and full-call prompt pointers in `PROMPTS.md`. The final 212 offline regressions passed; all three fixed-condition generations passed finite native checks but were blocked by semantic review. No complete initial-plus-feedback live session succeeded. Multiple-phone routing/isolation requires a separately extended validation condition, and independent review can still emit source-unsupported findings.
