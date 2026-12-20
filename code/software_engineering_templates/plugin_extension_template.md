# Plugin / Extension Template

- Category: B. Project-Type Templates
- Template ID: `plugin_extension`

## Applies When

A host supports optional features through a documented extension boundary.

## Decision rules

Identify the host versions, allowed lifecycle events, data ownership and removal behavior. Keep core operation independent when the extension is optional. Use existing extension points before adding new ones.

## Ambiguities / Gap Checks

What remains usable if the extension is absent or disabled? Confirm where extension-owned records must remain readable.

## Worked example

Enable a report formatter for one workspace. Verify its output and confirm the same report still opens with the default formatter in a second workspace.

## Boundary check

If an unsupported host version loads the extension, report incompatibility and leave the baseline workflow available where specified.

## Change review

Upgrade the extension with an existing configuration. Compare output, saved settings and the state after disabling it again.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- host platform
- extension API
- permissions
- packaging
- compatibility matrix

## Delivery evidence

Identify the host and extension versions, requested capabilities and compatibility result. Verify the host workflow with the extension enabled, disabled and unavailable.
