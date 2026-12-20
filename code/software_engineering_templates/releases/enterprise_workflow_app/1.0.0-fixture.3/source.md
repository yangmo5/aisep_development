# Enterprise Workflow App Template

## Position in AISEP

- Category: B. Project-Type Templates
- Template ID: `enterprise_workflow_app_template`
- Role: process knowledge asset used by the AISEP Software Engineering Orchestration Layer.
- It is selected, instantiated, and compiled into task graph by AISEP; it is not the harness itself.

## Scenario

For internal approval, procurement, reimbursement, service request, and workflow-driven enterprise systems.

## Applies When

- approval flow exists
- multiple roles exist
- auditability matters

## Required Inputs / Expected Fields

These fields are the basis for requirement parsing and ambiguity detection.

- roles
- workflow states
- approval rules
- permission model
- audit log
- notification rules

## Ambiguities / Gap Checks

AISEP should compare the user input with this template's expected fields. Missing, vague, or conflicting fields become ambiguities and clarification questions.

- approval rule unknown
- role permissions unclear
- audit retention missing
- notification channel unknown

## Default Workflow

1. Requirement
2. Workflow Model
3. Data Model
4. Implementation
5. QA
6. Evaluation

## Expected Artifacts

- requirements.md
- workflow_state_machine.md
- audit_log_spec.md

## Default Gates

- human review
- permission review
- workflow test
- audit check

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
| Enterprise Workflow App Template | For internal approval, procurement, reimbursement, service request, and workflow-driven enterprise systems. | approval rule unknown, role permissions unclear, audit retention missing | requirements.md, workflow_state_machine.md |

