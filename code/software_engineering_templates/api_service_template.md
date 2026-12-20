# API Service Template

- Category: B. Project-Type Templates
- Template ID: `api_service`

## Applies When

A running service serves independent clients across a process or network boundary.

## Decision rules

Connect one operation to a durable record, its caller scope and an observable response. Specify what callers can safely retry after an uncertain outcome and how they can discover the result.

## Ambiguities / Gap Checks

What identifies one intent after a response is lost? Ask about a business key only if two plausible definitions change the result.

## Worked example

Submit a shipment request, lose the response and repeat the same intent. With a replay policy, return the original shipment identifier and one booking.

## Boundary check

Change the destination while keeping the key. Treat it as a conflict if the operation contract binds the original payload. Two distinct keys can represent two shipments.

## Change review

During a version transition exercise one old client and one new client against a restored copy. Compare readbacks after service restart.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- endpoint list
- request/response schema
- auth
- error model
- rate limit
- versioning

## Delivery evidence

Capture a call, a retry and a fresh intent against the same contract. Compare response values and count committed operations after each. Redact credentials and private payloads.
