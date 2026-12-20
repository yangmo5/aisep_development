# Web Application Template

- Category: B. Project-Type Templates
- Template ID: `web_application`

## Applies When

The product runs in a desktop browser and must preserve a coherent interaction across navigation and refresh.

## Decision rules

Connect the primary view to a real read and write path. Describe empty, editing, pending, successful and recoverable failure states. Keep trial data separate from application records and document the promised storage boundary.

## Ambiguities / Gap Checks

Does persistence mean this browser, this computer or a shared service? Ask when the answer changes whether another user or session can see a record.

## Worked example

Add an item, refresh and reopen its detail using a stable link. Confirm the same identifier and value in the agreed storage scope.

## Boundary check

If a save fails, preserve the draft and offer a retry. The list must reflect only the accepted result. A downloaded prototype alone cannot establish a shared deployment.

## Change review

After a change to navigation, test a bookmarked detail, a deleted item and a pending form. Verify the primary operation with mouse and keyboard on desktop.

## Required Inputs / Expected Fields

Check relevant facts against the project brief. Ask only when an unresolved choice changes the result.

- user flows
- routes
- frontend states
- backend APIs
- auth
- deployment target

## Delivery evidence

Record the desktop browser, build and starting state. Complete one main task, reload the page and compare persisted values. Include an interrupted submission and the visible recovery path.

## Posts and replies

Keep a post’s identity, author and visibility separate from its replies. Preserve the requested thread depth and ownership policy. If removal hides a thread, check the list, detail, search and reply views against the same visibility rule. Compare the author’s actions with another reader’s. Only include guest access, moderation or account restrictions when they belong to the agreed scope. Adding a reply should affect just its parent thread.
