# Task Breakdown Template

- Category: C. Phase-Specific Templates
- Template ID: `task_breakdown`

## Applies When

A confirmed outcome spans dependent engineering work that can be executed and verified separately.

## Decision rules

Give each task an input revision, observable output, completion check and prerequisites. Link dependencies to the facts actually consumed. Distinguish planned tasks, dispatched work and observed results.

## Ambiguities / Gap Checks

Can a downstream task consume an existing result safely, or does the change invalidate its input? Identify the precise dependency before scheduling.

## Worked example

A new report reads a derived total. Define the calculation first, then verify the report and the export independently against the same example.

## Boundary check

A diagram of completed nodes cannot substitute for execution evidence. A missing calculation leaves dependent report checks unresolved while independent layout work can continue.

## Change review

Change rounding in the calculation. Recheck the report and export that consume it, and verify an unrelated address editor retains its working baseline.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- task nodes
- dependencies
- owners
- outputs
- gates
- parallelism

## Delivery evidence

Connect each task to its inputs, outputs, dependency owners and completion check. Show how an unavailable prerequisite affects the next task and any independent work.
