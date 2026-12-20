# Performance Test Template

- Category: D. Quality / Security / DevOps Templates
- Template ID: `performance_test`

## Applies When

A response time, throughput or capacity claim needs a repeatable workload and measurement method.

## Decision rules

Define the user operation, start and end events, data volume, concurrent actors, warm-up, sample count and statistic. Report failed and timed-out requests with the measurements.

## Ambiguities / Gap Checks

Does the target constrain each operation, a percentile or a mean? Confirm only where this affects the pass decision.

## Worked example

For a target of every save within two seconds, 99 quick saves and one three-second save fail the target. Report all 100 attempts and the slow case.

## Boundary check

One local call cannot establish performance under concurrent load. A timeout remains a failed observation even if a later isolated retry succeeds.

## Change review

After optimization rerun the same workload and compare correctness, duration distribution, errors and resource use. Label any changed environment.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- load profile
- latency target
- throughput target
- test environment
- bottleneck criteria

## Delivery evidence

State the build, workload, dataset size, warm-up policy and measurement window. Report latency distribution, failures and sample count for each operation against its target.
