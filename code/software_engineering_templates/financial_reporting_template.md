# Financial Reporting Template

- Category: E. Domain-Specific Enterprise Templates
- Template ID: `financial_reporting`

## Applies When

A statement, ledger or report reconciles monetary facts across sources or periods.

## Decision rules

Define the reporting period, original key, currency, inclusion rule and sign of each difference. Preserve unmatched or repeated keys explicitly. Reconcile subtotals to the same population as the report.

## Ambiguities / Gap Checks

Should multiple payments be grouped per invoice or presented separately? Resolve only when the choice affects totals or matching.

## Worked example

For one invoice of 125 and two accepted receipts of 70 and 50, an invoice-minus-receipts report shows 5 outstanding. Drill down to both receipts.

## Boundary check

A duplicate invoice key needs a defined resolution before matching. A zero payment differs from an absent entry. Read exported values back as fields.

## Change review

When adding a currency or reopening a period, compare original totals, conversions and adjustments. Keep a previously issued statement reproducible.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- data source
- metric formula
- period
- approval
- export format
- audit trail

## Delivery evidence

Reconcile one statement total with its contributing rows, unmatched keys, sign convention and reporting period. Preserve any adjustments and their original values.

## Weighted allocations

Identify eligible recipients, weights, unit precision and the rule for residual units. Compute exact shares first, then apply the agreed rounding and tie order. For a largest-remainder policy, distribute leftover units to the largest fractional shares with a stable tie order. Under that policy 101 units split equally give 34, 34 and 33. Check the sum, a zero total weight and a reordered view. Preserve previously settled shares unless reopening is authorized.

## Personal ledger

Use stable entry IDs and preserve the amount, currency, date and direction of each transaction. When transfers are supported, distinguish transfers from spending. Editing or removing an entry should reconcile the affected period without changing an unrelated period. Show the difference between an empty month and a net total of zero. Keep shared accounts, categories, bank connections and approval flows optional unless requested.
