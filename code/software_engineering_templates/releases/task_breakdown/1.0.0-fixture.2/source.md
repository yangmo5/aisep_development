# Task Breakdown Template

## Position in AISEP

- Category: C. Phase-Specific Templates
- Template ID: `task_breakdown_template`
- Role: process knowledge asset used by the AISEP Software Engineering Orchestration Layer.
- It is selected, instantiated, and compiled into task graph by AISEP; it is not the harness itself.

## Scenario

For turning requirements and architecture into executable task graph.

## Applies When

- project has multiple stages
- execution must be scheduled
- dependencies matter

## Required Inputs / Expected Fields

These fields are the basis for requirement parsing and ambiguity detection.

- task nodes
- dependencies
- owners
- outputs
- gates
- parallelism

## Ambiguities / Gap Checks

AISEP should compare the user input with this template's expected fields. Missing, vague, or conflicting fields become ambiguities and clarification questions.

- dependency unknown
- owner missing
- artifact unclear
- gate missing

## Default Workflow

1. Decompose
2. Resolve Dependencies
3. Bind Owners
4. Compile Graph

## Expected Artifacts

- task_graph.yaml
- execution_plan.md

## Default Gates

- dependency review
- plan approval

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
| Task Breakdown Template | For turning requirements and architecture into executable task graph. | dependency unknown, owner missing, artifact unclear | task_graph.yaml, execution_plan.md |

