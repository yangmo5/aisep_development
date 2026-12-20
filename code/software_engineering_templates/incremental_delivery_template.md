# Incremental Delivery Template

- Category: A. Generic SE Lifecycle Templates
- Template ID: `incremental_delivery`

## Applies When

The product can deliver a useful end-to-end capability before the rest of the scope is complete.

## Decision rules

Choose a small usable outcome per increment and list its prerequisites. Make clear what users can do now, what remains unavailable and which interfaces the next increment can reuse.

## Ambiguities / Gap Checks

Can users complete a meaningful action with this increment alone? If a missing dependency prevents the outcome, adjust the boundary.

## Worked example

First allow recording and retrieving deliveries. Next add returns linked to those delivery IDs. Test both increments against the same earlier delivery.

## Boundary check

A screen that accepts input without saving cannot satisfy an increment promising later lookup. Label it as a trial if that is its actual scope.

## Change review

After enabling returns, compare the original delivery list, balances and a previously saved item before accepting the new flow.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- increment list
- dependency map
- release order
- acceptance criteria per increment

## Delivery evidence

Identify the capability included in each increment. Retain a new acceptance check, a previously passing check and the actual release decision for that increment.
