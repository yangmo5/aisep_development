# CRM Workflow Template

- Category: E. Domain-Specific Enterprise Templates
- Template ID: `crm_workflow`

## Applies When

A team keeps contact history, ownership and opportunities across several interactions.

## Decision rules

Represent people, organizations and opportunities separately where needed. Record who owned an interaction at the time. Route follow-up work by the agreed assignment rule.

## Ambiguities / Gap Checks

Does a transfer move open follow-ups, historical credit or both? Resolve the distinction only for affected reporting or actions.

## Worked example

Two contacts share a family name at different companies. Log a call for one opportunity and verify the other timeline and next action remain unchanged.

## Boundary check

A shared phone number is insufficient evidence for a merge. Preserve unresolved candidates until an authorized choice is available.

## Change review

After changing the account owner, compare the past interaction author, current task assignee and totals for the previous reporting period.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- customer entity
- sales stages
- owner
- follow-up task
- report metric

## Delivery evidence

Trace one customer from initial contact to the next owner. Check a similar contact, follow-up history and the records each actor can see after reassignment.
