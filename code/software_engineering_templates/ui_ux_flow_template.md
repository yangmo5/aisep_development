# UI/UX Flow Template

- Category: C. Phase-Specific Templates
- Template ID: `ui_ux_flow`

## Applies When

A user needs to complete an action, see the outcome and recover from a mistake in a desktop browser.

## Decision rules

Choose the control that expresses the action. Bind visual marks to the selected record or source coordinates. Preserve drafts and provide text feedback, a non-drag option where feasible and an obvious recovery path.

## Ambiguities / Gap Checks

Does a gesture change business data or only the view? Keep view operations reversible and ask only if the effect is ambiguous.

## Worked example

Place a marker a quarter of the way across an image. At half zoom the marker still lies at one quarter of the image width. Reopen the same source version.

## Boundary check

Replacing the image cannot silently attach old markers to a new revision. Check keyboard focus and keep a rejected edit available for correction.

## Change review

After changing layout or language, verify the selected record, unsaved values, labels and primary action at both desktop widths. Keep business values verbatim.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- user journey
- screens
- states
- forms
- validation
- empty/error states

## Delivery evidence

Record a successful task, an input correction and a cancellation using the applicable desktop controls. Check focus, preserved values and visible feedback after each step.

## Time-based annotations

Bind an annotation to a source revision, time base and start and end positions. Keep the segment identity stable through playback, zoom and reordering. Record speaker and text where applicable. Replay a selected interval after a seek and after reopening. Check the agreed treatment of touching or overlapping segments. A new recording at the same path may have a different timeline and needs a deliberate mapping.

## Geometry and scale

Keep model coordinates, unit scale and view transforms separate. Map the pointer back to model space before snapping. Shared endpoints need a shared identity when moving one should update connected segments. Under a Cartesian scale of one unit per grid step, a span of three by four measures five regardless of zoom. Verify an unrelated segment, undo and reload. A projected map can require a different distance rule.

## Image annotations

Store each mark against its image revision and source coordinates. Keep the displayed position stable through zoom, pan and resizing. Where a region is selected, define the meaning of edges, clipping and overlap. Select two nearby marks separately, move one and reopen the image. Confirm the neighbor stays put and that replacing the source does not silently transfer annotations.

## Board movement

A board move targets a card and an allowed position or state. Offer a keyboard-accessible selector when dragging is optional. A user who has excluded dragging should see only the agreed controls. Check that a denied move preserves the source lane and order. On success, read the destination, card identity and neighboring cards back after refresh.

## Print layout

Use the requested page size, printable area, margins, spacing and item dimensions. Derive rows and columns from available space. Preserve the pairing between each source record and its printed element. Inspect a long label and a count that requires one more page. Compare the actual print artifact with the selected records. Physical size and cut alignment require a physical check if promised.

## Visual comparison

Associate both versions with the same subject and define alignment before overlaying them. A divider or opacity change should affect the view only. Compare a known landmark at both extremes and at the midpoint. Check different aspect ratios, switching the selected pair and a missing counterpart. Retain the original sources and keep any explicit edit separate from inspection.

## Reveal and reset

Bind the visible face and any answer to the current item. When switching items, restore the agreed initial face and keep the stored answer unchanged. Check mouse and keyboard activation, an empty set and two cards with the same prompt. Revealing an answer alone supplies no evidence of recall. Scoring and review schedules need their own scope.

## Local media preview

Separate the local source, its display name and its playback state. On a file change, stop or retain earlier playback according to the requested behavior and avoid applying late events to the new selection. Try two different files with the same name, an unsupported format and a reload. If the browser can retain only metadata, explain how to select the file again. Local preview does not require a remote upload.

## Source and preview

Treat editable source as the saved value and derive the preview from the current revision. Keep cursor position, selection and undo history stable during a refresh. A stale render must not replace the latest preview. Check incomplete markup, a rapid correction and reopening the saved document. Keep preview rendering within the requested formatting features.
