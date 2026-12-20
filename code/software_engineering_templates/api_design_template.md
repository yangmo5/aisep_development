# API Design Template

- Category: C. Phase-Specific Templates
- Template ID: `api_design`

## Applies When

Two components exchange requests where types, error cases or compatibility need agreement.

## Decision rules

Specify the resource identity, method, field types, absent versus null behavior, success response and error recovery for one operation. Define pagination order and continuation semantics only for paged reads.

## Ambiguities / Gap Checks

Does an omitted field keep its previous value? Resolve the meaning of clearing it if editing is supported.

## Worked example

A partial update changes the display name. A following read returns the new name and the same contact preference, which the request omitted.

## Boundary check

Send an explicitly empty name when names are required. The response identifies that field and a read shows the prior value.

## Change review

Add an optional field and replay an old client request. Compare output, stored defaults and the next page cursor under the documented compatibility policy.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- endpoints
- schemas
- auth
- errors
- pagination
- versioning

## Delivery evidence

Pair a valid request and an invalid request with their responses. Record the contract revision and the observed effect of omitted, empty and explicitly cleared fields where relevant.
