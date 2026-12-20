# Galaxy Phone Inspection Generation Readiness

This is a specification checklist, not a completed specification or a Harness consumption receipt. Every item below starts unverified. Mark an item complete only by linking a reviewable artifact and its verification result for an exact candidate revision. A document's existence, a template publication or a successful sample screen is insufficient evidence.

The [knowledge manifest](knowledge.json) and [domain context](domain-context.md) supply background and recorded decisions. Engineering templates may fill gaps with traceable candidates. A generation agent may implement specified behavior; it must not invent unresolved business semantics, physical facts, authorization policies or acceptance thresholds.

## Current appearance-only scope (2026-11-28)

This checklist applies prospectively to the [iPhone appearance scope](appearance-scope.md). This round prepares target artifacts and synthetic inputs; it does not require a pipeline rerun.

- [ ] Separate iPhone/iOS device eligibility from the Web application platform. Do not introduce an iOS native-app task or Android device scope.
- [ ] Bind supplied hardware parameters and functional-test facts to the correct device, session, source and upstream revision. Mark synthetic values explicitly and preserve unknown/not-provided values.
- [ ] Separate published model specifications from unit readings. Verify provider field meanings and test mappings; vendor LCD/Working values are not automatically ecoATM LCD/Power outcomes. Exclude vendor appearance opinions from agent inputs and independent-review evidence.
- [ ] Before a real provider integration, verify one authorized redacted export, its versions, access scope and schema. Prepared synthetic fixtures do not establish integration.
- [ ] Make the upstream contract known to AISEP before clarification; do not ask for already supplied CPU/GPU or power/display information again.
- [ ] Separate the appearance agent's image observations and candidate results from imported functions. Do not infer CPU/GPU, vibration, computer detection or failure to illuminate from a still image.
- [ ] Specify view coverage and physical-evidence dependencies. Missing views and unknown upstream functions have separate effects; unsupported Pinky Tool and SIM-tool facts remain unknown.
- [ ] Preserve the two independent reviewers, eligible senior adjudication of conflict and explicit human final approval for each device. No appearance result is released solely because the agent finished or two candidate opinions happen to agree.
- [ ] Pin device, upstream, image and standard bases for each agent proposal and review. Invalidate only affected dependent claims after a change, retaining history and validated carry-forward relationships.
- [ ] Distinguish an approved appearance report from an optional full RPG/Alpha grade. Do not emit the latter without the complete current supported basis.
- [ ] Keep prepared fixtures, scripted scenario expectations, observed agent outputs and accuracy evaluation data separate. Verify actual application behavior locally when the corresponding target artifact is edited.

## Source identity and candidate scope

- [ ] Identify the candidate requirements and DSL revision, content hash and relevant project decision IDs. Preserve original wording alongside English interpretations and record any unresolved semantic difference.
- [ ] Freeze the full project knowledge content, selected engineering templates, source state, versions and hashes. For each proposed default, retain its complete source section and excerpt hash, authority and affected requirement IDs.
- [ ] Pin the ecoATM PDF, ledger, source-page and clause identities. Record interpretation review and adoption status. Keep CTIA reference-only unless a new explicit decision changes that scope.
- [ ] Enumerate included behavior, exclusions, assumptions and unresolved questions. Link each unresolved item to affected requirements, acceptance checks and tasks.
- [ ] Present Prototype and Understanding for the same candidate revision. Record adoption through the existing working-version governance, including the exact source pins and accepted deviations. A source interpretation still marked `pending_review` must not be represented as adopted without evidence of the required review.

## Field and data semantics

- [ ] Specify each persisted or exchanged field: stable identifier, English meaning, type, nullability, requiredness, default, enumeration, unit, validation, source authority and write ownership. Distinguish absent, unknown, not applicable and negative values wherever behavior differs.
- [ ] Define device, batch, inspection and acquisition-session identities and relationships. Specify uniqueness, membership changes and how cross-device or cross-session evidence is rejected.
- [ ] Define original evidence, evidence revisions, observations, agent candidates, human decisions and derived reports separately. Specify content hashes, revision links, immutable fields, supersession and provenance.
- [ ] Specify which evidence supports each physical assertion and component judgment. Record unsupported measurement boundaries explicitly; do not create a numeric Pinky Tool size or infer a physical test from image pixels.
- [ ] Specify which values can be derived and the exact source clauses or accepted rules used. Define unknown and contradiction outcomes before implementing automatic classification or report assembly.

