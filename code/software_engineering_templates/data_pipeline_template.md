# Data Pipeline Template

- Category: B. Project-Type Templates
- Template ID: `data_pipeline`

## Applies When

Records move from an external source through transformation into a target dataset.

## Decision rules

Preserve source row identity and raw values. Define parsing, unit conversion, duplicate treatment, rejected rows and restart boundaries. Reconcile accepted, rejected and pending counts.

## Ambiguities / Gap Checks

Are repeat keys corrections, independent events or duplicates? Ask when the decision changes the destination data.

## Worked example

Load four rows where one lacks a required date. Under partial acceptance, store three and report the fourth with its source position and reason.

## Boundary check

Retry after a failure between two batches. Compare the final target keys with a clean run and retain ambiguous rows for review.

## Change review

Change a mapping and rerun a small prior dataset. Explain every new, changed or dropped target row by its originating source revision.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- source
- target
- transformation rules
- schedule
- quality checks
- lineage

## Delivery evidence

Reconcile input rows to accepted, rejected, skipped and pending rows under the declared policy. Record a restart point, a repeated run and the resulting output counts.

## Table reconciliation

Preserve the source, row identity and raw comparison key on both sides. Apply only the requested normalization. Separate missing, repeated, unequal and matched rows before computing differences. A repeated key on both sides can multiply totals if joined without a grouping policy. Compare 07 with 7 under the agreed key type. Read exported values back and account for every source row.

## Row imports

Record the source revision, column mapping, types, row positions and normalization rules. Preserve leading zeros in text identifiers. Confirm whether an invalid row prevents the whole import or only its own insertion. Count each accepted, rejected and deferred row once. Repeat an interrupted import and compare it with a clean run using the declared duplicate policy.
