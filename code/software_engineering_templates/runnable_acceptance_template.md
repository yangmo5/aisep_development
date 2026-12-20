# Runnable Acceptance Template — R1–R7 (+R8)

- Category: C. Phase-Specific Templates
- Template ID: `runnable_acceptance`

## Applies When

A generated application is being evaluated beyond its interactive prototype.

## Decision rules

Use a clean data directory and the exact release under evaluation. Compare an independent expected outcome with the visible result and the saved record. Separate replay, simulation, actual operation and human sign-off.

## Ambiguities / Gap Checks

Which operation establishes the promised benefit after restart? Limit evidence to the roles, paths and runtime actually available.

## Worked example

Create a booking in the running application, reject an overlapping request under its exclusive policy, restart and read the original booking by identifier. Expect one active booking.

## Boundary check

An HTTP success, a rendered page or a matching screenshot cannot prove a durable state change. A skipped step remains unverified even if later steps pass.

## Change review

After an upgrade repeat the old and changed cases against the same data copy. Separately restore the prior version and compare its original state without overwriting new work.

## The standard

### R1 — Start in the declared environment

Run the documented entry point with only the stated prerequisites. Record the release identifier, local address, readiness signal and time to a usable first view. Report every additional setup step observed.

### R2 — Identity and gates

Use the identity model agreed for the product. For each protected operation verify an allowed actor, a denied actor and an unaffected record. Verify any permitted guest reads separately. A local single-user tool does not acquire a login requirement from this check.

### R3 — Durable data and restart continuity

Create a distinctive record in a separate test store. Close and restart the declared application, read the values by stable key and add another record. Check sequence continuity when numbering is required. Identify data that was intentionally transient.

### R4 — Main flow end to end

Follow the primary task through its actual controls, roles and terminal state. Include an exception and recovery. Compare list, detail and related counts. Preserve evidence from the same project and version throughout the run.

### R5 — Runtime rule enforcement

Exercise a valid transition and an invalid one against the same declared condition. Compare the authoritative data before and after. Distinguish a denied write from an agreed hold that records only a discrepancy.

### R6 — Audit traceability

For required events verify actor, time, target, result and applicable reason. Reconstruct one item through its history. Record gaps where required events cannot be observed. Apply the project's explicit retention and visibility rules.

### R7 — Repeatable verification

Use one documented verification entry point where required. It should use isolated data, surface failed prerequisites, report counts and return a failing result on a failed required check. Rerun from clean fixtures.

### R8 — Domain output

For a promised output open the downloaded, printed or rendered artifact and verify its values, grouping and audience. Distinguish print preview from physical output. Record omitted output checks with their reason.

## Delivery evidence

For each relevant gate capture the input, expected result, command or user action, observed result, record identity and version. Mark pass, fail, untested or out of scope with a reason. Attach the original failed attempt to a successful retry. Record human acceptance only when independently provided.
