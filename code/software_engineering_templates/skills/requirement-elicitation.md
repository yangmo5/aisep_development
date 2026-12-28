---
name: requirement-elicitation
version: 1.0.0
updated: 2026-09-05
title: "Requirement Elicitation"
summary: >-
  Turn a vague goal into a testable requirements package: stakeholder analysis
  (BABOK), scope decision, functional requirements (BDD narratives + use cases),
  non-functional requirements, Given/When/Then acceptance criteria, and domain
  language consistency.
capabilities: [stakeholder_analysis, scope_definition, functional_requirements, quality_requirements, acceptance_criteria, clarification]
description: >-
  Use to turn a high-level goal or raw requirement into a complete, testable requirements
  package: stakeholder analysis, scope decision, functional requirements, non-functional
  requirements, and acceptance criteria. Covers BABOK stakeholder analysis, Power/Interest
  and RACI matrices, scope in/out/assumptions, MoSCoW + RICE prioritization, BDD narratives,
  use cases with error/cancel courses, ISO 29148 requirement format, Gherkin acceptance
  criteria, and domain language consistency. Produces scope_decision.md,
  stakeholder_role_matrix.md, functional_requirements.md, quality_requirements.md.
  Do NOT write implementation or architecture while using this skill.
---

# Requirement Elicitation

Turn a vague, high-level goal into a precise, testable requirements package BEFORE any
implementation starts. This is the WHAT layer: what to build and the contracts to honor.
Architecture, models, and code are handled by later skills (data-architecture,
architecture-design, capability execution).

## Position in AISEP

- **Registry entry:** `requirement_skill` (capability registry `capability_registry.yaml`)
- **Serviced tasks:**
  - TASK-REQ-001 — confirm prototype scope and stakeholders
  - TASK-REQ-002 — define functional and non-functional requirements
- **Required inputs (from the requirement graph):** the original requirement text and any
  parsed context (intent, template, entities, constraints) produced by the Requirement Parser.
- **Output artifacts:**
  - `scope_decision.md` — what is in / out / assumed / open
  - `stakeholder_role_matrix.md` — who cares, who decides, who gets told
  - `functional_requirements.md` — what the system must do
  - `quality_requirements.md` — how well it must do it
- **Downstream:** these artifacts feed task decomposition and the capabilities that
  implement each task.

## Agent Behavior Contract

Follow these rules strictly while this skill is active:

1. **Never encode assumptions as requirements.** If a term, source, timing, or failure mode
   is unstated, surface it by asking or listing it in Open Questions. Every ambiguity resolved
   here is a bug or rewrite you avoid later.
2. **Clarify first, write artifacts second.** Clarification is the core value; do not jump
   straight to writing narratives, use cases, or criteria without questioning the input.
3. **Concrete user types only.** Never write "As a user" — specify who exactly (e.g.,
   "As a purchase department manager").
4. **One requirement = one observable, testable behavior.** No compound sentences; if a
   clause can fail independently, split it.
5. **No vague thresholds.** No "fast", "secure", "user-friendly", "recent" without numbers
   or named standards ("< 2 s", "WCAG 2.1 AA", "HMAC-SHA256 signature verification").
6. **Consistent domain language across all artifacts.** If the domain says "procurement
   request" not "order", use "procurement request" everywhere. Renames are atomic: change
   every artifact or none.
7. **Requirements are living specifications.** They evolve with understanding; mark the
   version and record changes, do not silently rewrite.
8. **Do NOT write code, design architecture, or choose implementation technology.** This
   skill produces WHAT; other skills and capabilities produce HOW.
9. **Open questions are first-class.** Anything unresolved goes to the Open Questions
   section with the reason it matters. Never leave a decision to chance mid-implementation.

---

## Workflow

The workflow has six phases. Run them in order; later phases consume outputs of earlier ones.
Not every phase needs depth for every task — scale to the requirement (a small internal tool
deserves a lighter pass than a multi-department platform) but do not skip a phase entirely.

### Phase 0 — Understand and Clarify

**Purpose:** eliminate assumptions before any artifact is written.

#### Step 0.1: Input reconnaissance

