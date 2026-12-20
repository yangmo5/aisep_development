# Inventory Management Template

## Position in AISEP

- Category: E. Domain-Specific Enterprise Templates
- Template ID: `inventory_management_template`
- Role: process knowledge asset used by the AISEP Software Engineering Orchestration Layer.
- It is selected, instantiated, and compiled into task graph by AISEP; it is not the harness itself.

## Scenario

For stock, warehouse, receiving, issuing, alerts, counting, and supplier-linked inventory.

## Applies When

- stock levels are tracked
- movement transactions exist
- alerts or counts matter

## Required Inputs / Expected Fields

These fields are the basis for requirement parsing and ambiguity detection.

- item catalog
- warehouse
- stock movement
- threshold
- supplier
- counting rule

## Ambiguities / Gap Checks

AISEP should compare the user input with this template's expected fields. Missing, vague, or conflicting fields become ambiguities and clarification questions.

- warehouse model unknown
- movement types missing
- threshold unclear
- counting process unknown

## Default Workflow

1. Requirement
2. Inventory Model
3. Transaction Flow
4. Implementation
5. Validation

## Expected Artifacts

- inventory_model.md
- stock_flow.md

## Default Gates

- data integrity check
- stock reconciliation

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
| Inventory Management Template | For stock, warehouse, receiving, issuing, alerts, counting, and supplier-linked inventory. | warehouse model unknown, movement types missing, threshold unclear | inventory_model.md, stock_flow.md |

