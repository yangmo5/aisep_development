# Data Dashboard Template

- Category: B. Project-Type Templates
- Template ID: `data_dashboard`

## Applies When

People compare measures, categories or periods and need to understand how a figure was derived.

## Decision rules

Define the grain, eligible population, numerator, denominator, time window and refresh point of each metric. Keep default filters separate from access scope. Label partial periods and missing data.

## Ambiguities / Gap Checks

Should empty groups show zero, unknown or no result? Ask when the choice changes an interpretation or a downstream decision.

## Worked example

For two completed jobs out of four eligible jobs, show 50 percent. Drill down to those four records and confirm the same cutoff and visibility rules.

## Boundary check

An empty denominator cannot support a completion percentage. Keep unavailable readings distinct from a measured zero.

## Change review

Change the reporting day boundary and recompute a period containing a late event. Show the affected rows and preserve the prior published report if frozen.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- metrics
- data sources
- refresh frequency
- filters
- visualization type
- access control

## Delivery evidence

Trace a displayed total to source rows, filter values, refresh time and rounding. Include an empty selection and the result for a second permitted audience when roles differ.

## Readings and increments

Identify what one observation means before aggregating it. Sum independent increments, preserve individual readings and subtract consecutive cumulative meter values only where that matches the user’s measure. A series of temperatures has no daily sum by default. For an initial reading with no predecessor, show unavailable usage unless a baseline was given. Check a missing day, a corrected earlier value and the effect on the next day. Report resets and unit changes explicitly.

## Daily goals and reminders

For a daily target, sum dated increments in a shared unit and derive progress and remaining amount from the same total. A target change must leave the entries intact. Check a log at the day boundary, a zero or missing target and an amount above the goal. If reminders are requested, define their schedule, pause behavior and supported runtime. Verify a due reminder, disabling it and reopening. Report any limitation on delivery while the browser is closed.
