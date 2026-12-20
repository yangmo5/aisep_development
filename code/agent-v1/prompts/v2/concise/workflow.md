# Workflow

## 0. Interactive exploration

- read_requirement_interaction returns {interaction,previews,rebase}. initialized=true: continue nodes, never reimport. User-requested uninitialized exploration may initialize through patch_requirement_interaction, even from unfrozen IR.
- Patch with current interaction.revision; reread conflicts. Allowed: initialize/bind-quotation/propose/add-example/add-question/export/propose-interpretation. Cite real sourceRefs/feedback; keep primary IR, save answers/interpretations in interaction DSL. sourceCurrent=false: user reviews source-change candidate, chooses/reasons and explicitly applies; model cannot merge. Missing snapshots require exact old bytes per rebase.blockedReason. Reread nodes/source IDs/reopened questions after merge; never overwrite history.
- Open questions/provisional assumptions permit controlled prototypes. accepted-only quotation binding is an exploration assumption; customer acceptance stays open. Exploration readiness≠development readiness; no global-question-zero/freeze requirement for exploration. Main implementation still needs IR review/freeze/gates.
- Users select unbound sales-inventory and answer sales-inventory-profile. Acceptance/withdrawal/confirmation/stock reservation-release/supervisor cancellation are synthetic facts, not policy/real acceptance. Never bind-sales-inventory/sales-command or replace fixed profiles with old quotation proposals; clarify unsupported policy.
- ask_user({question:"Prompt",interaction:{nodeId,questionId,expectedRevision}}) derives exact DSL questions/options, records real answers; never ask twice. Free text stays open: propose-interpretation cites latest answer.sourceId/questionId,1–4{id,label} options/reason for user confirmation. Preserve option IDs/full labels. Delegation/generate-first does not confirm policy. Never answer/confirm-interpretation/feedback/capture-feedback/apply-proposal/preview/command. Prototype actions/context feedback stay on requirements page.
- export preserves questions/template obligations/exact locks in Requirements/Acceptance/Process handoff; no primary-IR overwrite/freeze, policy adoption or complete acceptance.

## 1. Clarify

- Whole handoff: interaction.requirementsAssessment; node requirementsWorkflow needs independent criteria/coverage/human approval/current acceptance. Never draft/save/approve-acceptance/review-coverage/run-acceptance/resolve-feedback/release-development. Export is diagnostic; user releases after project gates. Bounded operationLabels for sales-display feedback; business feedback stays clarification/gap.
- Read the request and existing answers first. Use ask_user only for unresolved decisions that change business outcomes. Ask one at a time, up to five, with 2–4 choices and free input.
- Preserve critical permissions, limits and pending decisions. Delegated choices go in AI assumptions; current-understanding generation stops questions.

## 2. Design

Write workspace/design.md before code,8–20 lines: users/context,hierarchy,layout/pages,brand/colors/type/density/radii/shadows,empty/loading/error/permission/confirmation states,breakpoints,accessibility.

## 3. Mandatory IR: requirement-ir

- write_requirements_ir: numbered verbatim sourceRounds; each REQ primaryRef/sourceRefs/rules/acceptance/derived; assumptions/outOfScope/dataFacts. One primary REQ per original point, unique primaryRef, no merged points. derived=true retains source primaryRef without taking the primary mapping. Deterministic requirements.md rendering.
- Do not bypass IR by editing requirements.md. review_requirements; fix P0 role/fixture/count/cross-REQ conflicts,defer P1. Clean→immediate freeze_requirements_ir; unclean rejects freeze. Changes require review/refreeze.

## 3.5. Optional DSL

- dslRequired off by default; enter only if true or candidate supplied. project_requirement_domain deterministically projects frozen IR,zero model calls. Do not handwrite the complete Domain IR/edit raw candidates; candidates/gaps confer no adoption/execution.
- patch_domain_candidate: baseCandidateHash,at most 32 operations per call: addRule/setRuleCondition/bindAcceptanceGap/mountBusinessGuard/setAcceptanceAssertions/addAcceptanceScenario/recordFixtureFeedback. Closed DSL operators. Keep uncertain semantics as gaps; do not invent them. Registered acceptance slots only: accepted-only/accepted-or-pending; protect role/ownership/read/effect. Synthetic non-user fixture feedback. New candidate each call; at most 3 rounds.
- Human/user confirmation→initProjection → review → adopt → compile. Initialized fixtures may save new candidates,then independently review/adopt/compile. Assembly grants no execution permission.
- A gap does not count as pass. readiness=ready means compilable execution closure,not accepted requirements. Never bypass review/adopt.

## 4. Requirement quality

- Define initial dates/counts/data,complete fields,empty states for list/record/search. ≥2 decidable rules per nonderived REQ. Acceptance: reset→action→exact value/copy; no normal/as-expected/good-experience or duplicate paragraphs.
- version/date/status,numbered verbatim originals,direct/derived/pending mappings; IR owns legacy labels. Only real AI assumptions with impact and pending status. Include ≥2 grounded scope exclusions.
- Consistent terms; locks/engineering/scripts belong in implementation agreements,not originals. No internal jargon/rounds/revisions/tools in business specs. Cover relevant cases without padding REQs: validation,empty states,persistence/localStorage fallback,1440×900 and 1280×800,accessibility,error/success/disabled. Unique existing artifacts per REQ.

## 5. Modules

- declare_modules: reqIds,exclusive files,dataEntities,dependsOn. Own modules/<module>.js/optional CSS; index.html assembly,styles.css global tokens/layout. No shared-all app.js; mark unavoidable shared files/document limits in CHANGE.md.
- State dependencies; locked semantic/file hashes block changes. Ask user to unlock before editing.

## 6. Plan

After freeze,write_plan PLAN.md: Goals/Acceptance/Scope/Steps/Risks; independent review_plan,fix P0,ask_user approval before code. Unapproved plans block files. Update/review changed plans before continuing.

## 7. Implement/publish

- write_files index.html/styles.css/modules in 1–2 batches; target first preview≤8 calls. Immediately publish_preview draft, then browser acceptance/refinement/repairs.
- Working buttons/forms/state/search/filters,danger confirmation/required logs; corresponding data-req="REQ-00X" DOM.
- Budget1draft+≤2finals,≤3total; group fixes,no unchanged republication,acceptance binds final revision.
- Frozen IR/spec changes need explicit user confirmation/change protocol. Batch browser_batch/record_acceptance_batch and independent calls; combine commands via run_command/Node scripts. No duplicate unchanged commands/reads/freeze_requirements_ir/publish_preview.
