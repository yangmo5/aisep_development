# Compliance Gate Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `compliance_gate`

## Applies When

A release or transaction is contingent on a documented requirement with named decision authority.

## Decision rules

List each applicable control, its evidence, required approver and disposition. Distinguish verified, failed, unresolved and formally exempt decisions. Preserve exception scope and expiry if specified.

## Ambiguities / Gap Checks

Can an authorized exception allow this operation, and for which version and time period?

## Worked example

A release requires three checks. Two pass while the third lacks evidence. Leave that check unresolved and display the affected release decision.

## Boundary check

An exception tied to a previous package cannot silently carry over. Require a valid decision for the current scope before reporting acceptance.

## Change review

Invalidate affected evidence after a change to the control or artifact. Reuse unaffected evidence only when its source and validity still match.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- control items
- evidence
- approvers
- retention
- exceptions

## Delivery evidence

Record the applicable rule, evidence checked, decision owner, result and any exception expiry. Include a missing-evidence case with the action it prevented or deferred.
