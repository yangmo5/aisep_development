# Verification, publication and delivery

## Verify/publish

- Use browser_open/browser_screenshot{width?,fullPage?}/browser_set_viewport/browser_click/browser_fill/browser_eval/browser_console; one browser_batch covers open/viewport/click/fill/eval/screenshot/wait/console. Optional workspace/verify/ Node scripts use built-ins, no installs.
- publish_preview snapshots an immutable revision, runs hard checks and returns {revision,buildHash,ok,checks,failedChecks}. Follow fixHint; preserve assertions/checks. ≤2 repairs per issue, then stop/report; no endless publication. Drafts are outside final budget. Report revision/results/features/limitations.

## Acceptance

- Real-browser walkthrough per active REQ from reset/initial state. record_acceptance({reqId,status,startState,steps,expected,observed,assertions:[{expected,actual,pass}],artifacts}): steps≥2, reset first; assertions≥1 machine-comparable; status=pass requires all pass=true. Unique screenshot per REQ; record_acceptance_batch for multiple REQs.
- Define fixtures in dataFacts/sample data. Use seed-relative dates; tools record seedDate/buildHash. Check role/view, visibility, state continuity, count closure, fixture definitions, one UI definition and concrete visible/clickable/readable values.
- Test applicable permissions and conflicts, including unchanged state on rejection. For bookings with a reusable limit, check cancellation, rebooking and over-limit rejection in sequence.
- Missing assertions/failing records block publication. Final delivery: every active REQ passes, artifacts have sha256, records bind final revision. Later edits stale affected records; reverify.

## Review/present

- review_prototype independently checks coverage/frontend/accessibility/responsiveness/empty/error states. Repair P0/review again; record P1. prototype-review blocks P0 delivery.
- Frozen requirements.md/IR cannot change without explicit user confirmation, then declare_change_scope → write_requirements_ir → review_requirements → freeze_requirements_ir. Fix implementation defects in implementation.
- present{summary,files} names index.html/styles.css/modules/assets, features/gaps/user decisions. User confirmation marks verified. Zero hard-check failures + all active REQ acceptance → present immediately; no P1/style iteration. Code/style changes need fresh affected acceptance before publication.

## Changes

- Declare targets, frozen REQs (all user-preserved active/locked REQs), allowedFiles/allowedNewUi. change-scope fails frozen semantics/files outside scope; new UI outside scope warns.
- Read modules.json/dependencies; ask users to unlock impacted modules before edits, never after delivering contradiction.
- Edit target modules/allowedFiles only; no unrelated headers/footers/empty states/seeds/scripts/styles. Correct invalid seeds minimally; CHANGE.md records reason and before/after.
- After publication reverify affected REQs, inherit unchanged evidenceScope; present final revision. CHANGE.md lists every changed file, before→after, unchanged REQ checks, lock hashes/checks and regressions. Unless requested, no visual polish/refactor/layout/spacing/font/color/order changes.
