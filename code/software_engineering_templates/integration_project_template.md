# Integration Project Template

- Category: B. Project-Type Templates
- Template ID: `integration_project`

## Applies When

Two systems exchange records and may disagree on identity, timestamps or completeness.

## Decision rules

Name the authority for each exchanged field. Map external keys, units, omitted values and version order. Track received, accepted and unresolved items so retries and late messages remain explainable.

## Ambiguities / Gap Checks

If both parties change a field, which value governs and which conflict needs human review?

## Worked example

A supplier sends revision 6 and later revision 5 for the same order. Under a monotonic revision policy keep revision 6 and record the stale delivery.

## Boundary check

A new external code has no mapping. Isolate that item with its original value and avoid assigning it to an unrelated local record.

## Change review

After a mapping update, replay one historical message, one current message and one duplicate. Compare counts and values on both sides.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- source system
- target system
- data mapping
- auth
- sync mode
- failure handling

## Delivery evidence

Link one source event to its translated fields and destination record. Record the handling of a duplicate, a delayed response and an unmapped value.
