# Traceability Template

## Position in AISEP

- Category: D. Quality / Security / DevOps Templates
- Template ID: `traceability_template`
- Role: process knowledge asset used by the AISEP Software Engineering Orchestration Layer.
- It is selected, instantiated, and compiled into task graph by AISEP; it is not the harness itself.

## Scenario

For connecting requirement, design, code, test, release, and evidence.

## Applies When

- auditability or evaluation matters
- AISEP trace should be standardized

## Required Inputs / Expected Fields

These fields are the basis for requirement parsing and ambiguity detection.

- requirement ids
- design links
- code artifacts
- test cases
- release evidence

## Ambiguities / Gap Checks

AISEP should compare the user input with this template's expected fields. Missing, vague, or conflicting fields become ambiguities and clarification questions.

- requirement ids missing
- artifact link missing
- test mapping absent
- evidence incomplete

## Default Workflow

1. Assign IDs
2. Map Artifacts
3. Collect Trace
4. Validate

## Expected Artifacts

- traceability_matrix.md
- trace.json

## Default Gates

- trace completeness
- evidence review

## AISEP Usage

1. `Requirement Parser` extracts fields related to this template.
2. `Domain Classifier` checks whether the project matches the template triggers.
3. `Process Template Selector` selects this template if the triggers are satisfied.
4. `Task Decomposer` instantiates stages into executable task nodes.
5. `Capability Router` binds tasks to skills, agents, commands, or MCP tools.
6. `Constraint Binder` attaches the gates listed above.
7. `Trace Normalizer` records evidence from the harness as standard trace.
8. `Evaluation Manager` checks outputs against gates and artifacts.

## PPT Table

| Template | Scenario | Key ambiguities | Main outputs |
|---|---|---|---|
| Traceability Template | For connecting requirement, design, code, test, release, and evidence. | requirement ids missing, artifact link missing, test mapping absent | traceability_matrix.md, trace.json |

