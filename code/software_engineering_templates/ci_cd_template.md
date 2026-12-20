# CI/CD Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `ci_cd`

## Applies When

The team needs repeatable build, validation and release steps for a specific environment.

## Decision rules

Record the source revision, inputs, artifact digest, checks and target. Promote the exact artifact that passed. Keep publication decisions separate from a successful build.

## Ambiguities / Gap Checks

Which evidence authorizes promotion to the named environment? Reuse the project's existing approval point.

## Worked example

Build revision A once, run the release checks and compare its digest with the package staged for deployment.

## Boundary check

Changing one file after verification invalidates the prior result for that package. Leave the running release in place.

## Change review

If the runtime changes, repeat the startup and compatibility checks for that environment and rehearse restoration with the previous compatible data copy.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- build steps
- test steps
- artifact
- environment
- deploy steps
- rollback

## Delivery evidence

Connect a revision to its build identity, executed checks and deployed version. Keep a failed check and its observed effect on promotion alongside the successful run.
