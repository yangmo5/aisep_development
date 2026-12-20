# Operation / Maintenance Template

- Category: C. Phase-Specific Templates
- Template ID: `operation_maintenance`

## Applies When

People must start, monitor, recover or maintain a deployed instance and its data.

## Decision rules

Document the operating owner, expected startup state, persistent files, routine check, stop procedure and recovery evidence. Keep demo initialization separate from normal startup.

## Ambiguities / Gap Checks

How much recent work can be lost and how quickly must normal service return? Record unknown targets until supplied.

## Worked example

Create two records, back up a consistent copy, then add a third. Restore separately and verify the copy contains two while the original still contains three.

## Boundary check

A copy that exists but cannot be read by the intended application version fails the recovery check. Preserve the previous usable copy.

## Change review

After a schema update, repeat restoration using the matching binaries. Record the tested recovery point and actual elapsed time.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- support owner
- monitoring
- alerting
- incident handling
- maintenance schedule

## Delivery evidence

Retain the runbook version, preconditions, actions taken, recovery duration and a business read after restoration. Note the last recoverable point and any remaining loss.
