# Privacy / Data Protection Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `privacy_data_protection`

## Applies When

An operation collects, displays, exports or retains data about identifiable people.

## Decision rules

Map each data element to a declared purpose, audience, retention decision and deletion behavior. Minimize secondary copies. Include reports, search results and exports in the same review.

## Ambiguities / Gap Checks

Which records need continued attribution after a user leaves? Refer unresolved retention decisions to the responsible owner.

## Worked example

A contact directory shows team names to members and phone numbers only to assigned coordinators. Compare list, detail and downloaded columns for each role.

## Boundary check

A hidden column can still be present in a file. Verify the actual authorized output and avoid using real personal data in trial fixtures.

## Change review

When a new report reuses existing fields, review its audience and purpose independently. Record the decision before extending visibility.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- data categories
- purpose
- access
- retention
- deletion
- audit

## Delivery evidence

Trace a synthetic field through collection, permitted access, export and the applicable retention or removal action. Record remaining copies and known limitations without exposing personal data.
