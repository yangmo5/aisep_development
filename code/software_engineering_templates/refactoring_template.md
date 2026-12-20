# Refactoring Template

- Category: B. Project-Type Templates
- Template ID: `refactoring`

## Applies When

An internal change should preserve observable behavior and improve a named maintenance concern.

## Decision rules

Capture current examples, edge cases and external contracts first. Isolate structural edits from behavior changes. Compare outputs, side effects and data compatibility at a stable boundary.

## Ambiguities / Gap Checks

Is a surprising current behavior intentional? Preserve it until a corrective change is separately agreed and tested.

## Worked example

Move invoice arithmetic into a shared function. Compare the original and new line amounts, totals and displayed precision on the same invoices.

## Boundary check

An apparent simplification that changes when rounding occurs can change the total. Treat that result as an observable difference requiring a decision.

## Change review

When retiring the previous implementation, rerun callers that use stored older records. Keep the smallest reproducible difference for any discrepancy.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- current architecture
- refactor target
- behavior baseline
- test coverage
- rollback plan

## Delivery evidence

Compare observable outputs and stored effects for the same fixtures before and after the change. Explain every intended difference and retain failing comparisons.
