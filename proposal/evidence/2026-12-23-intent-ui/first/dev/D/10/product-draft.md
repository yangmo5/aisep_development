# Blind Feedback for a Reading Group (working title)

**Outcome**

Every submitted draft gets private feedback from the other members of the reading group. The author reads the comments and cannot see which member wrote each one. This is a product-surface guarantee: the author’s feedback view contains no reviewer names, avatars, emails, or links to member profiles. It does not prevent an author from guessing in a very small group, nor can it reliably remove a reviewer’s name if the reviewer writes it into the comment text.

**Minimum flow**

1. **Start:** a member creates the reading group and becomes its organizer, then invites at least one other member. A lone author can save a draft but cannot receive feedback until another member exists.
2. **Open a round:** the organizer names the author and draft and sets a feedback close time. The organizer can see who has submitted and how many reviews each draft has received.
3. **Submit:** the author submits their own draft. It enters “awaiting feedback.” Only group members other than the author may comment on it; the author cannot comment on their own draft in the same round.
4. **Review:** each eligible reviewer reads the draft—the author’s name is visible to reviewers—and submits one consolidated feedback note per draft. Reviewers see their own submitted note but not other reviewers’ notes.
5. **Read:** by default, when the feedback window closes, the author sees all notes for their own draft as numbered cards. The cards show comment text only: no reviewer names, avatars, emails, or exact submission times. The author can mark cards as read. The draft becomes “feedback received.” Reviewers see “submitted”; the organizer sees completion counts; other members see no feedback text.

**Rules that keep the result intact**

- The author sees feedback only on their own drafts, never on another member’s draft.
- Removing a reviewer or closing a round must not turn an anonymous card into a named one. If a reviewer withdraws before the author opens the feedback, the card disappears; after opening, it may be removed but never reattributed.
- Comments submitted after the close time do not enter that round. Reopening a round adds new anonymous cards without exposing earlier reviewers.
- The interface removes identity fields, but it does not automatically redact self-identifying details written into the comment itself. Reviewers are shown exactly what the author will see before sending.

**Interaction highlight**

A **blind preview** in the reviewer’s compose view: the reviewer sees the comment as the author will see it—name replaced by “Reviewer 2,” no avatar, no timestamp—and can edit before sending. This makes the anonymity promise concrete and catches accidental signatures. The author’s side stays equally plain: a short stack of numbered cards with “mark as read,” no reply box in the minimum version.

? Do comments become visible to the author as they arrive, or only after the feedback window closes? Real-time feels faster but lets timing and order hint at identity; batch opening protects anonymity but makes the author wait.

? Can the organizer or a group admin read comment text or see who commented? This decides whether “private” means author-and-reviewer only, or staff-visible for moderation.

? Can reviewers see each other’s comments? Independent private notes preserve separate viewpoints; a shared thread changes the feedback dynamic and may make reviewers more cautious.

? Should authors be able to reply to comments? A reply creates conversation and clarity, but also a channel for identity leakage and social pressure; one-way feedback is simpler.

@ reading group | draft feedback | blind review | author-visible comments | reviewer anonymity | private feedback