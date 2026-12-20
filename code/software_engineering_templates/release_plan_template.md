# Release Plan Template

- Category: C. Phase-Specific Templates
- Template ID: `release_plan`

## Applies When

A tested candidate is being considered for deployment to a named environment.

## Decision rules

Bind the candidate revision, artifact, required checks, known limitations and decision owner. Document startup, data compatibility, fallback and one independent check after deployment.

## Ambiguities / Gap Checks

Can the previous application read the upgraded data? Establish a recovery path before an irreversible data transition.

## Worked example

Start version 2 against a copy of version 1 data, add one record and restart. Verify old records, the new record and the version served to the browser.

## Boundary check

A signed-off package replaced by a new build requires evidence for the new bytes. Keep the prior release available while the decision is pending.

## Change review

Rehearse restoring the prior application with its matching backup in a separate location. Record new writes that would require reconciliation.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- version
- release scope
- deployment steps
- rollback
- release notes

## Delivery evidence

Record the version actually deployed, target environment, smoke checks and recovery outcome. Identify any release decision separately from the verification results.
