# Inventory Management Template

- Category: E. Domain-Specific Enterprise Templates
- Template ID: `inventory_management`

## Applies When

An operation receives, reserves, moves, issues or reconciles quantities of an item by location or lot.

## Decision rules

For inventory reconciliation by lot, separate on-hand stock, reserved stock and outstanding commitments. Bind each movement to the order line, item, location and applicable batch. Apply related balance changes together.

## Ambiguities / Gap Checks

Does a reservation reduce availability, physical stock or neither? Keep the user’s specified retry identity and response. Decide whether shortages prevent commitment or create backorders only if relevant.

## Worked example

With 12 on hand and 5 reserved, issue 2 against that reservation. Under a simple hold policy, 10 remain on hand, 3 remain reserved and 7 remain available.

## Boundary check

Replay the same shipment request with the same payload. Under a single-effect policy the balance stays fixed. A new order for the same quantity is a separate intent.

## Change review

After a cancellation or partial issue, trace the original order, request and lot through each movement. Check a second warehouse and confirm a retry cannot release the same units twice.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- item catalog
- warehouse
- stock movement
- threshold
- supplier
- counting rule

## Delivery evidence

Reconcile opening and closing on-hand, reserved and available quantities by item, location and lot. Include the movement IDs, a repeat attempt and an unaffected balance.

## Material reservations

Track the order line, resource and remaining commitment separately from physical stock. When a hold reduces availability, compute available units as on-hand units less outstanding holds. Consuming against a hold reduces both balances. Releasing the remainder changes only the hold. Check a partial issue, cancellation and second release. A quotation alone creates no commitment unless the user specifies one.

## Lot lineage

Connect each split, merge or repack to the source and destination lot IDs, units and quantities. Reconcile inputs to outputs, remainder and any explicitly recorded loss. Trace one package back to its source and trace the same source forward to all affected packages. Keep an unrelated lot with the same item name out of the result. A packaging change alone does not imply a sale.

## Loans and returns

Identify each loan, borrower and resource. Respect whether the resource is a unique item or one of several interchangeable units. Identify the event that changes availability and verify it against the agreed loan and return states. On a repeated return, availability must not increase twice for the same unit. Test a second loan with the same display name. Due dates, approval steps, deposits and fines require project evidence.
