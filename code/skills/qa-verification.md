---
name: qa-verification
version: 1.1.0
updated: 2026-10-14
title: "QA Verification"
summary: >-
  Verify that a business system meets its workflow, permission, audit, and
  notification requirements. Specifies ISO 29119-4 test design techniques
  (equivalence partitioning, boundary value analysis, decision tables, state
  transition, use case, classification trees), derives test cases from the
  workflow-modeling transition table (the test oracle), permission matrix, and
  audit policy, produces a requirements traceability matrix, defect reports,
  and regression organization. Produces workflow_test_report.md and
  security_audit_test_report.md.
capabilities: [test_design, workflow_test, security_audit_test, acceptance_test, regression_test, traceability]
description: >-
  Use to plan and execute verification of business behavior: workflow rules
  (state transitions from the workflow model), permission gates (RBAC AND state
  matrix), audit completeness, and notification triggers. Since 2026-10-14 it
  also covers system-level black-box acceptance of an assembled system against
  the runnable standard (R1–R7; see Phase 5). Use after workflow-modeling,
  security-audit-modeling, and implementation. Do NOT write or modify
  production code while using this skill — verification only; fixes are
  reported, not applied.
---

# QA Verification

Verify that the system behaves as modeled. This is the CHECK layer: the
workflow transition table is the test oracle, the permission matrix is the
authorization test matrix, the audit policy is the audit-completeness
checklist. Everything verifiable must trace back to a requirement or model
artifact.

## Position in AISEP

- **Registry entry:** `qa_skill`
- **Serviced tasks:** TASK-QA-001 (verify approval workflow and business rules),
  TASK-QA-002 (verify permission/audit/notification gates)
- **Required inputs:**
  - `workflow_state_model.md` — transition table (the oracle), state diagrams
  - `permission_matrix.md` (from security-audit-modeling) — L1 role × action,
    L2 row visibility, L3 field visibility, SoD matrix
  - `audit_policy.md` — mandatory audit list, field rules, retention classes
  - `functional_requirements.md` / `quality_requirements.md` — incl.
    Given/When/Then acceptance criteria per requirement
- **Output artifacts:**
  - `test_plan.md` (optional quick plan: scope, techniques, priority)
  - `workflow_test_report.md` — workflow/business-rule verification results
  - `security_audit_test_report.md` — permission + audit + notification gates
  - `acceptance_test_report.md` — requirement-by-requirement pass/fail summary
- **Downstream:** defects flow to the implementation capability; reports feed
  prototype-review (demo acceptance) and traceability.

## Agent Behavior Contract

1. **The transition table is the oracle.** Every (state, event) row — legal and
   "not allowed" — yields at least one test. A legal transition not tested is a
   gap; an illegal transition that executes is a CRITICAL defect.
2. **Every test case traces to a requirement or model row.** No orphan tests;
   no untested requirements (use the RTM to prove it both ways).
3. **Permission tests use the matrix, not intuition.** Enumerate
   (role × action × state × object-scope) cells; legal cells 2xx, illegal 403,
   out-of-scope 404 — nothing else.
4. **Audit is verified as evidence, not by code reading.** Trigger the
   operation, inspect the audit rows: actor, action vocabulary, before/after
   diff, result, retention class. Missing row = defect.
5. **Do NOT fix defects.** Report with repro steps and severity; the
   implementation capability applies fixes.
6. **Do NOT write test code for production systems** without explicit
   instruction — manual verification and test-case design are the default;
   automation suggestions go in the report, not into the repo.
7. Terminology stays consistent with workflow-modeling (states, events,
   actions) and security-audit-modeling (roles, gates).

---

## Workflow

### Phase 0 — Verification Input Check

| Input | Question | Source |
|---|---|---|
| Transition table | Does the implementation's behavior match every row? | workflow_state_model.md |
| Permission matrix | Are L1/L2/L3 enforced as modeled? | permission_matrix.md |
| Audit policy | Are the mandatory audit events logged correctly? | audit_policy.md |
| Acceptance criteria | Do requirements have Given/When/Then to verify? | functional_requirements.md |

If a model artifact is missing, verification cannot proceed for that area —
report the gap instead of inventing expected behavior.

### Phase 1 — Test Design (ISO 29119-4 techniques)

Choose techniques by situation (from the requirement graph and model):

