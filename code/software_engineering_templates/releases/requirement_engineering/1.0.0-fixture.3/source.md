# Requirement Engineering Template

## Position in AISEP

- Category: C. Phase-Specific Templates
- Template ID: `requirement_engineering_template`
- Role: process knowledge asset used by the AISEP Software Engineering Orchestration Layer.
- It is selected, instantiated, and compiled into task graph by AISEP; it is not the harness itself.

## Scenario

For turning vague business goals into requirements, acceptance criteria, and open questions.

## Applies When

- project starts from natural language
- scope is unclear
- stakeholder confirmation is needed

## Required Inputs / Expected Fields

These fields are the basis for requirement parsing and ambiguity detection.

- business goal
- stakeholders
- functional requirements
- nonfunctional requirements
- acceptance criteria

## Ambiguities / Gap Checks

AISEP should compare the user input with this template's expected fields. Missing, vague, or conflicting fields become ambiguities and clarification questions.

- stakeholder unknown
- scope unclear
- quality requirements missing
- acceptance criteria missing

## Default Workflow

1. Elicitation
2. Analysis
3. Specification
4. Validation

## Expected Artifacts

- requirements.md
- acceptance_criteria.yaml
- open_questions.md

## Default Gates

- requirement review
- ambiguity resolution
- acceptance approval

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
| Requirement Engineering Template | For turning vague business goals into requirements, acceptance criteria, and open questions. | stakeholder unknown, scope unclear, quality requirements missing | requirements.md, acceptance_criteria.yaml |

