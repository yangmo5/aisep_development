# Evaluation Metrics Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `evaluation_metrics`

## Applies When

A team compares versions or approaches and needs a defensible decision about quality, effort or cost.

## Decision rules

Define the unit of evaluation, eligible population, denominator, pass rule and budget before testing. Separate first attempts, guided repairs and archived replays. Record missing costs and skipped steps explicitly.

## Ambiguities / Gap Checks

What counts as one successful task? Check whether the target covers an initial action, a later change and retention of prior behavior.

## Worked example

On eight paired tasks, version A passes three and version B passes four. If two succeed only on B and one only on A, report both gains and the regression.

## Boundary check

Running a known task repeatedly adds attempts, not independent cases. A timeout remains in its original group even after a successful repair.

## Change review

After changing a prompt, compare the same held-out conditions and conduct a fresh evaluation on unseen tasks. Record changed inputs, budgets, overlap and measurement limits.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- metrics
- baseline
- threshold
- measurement method
- report format

## Delivery evidence

Keep the scoring rule, dataset revision, denominator, exclusions and raw outcomes. Recompute one metric by hand and preserve one failed case for review.
