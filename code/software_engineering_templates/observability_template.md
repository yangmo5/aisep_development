# Observability Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `observability`

## Applies When

The team needs to explain the outcome, delay or failure of a real operation across steps.

## Decision rules

Correlate one operation with its attempts and final business result. Name the measurement boundary and unit. Collect only the context needed to interpret outcomes, with project-approved visibility.

## Ambiguities / Gap Checks

Which interval matters to the user and which step can explain the delay? Separate server duration, queueing, model time and client display.

## Worked example

One job has three attempts and one completed result. Report one completed job, two failed attempts and the end-to-end elapsed time.

## Boundary check

An accepted request with no terminal event is unresolved. A missing duration cannot contribute a zero to latency statistics.

## Change review

After adding retries or parallel work, compare request counts with unique operation counts. Use the union of overlapping intervals for elapsed time.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- logs
- metrics
- traces
- dashboards
- alerts
- SLO

## Delivery evidence

Follow a user action through its relevant signals and show how a failed action is distinguished. Record alert timing and whether the agreed recovery condition cleared it.
