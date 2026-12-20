# Reliability / SRE Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `reliability_sre`

## Applies When

An interruption, delayed dependency or recovery target could invalidate a service promise.

## Decision rules

Choose a user-visible operation, success definition, observation window and expected recovery behavior. Track completion and errors separately. Confirm what happens to work already accepted.

## Ambiguities / Gap Checks

What recovery point and duration are acceptable? Keep unknown objectives explicit until the responsible party sets them.

## Worked example

Pause a downstream worker with five accepted jobs. Resume it, confirm each job reaches one declared outcome and measure time until the oldest completes.

## Boundary check

A process that restarts while queued jobs remain missing has restored only part of the service. Compare pending and completed identifiers.

## Change review

When changing a retry policy, measure duplicate effects, tail latency and backlog recovery under the same interruption and load.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- SLO
- error budget
- failure modes
- backup
- recovery time
- monitoring

## Delivery evidence

State the service objective, observation window, successful and failed events, and exclusions. Compare actual recovery time and data loss with their agreed limits.
