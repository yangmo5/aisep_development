# Domain Modeling Template

## Position in AISEP

- Category: C. Phase-Specific Templates
- Template ID: `domain_modeling_template`
- Role: process knowledge asset used by the AISEP Software Engineering Orchestration Layer.
- It is selected, instantiated, and compiled into task graph by AISEP; it is not the harness itself.

## Scenario

For defining the domain vocabulary, business objects, rules, and relationships.

## Applies When

- domain concepts are important
- data and workflow depend on business rules

## Required Inputs / Expected Fields

These fields are the basis for requirement parsing and ambiguity detection.

- entities
- business rules
- relationships
- state transitions
- domain vocabulary

## Ambiguities / Gap Checks

AISEP should compare the user input with this template's expected fields. Missing, vague, or conflicting fields become ambiguities and clarification questions.

- entity boundary unclear
- rule missing
- state transition unknown
- term conflict

## Default Workflow

1. Vocabulary
2. Entity Model
3. Rules
4. State Model

## Expected Artifacts

- domain_model.md
- business_rules.yaml
- state_model.md

## Default Gates

- domain expert review
- rule consistency check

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
| Domain Modeling Template | For defining the domain vocabulary, business objects, rules, and relationships. | entity boundary unclear, rule missing, state transition unknown | domain_model.md, business_rules.yaml |

