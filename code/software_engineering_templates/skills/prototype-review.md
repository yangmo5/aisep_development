---
name: prototype-review
version: 1.0.0
updated: 2026-09-08
title: "Prototype Review"
summary: >-
  Prepare and run the prototype review for user validation: a review
  checklist that traces every demo point back to a v2 requirement, a demo
  script template (scenario → steps → expected → actual), heuristic
  evaluation with Nielsen's 10 usability heuristics and 0-4 severity ratings,
  review-meeting notes, and a must-have vs deferrable classification so the
  user can approve, revise, or reject the prototype direction.
capabilities: [review, prototype_review, demo_acceptance, evaluation_report]
description: >-
  Use to prepare the prototype review package for TASK-QA-003: build the
  review checklist from the requirements and test reports, write the demo
  script, run the review session, classify findings into must-have /
  deferrable, and produce demo_acceptance_notes.md with an explicit
  approve / revise / reject verdict. Requires workflow_test_report.md and
  security_audit_test_report.md (from qa-verification) plus the v2
  requirements. Do NOT use for test design (qa-verification owns that) or
  for fixing defects found during review — record them, do not fix them in
  the review session.
---

# Prototype Review

The prototype review is the bridge between "built" and "accepted". Everything
reviewed must trace to a requirement; every deferral must be explicit, owned,
and time-boxed; and the verdict (approve / revise / reject) is recorded in
writing with the evidence that supports it.

## Position in AISEP

- **Registry entry:** `prototype_review_skill`
- **Serviced task:** TASK-QA-003 (Prepare prototype review package for user
  validation)
- **Required inputs:**
  - `functional_requirements.md` / `scope_decision.md` — the v2 requirement
    baseline the prototype is checked against
  - `workflow_test_report.md` — what the workflow verification found (passed
    paths to demo, defects to show or hide)
  - `security_audit_test_report.md` — permission/audit verification results
  - `permission_matrix.md` / `workflow_state_model.md` — the model behind the
    demo scenarios (states, roles, so the review can pause and query a rule)
  - The prototype itself: running build or screens, versioned
- **Output artifacts:**
  - `prototype_review_checklist.md` — the review package: goal restatement,
    scope check, demo scenarios, heuristic findings
  - `demo_acceptance_notes.md` — session record: per-scenario results, the
    must-have/deferrable split, verdict, follow-ups
- **Downstream:** an approve → deployment/release; revise → defect list flows
  back to the implementation skills (backend/frontend); reject → back to
  requirements or design.

## Agent Behavior Contract

1. **Every checklist item traces to a requirement.** A demo point without a
   requirement ID is out of scope; a requirement without a demo point is
   either unimplemented or silently deferred — both must be surfaced.
2. **The report drives the checklist, not the other way around.** The demo
   script is built from the verification reports: passed tests become demo
   scenarios; failed tests become "known deviation" callouts, never hidden.
3. **Review shows, it does not fix.** Defects found during the review are
   recorded with repro evidence and handed back; fixing a defect during the
   demo session invalidates the review evidence.
4. **Heuristic findings are severity-rated, not "problems".** Every finding
   carries a 0-4 severity (Nielsen scale: 0 not a problem … 4 catastrophe)
   and evidence from the screen/flow. Severity 3-4 findings are escalated to
   the must-have list before sign-off.
5. **Deferrals are explicit.** Nothing is silently left out: each deferred
   item states what it is, why it is deferred, who agreed, and what condition
   brings it back.
6. **The verdict has a format.** Approve / revise / reject, with a one-line
   rationale and the evidence trail; no verbal-only conclusions.
7. **Honesty over optimism.** If a scenario fails in review, record it as
   failed — re-running the same scenario until it passes produces no evidence.
8. Terminology consistent with qa-verification (test report terms),
   workflow-modeling (states), and requirement-elicitation (requirement IDs).
9. No Chinese characters in any review artifact.
10. The review package is reviewable before the session: checklist and script
    are delivered with the prototype, not fabricated during the meeting.

---

## Workflow

### Phase 0 — Review Input Check

