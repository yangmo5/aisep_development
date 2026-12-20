# Traceability Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `traceability`

## Applies When

A reviewer needs to connect a requested behavior to its implementation, evidence and later changes.

## Decision rules

Retain original source identity and location, decision status, affected rule, implementation revision and independent observation. Allow one clause to support several checks and one behavior to cite several clauses.

## Ambiguities / Gap Checks

Which part of the user statement supports the claimed behavior? Label any additional interpretation and preserve unresolved conflicts.

## Worked example

A source requests a monthly total and a downloadable file. Link separate checks for the amount and file contents to the same original clause.

## Boundary check

A matching field name or template reference alone cannot prove either behavior. Mark a missing observation as an evidence gap.

## Change review

When only export formatting changes, compare the affected evidence and retain the earlier total check only if its inputs and implementation still match.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- requirement ids
- design links
- code artifacts
- test cases
- release evidence

## Delivery evidence

Follow one requirement to its implementation and observed check, then trace one failure back to its source. Record the revisions and any link that became stale.
