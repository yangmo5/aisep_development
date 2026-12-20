# Data Model Template

## Position in AISEP

- Category: C. Phase-Specific Templates
- Template ID: `data_model_template`
- Role: process knowledge asset used by the AISEP Software Engineering Orchestration Layer.
- It is selected, instantiated, and compiled into task graph by AISEP; it is not the harness itself.

## Scenario

For defining persistent entities, schema, migrations, constraints, and data lifecycle.

## Applies When

- database or persistent store is needed
- data integrity matters

## Required Inputs / Expected Fields

These fields are the basis for requirement parsing and ambiguity detection.

- entities
- attributes
- relationships
- indexes
- migrations
- retention

## Ambiguities / Gap Checks

AISEP should compare the user input with this template's expected fields. Missing, vague, or conflicting fields become ambiguities and clarification questions.

- entity field unknown
- relationship unclear
- retention missing
- migration path unknown

## Default Workflow

1. ERD
2. Schema
3. Migration
4. Validation

## Expected Artifacts

- data_model.md
- migration_plan.md

## Default Gates

- schema review
- migration test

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
| Data Model Template | For defining persistent entities, schema, migrations, constraints, and data lifecycle. | entity field unknown, relationship unclear, retention missing | data_model.md, migration_plan.md |

