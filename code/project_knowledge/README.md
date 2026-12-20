# AISEP Project Knowledge

This library preserves project background, supplied domain sources, explicit project decisions, candidate defaults and unresolved questions. The [catalog](catalog.json) identifies maintained projects.

## Library responsibilities

| Library | Responsibility | Examples |
| --- | --- | --- |
| [Software engineering templates](../software_engineering_templates/README.md) | Reusable engineering guidance across projects | Clarification, data contracts, authorization, task breakdown, tests and delivery checks |
| Project knowledge | Facts and decisions belonging to a particular project | Galaxy inspection scope, supplied standards, active-standard decision and pending business policies |

Keep common engineering methods in the template library. Keep supplier documents and project-specific rules here as references to their owning sources. Do not create a second copy of an inspection rule in a generic template. Neither library replaces adopted requirements, executable specifications, application data or execution evidence.

## Authority and provenance

Identify the authority behind each candidate requirement.

| Authority | Meaning | Boundary |
| --- | --- | --- |
| Original source | Verbatim user wording, supplied evidence or an identified source document | Preserve the original bytes and locator. An English interpretation does not replace the source |
| Explicit project decision | A recorded choice by the user | Preserve the decision ID, original wording and English interpretation |
| Source interpretation | A traceable interpretation of a particular clause | Retain review status and unresolved ambiguity separately from the original clause |
| Knowledge-derived candidate | An applicable engineering default proposed for this project | Retrieval, publication and display do not establish user agreement or adopted DSL |
| Unresolved question | A missing fact or decision that affects behavior or a claim | Identify affected requirements and tasks. Do not let a generation agent invent the answer |

Reuse recorded decisions before asking the same question again. Explain conflicts explicitly. A project deviation can change project behavior, but cannot change what a pinned supplier standard says or justify an unchanged compliance claim.

## Versioning and maintenance

Record the project knowledge schema, project ID and version together with a content hash. For every external source, record its identity, exact file hash, source version or an explicit unversioned designation, page or section locator, extracted-text hash and interpretation review status. A copyright year alone is not a source revision.

Maintain reusable template guidance in the existing template service. A published working copy is mutable. Freeze its full content, template ID, version, source state and content hash when preparing a candidate. Immutable template-pack references must resolve the exact ID, version and bundle hash. Do not substitute a later release when a pinned release is missing.

When knowledge changes, prepare a new candidate context and identify the affected requirements. Preserve previous source snapshots, original user material and adopted DSL identities. Apply changes through the existing working-version and adoption services. Editing a knowledge file must not silently mutate an adopted specification.

## Generation boundary

Knowledge prepares the requirements discussion and specification. Before a dependent task is generated, the candidate must define its field semantics, API contracts, state transitions, authorization rules, database changes, acceptance checks and task dependencies. Unknowns may block only the affected tasks when independent task contracts are complete.

A prepared snapshot is not proof that a model or Harness received it. Keep a separate consumption receipt connecting the actual execution input to its specification revision and source hashes. Software correctness, model quality and production acceptance require their own evidence.

## Reviewing an English interpretation

Start from a source revision that can be reopened. Preserve the original language, units and locator alongside the English interpretation. A translation should retain the actor, scope, exclusions, obligation and strength of the original wording. Keep examples distinct from limits. An approximate target is still approximate after translation.

| Review question | Evidence to retain | Reason to leave the item open |
| --- | --- | --- |
| Which revision applies? | Source ID, hash, date or revision, page or section, and the project decision choosing it | Two revisions disagree and the project has not selected one. |
| Which statement authorizes the behavior? | The original passage and the matching interpretation, or an explicit project decision | A general engineering example supplies the only suggested value. |
| Does an exception change the result? | A normal case, a boundary case and one excluded case | The proposed wording silently changes “may” to “must” or drops a condition. |
| Which records would change? | The affected IDs, prior decisions, projected differences and a comparison record | Applying a new rule would rewrite existing decisions without a migration decision. |
| What has actually been verified? | The observed run, input revision, environment and any remaining omissions | A retrieved excerpt or an accepted draft is the only evidence of execution. |

### Example of a review decision

A supplier describes a category as optional. A project owner chooses to require it for new submissions starting next month. Preserve the supplier wording. Link the additional requirement to the owner’s decision and identify the effective date, affected submissions and any unresolved treatment of items already in progress. Check one item on each side of the date boundary. If the effective date is still ambiguous, keep that fact open while unrelated fields proceed.

For shared guidance consult the [practice register](../software_engineering_templates/practices/README.md) and [engineering template index](../software_engineering_templates/template_catalog.md). For an existing project use its pinned version. The [project knowledge reader](../agent-v1/server/knowledge/project-knowledge.mjs) verifies document bytes and metadata separately from interpretation review. Changing a shared reference never edits the original project statements.

## Maintained projects

- [Galaxy Phone Inspection](galaxy-phone-inspection/README.md)
