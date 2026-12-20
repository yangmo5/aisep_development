# AI Agent Tool Template

- Category: B. Project-Type Templates
- Template ID: `ai_agent_tool`

## Applies When

An assistant can request a typed operation or propose a change on a user's behalf.

## Decision rules

Describe the input contract, actor, permitted effects and authoritative result. Distinguish proposing, approving and applying. A model explanation alone cannot establish a completed action.

## Ambiguities / Gap Checks

Which operations can run without approval, and what constitutes approval for each consequential action? Preserve existing decisions.

## Worked example

For an assistant preparing delivery slots, return two candidate times and a draft selection. The booking count stays at zero until the required decision arrives.

## Boundary check

If availability changes before confirmation, return the conflict with the draft intact. A second identical confirmation must follow the agreed retry rule.

## Change review

When a tool schema changes, replay prior valid, incomplete and rejected requests in isolation. Compare observable effects and the tool result consumed by the caller.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- capability
- input schema
- output schema
- side effects
- permissions
- eval cases

## Delivery evidence

Keep one authorized call and one declined or cancelled attempt. Record the tool version, decision and resulting business effect. Omit private arguments from shared evidence.
