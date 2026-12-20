# Expense Reimbursement Template

- Category: E. Domain-Specific Enterprise Templates
- Template ID: `expense_reimbursement`

## Applies When

A submitted expense moves through a policy decision, review and payment tracking.

## Decision rules

Use the submitted currency, exact amount, policy version and stated approval boundary. Keep submission, approval and payment distinct. Require receipts and reviewers only under the agreed policy.

## Ambiguities / Gap Checks

Does equality require approval? If the rule already says at least, include the threshold and avoid a repeat question.

## Worked example

Under a policy requiring review at 250.00 or above, 249.99 bypasses review and 250.00 enters it. Both remain unpaid until payment is recorded.

## Boundary check

Attempt to pay an ineligible claim and inspect its state and payment count. If a rejection reason is required, keep the draft when it is missing.

## Change review

When the threshold changes, compare an already routed claim and a new claim for the same amount. Show the affected policy version and approval trail.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- expense category
- invoice attachment
- approval chain
- payment status
- policy rule

## Delivery evidence

Trace one claim through its applicable policy, submitted amount, decision and payment status. Include a boundary amount and show who can inspect each field.