Required artifact: a field dictionary and relationship model with concrete valid, missing, unknown and invalid examples. Candidate names or example entities do not substitute for a field contract.

## State and revision behavior

- [ ] Provide transition tables for each workflow object. Define the actual state names, initiating actor, trigger, preconditions, resulting state, persisted effects and rejection outcome. Do not infer a state model from interface labels.
- [ ] Define when agent assessment may run, when human review is required, how a reviewer accepts or overrides a candidate, and which reason and provenance records each action requires.
- [ ] Define invalidation after changed evidence, observations or component candidates. State which reviews and grades become stale, which remain valid, and what re-review is required.
- [ ] Define compatible report assembly across components, including source version, device, inspection, session and current revisions. Preserve unknowns and contradictions explicitly.
- [ ] Define single-device delivery and batch aggregation independently. Include a batch with one deliverable device and another pending evidence or review.
- [ ] Define concurrent edits, stale writes, repeated requests, failed jobs and retries, including revision preconditions and machine-readable reason codes.

Required artifact: transition tables plus examples of accepted and rejected transitions, with the database changes and observable API result for each.

## API and authorization contracts

- [ ] Specify each backend operation: route or operation ID, input and output schema, validation, authentication, record scope, allowed state, revision precondition and transactional effects.
- [ ] Define errors for missing authentication, denied access, invalid input, unknown record, stale revision, incompatible evidence and unavailable dependencies. Give clients stable error codes and recovery behavior.
- [ ] Define request identity and idempotency scope for retryable mutations. Specify same-request replay, conflicting payload reuse, retention of request outcomes and concurrent duplicate handling.
- [ ] Provide an authorization matrix covering actions and data visibility. Identify trusted identity sources, ownership or tenant boundaries, reviewer permissions and any accepted separation-of-duties rule.
- [ ] Enforce permissions and state checks on the backend. Include direct API attempts that bypass the UI and attempts to access another principal's records.
- [ ] Resolve `enterprise-access-policy` for any production behavior that depends on it. An example engineering role or sample account cannot establish Galaxy's actual policy.

Required artifact: machine-readable API schemas and a permission matrix linked to requirements and executable allow/deny cases.

## Database and migration contract

- [ ] Specify the real database schema, keys, relationships, indexes, uniqueness and check constraints. Define transactions and concurrency rules that protect evidence, review and report integrity.
- [ ] Identify persistent storage ownership and configuration. Define storage for original evidence, its hashes and database references, including failure cleanup and integrity checks.
- [ ] Provide versioned migrations and the expected result for an empty database and a populated earlier schema. Record rollback or recovery behavior where applicable and preserve original evidence and revision history.
- [ ] Verify persistence through an application restart and database reconnect. Verify the populated-data migration using representative prior records and integrity assertions.
- [ ] Resolve deletion, retention and service-level questions before implementing automatic destructive behavior or asserting compliance with organization-specific limits.

Required artifact: schema, migrations, representative prior-data fixtures and reproducible persistence/migration results. Browser-only state is insufficient for the complete-software requirement.

## Independent acceptance

- [ ] Map every accepted behavior to a requirement, source clause or explicit project decision and an observable expected result.
- [ ] Derive grading expectations independently of generated implementation logic. Include source exceptions, compatible tuples, missing evidence, contradictions, unsupported physical boundaries and unresolved interpretations.
- [ ] Verify current-component human review, override reasons, evidence changes, stale review invalidation and report export eligibility through the backend.
- [ ] Verify independent device delivery and a batch that still contains pending devices. Check persisted state and exported content, not only the screen.
- [ ] Verify API authorization, idempotency, concurrent revision conflicts, database restart persistence and migration from populated prior data.
- [ ] Verify Web intake, evidence handling, assessment, review and report flows, including empty, loading, failure, unknown and stale states.
- [ ] Label standard illustrations as source fixtures. Keep software correctness results separate from model quality; do not claim an independent accuracy benchmark or numeric quality target without an accepted evaluation protocol and suitable held-out data.

