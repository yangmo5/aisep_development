# Architecture Design Template

- Category: C. Phase-Specific Templates
- Template ID: `architecture_design`

## Applies When

A decision about component boundaries or deployment affects a concrete user operation or quality target.

## Decision rules

Trace one write through its owner, durable store and read path. Assign each fact a source of truth. Add a separate process only when a measured constraint or ownership boundary calls for it.

## Ambiguities / Gap Checks

Which failure must the primary operation survive? Record whether secondary work may finish later.

## Worked example

A local workshop saves an order and displays its balance in two views. Both views read the same order and payment records after restart.

## Boundary check

If printing fails after saving, show the saved order with an independent print retry. Reprinting must preserve the order count.

## Change review

When extracting a reporting component, compare old and new totals on the same revision and document any newly introduced delay.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- modules
- interfaces
- data flow
- control flow
- deployment
- constraints

## Delivery evidence

Link the boundary diagram to one completed operation and one partial failure. Identify what persisted, who owns recovery and which constraint motivated the boundary.
