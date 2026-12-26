# Business understanding

A single-user personal bicycle maintenance log. The owner starts with no records and supplies every service entry.

## First-run flow

1. The blank log shows an empty list and an all-record cost total of `$0.00`.
2. The owner records one service with a **service date**, **task**, and **cost in dollars**.
3. The saved service appears in the list. The total becomes the sum of all recorded costs; for example, a first service costing `$45.00` makes the total `$45.00`.
4. The owner applies a task filter. The list shows only records for the selected task, while the total still reflects **all** recorded costs.
5. Clearing the filter restores the full list. Adding another service while a filter is active still updates the total to include every record; the visible list remains limited by the active filter.

If a filter matches no records, the list is empty but the total remains the all-record total. A later service is saved as a separate record rather than replacing an earlier one.

## Eligibility and effects

| Action | Eligible person | Effect |
|---|---|---|
| Supply initial and later service records | Owner only | Adds a record with date, task, and dollar cost; recalculates the all-record total |
| View the log and total | Owner only | Reads the same saved records |
| Apply or clear a task filter | Owner only | Changes only the visible list; does not change stored records or the total |

Only the owner uses the log. The filter is a temporary view over the same records; the total is always the sum of all recorded costs.

## Decisions to settle

? Filtering by task: selecting a task shows only records whose task exactly matches it, versus showing every record whose task text contains the entered text; these produce different visible lists.
? Does “temporarily” mean the filter resets when the log is closed and reopened, or remains until the owner clears it? Either way the records and total stay unchanged, but the list shown on return differs.

@ bicycle maintenance log | service record | service date | task | cost in dollars | all-record cost total | temporary task filter | single-user access