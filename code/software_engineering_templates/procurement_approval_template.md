# Procurement Approval Template

- Category: E. Domain-Specific Enterprise Templates
- Template ID: `procurement_approval`

## Applies When

A purchase request is routed according to value, budget, supplier or responsibility.

## Decision rules

Identify the value under review, its currency, included charges, comparison operator and effective policy. Keep budget reservation, approval and order placement as separate effects when required.

## Ambiguities / Gap Checks

Is the threshold evaluated per line or for the whole request? Preserve a stated basis and any explicit separation of duties.

## Worked example

For a request-level threshold of 500 inclusive, two lines of 300 and 200 enter review together. One line alone would be below the threshold.

## Boundary check

Revising a pending line to a different amount can change eligibility. Avoid carrying an approval from a different revision unless explicitly allowed.

## Change review

When a policy changes, compare existing approved commitments, open requests and new orders. Reconcile any released or retained budget reservations.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- purchase amount
- approval threshold
- supplier
- budget code
- finance review
- audit log

## Delivery evidence

Pair a purchase request with its applicable threshold and decision path. Include the exact amount, actor, effect on commitments and an unchanged request for comparison.
