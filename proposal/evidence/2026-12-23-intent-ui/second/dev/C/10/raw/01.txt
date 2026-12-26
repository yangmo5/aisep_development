# Business understanding

**Goal.** Let a reading group collect private feedback on submitted drafts. Each writer can read the comments on their own draft, and the reviewers’ names are never shown to the writer.

**First completed loop**
1. A writer submits a draft to the group.
2. A reviewer reads a submitted draft and posts one or more comments on it.
3. The writer opens their own draft and sees those comments without any reviewer name.

**Objects and rules**
- **Draft:** the submitted work. Each comment belongs to exactly one draft; a draft can receive multiple comments.
- **Comment:** feedback from a reviewer. It is visible to the writer of that draft and is not visible to other writers.
- **Writer:** can see comments only on drafts they submitted. The writer-facing view must never show a reviewer’s name.
- **Reviewer:** can view submitted drafts and post comments. The text does not define who assigns reviewers or whether reviewers see each other’s names.
- **Reading group:** provides the shared context for drafts and feedback. No separate coordinator or admin role is specified; the first loop needs only a writer and a reviewer.

**Interaction highlight.** The writer’s own draft page should show all comments for that draft in one place, with reviewer identity omitted from the writer-facing view.

? When a reviewer posts a comment, is the writer able to see it immediately, or is it withheld until the review period closes?

@ draft submission | private feedback | reviewer anonymity | writer-owned visibility | reading group feedback