| Input | Required | Check |
|---|---|---|
| v2 requirements | yes | requirement IDs exist and are the current baseline (not superseded) |
| workflow_test_report.md | yes | covers submit/approve/exception paths; defect list reviewed |
| security_audit_test_report.md | yes | permission matrix pass/fail known per role |
| Prototype | yes | versioned build; every demo scenario has a way to reach it |
| permission_matrix.md / workflow_state_model.md | as needed | reference for pausing during demo to justify a rule |

If the test reports are missing, the review package is not ready — a review
without verification evidence is a design conversation, not an acceptance
review. Report the gap.

### Phase 1 — Review Package Structure (prototype_review_checklist.md)

#### 1.1 Goal restatement

One paragraph: what problem is this prototype proving, for whom, and what
decision this review feeds. Derived from `scope_decision.md`; re-reading the
goal at the top resists scope creep during the demo.

#### 1.2 Scope check table

| Requirement ID | Requirement | Status (implemented / partial / deferred / missing) | Evidence |
|---|---|---|---|
| REQ-FN-001 | … | implemented | demo scenario S-01 passed |
| REQ-FN-002 | … | partial | button present, backend returns 403 |
| REQ-FN-003 | … | deferred | see deferred registry §4.2 |

Mapping direction 1: every requirement gets a row. Mapping direction 2: every
demo scenario lists the requirement IDs it demonstrates. The two directions
together prove the coverage is complete — the same double-check the
qa-verification skill uses for the RTM.

#### 1.3 Demo scenarios

Each scenario is a runnable slice of the prototype that exercises one business
behavior (workflow rule, permission boundary, exception path). Sources, in
priority order: passed tests from the verification reports, known deviations
(small verifiable steps), and rules from the models that have no test but are
visible in the UI (state badge, field masks).

### Phase 2 — Demo Script Template (scenario → steps → expected → actual)

One script per scenario, in `demo_acceptance_notes.md` (or inline in the
checklist for small reviews):

| Scenario | S-01: Applicant submits and manager approves |
|---|---|
| Requirement IDs | REQ-FN-001, REQ-WF-001 |
| Setup | Test account + fixture data: applicant user, dept manager user; one draft PR |
| Steps (the script) | 1. Log in as applicant → submit PR with amount 50k → 2. Verify status badge "approving" → 3. Switch to dept manager → open queue → 4. Approve → verify status "approved" |
| Expected (per step) | each step's expected result, quoting the model/test expectation |
| Actual (filled during demo) | what happened; cite evidence (screenshot, console, report ref) |
| Result | pass / partial / fail / not demoed |
| Notes | anything the user said — verbatim where it drives a finding |

Rules:

- Steps are numbered, one action per step, each step has a single expected
  result (same discipline as the test-case format in qa-verification).
- Every scenario carries a **fake-data disclosure** header: which fixtures
  are synthetic and what they do not simulate (e.g., "payment is mocked —
  real provider latency not represented").
- Exception paths are first-class scenarios (reject without comment must be
  shown as blocked; withdraw after action must be shown as blocked) — a demo
  of only happy paths is a sales pitch, not a review.
- The demo ends with the user attempting a task themselves (a "hands-on"
  scenario); this is where heuristic findings surface.
- Pause points are marked in the script: places where the reviewer should
  stop and ask "is this right?" — checking the model artifact on the spot.

### Phase 3 — Heuristic Evaluation (Nielsen's 10)

Apply for the prototype's screens and flows (borrowed from the
ux-heuristic-eval sub-skill; the AISEP baseline is the default for this
review):

| # | Heuristic | Evaluation focus |
|---|---|---|
| H1 | Visibility of system status | loading indicators, progress bars, state changes, confirmation messages |
| H2 | Match between system and real world | terminology vs the user's business language (esp. approval/status words) |
| H3 | User control and freedom | undo/cancel, navigation back, escape routes (withdraw, draft exit) |
| H4 | Consistency and standards | same status wording on badge, list, detail; same error placement |
| H5 | Error prevention | constraints, confirmations, defaults, input validation display |
| H6 | Recognition rather than recall | visible options, contextual help, recognizable patterns |
| H7 | Flexibility and efficiency of use | shortcuts, bulk actions, expert paths that stay invisible to novices |
| H8 | Aesthetic and minimalist design | information hierarchy; no clutter on the approval queue |
| H9 | Help users recognize, diagnose, and recover from errors | error messages in plain language, precise problem, constructive fix |
| H10 | Help and documentation | task-oriented help, contextual assistance |

