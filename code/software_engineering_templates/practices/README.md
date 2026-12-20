# AISEP engineering practices

The [active edition](2.1.0.json) contains 17 short English references. They address decisions that recur across applications. Each entry includes the situation, guidance, exceptions, a concrete check and the limits of its sources. The [Chinese display text](2.1.0.zh-CN.json) is keyed by the same IDs. The [manifest](manifest.json) binds both files to their own digests. Publication is team maintained. The December 19, 2026 edit adds result visibility and revises record identity, monetary boundaries and handoffs. Earlier entries retain their review dates. The scope and checks are project guidance. This edit retains the existing source list without a new external source audit. No individual human approval is recorded.

## How to apply a practice

1. Start with the user’s own words, exclusions and recorded decisions. Select guidance for the operation under discussion. An explicit project choice takes precedence. Leave a material business decision open if the available evidence cannot settle it.
2. The [intake selector](../../agent-v1/server/knowledge/practices.mjs) sends only applicable guidance and limits in English. The example values, links and checks stay out of the first-turn practice text. Disabling automatic practices allows an empty selection. [Operation matching](../../agent-v1/server/knowledge/operation-topics.mjs) also locates longer template passages when a search is requested.
3. On new single-turn projects, validated field metadata can add or suppress guidance before the project snapshot is saved. This local pass does not repeat the first model call or rewrite an installed edition. Confirm the result on a working copy using the project’s own units, identities and policies. Try one permitted action, one boundary or refusal and one unaffected record. Record any change that should remain after reopening. A reminder to test something does not establish a passing result.
4. Review the prototype before generating production software. A subsequent requirement can make an earlier suggestion inapplicable. The installed edition remains traceable. Replacing the shared edition grants no permission to migrate data or change an accepted specification.

## What each entry contributes

| Practice ID | Decision or observation | Counterexample to preserve |
| --- | --- | --- |
| `scoped-visibility` | Check rows and fields separately, including aggregate-only access | A reader gets the total and the underlying line items |
| `form-errors` | Keep valid values while correcting the field that failed. | A zero value can be meaningful. A placeholder supplies no lower bound. |
| `board-move` | Provide an accessible action for a permitted card move. | A reporting dashboard has no implied move action. |
| `stock-retry` | Compare inventory and response after retrying one identifiable intent. | Two identical quantities may belong to distinct purchases. |
| `money-boundaries` | Apply the declared currency scale, rounding stage and threshold. | A loyalty point, reading or price description can have a different type. |
| `guarded-transitions` | Check actor, object, state and allowed effects together. | Recording a discrepancy may be necessary even when the case cannot advance. |
| `stock-consistency` | Reconcile all sides of a movement using the declared keys and units. | Inspection or quotation alone can leave the stock unchanged. |
| `change-history` | Compare affected and unaffected records under the new rule. | A requested live recalculation may change older entries. |
| `interval-policy` | Check the date, resource, endpoints and capacity of a booking. | A second resource or shared capacity may permit the same time. |
| `record-identity` | Bind one edit to the selected record after sorting. | A requested bulk edit intentionally has multiple targets. |
| `reserve-release` | Distinguish estimated need, active hold, consumption and release. | Releasing a consumed quantity again would invent stock. |
| `allocation-total` | Verify recipients, rounding and the sum of shares. | A zero weight total needs an agreed allocation policy. |
| `snapshot-membership` | Connect each event to the relevant roster and exemptions. | A live directory may legitimately follow later changes. |
| `anchored-segments` | Anchor a mark to the correct image, recording or text revision. | A replacement file can share its predecessor’s name and have different content. |
| `table-reconciliation` | Account for every input row, key and difference. | Two rows on each side of a join can produce four apparent matches. |
| `coordinate-units` | Verify geometry in source units across zoom and editing. | A trend chart has no implied editable geometry. |
| `concurrent-edits` | Detect a stale revision or a contested slot at commit time. | Independent appends may both be valid. |

The [33 operation checks](../../../proposal/evidence/2026-12-16-english-library/review-matrix.md) pair individual template passages with a worked condition and a counterexample. Use them to review which assumptions can transfer to a new project.

### Worked review

A customer wants to estimate materials for a batch and explicitly excludes stock changes. Use the [dependent quantities reference](../domain_modeling_template.md#dependent-quantities). Keep the result a calculation. Do not reserve anything. If the customer later requests a hold, distinguish its identity from a quote and check [partial consumption and release](../inventory_management_template.md#material-reservations). Treat the worked numbers as a test of the chosen policy. The inventory owner decides whether a shortage allows partial fulfillment.

## Evidence and maintenance

[The active entries](2.1.0.json) identify their public references under `sources`. The `basis` field explains which concept a source supports and which choices remain local. A database example imposes no database choice. A design example grants no accessibility certification. See the [source check](../../../proposal/evidence/2026-12-16-english-library/references.json) and [evaluation record](../../../proposal/evidence/2026-12-16-english-library/receipt.md) for limitations.

- [1.0.0](1.0.0.json) and [1.1.0](1.1.0.json) retain their original bilingual arrays, guidance and digests. The [historical 1.2.0 candidate](1.2.0.json) remains unpublished. Its [offline checklist](review.mjs) serves the earlier experiment only. The current selector does not publish this candidate.
- Review a change when a repeated failure appears, a cited source changes, a decision boundary moves, or a renderer, compiler or unit convention changes. Record the owner, reason, prior revision, source locators, tests, unknowns and rollback plan. Feedback is evidence for team review. It cannot publish itself.
- Prepare the next complete English edition and a separate Chinese display file. Preserve IDs for continuing practices and use a new version for every changed edition. Keep examples free of project data and benchmark answers. Verify source titles, scope, exceptions, checks and both translations. Keep the old files available for existing pins.
- Use the [impact preview](../../agent-v1/scripts/practice-impact.mjs) against an authorized review copy with a `projects` directory. It compares title, scope, guidance, exceptions, checks, basis and sources for installed references. `review` calls for a comparison. `no-practices` means there is no installed practice to compare. Resolve `unverified` or a missing bundle before making a claim. This preview does not enumerate every historical release, model invocation or deployment.

Run these checks from `code/`. Supply the actual paths of the review copy and candidate when previewing a proposed edition.

```powershell
node --test test/english-libraries.test.mjs test/template-mapping.test.mjs test/practice-defaults.test.mjs test/practice-applicability.test.mjs test/clarification-card.test.mjs
node agent-v1/scripts/practice-impact.mjs $reviewCopy $candidateFile
npm test
```

Compute each digest as SHA-256 of the UTF-8 bytes from `JSON.stringify` after parsing the file with Node. Preserve key order. Record the new edition and display digests in the manifest, change `current`, and keep previous pins resolvable. Restart an isolated Studio process and check a positive request, an explicit exclusion, a follow-up, a local published override and the two supported languages. Review the version shown by the clarification card. To roll back, point `current` to the retained edition and retest selection, display and compilation together. Preserve any intervening edition still cited by a project.
