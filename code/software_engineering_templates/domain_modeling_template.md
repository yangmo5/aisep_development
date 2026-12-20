# Domain Modeling Template

- Category: C. Phase-Specific Templates
- Template ID: `domain_modeling`

## Applies When

The same business terms refer to different facts or a workflow changes several objects at once.

## Decision rules

Identify the actor, object, identity, unit, permitted action and effect. Map each constraint to the exact relationship or transition it governs. Preserve distinct names when similar words imply different outcomes.

## Ambiguities / Gap Checks

Does a confirmed request consume capacity or only create a commitment? Follow an explicit policy before asking for a choice.

## Worked example

A rental line records three requested units and two handed over. Keep the outstanding unit visible and account for two physical units outside the store.

## Boundary check

Returning one handed-over unit affects the outstanding loan. It must not accidentally satisfy the unfilled request for another unit.

## Change review

After partial returns become possible, replay a previously completed loan and a pending line. Compare physical stock, open commitments and final state.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- entities
- business rules
- relationships
- state transitions
- domain vocabulary

## Delivery evidence

Link a contested term to its definition, owner and corresponding example. Show an allowed change and a counterexample with the exact rule that determines each result.

## Dependent quantities

Identify the basis quantity, its unit, dependent items and any fixed component. Scale proportional amounts from the original basis on each edit. For 4 portions using 300 g of flour, 6 portions require 450 g under direct scaling. Changing back to 4 restores 300 g without accumulating rounding. Check a zero basis, an indivisible unit and a fixed fee. Keep an estimate separate from a stock reservation or purchase.

## Amounts and rounding

Distinguish a stored quote from a live estimate. Preserve the input currency, scale, quantity unit and calculation order. If a line costs 1.235 per unit and quantity is two, rounding each unit first can differ from rounding the line once. Verify the chosen policy and whether a later price change affects earlier quotes. Compare the saved amount to the displayed and exported value.

## Decimal measures

Record the measurement unit, allowed precision and aggregation meaning independently of display formatting. A fractional distance is a quantity, even when the display uses two decimal places. Preserve the original measurement through edit, reload and export. Verify a small fraction and a zero. An unrecorded value differs from zero. Convert units only under a defined conversion rule.
