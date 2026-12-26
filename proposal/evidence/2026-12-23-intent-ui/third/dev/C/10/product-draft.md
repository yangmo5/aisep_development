## Business understanding

**Goal.** The reading group wants private feedback on submitted drafts: a writer submits a draft, one or more reviewers comment on it, and the writer can read all comments on that draft without ever seeing a reviewer’s name.

**First completion path**
1. A writer submits a draft. The draft is linked to that writer as its author.
2. A reviewer gains access to the submitted draft and adds one or more comments. Comments are additive; no per-draft or per-reviewer limit is stated.
3. The writer opens their own draft and sees all comments on it. In the writer role, the person sees comments only on drafts they authored—never comments on another writer’s draft. Every writer-facing view hides reviewer names; internal attribution may be retained but is not exposed.

**Rules and boundaries**
- Feedback is private, not public.
- Reviewer names never appear to writers—including when there is only one reviewer. Hiding must apply across writer-facing lists, detail views, and exports.
- Multiple reviewers and repeated comments are allowed; all comments remain visible to the draft’s writer. Comments are not deduplicated.
- No scoring, approval, deadline, or moderation step is stated; none is required for the first completion.
- Interaction highlight: a single “my draft” page lists all comments on that draft with reviewer identifiers removed, so the writer can read the feedback directly without seeing reviewer metadata.

? On submission, either the draft enters a shared pool that any reviewer can claim immediately, or it remains pending until someone assigns one or more reviewers; the start of feedback and control of reviewer load differ.
? For a comment, either only the commenting reviewer and the draft’s writer can see it, or other reviewers/group organizers can also see it; “private” means one-to-one versus group-private while writer access remains own-draft only.
? When a writer sees multiple comments, either no reviewer labels appear at all, or stable anonymous labels let the writer tell which comments came from the same reviewer; names remain hidden either way, but the writer’s ability to link comments differs.

@ submitted draft | private feedback | writer-scoped comment visibility | reviewer anonymity | reviewer assignment | anonymous comment labeling