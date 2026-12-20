# Data Model Template

- Category: C. Phase-Specific Templates
- Template ID: `data_model`

## Applies When

Several operations depend on identity, relationships or historical versions of the same fact.

## Decision rules

Define the identity, key scope, units, cardinality, lifecycle and ownership for each fact. Distinguish live references from captured values that must remain readable after a change.

## Ambiguities / Gap Checks

When a referenced record changes, should earlier transactions show their original values or the updated master data?

## Worked example

Two branches both issue number 17. A lookup by branch and number identifies one job. A location rename preserves its links.

## Boundary check

Changing a display name must leave foreign references intact. A missing parent follows the agreed rejection or unassigned policy.

## Change review

Before splitting a table, compare row counts, link counts, missing references and a sample historical read before and after migration.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- entities
- attributes
- relationships
- indexes
- migrations
- retention

## Delivery evidence

Record key and relationship checks before and after a representative edit or migration. Show how a historical record resolves its parent and units after the change.

## Roster snapshots

Decide when an event captures membership and how later corrections affect it. Retain the event ID, roster revision, member IDs and applicable exemption rules. If the historical roster is fixed, replacing a participant tomorrow leaves today’s attendance denominator unchanged. Recompute one historical event and one future event after a roster change. For explicitly live reports, identify the revision used at read time.

## Ordered occurrences

Distinguish a reusable item from each occurrence in an ordered list. Give each occurrence a stable identity, a parent list and an order. Moving the second instance of the same item must preserve the first instance and the order of unrelated entries. Reopen after reordering and check an empty list, first and last positions, and removal of a single occurrence. A shared item edit follows the chosen live or snapshot policy.

## Attendance by date

Identify the session or date and the participant separately. If several sessions can occur on one date, a date alone cannot identify an attendance record. Keep unmarked, absent and exempt states distinct when relevant. Toggle one person for a single session and verify another person and the previous session after reopening. Ask how missing marks should count only if a summary depends on it.

## Recursive relationships

Store stable node IDs and explicit links. Decide whether multiple parents are permitted, what defines a root and how depth is counted. Guard traversal against repeating a path while allowing a shared descendant where the model permits one. Test two identical labels on different branches, a leaf, the requested depth boundary and a proposed cycle. Collapsing a branch affects only the view.
