---
name: system-assembly
version: 1.1.0
updated: 2026-10-14
title: "System Assembly"
summary: >-
  Turn the per-task artifacts of a run into a runnable system: statically
  discover the generated modules and their public APIs (AST, no LLM guessing),
  generate a template-driven entry point plus start command for the project
  shape, wire the discovered storage and identity modules, then run a
  deterministic smoke run (import, tests, scenario, persistence/restart,
  identity gates, click-level HTTP walkthrough) and report the result against
  the runnable acceptance standard (R1–R7). The LLM is used only to repair the
  assembly glue when a gate fails — never to invent structure. Ships a
  re-runnable smoke.py and an acceptance_record.md with every assembly.
capabilities: [assembly, entry_generation, smoke_run, integration, verification]
description: >-
  Use to execute the delivery-stage system task (TASK-ASSEMBLY-001, task_type
  assembly) of a run, after all implementation and QA tasks have completed and
  their artifacts sit in the shared harness workspace. Requires the routed task
  manifest (07), the completed execution manifests (08_execution_*.yaml), and
  the runnable acceptance standard. Produces the runnable entry point
  (main.py), a start command (run.bat / run.sh), a HOW_TO_RUN.md, rendered UI
  pages under site/, a re-runnable smoke.py (one-command verification), an
  acceptance_record.md (R1–R7 evidence), and an assembly_run smoke report. Do
  NOT implement missing business modules here — that is the implementation
  tasks' job; a missing module (including storage and identity) is recorded as
  a defect, not silently reimplemented or replaced by an in-memory fallback.
---

# System Assembly

A run stops being "a pile of files" only when somebody turns it into something
a person (or an integration test) can start. This skill does exactly that, and
nothing invented: every module that goes into the system was already produced
by an earlier task in the same workspace. The assembly task wires them, proves
they run together, and hands back the command that starts the system.

Two hard rules:

1. **Never invent structure.** The entry point may be new, but it may only
   call public APIs that were discovered in the workspace. No new domain
   logic, no new rules, no new data shapes.
2. **Deterministic before generative.** Discovery, generation, and smoke run
   are deterministic procedures. The LLM's only job is error-driven repair of
   the glue when a gate fails.

## Position in AISEP

- **Registry entry:** `system_assembly_skill`
- **Serviced task:** `TASK-ASSEMBLY-001` (stage `delivery`, injected by
  task_decompose; depends on every implementation and QA task, so it runs
  last in harness_execute)