| Situation | Technique(s) |
|---|---|
| Input validation, form fields | Equivalence Partitioning (EP) + Boundary Value Analysis (BVA) |
| Business rules, conditional logic | Decision tables (one test per rule column) |
| Workflows, lifecycles | State transition (all states, all transitions, 0/1-switch) |
| User flows | Use case testing (main + extensions + exceptions) |
| Complex combinations | Classification trees (pairwise or risk-based reduction) |
| API parameters | EP + BVA |

Technique coverage conventions:

- **EP:** one representative per partition (valid/invalid/empty/null as applicable)
- **BVA:** min, min-1, max, max+1, typical
- **Decision table:** every rule column (reduce with pairwise if explosion)
- **State transition:** all states entered; all valid transitions; at least one
  invalid transition per state; transition pairs (0-switch = each transition
  once; 1-switch = each pair of consecutive transitions)
- **Use case:** main scenario + each extension + each exception course

Reference technique summaries (equivalence classes, boundaries, decision
tables, state paths, use cases, classification trees) with worked examples in
`references/test-design-techniques.md`.

#### Phase 1.1: Workflow test design (TASK-QA-001)

The transition table directly yields the test matrix:

```
| # | State | Event | Guard | Expected | Type |
|---|-------|-------|-------|----------|------|
| 1 | draft | submit | is_applicant() | → approving, tasks created | positive |
| 2 | approving | approve | is_current_approver() | → approved, tasks closed | positive |
| 3 | approving | approve | NOT current approver (step-2 user on step-1 task) | rejected, no state change | negative (guard) |
| 4 | approving | reject | no comment | rejected (comment mandatory) | negative |
| 5 | approving | withdraw | task already acted | NOT allowed (must go through reject) | negative |
| 6 | approving | timeout | timer not fired | no change | negative |
| 7 | rejected | resubmit | is_applicant() | new instance, old archived | positive |
| 8 | draft | approve | — | not allowed | illegal row |
| 9 | approved | approve | — | not allowed | illegal row |
| 10 | approved | resubmit | — | not allowed | illegal row |
```

Rules:
- Every legal row (incl. exception patterns: reject/withdraw/timeout/resubmit/
  delegate from workflow-modeling Phase 5) → a positive test.
- Guard predicates → negative tests (wrong actor, missing comment, acted
  withdraw, premature timeout).
- Every illegal "not allowed" row → a test asserting NO state change and a
  proper rejection (illegal transitions must be tested, not assumed).
- **Drift test:** a parameterized test iterates all (state, event) pairs in a
  loop and asserts only legal rows change the object — this is the same oracle
  the workflow-modeling skill prescribes; the QA skill runs it.

#### Phase 1.2: Permission test design (TASK-QA-002)

Enumerate the permission matrix cells:

```
| Role | Action | State | Object scope | Expected |
|------|--------|-------|--------------|----------|
| applicant | submit | draft | own | 2xx |
| dept_manager | approve | approving | own dept | 2xx |
| dept_manager | approve | approving | OTHER dept | 404 (L2 out of scope, not 403) |
| finance | approve | approving | all | 2xx (if step assigns finance) |
| applicant | approve | approving | own instance | 403 (DSoD self-approval + skip rule) |
| auditor | update | approved | all | 403 (read-only role) |
| user (no role) | approve | approving | — | 403 |
| applicant | view | approving | other's PR | 404 |
```

Rules:
- L1 fail → 403 (no leak); L1 pass + L2 fail → 404 (no existence leak); L3 →
  field absent/masked at serialization (assert response shape per role).
- Include every SoD pair from the conflict matrix, both static and dynamic:
  same-role, same-instance conflicts must be rejected/skipped.
- UI visibility and backend enforcement use the same cells — the test asserts
  backend behavior; UI hiding is not a substitute.

#### Phase 1.3: Audit test design (TASK-QA-002)

For each event in the audit-policy mandatory list:

```
1. perform the operation (with a distinct identifiable value)
2. read the audit rows
3. assert: actor matches session user; action in allowed vocabulary;
   object_type/object_id correct; before_value/after_value diff correct
   (NULL on create); result = success/failure with error_code on failure;
   created_at DB-set; retention_class correct
4. for system events (timeout): actor = system, action starts with sys:
```

- Assert one audit row per state transition and NO row for pure reads.
- Assert append-only: after the operation, attempt UPDATE/DELETE as the app
  role must fail (or the test asserts the role has no such grants).
- Failure events (invalid login, rejected payment) produce audit rows too.
- Notification triggers: for each notified actor set in the model, assert a
  notification record/message exists with the defined content and channel.

### Phase 2 — Test Case Formalization

Format per test case:

