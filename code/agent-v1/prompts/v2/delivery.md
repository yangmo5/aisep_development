# Verification, publication and delivery

## Browser verification tools

- `browser_open` opens the current project's live preview.
- `browser_screenshot {width?, fullPage?}` returns an image for visual inspection.
- `browser_set_viewport {width,height}` changes the breakpoint; inspect 1440×900 and 1280×800.
- `browser_click {selector}` and `browser_fill {selector,value}` perform real interaction using CSS selectors or `[data-guide="x"]`.
- `browser_eval {expression}` reads page state, for example `document.querySelectorAll('[data-req]').length`.
- `browser_console` collects console errors and exceptions for diagnosis.
- Prefer one `browser_batch` for a complete walkthrough rather than a separate model round trip for every action.

## Optional reproducible scripts

Write Node scripts under workspace/verify/. When direct DOM assertions are unsuitable, combine them with browser_eval. Pure functions such as date or limit calculations may be tested with `node verify/xxx.mjs`. Use built-in Node functionality without installing dependencies. Verification results become delivery evidence.

## Delivery rhythm

- Quality is the goal: write the first version and immediately call publish_preview for a draft. Validate and visually review the draft, refine it, publish the final revision, bind acceptance records to that final revision, then present.
- In every visual review, inspect actual screenshots at 1440×900 and 1280×800, fix observed usability defects. Do not edit without looking at the result or repeatedly capture an unchanged state.
- If the user asks to continue, finish quickly or deliver, shorten refinement while keeping all hard checks green and both desktop screenshots sound.
- The present summary must identify implemented capabilities, remaining gaps and decisions requiring user confirmation.

## Change tasks

- Begin with declare_change_scope: target REQs, frozen REQs, allowed files and allowed new UI. Locked modules cannot change: module-lock blocks delivery. Ask the user to unlock dependent modules before modifying their files; never deliver contradictory behavior and seek an unlock afterward.
- Edit only the target module's relevant hunks. Write CHANGE.md with before→after behavior, confirmation of every unchanged requirement, locked-module checks and regression evidence.
- After publication, rerun affected acceptance and explain the changes to the user.

## Requirement acceptance: a delivery gate

- Every active REQ requires an acceptance assertion and a status=pass record in acceptance.json. All assertions must pass; artifacts need sha256; seedDate/buildHash/revision must be present. Records must bind to the final revision; stale records are rejected.
- Use real browser interactions. Prefer browser_batch for an entire walkthrough and record_acceptance_batch for multiple REQs. Screenshots or data-req tags alone are insufficient. Explain reset/preconditions, the actions performed and the observed values or value changes.
- Record each REQ as an independent atomic case with `record_acceptance`: startState including reset/initial conditions; at least two steps with reset first; expected; observed; at least one machine-comparable `{expected,actual,pass}` assertion; and artifacts exclusive to that REQ. The tool checks artifact existence and records sha256. Do not reuse one screenshot for multiple REQs; a third party must be able to reproduce the evidence.
- publish_preview reports missing acceptance assertions or failing records. Complete the required acceptance rather than deleting assertions or bypassing checks.

## Publication

1. publish_preview snapshots workspace into an immutable revision and runs hard checks.
2. It returns `{revision, buildHash, ok, checks, failedChecks}`.
3. On failure, follow fixHint, repair and publish again. Repair the same issue at most twice; if it persists, stop and report it. Draft publication is outside the final-publication budget.
4. On success, tell the user the revision, check results, core functionality and known limitations.

## Present

`present {summary, files}` declares final files, normally index.html plus required styles.css, module/app files and assets. User confirmation marks that revision verified.

## Feedback iteration

- Read existing files and README, change the parts relevant to the feedback, retain confirmed behavior and publish a new revision.
- Keep requirements synchronized through the structured IR change protocol; frozen requirements require explicit user confirmation and the declared change scope before edits.
- Do not rewrite the application unless the user explicitly requests it.