- **Template assets (controlled catalog; updated 2026-10-14):** the entry
  points are NOT generated free-form — the assembly task copies the shape
  template from `skills/templates/<shape>/main.py` into the workspace, adapts
  the marked `[ADAPT]` sections (module imports + CONFIG) with the Phase-1 API
  index, and only then runs the smoke gates. Templates: `templates/web/main.py`
  (shell-based interactive HTTP server — working reference; since 2026-10-14 it
  carries two further `[ADAPT]` plug-points: a **storage facade** and an
  **identity facade**, wired to the discovered storage / identity modules),
  `templates/cli/main.py` (console walkthrough),
  `templates/service/main.py` (port self-check strategy + skeleton).
  `templates/<shape>/smoke.py` (added 2026-10-14) is the smoke skeleton the
  assembly adapts into the shipped, re-runnable `smoke.py`.
  A template change must keep the reference runnable (regression: the demo
  run's workspace runs the same logic).

**Generalization rule (2026-09-10):** templates freeze PATTERNS, never
SEMANTICS. The frozen shell covers what every generated business system
shares — entity + state machine + roles/gates + audit trail mapped to
list/detail/form/queue/audit pages, an identity switcher, and the
302+notice flow. Everything project-specific (roles, queues, stages,
labels, routes, fields) must come from the run's own artifacts, never from
the template. Proof of generality is a second run on a different domain —
if the same template shells a different project with only `[ADAPT]`
sections changing, the rule holds.
- **Required inputs:**
  - The shared harness workspace (all generated modules, docs, and tests —
    every task of the run wrote into the same directory)
  - `07_routed_tasks.yaml` — task-to-skill binding and, for split tasks, the
    sub-task owners (tells you which modules are expected to exist); if the
    harness consumed it during execution, fall back to the on-disk artifacts
    and note it in `assembly_discovery.md` (as the 2026-10-13 run did)
  - `08_execution_*.yaml` for every dependency — the per-task `artifacts`
    list is the authoritative manifest of expected files
  - The design artifacts (`data_schema.yaml`, `workflow_state_model.md`,
    `permission_matrix.md`, `audit_policy.md`, `integration_boundary.md`) —
    read, never re-derived
  - `software_engineering_templates/runnable_acceptance_template.md` — the
    R1–R7 standard the gates and the acceptance record follow
  - `task decomposer/knowledge_base/component_catalog.yaml` — the component
    registry (`ASM-SYSTEM` names this task's deliverable and contract)
- **Constraint:** stdlib only, unless the implementation tasks introduced a
  dependency themselves (then honor THEIR declared dependency — the assembly
  task must not add new third-party packages). The single-node persistence
  default is an embedded single-file database (stdlib `sqlite3`); a discovered
  storage module may choose otherwise only when its own design declares it.

## Phase 1 — Static discovery

Goal: a machine-checked inventory of what exists and what is public.

1. Build the **artifact manifest**: union of `artifacts` across all
   `08_execution_*.yaml`; flag files referenced but missing on disk.
2. Walk the workspace modules and extract the **public API index** with the
   Python AST (never regex): for each `.py` module, list top-level
   `class`/`def` and, for classes, public methods with signatures. Ignore
   names starting with `_`; ignore test modules except to count them.
3. **Classify by shape** into the roles the entry point will need:
   `model` (data containers and validators), `storage` (persistence: load /
   save / numbering over the declared store), `engine` (state machine with
   transition methods), `identity` (accounts, credential check, sessions),
   `service` (side effects: audit, notifications, adapters),
   `ui` (HTML renderers — functions returning HTML strings),
   `tests` (unit test modules). View-model-only UI modules (component state
   machines that never return HTML) do NOT count as `ui` — the frontend
   contract requires renderable surfaces.
4. **Detect gaps**: a role that the artifact manifest implies but no module
   satisfies. Record it in the defect list (Phase 3 outcome), do not
   implement it. For the `web` shape, `storage` and `identity` are required
   roles (decision 2026-10-14, standard R2/R3): a missing one is a defect and
   its gate fails — there is no silent in-memory fallback for business data
   or for identity.
5. Write `assembly_discovery.md` into the workspace: module table, API index,
   missing-file list, role assignments.

## Phase 2 — Template-driven entry generation

Copy the shape template from the controlled catalog
(`skills/templates/<shape>/main.py`), then adapt the marked `[ADAPT]`
sections with the Phase-1 API index — never free-form design:

| Shape | Selected when | Template focus |
|---|---|---|
| `web` | UI modules exist (render functions returning HTML) | `main.py` = **interactive HTTP server with a frozen shell** (stdlib `http.server`): the shell provides the site frame — global header nav (Home + the current identity's menu), an **identity switcher** (cookie, `GET /as?role=`), pending/queue pages per role, a requester "my applications" list, an audit-trail page, request detail with action history, and the 302+notice flow. All project semantics live in the two `[ADAPT]` sections (module imports + CONFIG: roles, queues, labels, routes) driven by the run's artifacts — roles from `permission_matrix.md`, stages/queues from `workflow_state_model.md`, action contracts from the UI modules' own defaults (`queue_action`, `budget_action`, `detail_url_pattern`). Since 2026-10-14 the shell carries two further `[ADAPT]` plug-points — a **storage facade** (load / save / numbering through the discovered storage module) and an **identity facade** (login / logout / current actor through the discovered identity module; an anonymous visitor is refused business pages) — and every form POST submits to the form's own action. One click from the AISEP console (`GET /api/runs/<id>/system`) probes `:8811/healthz` and spawns it if stale. |
| `cli` | engine/services exist but no UI | `main.py`: scenario walkthrough printing each step and its result; plain console run |
| `service` | adapters/external ports dominate, no UI | `main.py`: self-check harness calling each port with the mock adapters |

Generate, using the discovered API index only:

- `main.py` — entry point: (a) build the domain object from the model
  module, (b) validate it, (c) walk the full happy path through the engine
  (every transition available from the start state; exercise the guard
  paths the design declares), (d) exercise the services (authorization
  check, audit entries, notifications), (e) for `web` shape, serve the
  rendered UI over HTTP with working form POST handlers that call the
  discovered engine methods (contracts are emitted by the UI modules:
  hidden id/version fields, action names — honor them, never re-invent),
  (f) persist through the discovered storage API and gate business pages
  behind the discovered identity API — no business fact may live only in
  the shell's memory when a storage module exists.
- `smoke.py` — copy `skills/templates/<shape>/smoke.py` and fill the domain
  scenario: sections for bootstrap/identity, persistence across restart,
  main flow, refusal paths, audit trail, and click-level form paths; runs
  against an isolated dataset; stdlib-only (Phase 3 gate 7).
- `acceptance_record.md` — fill per
  `software_engineering_templates/runnable_acceptance_template.md`: the
  R1–R7 evidence table, the smoke section counts, the manual walkthrough
  outline, defects / known boundaries, conclusion.
- `run.bat` + `run.sh` — start command (`python main.py`; nothing else).
- `HOW_TO_RUN.md` — the exact command, the pages/endpoints, what a
  successful run prints, and how to run `smoke.py`.

Every call in `main.py` must be traceable to a line of the Phase-1 API index.

## Phase 3 — Deterministic smoke run

Seven gates (v1.1, 2026-10-14), run in order; the first failure stops the
run (see the repair loop — a failure in a generated module becomes a
defect, not a rewrite):

1. **Import gate** — `python -m py_compile` then import every non-test module
   in the workspace. Any failure is an assembly defect (stale sibling, name
   clash) — fix the glue, not the module.
2. **Test gate** — discover and run the full unit test suite
   (`python -m unittest discover -s . -p "test_*.py"`, plus any
   `*_tests.py`); record pass/fail/total counts.
3. **Scenario gate** — run `main.py`'s walkthrough against a fresh domain
   object; assert the terminal status is the expected end state and that the
   side-effect services recorded activity.
4. **Persistence gate** (added 2026-10-14; standard R3) — start the system,
   create records through its real interface, kill the process, start it
   again: the records are present and consistent, and the next numbered
   document continues the sequence. Uses the `storage` module discovered in
   Phase 1; an in-memory-only assembly fails this gate by construction.
5. **Identity gate** (added 2026-10-14; standard R2) — an unauthenticated
   business action is refused with no mutation; a role-forbidden action is
   refused and traced (when the design has an audit trail). Uses the
   `identity` module discovered in Phase 1.
6. **UI / HTTP gate — click-level** (web shape; upgraded 2026-10-14;
   standard R4) — every rendered page exists and every rendered form is
   parsed and submitted to its **own action URL** (with its hidden fields)
   over HTTP; drive the full walkthrough and assert terminal state, notices,
   and the rendered audit trail. Endpoint-level posting is NOT click-level:
   on 2026-10-14 a form-tag corruption passed endpoint-level checks while
   every browser button 404-ed. Static prototype pages are not a substitute
   for real form handlers.
7. **Smoke gate** (added 2026-10-14; standard R7) — the shipped `smoke.py`
   runs the whole acceptance in one command against an isolated dataset and
   prints per-section pass counts with a final summary. The assembly runs it
   once and records the section table.

Then write `assembly_report.md` (commands used, gate results incl. the
section table, test counts, scenario outcome, page list, defect list, the
exact "start the system" command) and `acceptance_record.md` per
`software_engineering_templates/runnable_acceptance_template.md` (R1–R7
evidence table, smoke section counts, manual walkthrough outline,
defects / known boundaries, conclusion).

The `08_execution_TASK-ASSEMBLY-001.yaml` `artifacts` list must contain:
`main.py`, `run.bat`, `run.sh`, `HOW_TO_RUN.md`, `smoke.py`,
`assembly_report.md`, `acceptance_record.md`, `assembly_discovery.md`, and
`site/*` pages.

## Failure repair loop (LLM, error-driven only)

When any gate fails and the error is in the glue (entry point calls the wrong
signature, wrong order, missing argument):

1. Read the error (traceback plus the relevant API-index lines).
2. Patch ONLY the assembly files (`main.py`, scripts, discovery notes).
3. Re-run from Phase 3; at most 2 repair rounds.

When the error is in a generated module (wrong signature vs. its own design
contract, a test that is failing), do NOT rewrite the module. Record it as a
defect in `assembly_report.md` (module, symptom, suspected root cause,
recommended owning task) and mark the smoke run `failed-with-defects` — the
owning implementation task owns the fix.

If a gap from Phase 1 means the system cannot start at all (missing module),
the run is `failed (missing artifacts)` with the defect list. A missing
`storage` or `identity` module on the web shape is exactly this case: the
defect is listed with the owning task (TASK-DEV-008 / TASK-DEV-009) — no
in-memory fallback substitutes for it (2026-10-14).

## Acceptance criteria (v1.1, aligned with component_catalog.yaml ASM-SYSTEM and runnable_acceptance_template.md R1–R7)

- The documented start command starts the system and completes the
  end-to-end walkthrough (R4).
- Persistence: records survive a kill-and-restart; numbered documents
  continue their sequence (R3).
- Identity: unauthenticated actions are refused; unauthorized actions are
  refused and traced (R2, R6).
- Click-level: every rendered form is parsed and submitted to its own action
  URL (R4).
- 100% of the discovered unit tests pass (or the failing ones are listed as
  defects with an owning task).
- `smoke.py` reproduces the acceptance in one command with per-section pass
  counts (R7); `acceptance_record.md` carries the R1–R7 evidence.
- Every public call in `main.py` appears in `assembly_discovery.md`'s API
  index — no invented interfaces.
- `assembly_report.md` contains: gates, counts, scenario result, page list,
  defects, and the start command.
- Zero new dependencies, zero modified implementation modules.

## Reference walkthrough — procurement prototype (verified 2026-09-09/10)

On the procurement run, 10 modules (20 `.py` files incl. test wrappers)
imported cleanly and 122/122 unit tests passed. The assembled entry point
walked: `PurchaseRequest(...)` → `validate_purchase_request` (OK) →
`engine.submit` → `engine.manager_approve` (PENDING_FINANCE_REVIEW) →
`engine.record_budget_validation` (PASS, available amount) →
`engine.finance_approve` → terminal `APPROVED` (version 3), with 3 audit
entries, 3 actions, and two rendered pages (`purchase_request_form.html`,
`approval_queue.html` — the queue correctly showed "no pending items" after
approval). Notes that saved this walkthrough: budget validation is required
BEFORE `finance_approve` (the engine raises `BudgetValidationRequiredError`),
and `audit_log`/`actions` are properties, not methods.

**Interactive version (2026-09-10):** the web template grew into a full
stdlib HTTP server (`main.py`, port 8811) honoring the UI form contracts —
submit → manager queue → finance queue (budget + decision) → detail page
with action history and audit trail. Verified end-to-end over HTTP: every
step 302s with the right notice, final state APPROVED. The AISEP console's
**Open system** button probes `:8811/healthz` and spawns the server
automatically (idempotent: an already-running system is reused).

**2026-10-13 Odoo inventory run** (`run_20261013020320`, 17/17 tasks): the
assembled system was a CLI walkthrough plus an optional HTTP shell over 24
static prototype pages; the five old gates passed. Gap analysis (write-back
v0.1, 2026-10-14): no login, no persistence, endpoint-level HTTP only, no
shipped smoke script — the standard stopped there, not the execution. Two
observations drove the upgrade: `*_ui` view-model-only modules could not
enter the `web` shape (hence the renderable-surface requirement in the
frontend contract), and a form-path defect passed endpoint checks while
every browser button 404-ed (hence the click-level gate). The upgraded
gates close exactly these gaps for the next run.
