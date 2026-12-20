# Infrastructure / DevOps Template

- Category: B. Project-Type Templates
- Template ID: `infrastructure_devops`

## Applies When

A build must run predictably in a named environment with explicit resources and data paths.

## Decision rules

Document runtime prerequisites, service endpoints, writable paths, configuration ownership, startup and shutdown. Keep machine-specific values outside shared examples. Use the smallest topology that satisfies the declared workload.

## Ambiguities / Gap Checks

Which files must survive upgrades and which are disposable? Confirm the owner and storage boundary when unclear.

## Worked example

Start a desktop service against an empty test directory, create an item, stop it and reopen the same directory. Verify the item and application version.

## Boundary check

A busy port or missing writable directory should yield a useful startup error. Preserve the previous instance and data.

## Change review

On a runtime upgrade verify initialization, an existing data directory, restart and recovery from a separate copy. Record the environment used.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- environment
- pipeline stages
- secrets
- artifact
- rollback
- monitoring

## Delivery evidence

Record the environment revision and observed startup, recovery and rollback results. Reference sensitive settings by name only. Include the deployed build identity.
