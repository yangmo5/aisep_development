# Review cases for the English template library

The 33 links below point to individual passages in 12 of the 59 [engineering templates](../../../code/software_engineering_templates/template_catalog.md). The [practice register](../../../code/software_engineering_templates/practices/README.md) contains the shorter defaults for intake. This document is a review aid. The cases describe expected behavior under the stated conditions. To record a pass, supply an independent observation from the project under review. For the library checks actually performed, see the [evaluation record](receipt.md).

## Identity, history and decisions

| Passage | Check with a working example | Boundary or counterexample |
| --- | --- | --- |
| [Repeated names](../../../code/software_engineering_templates/crud_admin_system_template.md#repeated-names) | Sort two customers with the same name. Edit one address and reopen both. | A requested bulk edit has a different target set. |
| [Concurrent edits](../../../code/software_engineering_templates/crud_admin_system_template.md#concurrent-edits) | Save two edits to the same revision. Compare the accepted value and the recoverable draft under the chosen conflict policy. | Changes to independent records can both succeed. |
| [Roster snapshots](../../../code/software_engineering_templates/data_model_template.md#roster-snapshots) | Replace a member tomorrow. Under a fixed roster, today's attendance denominator stays unchanged. | A live membership report may use the revised roster. |
| [Ordered occurrences](../../../code/software_engineering_templates/data_model_template.md#ordered-occurrences) | Add the same song twice. Move the second occurrence and reopen the list. | Removing one occurrence must preserve the other and the source song. |
| [Attendance by date](../../../code/software_engineering_templates/data_model_template.md#attendance-by-date) | Record attendance only for an afternoon session. Recheck the morning session. | An unmarked entry need not count as an absence. |
| [Recursive relationships](../../../code/software_engineering_templates/data_model_template.md#recursive-relationships) | Traverse two branches with identical labels. Test the requested depth and a proposed cycle. | A shared descendant can be valid in a model with multiple parents. |
| [Published revisions](../../../code/software_engineering_templates/internal_knowledge_base_template.md#published-revisions) | Publish revision two. Reopen a link pinned to revision one. | An explicitly current link may follow revision two. |
| [Independent reviews](../../../code/software_engineering_templates/security_review_template.md#independent-reviews) | For blind scoring, inspect what each reviewer sees before and after the reveal, including exports. | A missing score differs from a score of zero. |
| [Posts and replies](../../../code/software_engineering_templates/web_application_template.md#posts-and-replies) | Reply to one thread. If removal hides the thread, check list, search, detail and reply visibility together. | A reader can have different rights from the author. Check the requested nesting depth. |

## Quantities, records and reconciliation

| Passage | Check with a working example | Boundary or counterexample |
| --- | --- | --- |
| [Readings and increments](../../../code/software_engineering_templates/data_dashboard_template.md#readings-and-increments) | Under a cumulative meter policy, readings of 12 and 17 give a difference of 5. Correct the first reading and recompute. | With no baseline, the first reading alone does not establish consumption. |
| [Daily goals and reminders](../../../code/software_engineering_templates/data_dashboard_template.md#daily-goals-and-reminders) | Log two 250 ml drinks. Change a goal from 2,000 to 1,500 ml. The total stays at 500 ml and 1,000 ml remain. | Test midnight and disabled reminders. Document delivery limits when the browser closes. |
| [Table reconciliation](../../../code/software_engineering_templates/data_pipeline_template.md#table-reconciliation) | Reconcile repeated keys and count every input row once. Read the export back. | Identifiers `07` and `7` may be distinct. Joining two pairs of duplicates can produce four rows. |
| [Row imports](../../../code/software_engineering_templates/data_pipeline_template.md#row-imports) | Interrupt and retry an import. Compare accepted, rejected and deferred rows with a clean run. | The owner decides whether one bad row invalidates the batch. |
| [Dependent quantities](../../../code/software_engineering_templates/domain_modeling_template.md#dependent-quantities) | Scale 300 g for four portions to 450 g for six, then back to 300 g. | A fixed charge may stay unchanged. An estimate alone creates no hold. |
| [Amounts and rounding](../../../code/software_engineering_templates/domain_modeling_template.md#amounts-and-rounding) | For two units at 1.235, rounding half up to cents gives 2.48 per-unit first or 2.47 per-line first. Compare the agreed value with the export. | A saved quote can retain the earlier price when a new estimate changes. |
| [Decimal measures](../../../code/software_engineering_templates/domain_modeling_template.md#decimal-measures) | Save a fractional distance, reload it and compare the unit and precision with the export. | A missing reading differs from zero. Two display decimals imply no currency. |
| [Weighted allocations](../../../code/software_engineering_templates/financial_reporting_template.md#weighted-allocations) | Split 101 units equally under largest remainder with fixed tie order. Check 34, 34 and 33 after sorting. | Zero total weight needs a separate policy. Reordering a view must preserve settled amounts. |
| [Personal ledger](../../../code/software_engineering_templates/financial_reporting_template.md#personal-ledger) | Edit a receipt and check the affected month and the following month. | An empty month and a month with equal income and spending have different evidence. |

## Capacity and changes of state

| Passage | Check with a working example | Boundary or counterexample |
| --- | --- | --- |
| [Booking intervals](../../../code/software_engineering_templates/enterprise_workflow_app_template.md#booking-intervals) | Under half-open intervals and no buffer, end a booking at 10:00 and start another then. | A one-minute overlap can exceed capacity in one room while a second room remains free. |
| [Capacity and waiting lists](../../../code/software_engineering_templates/enterprise_workflow_app_template.md#capacity-and-waiting-lists) | Contest the last seat. Cancel its allocation and check the other performance. | With automatic promotion, a repeated cancellation must not promote a second person. |
| [Guarded workflow](../../../code/software_engineering_templates/enterprise_workflow_app_template.md#guarded-workflow) | Return a submission for correction, retain the prior decision and try the permitted next action. | A refusal can require its own incident record without advancing the case. |
| [Material reservations](../../../code/software_engineering_templates/inventory_management_template.md#material-reservations) | Start with 12 on hand and 5 held. Issue 2 against the hold. Under the simple policy, 10 remain on hand, 3 held and 7 available. | Release the remaining 3 twice. Availability must stop at 10. |
| [Lot lineage](../../../code/software_engineering_templates/inventory_management_template.md#lot-lineage) | Split a batch and trace one package back to the source, then trace all outputs forward. | Exclude an unrelated lot with the same name. Record agreed loss separately. |
| [Loans and returns](../../../code/software_engineering_templates/inventory_management_template.md#loans-and-returns) | Return one of two identical-looking items and reopen both loan records. | Repeating the same return must not create another available item. |

## Interactive views and media

| Passage | Check with a working example | Boundary or counterexample |
| --- | --- | --- |
| [Time-based annotations](../../../code/software_engineering_templates/ui_ux_flow_template.md#time-based-annotations) | Select a segment, seek elsewhere, reopen and play the same interval. | A replacement recording with the same name can have a different timeline. |
| [Geometry and scale](../../../code/software_engineering_templates/ui_ux_flow_template.md#geometry-and-scale) | A 3 by 4 Cartesian displacement measures 5 units at both zoom levels. Undo and reload. | A projected route may need a different distance rule. |
| [Image annotations](../../../code/software_engineering_templates/ui_ux_flow_template.md#image-annotations) | Move one of two nearby marks after zooming. Reopen and compare both source coordinates. | Replacing the image needs an explicit decision about existing marks. |
| [Board movement](../../../code/software_engineering_templates/ui_ux_flow_template.md#board-movement) | Move one card with the keyboard and verify its destination after refresh. | A refused move preserves order. A dashboard alone implies no move action. |
| [Print layout](../../../code/software_engineering_templates/ui_ux_flow_template.md#print-layout) | Fill one sheet plus one label. Check the page break and the source identity of every label. | A browser preview cannot establish physical cut alignment. |
| [Visual comparison](../../../code/software_engineering_templates/ui_ux_flow_template.md#visual-comparison) | Move the divider to both ends and the midpoint. Compare the same landmark. | With one image missing, avoid pairing it with a different subject. |
| [Reveal and reset](../../../code/software_engineering_templates/ui_ux_flow_template.md#reveal-and-reset) | Reveal a card and advance to one with the same prompt. Check its starting face and saved answer. | Revealing an answer alone cannot establish recall. |
| [Local media preview](../../../code/software_engineering_templates/ui_ux_flow_template.md#local-media-preview) | Switch between two files with the same name. Verify the selected file controls playback. | Explain how to reopen a source if the browser retained only its metadata. |
| [Source and preview](../../../code/software_engineering_templates/ui_ux_flow_template.md#source-and-preview) | Correct incomplete markup rapidly. Compare the latest preview with the saved source after reopening. | A late render of an older revision must not replace the latest preview. |