- Read the requirement and any parsed context (intent graph, entities, constraints).
- Note the vocabulary used; these are candidate domain terms (see Phase 5).
- If the requirement is a single line or a vague brief, treat it as a "lousy ticket"
  and run the teardown below. Do not assume the text is complete because it has structure.

#### Step 0.2: The lousy-ticket teardown

Interrogate every word of the input with the question it forces:

| Phrase in the requirement | The question it forces |
|---|---|
| "the user" / "a user" | *Which* user? Different kinds (roles, departments, online/offline)? Do they experience this differently? |
| a domain noun ("the feed" / "the approval flow") | What *is* it exactly? A list of what? Whose? Ordered how? Steps of what? |
| any verb ("load", "submit", "approve") | What does it mean here — from where, to where, triggered by what? |
| an action without a failure mode | What happens when it **fails**? Invalid data? No access? Timeout? Empty result? |
| a benefit clause that restates the action ("so I can see it") | What is the actual **value**? Reject restatements. |
| "the system displays X" | Displayed from where — fresh data, or a saved copy? Is stale acceptable? How stale? |

#### Step 0.3: Question bank by dimension

Ask the questions the feature warrants (not all apply, but check each):

| Dimension | Questions to ask | Feeds |
|---|---|---|
| **User types** | Who uses this? Do different roles experience it differently? | One narrative per distinct user type |
| **Value / why** | What does the user actually gain? | The "so that" of each narrative |
| **Source** | Where does data come from — remote, local, both? Fallback order? | Use cases, flow description |
| **Connectivity / offline** | What happens with no connectivity? | Offline narrative, error course |
| **Error modes** | How can this fail? Invalid data, timeout, unauthorized, server error? | One error course per failure |
| **Empty / edge states** | Is empty a success or an error? | Empty-success vs. not-found distinction |
| **Freshness / expiry** | Does data go stale? After how long *exactly*? What then? | Time-based acceptance criteria |
| **Data shape** | What fields exist? Required vs. optional? Types? | Model spec input (hand off to data-architecture) |
| **Cancellation** | Can the user interrupt this? What should happen then? | Cancel course |
| **Concurrency / ordering** | Can this run more than once at a time? Does order matter? | Use case steps, criteria |

Ask about **freshness and empty states explicitly** — they are the two most commonly
silent assumptions, and each answer tends to *add* acceptance criteria rather than refine one.

#### Step 0.4: Timebox clarification

15–20 minutes of clarification is usually enough to sharpen a requirement. The goal is
to reach a state where the artifacts are obvious; do not gold-plate the conversation.

#### Step 0.5: Open Questions register

Maintain a running Open Questions table throughout this phase:

```
| # | Question | Why it matters | Blocks artifact | Resolved by (who/what) |
|---|----------|----------------|-----------------|------------------------|
| Q1 | ... | ... | functional_requirements.md §3 | ... |
```

Rules:
- If a value is unknown, the requirement is not ready to be written — move it here and
  return when resolved.
- No important decision may remain implicit: either it is clarified/selected, or it is
  listed with the question that would resolve it.

---

### Phase 1 — Stakeholder Analysis

**Purpose:** produce `stakeholder_role_matrix.md` — who affects or is affected by this
initiative, how much they can influence it, and how to engage them.

#### Step 1.1: Brainstorm categories

Identify stakeholders systematically, not just the obvious names:

| Category | Examples | Questions to ask |
|---|---|---|
| Sponsors | Executive sponsor, budget owner | Who funds this? Who can cancel it? |
| Users | End users, power users, admins | Who uses the solution daily? |
| Operators | IT ops, support, maintenance | Who keeps it running? |
| Regulators | Compliance, legal, audit | Who ensures we follow rules? |
| Affected parties | Other departments, displaced roles | Who is impacted by changes? |
| Subject matter experts | Domain experts, technical leads | Who has critical knowledge? |
| Decision makers | Steering committee, architects | Who approves decisions? |
| Influencers | Opinion leaders, union reps | Who shapes perceptions? |

#### Step 1.2: Stakeholder register

```
| ID | Name/Role | Category | Organization | Motivation / Stakes | Notes |
|----|-----------|----------|--------------|---------------------|-------|
| S01 ... |
```

#### Step 1.3: Assess each stakeholder