Severity scale for each finding:

| Severity | Name | Meaning |
|---|---|---|
| 0 | Not a problem | no usability impact |
| 1 | Cosmetic | need not fix unless extra time |
| 2 | Minor | low-priority fix |
| 3 | Major | important to fix; high priority |
| 4 | Catastrophe | must fix before release; task-blocking |

Method:

- Evaluate each distinct screen and each flow transition against all 10
  heuristics (no skipped heuristic — systematic coverage is what mitigates a
  single evaluator's bias).
- Rate every finding 0-4 with evidence (screen, state, what happened).
- Deduplicate across screens; rank by severity.
- **Single-evaluator caveat (state it in the report):** one evaluator
  typically finds ~35% of usability problems vs 75-80% for 3-5 evaluators.
  For severity 3-4 findings on high-stakes paths, get a second (human or
  agent) pass before treating them as must-fix conclusions; preference-level
  findings are hypotheses to confirm with the real user.
- Coverage check: the three AISEP screens (form, queue, detail) are always
  evaluated; the audit-log view is evaluated when role visibility is a
  requirement.

### Phase 4 — Review Session Notes (demo_acceptance_notes.md)

#### 4.1 Session record

| Field | Value |
|---|---|
| Date / participants | reviewer(s), roles, product owner |
| Build under review | version, commit, environment |
| Scenarios | run / partial / failed / not demoed counts |
| Attended deviations | list of known defects encountered during the demo |

#### 4.2 Deferred registry (must-have vs deferrable)

| Item (requirement/feature) | Must-have or Deferrable | Why | Who agreed | Re-entry condition |
|---|---|---|---|---|
| REQ-FN-002 (partial) | must-have | payment flow is incomplete | product owner | before release |
| REQ-NFR-003 (deferrable) | deferrable | low-severity cosmetic in queue | product owner | next iteration |

Rules:

- **Must-have vs deferrable is decided by the requirement priority, not by
  effort** — re-use the MoSCoW classification from requirement-elicitation
  (a must-have requirement that is unimplemented is a defect, not a
  deferral).
- Severity 3-4 heuristic findings are must-have items unless explicitly
  waived with a reason.
- Anything recorded as "deferred" comes with a re-entry condition — "we will
  revisit later" is not a condition.
- The user's verbatim feedback is captured, not paraphrased, where it drives
  a decision.

#### 4.3 Verdict

| Verdict | Condition |
|---|---|
| Approve | all must-have items implemented or explicitly waived; no severity-4 findings |
| Revise | must-have gaps exist but the direction is right; list them, proceed after fixes |
| Reject | direction is wrong (missing requirements, wrong workflow, misread scope) — return to requirements/design with the evidence |

One-line rationale + the evidence trail (checklist, script, notes). The
verdict is written in the notes, dated, and signed by the product owner (or
the review chair recorded in the run).

### Phase 5 — Findings Handoff

- Defects found → defect list in qa-verification's format (DEF-{area}-{n},
  severity, repro, model/req traceability) → implementation skills.
- User-requested changes → requirement change entries (or open questions)
  back to requirement-elicitation, not implemented on the spot.
- Deferred registry → carried into the next iteration's scope check.
- Approve verdict → deployment/release gets the green light; the acceptance
  notes become the acceptance record.

---

## Output Artifacts

### `prototype_review_checklist.md`
Sections: Goal restatement · Scope check table (per requirement, status +
evidence) · Demo scenarios with requirement IDs · Heuristic evaluation
findings (severity-rated) · Pause points.

### `demo_acceptance_notes.md`
Sections: Session record · Per-scenario results (script table with actual +
result) · Deferred registry (must-have vs deferrable) · Verdict with rationale
· Follow-ups.

## Common Mistakes

