# AISEP engineering templates

The December 16, 2026 working edition contains 59 English references. [Browse by use case](template_catalog.md) or [review the decision and counterexample for each template](PPT_tables.md). The [practice library](practices/README.md) supplies short, scoped defaults. [Project knowledge](../project_knowledge/README.md) preserves individual projects’ source material and decisions.

## How to use a passage

1. Start with the user’s exact request, stated exclusions and previously accepted choices. Preserve the language and units of the project. Search the English sources using English or Chinese terms.
2. Match a decision or check to one operation. A project may use several references. For example, a material order can combine an [inventory hold](inventory_management_template.md), a [review step](enterprise_workflow_app_template.md) and a [payment reconciliation](financial_reporting_template.md). Link each to the same order and check its individual effects.
3. Treat example names, quantities, deadlines, roles and suggested filenames as illustrations. The **Required Inputs / Expected Fields** heading is retained for adapter compatibility. It describes topics to check if relevant. A missing optional topic creates no obligation to collect it.
4. Explain unresolved decisions that affect the result. Keep reversible defaults separate from the user's requirements. Only ask about missing business choices that matter for the next action.
5. Try a positive case, an exception and an unaffected control on the working prototype. Preview how a new rule changes existing data. Generation and delivery follow the project's existing approvals.

## Authority and maintenance

- The working Markdown and [registry](registry.json) are the sources for the directory and clause retrieval. The content hash identifies the exact file. Authorized local working copies retain precedence when published. The [catalog](catalog.json) projects registry metadata.
- Each worked example is authored for AISEP. The [practice references](practices/2.0.0.json) explain the scope of specific external sources. The examples carry no certification, legal approval or claim of external endorsement. Existing unknown source and license statuses remain explicit.
- The [template index](../server/knowledge/template-index.mjs) indexes all 59 read-only references and operational sub-clauses for Module A and Module B/C guidance assembly. Decision rules, worked examples, boundary checks and change reviews support judgment. They do not execute code. The legacy consumption labels describe separate pack coverage.
- Immutable releases, checker fixtures, legacy mappings and archived case baselines remain independent. Never edit a named release in place. Preserve prior bytes and verify the source hash, affected field mapping, old pins, counterexamples and both search languages before changing the working edition. Changed source identities can require review of earlier approvals.
- Mobile material remains available only for explicit scope review. The active product target is a desktop browser. No additional platform is implied by a search hit.

The [audit and test record](../../proposal/evidence/2026-12-16-english-library/receipt.md) identifies the prior content, checks and limitations. The team owns future revisions. No example or automated review constitutes human sign-off.
