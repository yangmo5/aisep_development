# Business Understanding

**Goal.** A reading group wants private feedback on submitted drafts. Each writer can see comments on their own drafts only. Reviewer names never appear in any writer-facing view.

**Shortest path from blank to first completion**
1. A writer submits a draft. The draft is now in `submitted` state and belongs to that writer.
2. A reviewer reads the submitted draft and adds at least one comment. The group may have one or more reviewers and one or more comments per draft.
3. The writer opens their own draft and sees the comment(s). First completion occurs when the writer has viewed at least one reviewer comment. No reviewer name is shown.

**Actors and results**
- **Writer:** identified by “writers.” Submits drafts and views feedback only on their own drafts. Other writers do not see those comments.
- **Reviewer:** identified by “reviewers.” Reads the draft and provides comments. The user does not say who assigns or selects reviewers; no coordinator, approver, or confirmation step is named. If reviewers self-select, no assignment action is needed for first completion.
- **Group:** receives a private feedback round. No additional group-wide visibility is stated.

**Boundaries**
- “Never the reviewers’ names” applies to every writer-facing view. A pseudonym that maps back to a reviewer’s name does not satisfy this.
- Feedback is attached to a specific draft. A writer cannot open feedback for another writer’s draft.
- No review count, deadline, approval/release step, or revision loop is stated; do not add these to the main flow.
- Whether reviewers can see each other’s identities or comments is not specified.

**Interaction highlight.** A writer’s “My feedback” view lists only that writer’s submitted drafts and opens each draft’s anonymous comment list in one step.

? When the same reviewer leaves multiple comments on one draft, the writer either sees each comment as a separate anonymous entry or sees them grouped under one persistent anonymous label; both satisfy “never the reviewers’ names” but give the writer different results.

@ draft | writer | reviewer | private feedback | anonymous comment | own-draft visibility