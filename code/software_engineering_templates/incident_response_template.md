# Incident Response Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `incident_response`

## Applies When

A service interruption or incorrect result requires a coordinated operational response.

## Decision rules

Record first observed impact, affected operations, evidence time, current owner and next check. Separate observed facts, hypotheses and verified recovery. Preserve the record of decisions and unresolved data discrepancies.

## Ambiguities / Gap Checks

Which user operation demonstrates recovery, and who can authorize replay of incomplete work?

## Worked example

After a queue delay, ten requests are pending. Eight finish after recovery. Reconcile the other two by identifier before closing the incident.

## Boundary check

A green service status with missing orders leaves the business impact unresolved. Do not resend uncertain work without checking the outcome.

## Change review

After the fix, replay a representative interrupted operation in an isolated copy. Record recovery duration, remaining uncertainty and a follow-up owner.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- severity levels
- on-call owner
- triage steps
- communication
- postmortem

## Delivery evidence

Keep a timestamped sequence of observations, impact, decisions, recovery actions and a user-visible recovery check. Distinguish drill evidence from a live incident.