```
| Field | Description |
|---|---|
| ID | TC-{module}-{number} |
| Title | short, descriptive |
| Module | feature under test |
| Priority | Critical / High / Medium / Low |
| Type | positive / negative / boundary / edge |
| Preconditions | state, data, environment |
| Steps | Step# | Action | Expected Result |
| Postconditions | expected state after execution |
| Test Data | input values, datasets |
| Traceability | requirement/model IDs covered |
```

### Phase 3 — Requirements Traceability Matrix (RTM)

```
| Req/Model ID | Test Model | Test Case(s) | Automation |
|-------------|-----------|--------------|------------|
| T-draft→submit | State: draft→approving | TC-WF-001..004 | Planned |
| REQ-NFR-001 | BVA: amount <10k boundary | TC-WF-012, 013 | Manual |
| PM: finance×approve | Decision table | TC-PERM-021..024 | Manual |
```

Use the RTM to prove: no requirement/model row is untested (left gap) and no
test is orphaned.

### Phase 4 — Execution, Defects, and Reporting

#### Risk-based priority when time-boxed

| Factor | High risk | Medium | Low |
|---|---|---|---|
| Business impact | revenue, compliance | core workflows | nice-to-have |
| Change frequency | new/recently changed | moderate | stable |
| Complexity | multi-step, integrations | moderate | simple |
| User exposure | high-traffic paths | common | rare |

Run P1 (high) first; note time-box limits in the report.

#### Defect report format

```
| Field | Content |
|---|---|
| ID | DEF-{area}-{number} |
| Title | one line |
| Severity | Critical / High / Medium / Low |
| Steps to reproduce | numbered, with preconditions |
| Expected | from the model row |
| Actual | observed |
| Traceability | model/req ID violated |
```

Severity guidance: illegal transition executed / bypass of permission gate /
audit row missing for a mandatory event / money wrong → Critical; wrong
notification or wrong guard behavior on edge → High; cosmetic/UX mismatch on
non-mandatory behavior → Medium/Low.

#### Report structure

**workflow_test_report.md:**

```
# <System> — Workflow Verification Report
## Summary            (pass/fail counts by area, execution window, tooling)
## Coverage           (states/transitions tested vs table; illegal-row coverage)
## Results by Area    (submit/approve/walkthrough; exception patterns; guards)
## Defects            (table per DEF format, grouped by severity)
## Conclusion         (accept / conditional accept / reject; pass rate)
```

**security_audit_test_report.md:**

```
# <System> — Security & Audit Verification Report
## Summary            (permission/audit/notification gate results)
## Permission Matrix Verification (per role × action × state × scope cells)
## SoD Verification   (conflict pairs; skip rules exercised)
## Audit Verification (mandatory list → row presence, field correctness, append-only)
## Notification Verification (per trigger: actor set, content, channel)
## Defects + Conclusion
```

#### Regression organization

- Build a regression set from the RTM: P1 tests + high-value P2 (per matrix
  coverage) — run at release boundaries; rotate low-value tests (always-pass,
  no change sensitivity) out; keep coverage evidence in the RTM.
- Re-run after every accepted fix (the fix is not accepted until its defect
  test passes).

### Phase 5 — System-level black-box acceptance (added 2026-10-14)

Unit-level test design (Phases 1–4) proves component behavior; it does not
prove a person can run the system. That is the runnable standard's job
(R1–R7, `software_engineering_templates/runnable_acceptance_template.md`)
and it is exercised as a black box:

- Run the assembled system as a real process, through its real interface
  (HTTP for the web shape) — not through in-process imports.
- Restart it for real (kill + start): data present, numbering continues (R3).
- Walk at least one click-level path: parse a rendered page and submit a
  form to the form's own action — endpoint-level posting is not click-level
  (a 2026-10-14 defect passed endpoint-level checks while every browser
  button 404-ed in the real UI).
- Sample refusal paths (unauthorized / illegal state / validation): refused
  with no state change; failure rows in the audit trail where the design
  has one (R2, R6).
- Evidence format: `acceptance_record.md` per the runnable acceptance
  template (standard × evidence table + smoke section counts).

