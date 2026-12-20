# Test Plan Template

- Category: C. Phase-Specific Templates
- Template ID: `test_plan`

## Applies When

A behavior or change has a concrete expected result that can be observed independently.

## Decision rules

Write the initial data, actor, action and expected result before examining the implementation. Include an opposing case, an unaffected control and a check after reopening where persistence is promised.

## Ambiguities / Gap Checks

Which observable difference proves the rule? Resolve genuine uncertainty in the expected result before counting a pass.

## Worked example

Under a capacity of two, record two successful signups and try a third. Verify the rejection and exactly two stored participants. Cancel one and try again.

## Boundary check

A failed prerequisite leaves the remaining path untested. Save that failure in the denominator and separate a later repair run from the first attempt.

## Change review

After a rule change run the original case, its reverse and a fresh variation. Keep the version, fixture identity, measured result and reason for each skip.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- test levels
- test cases
- coverage targets
- environment
- data

## Delivery evidence

Keep fixtures, starting state, expected and observed outcomes, and the tested revision. Count failures, skips and untested cases separately and retain the original failure after a fix.
