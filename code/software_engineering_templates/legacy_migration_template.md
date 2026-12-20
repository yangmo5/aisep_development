# Legacy Migration Template

- Category: B. Project-Type Templates
- Template ID: `legacy_migration`

## Applies When

Existing data or behavior must survive a move to another format, version or service.

## Decision rules

Inventory source revisions, stable keys, dependent reads and preservation requirements. Rehearse a representative copy, reconcile the result, and identify how to resume or restore before changing the live system.

## Ambiguities / Gap Checks

What is the cutoff for new writes during the transition? Identify the destination of changes made after the initial copy.

## Worked example

Migrate 40 orders with 65 lines. Reconcile both counts, aggregate amount, parent links and one closed order through the new interface.

## Boundary check

A duplicate business key or unrecognized unit needs an explicit disposition. Keep the original source and report the affected rows before cutover.

## Change review

After a mapping change, restore the baseline into a fresh directory and repeat the run. Verify both rollback readability and the forward result.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- current inventory
- dependency map
- migration scope
- data migration
- cutover plan

## Delivery evidence

Compare source and destination counts, keys, totals and rejected rows. Keep a historical read, a recovery result and any unresolved discrepancies with their owners.