Division of labor: qa-verification designs the cases and writes the reports
(this skill's Phases 1–4); the system-assembly skill executes the
system-level gates and ships `smoke.py`. QA re-runs the smoke script as
regression evidence at release boundaries; defects come back with the
standard's section numbers.

---

## Output Artifacts

### `workflow_test_report.md`
Sections: Summary · Coverage (vs transition table) · Results by area
(submit/approve/exception patterns/guards) · Defects · Conclusion.

### `security_audit_test_report.md`
Sections: Summary · Permission matrix verification · SoD verification ·
Audit verification · Notification verification · Defects · Conclusion.

### `test_plan.md` (optional)
Scope (in/out) · techniques chosen with rationale · environments · priority
grouping · data needs.

### `acceptance_test_report.md` (optional, when acceptance criteria exist)
Per requirement: criteria → test case(s) → pass/fail → notes.

---

## Common Mistakes (check before finishing)

| Mistake | Fix |
|---|---|
| Testing only happy paths | Illegal rows and guard negatives are first-class tests |
| "Not allowed" transitions assumed untested | Every illegal row asserted no-change + rejection |
| Permission tested as role-only | role × action × state × scope matrix; L2 fail = 404 not 403 |
| UI hiding treated as enforcement | backend behavior tested; UI is cosmetic evidence only |
| Audit verified by reading code | trigger + inspect rows (evidence-first) |
| Missing one audit row per transition | transition-table rows ↔ audit rows 1:1 check |
| Orphan tests / untested requirements | RTM both directions |
| Fixing defects during verification | report only; fixes go back to implementation |
| No traceability | every test case carries model/req IDs |
| Regression set frozen forever | rotate per RTM evidence; refresh at release |
| Verifying only in-process or endpoint-level | real process, real restart, click-level form paths — endpoint posting is not click-level (2026-10-14) |

## Verification Checklist

1. Every legal transition row tested (incl. exception patterns).
2. Every illegal "not allowed" row tested (no-change assertions).
3. Every guard predicate exercised with a negative test.
4. Permission cells enumerated: legal/allowed × role × state × scope; 403/404
   semantics asserted; SoD conflicts tested SSoD and DSoD.
5. Field-level (L3) response-shape asserted per role.
6. Audit: one row per mandatory event; fields asserted; append-only verified;
   sys: convention verified; failure events audited.
7. Notifications: actor set, content, channel verified per model.
8. RTM complete: no untested requirement, no orphan test.
9. Defects in the defined format with model/req traceability.
10. Regression set defined from RTM; fix re-verification planned.
11. No production code modified; no fixes applied during verification.
12. Terminology consistent with workflow-modeling and security-audit-modeling.
13. When an assembled system exists: the system-level black-box pass executed
    per R1–R7 (real process, restart, click-level, refusal sampling) —
    Phase 5.

## References

Synthesized from the following source materials (in `references/skills_ref/`):

- `1/16/.cursor/skills/qa-testcase-from-docs/SKILL.md` +
  `references/test-design-techniques.md` — ISO 29119-4 test model approach,
  EP / BVA / decision tables / state transition / use case / classification
  trees, test case format, RTM
- `1/16/.cursor/skills/qa-manual-test-designer/SKILL.md` — specification-based
  manual test design, exploratory charters (mission/time-box/notes/debrief),
  risk-based prioritization factors, persona-based testing
- `1/16/.cursor/skills/qa-test-strategy/SKILL.md` — test strategy sections
  (scope/types/env/risk/entry-exit), testing pyramid, risk-based prioritization
- `1/16/.cursor/skills/qa-nfr-analyst/SKILL.md` — ISO 25010 NFR testable
  criteria (measurement method + threshold per characteristic)
- `1/16/.cursor/skills/qa-spec-auditor/SKILL.md` — spec drift detection
  (requirements ↔ UI/API/tests), regression set optimization (worn-out tests)
- `1/16/.cursor/skills/qa-test-reporter/SKILL.md` — result aggregation,
  status/completion report structure, trend analysis
- `3/9/state-machine-modeling.md` — transition table as the test oracle
  (parameterized (state, event) iteration; guard predicates)
- `3/11/state-role-action-matrix.md` — matrix cells as the permission test
  enumeration; drift guard isomorphism
- `4/3/sod-overreach-checklist.md` — SoD test pairs; privilege-overreach
  patterns (IDOR/vertical/batch/cross-tenant/field/state/timing) as test cases
- `4/2/audit-logging-policy.md` — mandatory audit list, field policy rules,
  tamper controls as audit verification checklist
- `2/7/data-modeling-er-example.md` — audit/business log division for
  verification (status_change_logs vs audit_logs)

## Maintenance

- Living document (see Maintenance in data-architecture.md): minor edits → bump
  version; substantive changes → gold-standard workflow; new sources → append
  to References + SKILL_SOURCE_USAGE.md.
- If workflow-modeling or security-audit-modeling change their artifacts, the
  oracle/matrix-derived tests here change in the same pass.
