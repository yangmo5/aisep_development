# Enterprise Workflow App Template

- Category: B. Project-Type Templates
- Template ID: `enterprise_workflow_app`

## Applies When

Several actors hand off one case across states, time windows or approval decisions.

## Decision rules

For each transition bind the case, actor, current state, prerequisites and allowed effects. A denial preserves protected data. A specified hold may record a discrepancy and a next owner.

## Ambiguities / Gap Checks

Who can resolve an exception, and what must be checked again on resumption? Preserve the difference between a role and two distinct people.

## Worked example

A handoff expects matching item identifiers. Under a hold policy, one mismatch records a single discrepancy and leaves the case awaiting review.

## Boundary check

An unauthorized attempt cannot complete the handoff. Check the affected case, its history and a second case with a similar label.

## Change review

After a routing change compare in-flight and new cases. Confirm which assignment rules apply and whether prior decisions stay visible.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- roles
- workflow states
- approval rules
- permission model
- audit log
- notification rules

## Delivery evidence

Trace the same case through a permitted handoff, a denied action and any requested recovery. Record actor, state, affected fields and the unchanged comparison case.

## Booking intervals

Represent a booking by resource, local date, time basis and start and end instants. Use the agreed endpoint rule. For half-open intervals, two bookings overlap when each starts before the other ends. Compare the peak simultaneous demand with the capacity of each shared resource. A booking ending at 10:00 can precede one starting at 10:00 under that policy. Try a one-minute overlap, another room and cancellation. Apply a turnover buffer only when specified.

## Capacity and waiting lists

Scope each allocation to the resource and occurrence. Check capacity again at commitment. When the same seat can be used in different sessions, reserve it in one session and verify the other remains free. Try two claims for the last place. Cancellation frees only the applicable place. If automatic promotion was requested, check eligibility and order, then cancel again to rule out a second promotion.

## Guarded workflow

Identify the current state, actor, decision and allowed effects. Rejection, return for correction, cancellation and reopening can have different consequences. If a reviewer returns a submission for revision, preserve the prior decision and test the next permitted action. Try skipping a step, repeating the decision and acting on a second case. A failed attempt must preserve the case unless the user requires a specific recorded exception.