| Mistake | Fix |
|---|---|
| Demo shows only happy paths | exception paths and permission denials are first-class scenarios |
| Checklist built from the prototype, not the requirements | reverse direction: every requirement must have a row |
| Silent deferral | deferred registry with re-entry condition, signed |
| Fixing defects during the demo | record with evidence; hand back to implementation |
| Severity-rated findings without evidence | each finding cites screen + state + what happened |
| Single evaluator's verdict treated as gospel | state the 35% caveat; second pass for severity 3-4 |
| Demo data presented as real | fake-data disclosure header per scenario |
| Verdict verbal only | written verdict with rationale in the notes |
| Requirements changed mid-review | change entries go to requirements, not into the session |
| Heuristic evaluation skipped | Nielsen 10 on form/queue/detail at minimum |

## Verification Checklist

1. Scope check table: every v2 requirement has a row; status + evidence filled.
2. Every demo scenario lists its requirement IDs; every requirement is covered
   by at least one scenario or explicitly deferred.
3. Script format: steps numbered, one action each, expected per step, fake-data
   disclosure, pause points marked.
4. Exception paths (reject without comment, withdraw after action, timeout)
   demoed or explicitly noted as not demoed.
5. Hands-on scenario included; user feedback captured verbatim where it drives
   findings.
6. Nielsen 10 applied to form / queue / detail (and audit view if in scope);
   every finding severity-rated 0-4 with evidence; deduped and ranked.
7. Single-evaluator caveat stated; severity 3-4 findings have a second-pass
   decision.
8. Deferred registry: must-have vs deferrable with why + who agreed +
   re-entry condition.
9. Verdict recorded: approve / revise / reject with rationale and date.
10. Defects handed back in the DEF format; requirements changes routed to
    requirement-elicitation.
11. No Chinese characters in either artifact.
12. Terminology consistent with qa-verification, workflow-modeling, and
    requirement-elicitation.

## References

Synthesized from the following source materials (in `references/skills_ref/9/`):

- `9/3/ux-heuristic-eval/SKILL.md` — Nielsen's 10 usability heuristics table
  with evaluation focuses, 0-4 severity scale (Nielsen 1994), 5-step
  evaluation workflow, single-evaluator reliability note (35% vs 75-80%)
- `9/2/qa-persona-testing/SKILL.md` + `assets/session-log.md` +
  `assets/findings-report.md` — persona/ICP session log template (step trace,
  persona voice vs observation separation), friction events with Nielsen
  severity, findings report structure (executive summary, persona verdicts,
  ranked findings, what to improve/avoid/keep, validity limits)
- `9/2/software-ux-research/SKILL.md` — method chooser: when simulation vs
  real-user research is the right tool (validity boundaries)
- `9/1/skills/interrogate-plan/SKILL.md` — interrogation pattern: challenge
  the spec against evidence, sharpen terminology (used for the pause-point
  questions during the demo)

Cross-references (existing `references/skills_ref/` and `skills/`):

- `6/10/demo-producer` (OrchestKit) — demo script/storyboard structure
  (script header, scenes, expected effect) as a production-reference for
  recording demos
- `1/14/skills/foundation-meeting-agenda` + `meeting-recap` +
  `meeting-synthesize` — meeting notes format (conclusion, open issues,
  decisions) for the session record
- `1/18/skills/moscow-prioritization` — MoSCoW classification reused for
  must-have vs deferrable
- `1/16/.cursor/skills/qa-manual-test-designer` — exploratory charter format
  (mission, time-box, notes) borrowed for hands-on scenarios
- `qa-verification.md` (skills/) — test report format (what feed the demo),
  DEF defect format, RTM double-check direction
- `requirement-elicitation.md` — requirement IDs, scope_decision.md,
  acceptance-criteria vocabulary
- `workflow-modeling.md` / `security-audit-modeling.md` — state and permission
  vocabulary for pause-point questions

## Maintenance

- Living document: minor edits bump the version; substantive changes follow
  the gold-standard workflow (discuss → confirm → update docs → implement).
- New sources: append to References + `docs/SKILL_SOURCE_USAGE.md`.
- If qa-verification changes its report format, the scenario-sourcing section
  (Phase 2) changes in the same pass.
- If requirement-elicitation changes its scope/priority vocabulary, the
  must-have / deferrable rules (Phase 4.2) change in the same pass.
