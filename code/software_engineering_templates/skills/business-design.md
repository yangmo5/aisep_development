---
name: business-design
version: "1.0.0"
updated: 2026-10-07
title: "Business Design"
summary: >-
  Turn the frozen requirement baseline into the business layer of the design
  package: to-be business process, screen-flow prototype, business rules
  catalog, business data items, and role/permission intent. Produces
  design_package/01_business/ (business_process.md, prototype/, business_rules.md,
  data_items.md, roles_permissions.md).
capabilities: [business_design, business_process, prototype_spec, business_rules, data_items, roles_permissions]
description: >-
  Use to translate a frozen requirement package into the business design layer
  of the design package (design_package/01_business/): business process
  (lane-per-role flow, steps table, exception paths), a clickable prototype
  (screen inventory, flows, low-fidelity pages), a testable business-rules
  catalog (BR-xxx), business data items (meaning, origin, owning role,
  sensitivity), and roles with permission intent. Feeds application
  architecture (components, interfaces), data architecture (entities from
  data items), and security-audit-modeling (formal permission matrix).
  Do NOT design components/interfaces, the physical data model, the formal
  permission matrix, or implementation code.
---

# Business Design

Turn the frozen requirement baseline into the **business layer of the design
package**: the process, the prototype, the rules, the data items, and the
roles — written in business language, traceable to requirements, and sized
for the business reader. This is the top layer of the 4A-aligned design
package (business architecture first; application and data architecture
build on it) as defined by the design package v0 spec
(`pre-generation/pre-gen-spec-v1.md` §3).

## Position in AISEP

- **Registry entry:** `business_design_skill` (`skill_path:
  skills/business-design.md`; registered 2026-10-07 with the design batch,
  pre-generation spec v1 §5.3).
- **Serviced tasks:** TASK-DSN-001 (business process + rules) and
  TASK-DSN-002 (data items, roles, prototype) of the design batch. The
  business halves of TASK-ARCH-002 / TASK-ARCH-003 migrate into these two
  tasks; the modeling halves stay with their modeling skills and land as
  views under `02_application/views/`.
- **Required inputs (frozen requirement baseline + package skeleton):**
  - the requirement package from requirement-elicitation —
    `functional_requirements.md`, `scope_decision.md`, and the domain
    glossary (use case Data sections and BDD narratives are the main mine)
  - the integrated review answers (01c) and the freeze reference
    (`02c@rN`) — whatever the review gates settled, including accepted
    suggestions and recorded open items
  - `design_package/meta.yaml` — package version, requirement baseline
    reference, iteration
- **Output artifacts (`design_package/01_business/`):**
  - `business_process.md` — to-be process: lane-per-role flow (Mermaid),
    steps table (BP-xx), exception paths in business wording, open questions
  - `prototype/` — `index.md` (screen inventory, flows, demo notes) plus
    `pages/<PAGE-ID>_<slug>.html` clickable low-fidelity pages with sample
    data
  - `business_rules.md` — testable rules catalog (BR-xxx)
  - `data_items.md` — business data items (DI-xx): meaning, origin, owning
    role, sensitivity
  - `roles_permissions.md` — roles (ROLE-xx) with responsibilities and
    function-level permission intent
- **Downstream consumers:** application-architecture-design (components and
  interface names come from this layer), data-architecture (entities are
  seeded from data items), workflow-modeling (the state machine behind the
  process; consolidated into `02_application/views/workflow.md`),
  security-audit-modeling (the formal RBAC matrix and audit policy),
  prototype-review (QA stage), and `04_trace/trace_matrix.yaml`.

## Agent Behavior Contract

1. **Business language only.** These artifacts are read by the business
   side. Avoid schema/API/state-machine vocabulary — say "record",
   "approval step", "notification", not "table", "endpoint", "transition
   guard". Reserved IDs (BP/BR/DI/ROLE/PAGE) are the only formal machinery
   on this layer.
2. **One name per concept.** Take the domain glossary from
   requirement-elicitation; extend it with new business terms but never
   contradict it. A rename is atomic across all five artifacts.
