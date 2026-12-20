# Secure SDLC Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `secure_sdlc`

## Applies When

The delivery process requires accountable review of software sources, changes and release evidence.

## Decision rules

Identify the component owner, approved source, revision and relevant review obligations. Tie the release decision to the tested artifact and record unresolved exceptions with a responsible reviewer.

## Ambiguities / Gap Checks

Which evidence is necessary for the current delivery context and who owns exceptions? Keep policies that are still under discussion visibly pending.

## Worked example

A team replaces a dependency. Link the updated inventory, affected functions, verification results and review decision to the resulting build.

## Boundary check

A check recorded for the old artifact cannot attest to a rebuilt package. Preserve earlier evidence and mark the changed portion as awaiting review.

## Change review

When a component is retired, identify remaining consumers and update the inventory, delivery notes and maintenance owner for the next release.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- security requirements
- secure design
- secure coding
- security testing
- release evidence

## Delivery evidence

Link the affected control to its responsible owner, implementation revision and verification outcome. Record unresolved risks and the scope of any documented exception.
