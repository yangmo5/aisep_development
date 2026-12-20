---
name: se-ui
description: Design or refine software-engineering workbenches and DSL-driven enterprise prototypes when shared visual rules, dense task flows, semantic bindings and browser review need to stay consistent.
---

# Shared SE UI

Use one shared method for workbenches and generated business applications. Keep project-specific values in the project's design contract, not in a second skill.

## Start from the owning contract

Find the project's design specification, canonical tokens, renderer and language resources. In the source project, read `docs/ui/DESIGN.md` and the relevant checks in `docs/ui/acceptance.md`. In a generated application task, use only the supplied business brief and the packaged `instructions/ui/DESIGN.md` and `design-tokens.json` when the task permits those reads. Trace the actual user task and the source of fields, actions, identity and version before changing a screen.

Share typography, spacing, density, control states and implementation assets. Choose a shell for the task: an engineering workbench supports conversation, inspection and review; a business application supports navigation, records and operations. Sharing does not require identical shells.

## Preserve meaning while changing presentation

- Bind controls to declared fields, queries, operations and validated parameter mappings. A suggestive business name is not evidence that a metric, action or relationship exists.
- Keep canonical English descriptors, display translation and verbatim user sources separate. Preserve actual business values and units.
- Treat the server as the permission and execution authority. A visual preview or frontend role check does not establish backend authorization.
- Distinguish the current working version from a proposed candidate. Show the affected scope and an explicit adoption action.
- When presentation metadata is insufficient, use a typed generic form or query table. Do not fill gaps with fabricated business behavior.

## Build the complete task

Use the existing token source and shared controls. Give each DOM region one renderer owner. Keep the main action and input position stable; disclose secondary evidence on demand. Place prototype-host tools outside the business application shell.

Design loading, no results, failure, permission denial, pending policy and stale-version states where they change the task. Associate errors with fields and preserve user input on recoverable failures. Keep primary actions visible as desktop panels resize. Contain table scrolling locally.

In Studio, start with a working prototype and built-in data flows. Keep trial records separate from the delivered app. Make sample filling optional and preserve typed values. Ordinary trial operations and opening a workflow review must not invoke a model or start a build. Applying a local change updates the prototype. Begin development only after the user confirms the current workflow and scope. Verify this in Studio with isolated data. Preserve business text and drafts when switching languages.

## Review visible results

Compare the same task and viewport before and after. Operate the primary flow with pointer and keyboard, check focus and overlays, and verify state preservation and whole-page overflow at desktop sizes 1440×900 and 1280×800. Pair screenshots with behavior evidence. Test new state transitions or bindings; do not add tests that merely restate CSS values.

For a shared asset change, verify both the workbench and a representative business application. Report what was changed, what was observed and which runtime integration remains.
