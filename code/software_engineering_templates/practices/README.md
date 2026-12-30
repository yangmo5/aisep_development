# AISEP engineering practices

The [active edition](2.3.0.json) contains 24 short English references. The [Chinese display text](2.3.0.zh-CN.json) uses the same IDs. The [manifest](manifest.json) pins both digests. The December 30, 2026 edition (`2.3.0`) preserves all 18 prior entries (`1.0.0`–`2.2.0` remain immutable for existing pins) and adds six general software knowledge references: `identity-profile`, `author-display`, `search-filter`, `entry-feedback`, `historical-state`, and `import-preview`.

## How to apply a practice

1. Start with the user’s own words, exclusions and recorded decisions. Select guidance for the operation under discussion. An explicit project choice takes precedence. Leave a material business decision open if the available evidence cannot settle it.
2. The [intake selector](../../server/knowledge/practices.mjs) sends only applicable guidance and limits in English. The example values, links and checks stay out of the first-turn practice text. Disabling automatic practices allows an empty selection. [Operation matching](../../server/knowledge/operation-topics.mjs) also locates longer template passages when a search is requested.
3. On new single-turn projects, validated field metadata can add or suppress guidance before the project snapshot is saved. This local pass does not repeat the first model call or rewrite an installed edition. Confirm the result on a working copy using the project’s own units, identities and policies. Try one permitted action, one boundary or refusal and one unaffected record. Record any change that should remain after reopening. A reminder to test something does not establish a passing result.
4. Review the prototype before generating production software. A subsequent requirement can make an earlier suggestion inapplicable. The installed edition remains traceable. Replacing the shared edition grants no permission to migrate data or change an accepted specification.

### Product review retrieval

[Product review](../../server/knowledge/decision-guidance.mjs) starts with the original request. The [retriever](../../server/knowledge/product-review-retrieval.mjs) reuses the operation selector, separates excluded features from active work and gives direct matches priority within a four-practice limit. Denying a participant access can establish a read boundary. A removable filter alone cannot.

Short Chinese or English concepts from the draft can suggest a practice when the request supports the same operation or object. Distinctive words from both published titles and scopes share a practice ID across languages. Guidance can help connect phrases to the request. A repeated noun or an ID alone provides insufficient evidence. Word overlap can still confuse an object with an operation, especially across languages. For example, a date can label a file without scheduling anything.

Every review checks the first operation and open decisions. Conditional checks use the request, selected practices or corroborating signals. Counting and comparisons can trigger a quantities check without assuming allocation or a scoring policy. A single draft claim about a deadline or undo action cannot introduce that check on its own. Form validation and retry behavior stay with implementation review.

Practices marked `reviewOnly` help identify issues to check. A `decisionBasis` requires matching scope in the original request and a maintained basis. The recommendation path still verifies the actual first option. Recording an answer requires the user's choice.

`productReviewContext(text, { concepts })` returns `{ practices, checks, trace }`. The review request uses `practices` and `checks`. The developer view uses the `trace` array, with `id`, optional `version`, display-ready `title`, `purpose`, `status`, and optional `reason`. A supplied candidate uses `check`, while a supplied basis for the first option uses `recommend`. The trace lists supplied references and meaningful exclusions. The [retrieval module](../../server/knowledge/product-review-retrieval.mjs) keeps detailed matches and items left out by the practice limit in `diagnostics`.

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
| `game-scoring-rules` | Confirm the threshold and tie rule when they change the outcome. | Free counts, house rules and other sports do not inherit this decision. |
| `concurrent-edits` | Detect a stale revision or a contested slot at commit time. | Independent appends may both be valid. |
| `identity-profile` | Separate host auth from scoped business profiles and default avatars. | Anonymous submission boxes and single-user tools expose no member profile. |
| `author-display` | Resolve author attribution by stable actor key within authorized reads. | Anonymous views never leak creator IDs or avatars; live vs snapshot is a policy choice. |
| `search-filter` | Enforce row and field access on the server independent of clearable UI filters. | Clearing a personal or status filter never reveals restricted or pending records. |
| `entry-feedback` | Distinguish submission receipts from confirmed readback and preserve input on refusal. | A post-write readback failure retries reads only without resubmitting the command. |
| `historical-state` | Separate existing stock/historical records from future operations at the effective boundary. | Missing provenance stays unknown instead of being fabricated as historical truth. |
| `import-preview` | Dry-run preview valid, duplicate, and malformed rows before confirming writes. | Single-record entry needs no import wizard; conflicts never overwrite silently. |

The [33 operation checks](../../../proposal/evidence/2026-12-16-english-library/review-matrix.md) pair individual template passages with a worked condition and a counterexample. Use them to review which assumptions can transfer to a new project.

### Worked review

A customer wants to estimate materials for a batch and explicitly excludes stock changes. Use the [dependent quantities reference](../domain_modeling_template.md#dependent-quantities). Keep the result a calculation. Do not reserve anything. If the customer later requests a hold, distinguish its identity from a quote and check [partial consumption and release](../inventory_management_template.md#material-reservations). Treat the worked numbers as a test of the chosen policy. The inventory owner decides whether a shortage allows partial fulfillment.

## Evidence and maintenance

[The active entries](2.3.0.json) identify their public references under `sources`. The `basis` field explains which concept a source supports and which choices remain local. A database example imposes no database choice. A design example grants no accessibility certification. See the [source check](../../../proposal/evidence/2026-12-16-english-library/references.json) and [evaluation record](../../../proposal/evidence/2026-12-16-english-library/receipt.md) for limitations.

- [1.0.0](1.0.0.json), [1.1.0](1.1.0.json), [2.0.0](2.0.0.json), [2.1.0](2.1.0.json), and [2.2.0](2.2.0.json) retain their original content and digests so existing project pins keep resolving. The [historical 1.2.0 candidate](1.2.0.json) remains unpublished. Its [offline checklist](review.mjs) serves the earlier experiment only. The current selector does not publish this candidate.
- Review a change when a repeated failure appears, a cited source changes, a decision boundary moves, or a renderer, compiler or unit convention changes. Record the owner, reason, prior revision, source locators, tests, unknowns and rollback plan. Feedback is evidence for team review. It cannot publish itself.
- Prepare the next complete English edition and a separate Chinese display file. Preserve IDs for continuing practices and use a new version for every changed edition. Keep examples free of project data and benchmark answers. Verify source titles, scope, exceptions, checks and both translations. Keep the old files available for existing pins.
- Check edition impact against historical pins and project-local adaptations (`code/server/knowledge/practice-adaptation.mjs` and `code/server/core/kernel-knowledge-library.mjs`) before updating `manifest.json`.

Run these checks from `code/`:

```powershell
node --test kernel/test/product-review.test.mjs kernel/test/guidance-pack.test.mjs kernel/test/kernel-library.test.mjs studio-prototype/tests/guidance-library-ui.test.mjs
npm test
```

Compute each digest as SHA-256 of the UTF-8 bytes from `JSON.stringify` after parsing the file with Node. Preserve key order. Record the new edition and display digests in the manifest, change `current`, and keep previous pins resolvable. Restart an isolated Studio process and check a positive request, an explicit exclusion, a follow-up, a local published override and the two supported languages. Review the version shown by the clarification card. To roll back, point `current` to the retained edition and retest selection, display and compilation together. Preserve any intervening edition still cited by a project.
