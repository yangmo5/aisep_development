# ML / AI Application Template

- Category: B. Project-Type Templates
- Template ID: `ml_ai_application`

## Applies When

A model produces a prediction, ranking or judgment that influences a user action.

## Decision rules

Define the prediction target, input availability at decision time, baseline and independent evaluation set. Record the model and data versions, known failure slices, abstention behavior and any review boundary.

## Ambiguities / Gap Checks

Which errors have materially different consequences? Keep unresolved decision thresholds separate from model output.

## Worked example

A sorting assistant labels 20 items, flags three uncertain items for review and leaves the final disposition to a person. Report accuracy on resolved labels and coverage separately.

## Boundary check

Near-duplicate items in development and evaluation can overstate quality. Group related records before splitting and disclose any overlap.

## Change review

After model or prompt changes, repeat the frozen cases and use fresh unseen inputs. Report new successes and regressions per slice.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- task definition
- data source
- model choice
- evaluation metric
- monitoring need

## Delivery evidence

Record the input cohort, model and configuration revision, evaluation rule, observed errors and fallback outcomes. Keep separate counts for abstentions and human corrections.