3. **Every rule is testable.** Each rule carries an ID (`BR-xxx`), a
   checkable statement ("budget confirmation must happen before the
   finance decision", not "budgets are checked"), a type, the source
   requirement ID, and a verification hint.
4. **Data items describe business meaning, not storage.** Name, meaning,
   origin, first captured at, owning role, sensitivity, example value. The
   physical model (types, keys, indexes) is data-architecture's job.
5. **Roles describe responsibility and intent, not a permission matrix.**
   "Finance can reject over-budget requests" is intent; the formal
   function/row/field matrix is security-audit-modeling's job — link, do
   not duplicate.
6. **Prototype shows flow and states, not visual polish.** Low fidelity is
   a feature: pages must be clickable, readable, and carry sample data.
   Keep each page a single self-contained HTML file (inline CSS, no
   external assets, no build step).
7. **Everything traces.** Every step, rule, item, role, and page maps to
   at least one requirement ID — or explicitly records an open question.
   Write the trace entries for `04_trace/trace_matrix.yaml`; no orphan
   elements.
8. **No implementation, no component design, no storage design.** If a
   detail belongs to a later skill, reference the element and move on.
9. **Defer, don't dilute.** Unresolved points go into each artifact's Open
   Questions section — never guess silently, never widen v0 scope.

---

## Workflow

Run phases in order; each consumes the previous outputs. The five
artifacts interlock: rules constrain the process, items and roles are
extracted from the process, and the prototype projects the process onto
screens. Skipping the final consistency pass (Phase 6) is what produces
design packages that fall apart at the freeze gate.

### Phase 0 — Input Check and Scope Lock

**Purpose:** know exactly what is being designed before writing anything.

1. **Read the frozen baseline.** Collect: use cases (with their Data
   sections), BDD narratives, glossary terms, constraints, and the
   integrated review answers (01c). Note the freeze reference
   (`02c@rN`) — every artifact header cites it.
2. **Collect open items.** Everything left unresolved by the review gates
   (accepted as open, or two-round follow-ups that never closed) must land
   somewhere visible — usually as an Open Questions entry, occasionally as
   a deliberate v0 deferral note.
3. **Scope lock.** Walk the in-scope requirement list; for each item, note
   which of the five artifacts will carry it (process step, rule, item,
   role, or page). Anything not carried anywhere is either out of scope or
   a missed requirement — decide explicitly, do not leave it floating.
4. **Restate the one-line goal.** A single sentence describing what the
   business process achieves ("let an employee get a purchase approved and
   tracked end to end"). It opens `business_process.md` and anchors the
   prototype demo notes.

### Phase 1 — Business Process (`business_process.md`)

**Purpose:** express how the business works end to end, before any screen
or rule detail.

1. **Derive activities from use cases.** Each use case is usually one
   business activity or a small chain of them. Name activities with
   verb + object ("submit request", "issue purchase order").
2. **Assign lanes.** One lane per role that acts in the process
   (requester, manager, finance, auditor, ...). Mermaid convention:
   `flowchart TD` with one `subgraph "Role: <name>"` per lane holding
   that role's activities; arrows cross lanes and are labeled with the
   business handoff ("submitted for approval").
3. **Write the steps table.** One row per activity: `BP-xx | Activity |
   Role (lane) | Trigger | Input | Outcome | Next`. Number steps in
   process order (`BP-01`, `BP-02`, ...). The steps table is the
   canonical ID source the trace matrix and other artifacts cite.
4. **Add exception paths at business level.** Rejection, withdrawal,
   timeout, resubmission, delegation — describe what happens in business
   terms ("the request returns to the requester for edit"; "it escalates
   to the requester's manager after N days"). The technical state machine
   belongs to workflow-modeling; keep this layer behavioral.
5. **States summary.** One short paragraph or mini-table naming the
   document's business states as the process sees them (draft → in review
   → approved...), explicitly handing the authoritative list to the
   workflow view.

### Phase 2 — Business Rules Catalog (`business_rules.md`)

**Purpose:** make every constraint checkable now, so tests and the freeze
gate can use it.

1. **Harvest rules** from: constraints extracted in requirement parsing,
   ambiguity resolutions recorded in the review answers, policies stated
   in the domain (budget thresholds, segregation intent), and invariants
   implied by the process.
2. **Classify each rule:**
   - `constraint` — a condition that must hold (amount within budget)
   - `derivation` — how a computed value is produced (total = sum of line
     amounts)
   - `trigger` — an automatic reaction (notify the manager on submission;
     escalate after N days)
   - `segregation` — who must not do what (the applicant cannot approve
     their own request)
3. **Write each rule in checkable form** with a verification hint:
   "BR-003 | constraint | A request above the department budget needs a
   finance decision before approval | REQ-FN-007 | verify: submit an
   over-budget request, expect the finance step | "
4. **Cross-link:** rules reference the steps they gate (`BP-xx`) and the
   items they read (`DI-xx`). Segregation rules are mirrored into
   `roles_permissions.md` prohibitions and handed to
   security-audit-modeling as SoD candidates.

### Phase 3 — Business Data Items (`data_items.md`)

**Purpose:** name what the business tracks, before any storage design.

1. **Extract items** from the use case Data sections, the rules, and the
   prototype fields. One row per item (not per field of a screen — items
   are business facts).
2. **Write each row:** `DI-xx | Item | Meaning | Origin (who/what
   provides it) | First captured at (BP-xx) | Owning role | Sensitivity |
   Example`. Sensitivity is business-level: public / internal /
   confidential / restricted.
3. **Flag derived items** (totals, statuses computed from the process) and
   their derivation rule (`BR-xxx`) — these become special cases for the
   data architecture.
4. **Hand-off note:** entities in `03_data/er.md` must cover every DI-xx;
   the data architecture skill treats this file as its primary seed.

### Phase 4 — Roles and Permission Intent (`roles_permissions.md`)

**Purpose:** the business-side role model the formal RBAC matrix will
mirror.

1. **List roles** from the process lanes and the stakeholder matrix
   (`ROLE-01`, ...). Each role: name, responsibility in one sentence,
   in-process actions (`BP-xx` references).
2. **State intent per role:** what the role can do, what it must not do
   (from segregation rules), and what it may see at business level ("may
   see all department requests"). Intent is directional, not exhaustive.
3. **Record role constraints:** separation intent (a role that cannot
   both request and approve), delegation intent, and any standing
   committee/multi-person rules (countersign intent).
4. **Hand-off:** security-audit-modeling converts this into the formal
   function/row/field matrix and audit policy; deviations must be
   justified in that skill's output and noted here.

### Phase 5 — Prototype (`prototype/`)

**Purpose:** make the process tangible — screens that can be clicked
through in a review, not a visual design.

1. **Screen inventory from the process.** Walk the steps table; each
   activity that a person performs on the system gets a page
   (`PAGE-xx`): list, form, detail, decision view, dashboard. Record the
   inventory in `prototype/index.md` as a table: `PAGE-xx | Page |
   Actor | Purpose (BP-xx) | Actions | Resulting state`.
2. **Flows.** In `index.md`, capture the click-through flow between pages
   as a simple list or Mermaid `flowchart LR` — from entry point to
   terminal state, including the review lanes' decision paths.
3. **Pages.** One self-contained HTML file per page
   (`pages/PAGE-01_request_list.html`): inline CSS, sample data for the
   demo scenario, buttons/links pointing at the next pages in the flow
   (relative links). Low-fidelity blocks (form, table, detail panel,
   decision bar) are enough; no external assets, no JavaScript build,
   no dependencies.
4. **States on the page.** Show the states the actor meets in the flow
   (a draft form vs a submitted detail vs a decided request). Loading/
   empty/error states are implementation concerns — note them only if a
   rule makes them business-visible.
5. **Demo notes.** In `index.md`: the 5-line walkthrough script — which
   pages to open in which order, what to point at, what each shows. This
   is the seed for prototype-review's demo script later.

### Phase 6 — Consistency and Trace Pass

**Purpose:** the batch's own final check before the package goes forward;
this is where a half-baked layer is caught cheaply.

1. **Cross-check the five artifacts:**
   - rules ↔ process: every `trigger`/`constraint` rule names a real
     step; every decision step's gate has a rule.
   - items ↔ rules/process: every computed item has its derivation rule;
     every item has a first-captured step.
   - roles ↔ process/rules: every lane role has a role row; every
     segregation rule appears as a prohibition.
   - pages ↔ process: every page traces to a step; every human step has
     its page (or an explicit note why not).
2. **Verify Mermaid blocks render** (flowchart syntax, quoted labels).
3. **Write trace entries** into `04_trace/trace_matrix.yaml` referencing
   requirement IDs from the baseline: `requirement_id → design_elements
   [BP-xx, BR-xxx, DI-xx, ROLE-xx, PAGE-xx]`, `source: forward`.
4. **List open questions** in each artifact; keep the package's Open
   Questions consistent with meta.yaml status (`draft` /
   `pending_confirm`).

---

## Output Artifacts

### 1. `business_process.md`

```
# <System> — Business Process (to-be)
## 1. Goal & scope          (one-line goal; in-scope requirement refs)
## 2. Participants          (lanes: role → what they do here)
## 3. Process flow          (mermaid flowchart TD, subgraph per role lane)
## 4. Steps table           (BP-xx | Activity | Role | Trigger | Input | Outcome | Next)
## 5. Exception paths       (reject / withdraw / timeout / resubmit / delegate — business wording)
## 6. States overview       (business states; authoritative model → workflow view)
## 7. Open questions
```

### 2. `prototype/`

```
prototype/
├── index.md                     # inventory table, flows, demo notes
└── pages/
    ├── PAGE-01_<slug>.html      # self-contained, inline CSS, sample data
    └── ...
```

### 3. `business_rules.md`

```
# <System> — Business Rules
## 1. Rules                 (table below)
## 2. Derived values        (computed items and their derivation rules)
## 3. Open questions
```

| ID | Type | Statement | Gated step | Items read | Source | Verification hint |
|---|---|---|---|---|---|---|
| BR-001 | constraint | ... | BP-04 | DI-03 | REQ-FN-007 | ... |

Type: constraint / derivation / trigger / segregation.

### 4. `data_items.md`

| ID | Item | Meaning | Origin | First captured at | Owning role | Sensitivity | Example |
|---|---|---|---|---|---|---|---|
| DI-01 | ... | ... | ... | BP-01 | ... | internal | ... |

### 5. `roles_permissions.md`

```
# <System> — Roles & Permission Intent
## 1. Roles                 (ROLE-xx | Role | Responsibility | In-process actions)
## 2. Permission intent     (per role: can do / must not do / may see)
## 3. Role constraints      (segregation intent, delegation, countersign)
## 4. Hand-off to security-audit-modeling (what the formal matrix must preserve)
## 5. Open questions
```

---

## Common Mistakes (check before finishing)

| Mistake | Fix |
|---|---|
| Process written as system flow ("user calls API") | Business activities and handoffs only; systems are not lanes |
| Rules in adjective form ("approval should be fast") | Checkable statements with a verification hint |
| One giant rule mixing trigger + constraint + segregation | Split into separate BR-xxx rows |
| Data items copied from screen fields | Items are business facts; screens project them |
| Sensitivity column blank | Every item gets public / internal / confidential / restricted |
| Roles duplicated from org chart without process roles | Derive from lanes; note org mapping in role constraints |
| Prototype built as a visual design | Low fidelity, clickable, sample data; polish is out of scope |
| Pages without a step or rules without a gate | Trace both directions in Phase 6; no orphans |
| Open questions silently resolved in the artifact | Keep them in Open Questions (or record the resolution + source) |
| Tech vocabulary leaking into business artifacts | Rewrite in business terms; link to the later skill instead |

## Verification Checklist

1. Steps table complete (`BP-xx`), ordered, every step has role +
   trigger + outcome; flow diagram matches the table.
2. Exception paths cover reject / withdraw / timeout / resubmit /
   delegate in business wording; states overview consistent with the
   process.
3. Every rule has ID, type, statement, gate/items, source requirement,
   and a verification hint; segregation rules mirrored in
   `roles_permissions.md`.
4. Every data item has meaning, origin, first-captured step, owning role,
   sensitivity, example; derived items have derivation rules.
5. Roles derive from lanes; intent statements only (no matrix); role
   constraints include the segregation intent list.
6. Prototype: inventory table complete, flows cover entry → terminal
   paths, every page is a single self-contained HTML file with sample
   data, demo notes (5 lines) present.
7. Trace entries written for all five artifact classes; no orphan
   elements; requirement IDs valid against the frozen baseline.
8. Open questions collected per artifact; package meta status set to
   `pending_confirm` when the layer is ready for the batch's own check.
9. No component design, storage design, matrix, or implementation code
   produced — links only.

## Maintenance (how this document evolves)

- Living document; the registry pins `skill_path`, not a snapshot.
  Minor edits: bump `version` (patch) + `updated`.
- Substantive changes (phases, artifact structure) follow the
  gold-standard workflow: discuss, update the design package spec
  (`pre-generation/pre-gen-spec-v1.md`) if the contract changes, then
  edit here and register.
- If an artifact structure changes (`01_business/*` files or their ID
  conventions), coordinate with: application-architecture-design,
  data-architecture, workflow-modeling, security-audit-modeling (all
  consume these IDs), and the design batch task doc.
- New source materials can be synthesized in; log them in
  `docs/SKILL_SOURCE_USAGE.md`.

## References

Synthesized from the following sources:

- `references/skills_ref/9/2/software-ui-ux-design/SKILL.md` — flow and state
  coverage discipline, screen inventory and handoff-spec shape
  (low-fidelity-first prototype approach), accessibility baseline pointer
  (accessibility checks happen at implementation)
- `references/skills_ref/6/10/domain-driven-design/SKILL.md` — ubiquitous-language
  discipline and invariants as rule seeds (tactical patterns NOT applied
  on this layer)
- AISEP-internal synthesis: design package v0 spec
  (`pre-generation/pre-gen-spec-v1.md` §3), requirement-elicitation
  (glossary, use cases, acceptance criteria), workflow-modeling (states
  handoff), security-audit-modeling (permission handoff),
  `software_engineering_templates/` field and gap-check alignment
  (architecture_design / ui_ux_flow / traceability templates)

Cross-references (living `skills/` docs): `requirement-elicitation.md`
(inputs and glossary), `workflow-modeling.md` (authoritative state
model), `security-audit-modeling.md` (formal matrix), `data-architecture.md`
(entities seeded from DI items), `prototype-review.md` (demo script and
review checklist consume the prototype).
