# CLI / Automation Script Template

- Category: B. Project-Type Templates
- Template ID: `cli_automation_script`

## Applies When

A repeatable desktop operation processes files or records in a batch.

## Decision rules

Declare the input set, ordering, output destination, retry rule and observable completion status. Distinguish validation, preview and write steps when changes affect existing data.

## Ambiguities / Gap Checks

If one input is invalid, should the batch stop, continue with valid rows, or leave a resumable checkpoint?

## Worked example

Import five rows under an agreed all-or-nothing rule. Report the bad row without writing any of them. A corrected rerun creates five rows.

## Boundary check

Run the same file twice. Verify the agreed duplicate behavior against persistent counts. A preview must preserve the original directory and dataset.

## Change review

After adding a column, rerun an older file with missing optional data. Confirm the status, per-row report and saved result are consistent.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- command syntax
- inputs
- outputs
- error behavior
- idempotency
- logging

## Delivery evidence

Record a preview, the selected targets, the actual changed set and the exit status. Compare a second run with the declared repeat policy using disposable inputs.
