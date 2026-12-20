# Security Review Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `security_review`

## Applies When

An action or read path depends on a user role, record ownership or organizational scope.

## Decision rules

Define the allowed actor, object, fields and action from the agreed policy. Keep presentation filters independent of data permissions. Apply the same scope to lists, detail views and exports.

## Ambiguities / Gap Checks

Can the same person hold both roles, and does an exception apply to one case or all records? Never infer an administrator privilege from a job title.

## Worked example

A team lead can review assigned work while a member sees their own records. Use two synthetic records and check the permitted fields for both roles.

## Boundary check

Clearing a convenience filter may reveal more permitted rows. It must preserve the underlying access boundary and leave all business records unchanged.

## Change review

After a role change, review the resulting scope of open tasks, saved views and exports. Record any unverified paths separately.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- assets
- threats
- auth
- authorization
- secrets
- dependency risk

## Delivery evidence

Map each relevant action to the permitted actor and record scope. Keep a permitted result and a refusal with unchanged protected data. Use synthetic accounts and redacted evidence.

## Independent reviews

Bind a score or decision to the subject, review round and reviewer. Define when another person’s score, comments or aggregate become visible. If scores are blind, compare two reviewers’ reads before either submission, after one submission and after the agreed reveal. Check the summary and export as well as the entry screen. A missing review must remain distinguishable from a zero.