Required artifact: an executable acceptance matrix with fixture provenance, independently established expectations, commands, results and identified gaps. A passing implementation-generated test oracle alone is insufficient.

## Task graph and execution input

- [ ] Decompose the adopted scope into tasks with stable IDs, owned files or artifacts, typed inputs and outputs, relevant specification fragments, acceptance checks and source hashes.
- [ ] List explicit predecessor and successor IDs for each node. Explain each dependency through the artifact or invariant it requires. Validate referential integrity, acyclicity and the order required for integration and database changes.
- [ ] Attach unresolved questions to dependent nodes. A blocked semantic contract must prevent its dependent implementation from running; independent nodes may proceed when their inputs and acceptance contracts are complete.
- [ ] Package the adopted specification and exact source snapshots as read-only execution input, using the existing task-package and Harness adapter boundaries. Do not rely on retrieval availability or a document path alone.
- [ ] Record what the actual Harness run consumed: run ID, task/package identity, specification revision, source and template hashes, staged input identities, adapter configuration and execution result. Reconcile the receipt with the frozen candidate context.
- [ ] Link task outputs and verification results to their input revision. Invalidate or re-evaluate dependent tasks when their contracts change.

Required artifact: a validated DAG, task packages and a consumption receipt from the actual run. Preparing context does not satisfy the consumption check.

## Complete software delivery

- [ ] Package frontend, backend, database migrations and evidence storage integration together with explicit runtime configuration and secret references.
- [ ] Provide reproducible install, configure, migrate, start and health-check instructions. Define the supported environment and external model dependencies without embedding credentials.
- [ ] Exercise the packaged system against a real database through its Web interface and API. Retain the executed revision, command results and observable persistence and health evidence.
- [ ] Record deployment outcome, operating limits, remaining questions and recovery instructions. Distinguish successful deployment from accepted model quality or commercial acceptance.

Required artifact: a deployable package and a reproducible delivery record. A representative UI preview is a review artifact, not evidence that the complete application has been generated or deployed.

## Readiness decision

For each task, record `ready`, `blocked` or `unverified` as a checklist assessment, its evidence references, unresolved dependencies and reviewer. These labels describe this readiness assessment; they do not define or modify the application's DSL lifecycle.

Generation may proceed only for tasks whose required contracts are determined and adopted through the existing services. Retain unresolved facts as unresolved. Claims about compliance, model accuracy, production authorization, retention or performance require the specific evidence identified above.

## Multi-user review contracts (added 2026-11-25)

The later `multi-user-independent-review` decision and its four knowledge-derived
defaults add contracts this checklist now requires before generation:

- [ ] Account and role contract: local accounts, session-derived actor identity, enabled/disabled state, role capabilities for operator, reviewer, senior adjudicator and administrator. Do not treat a client-supplied role or reviewer name as authentication.
- [ ] Review-round contract: one phone-level round per current assessment/evidence basis, two distinct authenticated reviewers, per-component outcomes, mandatory reason, unique principal-per-basis constraint, waiting state after the first opinion.
- [ ] Conflict and adjudication contract: explicit conflict state, senior authorization, binding to the exact current conflict and its two opinions, required rationale, separation from both reviewers, preserved original opinions and agent candidate.
- [ ] Evidence invalidation contract: which component opinions and report eligibility become stale, which unchanged opinions may be carried forward with exact basis pins, and how the carry-forward relationship is recorded.
- [ ] Per-device delivery and batch contract: eligible device delivery while other devices remain pending, current-versus-historical report freshness, and the batch summary that explains each pending device.
- [ ] Auditable history contract: actor, action, subject, basis revision, before/after identity and outcome for every review, invalidation, adjudication, report and delivery event.

These are required specification content. Their existence here does not satisfy them;
each must be adopted in the working revision and then verified against the generated
application.
