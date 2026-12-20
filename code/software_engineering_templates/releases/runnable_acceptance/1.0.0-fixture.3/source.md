# Runnable Acceptance Template — R1–R7 (+R8)

- Status: controlled standard, created 2026-10-14 (AISEP write-back v0.1).
- Purpose: define "runnable" for generated systems in domain-free, observable terms — the factory inspection sheet every run's assembly must pass and record.
- Consumers: TASK-ASSEMBLY-001 (executes the gates, ships `smoke.py` + `acceptance_record.md`), the task line (acceptance criteria reference it), `skills/system-assembly.md` (Phase 3 gates), `skills/qa-verification.md` (system-level black-box section), and `task decomposer/knowledge_base/component_catalog.yaml` (ASM-SYSTEM contract).
- Provenance: distilled from the inventory-app yardstick (`odoo-case/inventory-app/`, delivered 2026-10-13; smoke 69/69 including restart continuity and the click-level form regression of 2026-10-14). Behavior-defined, not framework-bound.

## Principles

1. **Behavior, not framework** — any stack that delivers the observable behavior passes.
2. **Evidence over assertion** — every item is passed by a command plus observed output, recorded in `acceptance_record.md`.
3. **Re-runnable** — a single smoke command reproduces the whole pass; the owner can run it themselves.
4. **Shape-aware** — the statements are domain-free; per-shape notes say how they manifest for `web` / `cli` / `service` shapes.

## The standard

### R1 — Zero-install start

Statement: the system starts with one documented command on a machine that has only the declared runtime — no build step, no undeclared third-party packages.
Pass evidence: fresh shell, run the documented command, the documented startup output appears (URL / banner / self-check line); the dependency set contains nothing outside the declared runtime.
Shape notes: web — server listens on a documented local port; cli — the walkthrough runs to completion; service — the self-check harness runs.
(Existing policy already locks the entry point to the standard library and honors dependencies declared by implementation tasks; R1 verifies this, it does not re-decide it.)

### R2 — Identity and gates

Statement: every business action is attributable to an identified actor; actions without an identified actor are refused; actions outside the actor's role / state / scope are refused as hard refusals (not merely hidden buttons); refusals are recorded wherever the design has an audit trail.
Pass evidence: an unauthenticated action is refused with no mutation; login establishes the actor; a role-forbidden action is attempted through the real interface and refused with no state change; the refusal appears in the audit trail.
Shape notes: web — login page + session; cli — operator identity supplied explicitly and validated; service — caller identity per the integration boundary.

### R3 — Durable data and restart continuity

Statement: all business facts persist to the declared store; killing the process and starting it again keeps the data; numbered documents continue their sequence across restarts (no reuse, no reset); no business fact exists only in memory.
Pass evidence: create records, kill the process, start again — records are present and consistent; create the next numbered document — its number continues the sequence.
Shape notes: the store is whatever the design declares; the embedded single-file database is the default for single-node shapes.

### R4 — Main flow end to end

Statement: the primary flow named by the frame can be walked end to end — across roles and states, including at least one refusal path (illegal state or unauthorized action) — reaching the expected terminal state with consistent counts.
Pass evidence: the walkthrough reaches the terminal state; the refusal path is refused with no change; counts on lists / balances match the actions performed.
Note: for the web shape the walkthrough must include at least one click-level path (see the smoke tactics below).

### R5 — Runtime rule enforcement

Statement: business rules refuse invalid actions at runtime with no partial writes; enforcement does not depend on the UI hiding controls.
Pass evidence: every business rule the design marks high-severity is exercised once through the real interface and refused; the data remains unchanged after the refusal.

### R6 — Audit traceability

Statement: mandatory events record who / when / what / target (and result); denied and failed attempts are recorded with a reason code; records are append-only; one document's full lifecycle is reconstructable from the trace.
Pass evidence: perform the key actions including refusals; inspect the audit surface; the lifecycle of one instance reads end to end.

### R7 — One-command verification

Statement: a smoke script reproduces R1–R6 in one command with per-section pass counts and a final summary; it runs against an isolated dataset (never the owner's working data); it ships with the system.
Pass evidence: run the command on the assembled system → per-section counts → total pass; exit code 0.

### R8 — Domain face (optional)

Statement: when the frame demands it, the domain's output surfaces (printable documents, exports) render / export correctly, and the action itself is audited.
Note: not part of the hard standard; listed as an optional item in the acceptance record when present.

## Acceptance record format — `acceptance_record.md`

Required sections:

1. **Header** — run id, date, system name, start command.
2. **Standard x evidence table** — one row per R: evidence = command + observed result; result = pass / fail / n-a (with reason).
3. **Smoke section table** — section name → passed / total.
4. **Manual walkthrough outline** — for the web shape, the steps a person follows (kept short; the smoke script is the exhaustive pass).
5. **Defects and known boundaries** — defects carry a suspected owning task; boundaries state the design's open items.
6. **Component suite and drops** — the emitted component list (from the run's selection artifact) and every dropped component with its criterion, evidence, and closure result; standards or items no longer covered by the suite are recorded n-a with the drop reason.
7. **Conclusion** — pass / conditional pass / fail.

Skeleton:

| # | Standard | Evidence (command + observed) | Result |
|---|---|---|---|
| R1 | Zero-install start | `python main.py` → startup banner; walkthrough exit 0 | pass |
| R2 | Identity and gates | unauthenticated POST refused (302 / error, no mutation); forbidden role refused + audited | pass |
| R3 | Durable data & restart | records present after kill + restart; numbering continues (RKD-…-002 style) | pass |
| … | … | … | … |

## Smoke script — required sections and tactics

Required sections (web shape; adapt per shape):

1. **bootstrap and identity** — unauthenticated refusal; login for each demo role; role menus.
2. **persistence across restart** — real kill and restart of the server process; data present; numbering continues.
3. **main flow** — multi-role, multi-state walkthrough to the terminal state.
4. **refusal paths** — at least one sample per refusal family (unauthorized / illegal state / validation).
5. **audit trail** — mandatory events present; failures included; one lifecycle reconstructable.
6. **click-level form paths** — parse each rendered page and submit every form to its own action URL.
7. **(optional) domain face** — R8 checks.

Tactics:

- Isolated dataset: run against a temporary database / directory; never touch the user's working data.
- Spawn the server as a child process; wait on the health probe before asserting.
- Assert on rendered HTML, not only JSON endpoints.
- Keep the script standard-library-only; output per-section pass counts and a final summary.
- **Click-level = parse page → find form → POST to the form's own action (with its hidden fields).** Never blanket-POST a known endpoint: on 2026-10-14 a form-tag corruption passed endpoint-level checks while every button 404-ed in the browser. Endpoint-level posting is not click-level.

## Usage map

- **Task line**: TASK-ASSEMBLY-001 ships `smoke.py` + `acceptance_record.md`; its acceptance criteria cite R1–R7.
- **Assembly skill**: Phase 3 runs the gates; the smoke skeleton asset lives at `skills/templates/<shape>/smoke.py`.
- **QA skill**: the system-level black-box section aligns with this standard (QA designs + reports; assembly executes).
- **Component catalog**: the ASM-SYSTEM acceptance contract maps to these items.
