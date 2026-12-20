# Ticket / Service Desk Template

- Category: E. Domain-Specific Enterprise Templates
- Template ID: `ticket_service_desk`

## Applies When

Requests are assigned, reassigned or escalated with a target response or resolution time.

## Decision rules

Define who owns a ticket at each stage, the start event for each clock, any allowed pauses and the condition for resolution. Keep response and resolution distinct.

## Ambiguities / Gap Checks

Does waiting for the requester pause the clock? Preserve a supplied calendar and clarify only if the answer changes a deadline.

## Worked example

A ticket opened at 09:00 has a two-hour response target on a continuous clock. A reply at 10:30 meets it while the issue can remain unresolved.

## Boundary check

Reassignment must preserve prior history. A new owner alone cannot reset an elapsed clock unless the policy explicitly grants a reset.

## Change review

When a new deadline applies, compare one open ticket, one closed ticket and a new ticket at the exact boundary. Verify reminder timing and recipient.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- ticket type
- priority
- assignment rule
- SLA
- escalation
- resolution code

## Delivery evidence

Trace a ticket through assignment, waiting time, resolution and any reopening. Recompute the due time using the agreed calendar and check a second queue for unintended changes.