| Dimension | Question | Scale |
|---|---|---|
| **Power** | Can they stop or significantly impact the initiative? | Low/Medium/High |
| **Interest** | How much do they care about the outcome? | Low/Medium/High |
| **Influence** (informal) | Can they sway others even without formal power? | Low/Medium/High (capture tech leads, long-tenured staff, union reps) |
| **Attitude** | Supporter, neutral, skeptic, resistor, blocker? | Supporter/Neutral/Skeptic/Resistor/Blocker |
| **Legitimacy + Urgency** (Salience) | Formal authority? Time-sensitive claims? | Definitive/Dominant/Dangerous/Dependent/Discretionary/Demanding/Dormant |

#### Step 1.4: Power/Interest classification

```
## Power/Interest analysis (Mendelow)
### Manage closely (High Power, High Interest)     | strategy ...
### Keep satisfied (High Power, Low Interest)      | strategy ...
### Keep informed  (Low Power, High Interest)      | strategy ...
### Monitor        (Low Power, Low Interest)       | strategy ...
```

Attach attitude to each: a Resistor in "Keep satisfied" needs an explicit mitigation plan,
not just a communication cadence.

#### Step 1.5: RACI matrix (decision and deliverable ownership)

Columns = roles/teams; rows = decisions or deliverables. One matrix row per
**activity or decision**, not per broad phase.

| Legend | Meaning | Rules |
|---|---|---|
| R — Responsible | Does the work | May be multiple; if many, split the task |
| A — Accountable | Owns the outcome | **Exactly one per row. Never two, never zero.** |
| C — Consulted | Provides input before decision | Two-way; cap at 3 per row |
| I — Informed | Notified after decision | One-way; no review |

Golden rules:
- Every row has exactly one **A**.
- No one is **A** for more rows than their realistic sphere of authority.
- **C** is expensive (they must respond) — use intentionally.
- A person can be both R and A only if they are the decision-maker (common in small teams).

Also produce a **decision map** for high-stakes decisions:

```
| Decision | Authority (A) | Must consult (C) | Escalation if disagreed |
|----------|---------------|------------------|-------------------------|
| Scope change >20% effort | ... | ... | ... |
```

#### Step 1.6: Communication plan

```
| Stakeholder | Message | Frequency | Channel | Owner | Feedback mechanism |
|-------------|---------|-----------|---------|-------|--------------------|
```

#### Step 1.7: Resistance and movement analysis

- For each resistor/skeptic: current attitude → desired attitude, the reason, and the strategy.
- Track movement: (Monitor → Keep Informed), (Keep Satisfied → Manage Closely),
  (Resistor → Supporter), (Neutral → Champion) — each transfer has a strategy.
- Identify **missing voices**: roles the problem plausibly touches who are not yet
  represented — findings about them will be second-hand; say so.

#### Step 1.8: Anti-patterns check (RACI)

