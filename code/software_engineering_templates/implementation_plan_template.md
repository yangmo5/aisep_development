# Implementation Plan Template

- Category: C. Phase-Specific Templates
- Template ID: `implementation_plan`

## Applies When

A confirmed change needs a small set of code, data and verification steps.

## Decision rules

Start with a reproducible failure. Order edits by the facts and interfaces they depend on. Give each step an observable result, an affected area and a recovery action proportional to the risk.

## Ambiguities / Gap Checks

Can existing records survive the proposed change without a migration? Resolve that before scheduling dependent changes.

## Worked example

Adding an optional reference to an order touches the editor, storage and readback. Open an old order with no reference and a new one with a reference.

## Boundary check

If an older client saves the order, check that it preserves the reference according to the compatibility policy.

## Change review

When scope expands to search, update only the affected query, presentation and checks. Re-run the original editor and readback scenarios.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- coding tasks
- branch strategy
- files/modules
- test plan
- rollback

## Delivery evidence

Link a planned change to the implemented revision, its dependent work and a reproducible check. Identify anything still blocked and the decision needed to proceed.
