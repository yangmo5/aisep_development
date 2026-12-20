# Galaxy Phone Inspection Knowledge

The current target is a Web application for per-device appearance inspection of iPhones/iOS devices. Galaxy supplies hardware parameters and functional-test results as upstream context; the appearance agent examines photos and proposes findings, with mandatory human final approval. Existing independent reviews, senior conflict adjudication and per-device delivery remain part of the workflow.

The [knowledge manifest](knowledge.json) is `aisep-project-knowledge/1`, version `1.4.0`, with status `prepared-for-clarification`. It records explicit decisions, applicable candidate defaults, unresolved questions and source references. This status does not mean that the requirements are complete or adopted.

## Documents

- [Domain context](domain-context.md): source-backed background, recorded project decisions and interpretation boundaries.
- [Appearance scope](appearance-scope.md): iPhone-only scope, supplied hardware/function inputs, visual versus physical-test responsibilities and canvas targets.
- [Synthetic upstream fixtures](fixtures/ios-appearance-upstream-v2.json): six synthetic iPhone 13 units, a sourced Apple model profile and attributed simulated observations; no observed model results. The v1 fixture remains retained.
- [Input availability research](upstream-data-research.md): Apple public specifications versus unit access and Phonecheck upstream capabilities.
- [Research source register](upstream-research-sources.json): official source URLs, checked claims and limitations as of 2026-11-28.
- [Generation readiness](generation-readiness.md): verifiable specification and execution-evidence checklist.
- [Shared library guidance](../README.md): authority, maintenance and source-version rules.

## Source ownership

| Source | Role | Owner |
| --- | --- | --- |
| [Project knowledge manifest](knowledge.json) | Project decisions, proposed defaults and unresolved claims | Project knowledge |
| [ecoATM source ledger](../../agent-v1/server/cases/phone-inspection-v2/ecoatm-source-ledger.json) | Canonical clause text, page provenance, interpretations and separately labeled policies | Inspection case |
| [ecoATM supplied PDF](<../../paper/standard/ecoATM RPG Triage Grading Standards - LVL grades External Generic.pdf>) | Active grading source | Original supplied material |
| [CTIA supplied PDF](../../paper/standard/CTIA_Wireless_Device_Grading_Scales_Criteria_and_Definitions_V5.pdf) | Reference only; no adopted cross-standard mapping | Original supplied material |
| [Engineering template library](../../software_engineering_templates/README.md) | Reusable methods and candidate engineering defaults | Existing template maintenance service |

The ecoATM ledger uses source version `copyright-2021-unversioned`. The supplied document establishes a 2021 copyright year, not an explicit revision. Its PDF SHA-256 is `b4fef4fdc392117f9f462f93f26d43bded2a05a3b1fb028618603ed2ef877b99`.

## Engineering guidance selected for this case

The manifest selects `requirement_engineering`, `ai_agent_tool`, `compliance_evidence`, `data_model`, `test_plan` and `web_application`. These templates propose clarification, evidence integrity, persistence, backend authorization, independent acceptance and Web delivery practices. They do not establish Galaxy's organization-specific policy.

Record each used default with its template ID, version, full source hash, section and exact excerpt hash. Published working copies and immutable template packs are different artifacts. A version label alone is insufficient to identify mutable published content.

## Maintenance and handoff

Update source references and interpretations when source evidence changes. Retain the original material and previous snapshots. Review affected interpretations and candidate requirements before using the existing adoption flow. All current ecoATM ledger clause interpretations are marked `pending_review`; preserving the source ledger does not imply that these interpretations have been adopted.

Combine project knowledge and applicable engineering guidance into a candidate specification, then evaluate the same candidate revision through Prototype and Understanding. Required contracts and open dependencies are listed in [Generation readiness](generation-readiness.md).

This directory is prepared requirements context. It is not a complete specification, an adopted DSL revision, a generation run, a deployment record or a receipt proving that a Harness consumed these documents. Those artifacts must identify the exact sources actually used.

## Later requirements — multi-user independent review (2026-11-25)

The manifest version `1.2.0` records the later explicit project decision
`multi-user-independent-review`: independent user logins, two different authenticated
reviewers for each phone's required component outcomes, senior adjudication of
disagreement, evidence-version invalidation, auditability, per-device delivery and a
pending batch for unfinished phones. The original wording recorded in the manifest is
the continuation brief's English statement; the verbatim user message is not present in
this repository and must be preserved verbatim if it is supplied later.

Four engineering defaults complete that decision and are marked
`knowledge-derived-candidate` in the manifest. They are proposals, not user approval and
not adopted DSL:

- `phone-level-review-round` — one review round per phone, each reviewer recording all
  required component outcomes, instead of six separate assignments.
- `blind-independent-review` — hide the first opinion from the second until both submit.
- `senior-adjudication-separation` — the adjudicator must differ from both reviewers of
  that conflict; otherwise report the blocker.
- `component-basis-carry-forward` — invalidate only affected component opinions and
  carry an unchanged opinion forward only with exact basis pins and a recorded
  relationship.

These defaults must appear beside their content as `AI-decided` with origin and
rationale in the working Understanding, and must go through the normal scoped
candidate/adoption path before generation. The `enterprise-access-policy` unresolved
item now covers only company-wide SSO, tenant boundaries, enterprise directory
integration and departmental assignment policy beyond the local case; it does not negate
the local independent-account requirement.
