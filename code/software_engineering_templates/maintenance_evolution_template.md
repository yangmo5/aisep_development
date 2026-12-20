# Maintenance / Evolution Template

- Category: A. Generic SE Lifecycle Templates
- Template ID: `maintenance_evolution`

## Applies When

A live feature changes while existing data, callers or decisions must remain meaningful.

## Decision rules

Record a minimal reproduction on the affected version and the intended difference. Trace callers and historical data, then limit changes to the smallest set that preserves unaffected behavior.

## Ambiguities / Gap Checks

Should the new rule apply to open work, completed records or future entries only? Make the chosen effective scope observable.

## Worked example

A new late reminder applies to open requests. Recheck one open request on each side of the cutoff and a closed request after upgrade.

## Boundary check

Cancelling the preview keeps the previous rule. A previously closed item should remain closed when reminder timing changes.

## Change review

Compare an old and new record after restart. Keep the prior application version, compatible data copy and restoration result available to the reviewer.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- change request
- affected modules
- baseline behavior
- regression tests
- rollback plan

## Delivery evidence

Link the reported behavior and affected version to a reproducer, the revised result and an unchanged adjacent workflow. Record the status of existing data after the change.
