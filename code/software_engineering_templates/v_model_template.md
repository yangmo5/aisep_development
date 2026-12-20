# V-Model Template

- Category: A. Generic SE Lifecycle Templates
- Template ID: `v_model`

## Applies When

A project needs explicit verification at several levels from component behavior to the intended user outcome.

## Decision rules

Pair each requirement with the level at which it can be observed. Link component examples, integration contracts and user acceptance scenarios to the same version and decision.

## Ambiguities / Gap Checks

Which property can only be proved in a running environment or by the intended user? Keep that evidence separate from internal checks.

## Worked example

A rounding function returns the expected amount. The integration test reads the saved amount and the user path verifies the exported invoice total.

## Boundary check

Passing the arithmetic test leaves persistence and export unverified. Mark each missing level independently.

## Change review

A revised calculation invalidates affected examples and downstream totals. Preserve results with demonstrably unchanged inputs and list the levels rerun.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- system requirements
- architecture
- detailed design
- test mapping
- acceptance criteria

## Delivery evidence

Pair each selected specification level with a corresponding verification result. Record the tested revision and any requirement whose evidence still depends on a later check.