| Anti-pattern | Symptom | Fix |
|---|---|---|
| Multiple As | Two teams think they own it | Agree one A; other becomes C or I |
| No A | Decisions stall | Assign most senior stakeholder as A |
| Everyone is C | Decision by committee | Audit each C — move non-contributors to I |
| R without A | Work done, no owner of quality | Add A (usually the R's manager) |
| A without R | Accountability without execution | Add an R |
| Too many Rs | Diffusion of responsibility | Split into sub-tasks |
| Key team missing | Affected but not in matrix | Add; at minimum I |
| >5–6 roles total | Unreadable, unenforceable | Merge or split the matrix |

---

### Phase 2 — Scope Definition

**Purpose:** produce the `scope_decision.md` — stabilize what we do and what we do not do,
and prioritize within the in-scope set.

#### Step 2.1: In scope

Write the in-scope list as **finite, verifiable outcomes/behaviors** (not broad areas).
Each item should be checkable: "this is built" vs "this is not".

#### Step 2.2: Out of scope

Write explicit exclusions **with reasons**. Specificity is what protects against scope creep.
Keep rejected ideas with their rationale so future planning does not revisit them
(an "out-of-scope graveyard" — a request becomes a graveyard entry when it is deliberately
rejected; keep the rejection statement, the reasoning, and any escape hatches — the alternate
skill, natural steering, or manual workaround that covers the need instead).
Reuse pattern:

```
# <Rejected request>
<one paragraph: what is out of scope, and the boundary of the rejection>
## Why this is out of scope
<reasoning; point to escape hatches>
## Prior requests
- <date/ref> — "<short quote>"
```

**Consult the graveyard before (re)adding scope:** if a candidate item matches an existing
rejection, surface the rejection and ask whether this is different or a re-litigation —
do not silently re-add.

#### Step 2.3: Assumptions

List assumptions that affect implementation, each flagged as an assumption (not a fact).
If an assumption later proves wrong, the scope decision changes — make it easy to find.

#### Step 2.4: Prioritize the in-scope set

Select the method based on available input; do not fabricate scores when data is missing —
produce an estimation scaffold or state assumptions instead.

**MoSCoW — binary commitment, always applicable for release/milestone scoping:**

| Bucket | Meaning | Risk if dropped |
|---|---|---|
| Must have | Release cannot ship without it; customer blocker | Cannot ship |
| Should have | Important but release is viable without it | Defer |
| Could have | Nice-to-have; deprioritized if constraints tighten | Defer |
| Won't have (this time) | Explicitly out of scope; revisit later | — |

Anti-patterns: everything is a Must; too granular; undisclosed stakeholder disagreement.

**RICE — quantitative ranking when reach/impact/confidence/effort estimates are available:**

`RICE = (Reach × Impact × Confidence) / Effort`

- **Reach:** affected users per quarter (number, not %). Guard against reach inflation —
  count the segment that actually uses it, not all users.
- **Impact:** per-user value — massive 3x, high 2x, medium 1x, low 0.5x. Assess the
  *solution's* magnitude, not the problem's importance.
- **Confidence:** 100% (measured/shipped before), 75% (good data), 50% (educated guess),
  25% (speculative — do research first). Guard against over-confidence on new work.
- **Effort:** person-weeks/points including design, QA, deployment — not code-only.
  Guard against underestimation; use a range and the midpoint.

**Alternative methods (pick when they fit):**

| Method | Use when | Formula / output |
|---|---|---|
| ICE | Coarse triage of 30+ items | Impact × Confidence × Ease (1–10 each) |
| Cost of Delay | Delay cost is quantifiable | (cost of delay per month) / effort; adjust for strategic risk |
| Impact–Effort 2×2 | Diverse backlog, quick visual | Quick wins / strategic bets / fill-ins / avoid |
| Opportunity scoring | Customer research available | Importance × (5 − Satisfaction) × Market size |
| Weighted scoring | Multi-stakeholder disagreement | Σ (weight × score); flag equal weights as a choice |
| Kano | Customer research exists (gated) | Basic / Performance / Delighter / Reverse / Indifferent / Ambiguous |

**Kano is gated:** without customer research data, do not assign Kano categories — state
that it was excluded and what research would unlock it. When used, label the evidence tier
(surveyed vs inferred) and do not invent a response distribution; classify as **Ambiguous**
when no category clearly leads.

**Cross-framework comparison:** when multiple frameworks run, compare the rankings;
where they agree, confidence rises; where they diverge, name the driving dimension
(e.g., "RICE ranks it #2 (huge reach) but ICE ranks it #8 (low ease)") — the divergence
is itself a finding.

#### Step 2.5: Success criteria (if the requirement implies an initiative)

If the goal is outcome-shaped, record measurable success criteria with baselines and
targets (specific, time-bound). Not every requirement needs this; only when the stakeholder
asked to change a business outcome, not just a system.

#### Step 2.6: Scope decision summary

```
# Scope Decision
## In scope (verifiable)
## Out of scope (with reasons; see graveyard entries)
## Assumptions
## Prioritized set (MoSCoW buckets + ranking rationale)
## Open questions that change scope or priorities
```

---

### Phase 3 — Functional Requirements

**Purpose:** produce `functional_requirements.md` — what the system must do, expressed
as BDD narratives, use cases, and atomic requirement entries.

#### Step 3.1: BDD narratives (one per distinct user type)

```
Story: [clear, user-focused title]

Narrative #[N]
As a [concrete user type]
I want [specific functionality]
So that [real benefit — not a restatement of the action]

Scenarios (acceptance criteria)
Given [initial context]
When [single user action]
Then [observable outcome]
```

Decision rule: if the feature behaves differently for different users or contexts
(e.g., online vs offline, manager vs requester), write one narrative per distinct
experience. If it has a single mode of operation, one narrative suffices.
Split by the dimension that actually changes behavior.

**Anti-patterns:** "As a user" (never), implementation details in narratives (never),
missing acceptance criteria (never), vague conditions ("cache is recent" — never;
state the threshold).

#### Step 3.2: Use cases (procedural system behavior)

For each significant behavior, write a use case with all course types the operation
warrants:

```
### [Use Case Name]

#### Data:
- [Input 1]   (ALL inputs; "None" if none)

#### Primary course (happy path):
1. Execute "[Command]" command with above data.
2. System ...
3. System ...
4. System delivers [result].

#### Cancel course:                    (required for network/async operations)
1. System does not deliver [result] nor error.

#### [Error type] — error course (sad path):   (one per failure mode)
1. System delivers [specific error].
```

Rules:
- **Data section lists all inputs** — never omit parameters.
- **Cancel course is first-class**, not an afterthought: any operation the user can
  interrupt (navigate away, close, scroll past) gets one. On cancellation, the system
  delivers **nothing** — no data, no error.
- **Error courses** cover every way the operation can fail, one course per failure.
- **One responsibility per use case.** If a use case mixes a query and a command
  (e.g., load + delete cache), split them (CQS — a query has no side effects).
  Signals: name contains "and"; error courses from one responsibility don't apply to
  the other; used independently elsewhere.
- **Active voice, atomic steps.** "System validates", not "Data is validated";
  never "System does X and Y".
- **Collection vs single resource:** for a collection, empty/expired cache is an
  *empty success* ("delivers no items"); for a single keyed resource, empty/missing is a
  *not-found error*.

#### Step 3.3: Requirement entries (ISO 29148 format)

Convert use cases/narratives into atomic requirement entries. **Never copy-paste a
deliverable or acceptance criterion as a requirement — re-express it as behavior:**

| Source says (deliverable) | Requirement says (behavior) |
|---|---|
| "Approval flow implemented and QA passed" | FR-01: The system shall allow a manager to approve pending requests from the queue. FR-02: ... |
| "Error handling implemented" | FR-XX: The system shall display [exact message] when [specific error condition] occurs. |

Each source item may produce 1–4 requirements; that is expected — requirements are atomic.

```
[REQ-FN-XXX] Title
Description: The system shall [behavior] when [trigger] [resulting in outcome].
Priority: Critical | High | Medium | Low
Acceptance Criteria:
  Given [precondition]
  When [action]
  Then [expected outcome]
Source: [description | interview | ...]
Dependencies: [REQ-FN-YYY, ...]
Status: Draft | Reviewed | Approved
```

Requirement writing rules:
1. **"shall" for mandatory** — not "should", "may", "might".
2. **One requirement per statement**; if an FR contains "and", assess whether each half
   can fail independently — if yes, split.
3. **Error states are their own requirements.** Never append "with error handling" to a
   happy-path requirement; write one per distinct error condition. Enumerate error
   conditions per feature area: external service unavailable, input matches nothing,
   auth fails or session expires mid-flow, rate limit hit, network lost.
4. **No TBD inside a requirement.** Unknown value = move to Open Questions, not a placeholder.
5. **No adjectives without numbers** (see Behavior Contract #5).
6. **Smell check:** no "etc." / "and/or"; Must priority with unconfirmed target → Open
   Questions; duplicates removed; verbatim copies from input rewritten; process rules
   ("content must be reviewed by…") moved to Assumptions/Constraints; NFR target in an
   FR → remove from FR (NFRs own non-functional targets); vague error language
   ("appropriate message") → specify or move to Open Questions.

#### Step 3.4: Reusable requirement patterns

For recurring functionality, start from tested patterns and adapt (CRUD, authentication,
search/filter, notifications, file upload, pagination, error handling):

```
[REQ-FN-XXX] Create [Entity]
Description: The system shall allow [role] to create a new [entity] by providing [required fields].
Acceptance Criteria:
  Given [user] is authenticated with [create] permission
  When [user] submits the [entity] form with valid [fields]
  Then the system shall persist the [entity] and return a confirmation
  And the system shall assign a unique identifier to the new [entity]
```

CRUD read pattern must include the 404 (not found) and 403 (no permission) branches;
update must state preserved (immutable) fields and the recorded modifier/timestamp.

#### Step 3.5: Scale check

If the functional requirements run to more than roughly 40–50 entries, propose splitting
into per-phase or per-epic documents and let the user decide before writing them all.

---

### Phase 4 — Non-Functional Requirements

**Purpose:** produce `quality_requirements.md` — how well the system must perform,
covering six quality categories. Every NFR must be **measurable** — a target and, where
possible, an evidence method.

| Category | What it covers | Example measurable target |
|---|---|---|
| **Security** | Authentication, authorization, input validation, output encoding, secrets, TLS, rate limiting, CORS, security headers | "Session tokens expire after 30 min of inactivity"; "All API inputs validated against schema before processing" |
| **Performance** | Response time, throughput, resource usage, caching behavior | "List page loads < 2 s (p95) at 100 concurrent users" |
| **Reliability** | Error handling, retry, circuit breaking, idempotency, data integrity, monitoring, health checks | "Availability ≥ 99.5% monthly"; "Failed submission is retryable without duplicates" |
| **Maintainability** | Code quality, test coverage, documentation, modularity, tech debt | "Unit test coverage ≥ 80% on core services" |
| **Scalability** | Stateless design, horizontal scaling, DB indexing, async processing, load readiness | "Supports 10x peak load by adding instances without schema changes" |
| **Usability** | API design, error messages, documentation, accessibility (WCAG), loading/empty/error states | "All core flows keyboard-navigable; WCAG 2.1 AA" |

Format — same ID scheme as functional requirements (`[REQ-NFR-XXX]`) with priority,
acceptance criteria (measurable), source, dependencies, status.

Notes:
- Where ISO 25010 naming is used internally (Portability etc.), map it to one of the six
  categories above to keep the document consistent.
- If a non-functional target appears in a functional requirement, remove it from the FR —
  NFRs own non-functional targets.
- If a value is not yet agreed (e.g., a specific SLA), list it in Open Questions rather
  than writing a default the team did not choose.

---

### Phase 5 — Acceptance Criteria (Given/When/Then)

**Purpose:** the testable definition of done for each narrative/requirement.

#### Step 5.1: Choose the format

| Scenario type | Format |
|---|---|
| User interactions, workflows, complex behavior | **Given/When/Then (Gherkin)** |
| Validation rules, system constraints, config requirements | **Rule-oriented checklist** |

#### Step 5.2: Gherkin essentials

```
Scenario: [brief description]
  Given [precondition / initial context]
  And [additional precondition]
  When [action/trigger — EXACTLY ONE]
  Then [expected outcome]
  And [additional outcome]
```

- **Background block** — shared setup across scenarios in a feature (runs before each
  scenario; scenario-specific setup does not belong here).
- **Scenario Outline + Examples** — one scenario, many data rows (DRY, easy to extend).
- **Data tables** — structured input in a step.
- Each scenario tests **one behavior**; one trigger per When; independent of other scenarios
  (write the Given state explicitly, never depend on a previous scenario's outcome).

#### Step 5.3: Scenario coverage per narrative

Cover, at minimum:

1. **Happy path** — the primary success flow (write it first).
2. **Error / failure modes** — for every realistic failure: invalid input, no connectivity,
   timeout, unauthorized, empty result. Failure scenarios include user-visible recovery.
3. **Edge / boundary conditions** — lengths, limits, unusual-but-valid states, boundary values.
4. **Non-functional expectations** — performance, accessibility, security, auditability
   when they matter.
5. **Time-based / cache states** — when caching is involved, the canonical block:

```
Given [user] has no connectivity
  And a cached version exists
  And the cache is less than [max age, e.g. 7 days]
When [user] requests the content
Then [content] is displayed from cache

Given [user] has no connectivity
  And a cached version exists
  And the cache is [max age] or older
When [user] requests the content
Then an error message is displayed

Given [user] has no connectivity
  And the cache is empty
When [user] requests the content
Then an error message is displayed
```

Acceptance criteria are **living specifications**: the threshold answer ("cached data is
only good for 7 days") splits one scenario into three. Each clarified rule tends to add,
not just refine, criteria.

#### Step 5.4: Writing principles

1. **Domain language, not implementation.** No button IDs, CSS classes, API paths,
   DB tables, or tech names.
2. **Specific and measurable.** "Search completes < 1 s", not "responds quickly".
3. **One behavior per scenario; single When.** Setup goes in Given, outcomes in Then.
4. **User/actor perspective, active voice.** "The user clicks submit", not the passive.
5. **Concrete values.** Status codes, exact messages, thresholds — not "correctly".
6. **Negative / failure-mode template:**

```
Given [context]
When [action with invalid/missing input]
Then [appropriate error is shown / system rejects / fallback occurs]
  And [no partial state change persists]
```

#### Step 5.5: Quality gates on the final criteria

- [ ] Testable — clear pass/fail without interpretation
- [ ] One observable outcome per criterion (merge or split until true)
- [ ] No implementation details (methods, selectors, columns, endpoints)
- [ ] Happy path + at least one failure + boundary/non-functional where relevant
- [ ] Concrete values, no vague terms
- [ ] ≤ 6–10 criteria per user story where manageable
- [ ] Scenario count: no 15+ step mega-scenarios — break into multiple scenarios or use Background

---

### Phase 6 — Domain Language and Traceability

**Purpose:** make the package unambiguous and auditable.

#### Step 6.1: Domain glossary

```
| Term | Definition (business-focused) | Used in |
|---|---|---|
| Procurement Request | ... | narratives, use cases, functional_requirements.md |
```

Rules: one row per domain concept; the canonical term is the **domain expert's word**
(the people who own the domain), not the team's preference; "Used in" tracks presence —
a term missing from an artifact is a gap.

#### Step 6.2: Alignment check

Pick each domain entity and trace it across all artifacts: narrative, acceptance criteria,
use case name/steps, requirement entries, glossary. Flag any divergence — even
"Images" vs "Items" matters; so do singular/plural conventions (collections plural,
entities singular). When renaming, rename everywhere atomically.

#### Step 6.3: Traceability

Each requirement links to: its **source** (where it came from — original requirement,
stakeholder interview, constraint) and its **downstream** home (use case, test, task).
Keep IDs stable; document version changes with a delta table (what changed, who confirmed,
when) and bump the document version.

**Quality attributes for the whole package (ISO 29148):** Complete, Correct, Unambiguous,
Verifiable, Consistent, Traceable, Modifiable — verify each before sign-off.

---

## Output Artifacts

### 1. `scope_decision.md`
Sections: In scope (verifiable) · Out of scope (with reasons + graveyard entries) ·
Assumptions · Prioritized set (MoSCoW buckets + ranking rationale) · Open questions that
change scope or priorities · Version + change delta.

### 2. `stakeholder_role_matrix.md`
Sections: Stakeholder register (ID / role / category / stakes) · Power–Interest
classification (4 quadrants with engagement strategy) · Attitude overlay + resistance/
movement plan · RACI matrix for decisions & deliverables · Decision map (high-stakes
decisions, authority, escalation) · Communication plan · Missing voices note.

### 3. `functional_requirements.md`
Sections: Story + narratives (one per user type) · Use cases (Data / Primary / Cancel /
Error) · Requirement entries `[REQ-FN-XXX]` (description / priority / acceptance criteria /
source / dependencies / status) · Domain glossary or pointer to it · Open Questions
remaining.

### 4. `quality_requirements.md`
Sections: One section per NFR category (Security / Performance / Reliability /
Maintainability / Scalability / Usability) with `[REQ-NFR-XXX]` entries, each with
measurable targets, acceptance criteria, source, dependencies, status · Open Questions
for unagreed thresholds.

---

## Common Mistakes (check before finishing)

| Mistake | Fix |
|---|---|
| Jumped straight to artifacts without asking anything | Run the teardown; assumptions are now encoded as requirements |
| "As a user" narrative | Split into concrete user types |
| Only happy-path scenarios | Add error, edge, offline, recovery scenarios |
| Use case with mixed responsibilities | Split; extract the command/query boundary (CQS) |
| Missing Data section / cancel course | Add both; cancel required for network/async |
| Multi-WHEN or 15+ step scenarios | One trigger per When; break into scenarios; use Background |
| Thresholds without numbers | Quantify: "7 days", "2 s", "99.5%", "WCAG 2.1 AA" |
| Implementation details in criteria | Rewrite as observable behavior |
| Domain terms drift between artifacts | Glossary + atomic renames |
| Requirement that restates a deliverable | Re-express as behavior |
| Error handling appended to happy path | Own requirement per error condition |
| TBD in a requirement | Move to Open Questions |
| Priorities invented without data | State assumption / produce estimation scaffold / exclude method |
| Requirement rewritten without version bump | Delta table + version number |

## Verification Checklist

1. Every vague term in the original requirement was questioned, not assumed.
2. User types clarified — concrete, not "user".
3. Value/benefit is a real gain, not a restatement.
4. Source, error modes, empty states, freshness each asked about and answered or listed.
5. Cancellation considered for interruptible operations.
6. Each clarifying answer maps to a concrete artifact.
7. Stakeholder register + Power/Interest + RACI (exactly one A per row) + communication plan exist.
8. Scope: in-scope items verifiable; out-of-scope items have reasons; graveyard consulted.
9. Prioritization method chosen by data availability; no fabricated scores; MoSCoW buckets explicit.
10. Every narrative has a concrete user type and a real benefit.
11. Every use case has Data, Primary course, at least one Error course, and Cancel where applicable.
12. Every requirement is atomic, testable, "shall"-worded, with ID, priority, source.
13. Every NFR has a measurable target and acceptance criteria.
14. Acceptance criteria cover happy path, failures, boundaries, and NFRs where relevant.
15. Domain glossary exists; terms consistent across all artifacts.
16. Open Questions register is complete and resolution paths (who/what) are stated.
17. No code, architecture diagrams, or technology choices were made — WHAT only.
18. Document version + change delta recorded.

## Maintenance (how this document evolves)

- This is a **living document**. The registry pins a `skill_path`, not a
  snapshot — editing this file takes effect on the next execution; no registry
  change is needed for content updates.
- **Minor edits** (wording, examples, one added rule): edit directly and bump
  `version` (patch) + `updated` in the front matter.
- **Substantive changes** (new phases, output-artifact structure changes,
  methodological shifts): follow the gold-standard workflow — discuss first,
  update README/PIPELINE_STEPS if the pipeline contract changes, then edit.
- **New source materials** can be synthesized in at any time; append the source
  to the References table and log it in `docs/SKILL_SOURCE_USAGE.md`.

## References

Synthesized from the following source skills (in `references/skills_ref/1/`):

- `1/` — stakeholder-analysis (BABOK v3 Elicitation & Collaboration)
- `2/` — raci-matrix
- `3/` — planning-scope-definition
- `4/` — out-of-scope (graveyard pattern, adapted from mattpocock/skills)
- `5/` — qa-requirements-generator (ISO/IEC/IEEE 29148: SRS structure, requirement
  format, quality attributes, requirement patterns)
- `6/` — user-stories (atomicity, dependency sequencing, complexity sizing)
- `7/` — nfr-assess (six NFR categories; full scoring process belongs to the QA skill)
- `8/` `9/` `10/` `11/` — acceptance criteria writers (BDD/ATDD, Gherkin reference,
  decision tree, quality checklists)
- `12/` — requirements-analysis (do/don't discipline, Open Questions)
- `14/` — pm-skills: define-problem-statement, discover-stakeholder-summary,
  define-prioritization-framework, deliver-user-stories, deliver-acceptance-criteria
- `15/` — pm-toolkit: discovery-workshop, prd (source-to-requirement conversion,
  requirement quality rules), stories
- `17/` — requirements-engineering and its references: clarifying-questions
  (lousy-ticket teardown, question bank, answer-to-artifact), bdd-narratives,
  use-cases, domain-language (glossary, atomic renames)
- `18/` — moscow-prioritization, rice-scoring, kano-analysis, cost-of-delay,
  impact-effort-matrix, opportunity-scoring, weighted-scoring, roadmap-design
