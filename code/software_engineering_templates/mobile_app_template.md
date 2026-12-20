# Mobile App Template

- Category: B. Project-Type Templates
- Template ID: `mobile_app`

## Applies When

An existing specification contains mobile-only commitments that may conflict with the desktop delivery scope. This entry is for manual scope review.

## Decision rules

Identify the underlying user outcome and record any reliance on device hardware or platform services. Keep desktop delivery as the active target. Isolate incompatible requirements for a scope decision.

## Ambiguities / Gap Checks

Can the stated outcome be met in the agreed desktop environment? A hardware-specific requirement needs an explicit scope decision before substitution.

## Worked example

A requirement asks to attach an existing picture. A desktop file picker can satisfy that outcome when the user accepts local files.

## Boundary check

An explicit requirement for on-device capture cannot be marked complete by demonstrating file upload. Leave the unmet dependency visible.

## Change review

If the owner agrees to a desktop alternative, trace the decision to the affected criteria. Retain the original wording and test only the confirmed desktop flow.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- platform
- offline needs
- push notification
- device capability
- API sync
- release channel

## Delivery evidence

Record only the compatibility decision and the agreed desktop outcome. This reference is excluded from automatic desktop recommendations.
