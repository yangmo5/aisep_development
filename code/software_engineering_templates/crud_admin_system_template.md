# CRUD Admin System Template

- Category: B. Project-Type Templates
- Template ID: `crud_admin_system`

## Applies When

People create, search, edit or remove records from a desktop list or detail view.

## Decision rules

Bind the selected row to a stable identity through search, sorting and pagination. Distinguish single-item actions from explicit bulk actions. Check record scope again when saving.

## Ambiguities / Gap Checks

What should happen to dependent records when an item is archived or removed? Skip deletion policy if removal was never requested.

## Worked example

Create two customers named Lee, sort by city and change the second customer's note. Read both records back by identifier.

## Boundary check

If another editor archived the selected record, retain the pending changes for review. Avoid silently applying them to the next row.

## Change review

After introducing bulk editing, exercise one record, a selected subset and a filtered view. Verify the declared target count before and after saving.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- entities
- fields
- validation rules
- permissions
- import/export needs

## Delivery evidence

Retain before and after values for a selected ID, a rejected edit and an unchanged neighboring record. Verify list, detail and reload against the same revision.

## Repeated names

Use the stable record key throughout selection, editing and saving. A visible name can be shared or changed. If the user names two matching people, offer enough authorized context to distinguish them before taking a single-record action. Change the address of one of two namesakes after sorting, reopen both and verify their independent histories. Preserve a requested bulk operation as a separate choice.

## Concurrent edits

Carry the revision read by the editor to the save operation. Compare and apply changes together using the agreed conflict policy. Where silent overwrite is excluded, preserve the stale draft and show which version was accepted. Save different values from two windows, refresh both and compare the stored record, any recovery action and a second independent row.
