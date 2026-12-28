---
name: application-architecture-design
version: "1.0.0"
updated: 2026-10-07
title: "Application Architecture"
summary: >-
  Design the application layer of the design package: component decomposition
  from bounded contexts and the business process, responsibility and
  dependency direction, contract-first interface definitions, consolidation
  of the workflow / permission-audit / integration views, AA x DA
  cross-checks, and ADR-style key decisions. Produces
  design_package/02_application/ (components.md, interface_contracts/,
  views/).
capabilities: [application_architecture, component_modeling, interface_contract, view_consolidation, architecture_decision]
description: >-
  Use to build design_package/02_application/: decompose the system into
  components with clear responsibilities and acyclic dependency direction
  (right-sized to the project tier), define interface contracts
  contract-first, consolidate the three concern views (workflow / permission
  and audit / integration) produced by the modeling skills, run the AA x DA
  cross-checks, and record key decisions in a lightweight ADR table. Do NOT
  design the data model (data-architecture), re-author view semantics
  (workflow-modeling / security-audit-modeling / integration-boundary own
  them), or write implementation code.
---

# Application Architecture

Build the **application layer of the design package**: what the system is
made of (components), how the pieces depend on each other, what they say to
each other (interface contracts), and how the three concern views
(workflow / permission and audit / integration) are bound into one
inspectable package. This layer sits between the business layer (language
and process) and the data layer (facts and storage) and is the last
design-state layer before the design freeze gate.

## Position in AISEP

- **Registry entry:** `application_architecture_skill` (`skill_path:
  skills/application-architecture-design.md`; registered 2026-10-07 with
  the design batch, pre-generation spec v1 §5.3). It takes the
  `architecture_design` / `component_modeling` / `api_boundary_design`
  classes from `architecture_skill`, which remains the general fallback.
- **Serviced tasks:** TASK-DSN-003 (component decomposition + interface
  contracts) and TASK-DSN-008 (AA x DA cross-check, the batch's last
  step).
- **Required inputs:**
  - business layer: `01_business/business_process.md` (steps, lanes),
    `business_rules.md`, `roles_permissions.md`, `data_items.md`
  - data layer: `03_data/er.md`, `ownership.md`, `consistency_rules.md`
  - the three view sources: `workflow_state_model.md`
    (workflow-modeling), `permission_matrix.md` / `audit_policy.md`
    (security-audit-modeling), `integration_boundary.md` /
    `notification_policy.md` (integration-boundary)
  - `99_constraints.yaml` (tech stack / environment / compliance
    constraints — the only tech-side input; no selection decisions are
    made here)
  - `meta.yaml` (package version, requirement baseline reference)
- **Output artifacts (`design_package/02_application/`):**
  - `components.md` — components (CMP-xx) with responsibilities, owned
    entities, dependencies, the dependency diagram, the contract and view
    indexes, cross-check tables, key decisions
  - `interface_contracts/` — `README.md` (index) plus one file per
    contract (IF-xx): purpose, provider, consumers, operations/shape,
    errors, versioning note
  - `views/` — `workflow.md`, `permission_audit.md`, `integration.md`:
    the modeling artifacts consolidated with a source header (no
    re-authoring)
- **Downstream consumers:** the design freeze gate (reviews the package),
  P1.5 harness execution (component list + contracts drive the
  implementation task set; see the pre-generation spec's downstream
  interface section), backend-implementation / frontend-implementation
  (consume contracts), qa-verification (cross-check tables as oracles).

## Agent Behavior Contract

1. **Components follow business boundaries.** Decompose by business
   capability / bounded context and process lanes — not by technical
   layer. Layering (api / application / domain / infrastructure) is
   *inside* components, not the top-level split. Every component must be
   justifiable in one sentence of business language.
2. **Right-size to the project tier.** Detect the tier from the
   characterization results and industry context; apply that tier's
   complexity ceiling. No pattern (queues, brokers, event sourcing,
   service split) without a constraint that forces it — record the
   constraint when one does.
3. **Dependency direction is acyclic and intentional.** Draw dependencies
   toward the stable core; never leave a cycle unexplained. When a cycle
   is real, record the breaking decision (invert with an event, extract,
   or accept and document).
4. **Contract first.** Interfaces are defined before anything is built;
   every contract states purpose, provider, consumers, operations or
   shape, error behavior, and a versioning note. External-system
   contracts are owned by the integration view — link, do not
   duplicate.
5. **Views are consolidation, not re-authoring.** The three views carry
   the source skills' semantics verbatim (state machines, permission
   matrix, integration boundary). This skill may fix names, re-root
   references, and add consistency notes — never change behavior claims.
   Disagreements go to the source skill's artifact or to Open Questions.
6. **One name per concept.** Component names, interface names, entity
   names, state names, and role names must match the layers below. If a
   rename is needed upstream, request it there — do not alias silently.
7. **Record decisions.** Anything non-obvious goes into the
   Key Decisions table (ADR-lite): context, decision, consequences,
   alternatives considered. Decisions are the review surface.
8. **No code, no deployment topology, no tech selection.** The
   constraints card is the only technology-side artifact; deployment
   topology is out of the design package entirely.
9. **Cross-checks are evidence.** The AA x DA and AA x views tables are
   filled with verified rows, not aspirations; every mismatch is either
   fixed, escalated to the owning skill's artifact, or listed as an
   open question.

---

## Workflow

Run phases in order. Phases 1 and 2 produce the package's new content;
Phase 3 binds the views; Phases 4 and 5 are the batch's own quality gates
(cross-checks are TASK-DSN-008).

### Phase 0 — Context and Constraints Check

**Purpose:** know the ceiling before drawing components.

1. **Read the inputs** (business layer, data layer, view sources,
   constraints, meta).
2. **Detect the project tier** from the characterization / scope
   context (small internal tool vs departmental system vs
   enterprise-scale). State it explicitly at the top of `components.md` —
   it justifies all right-sizing decisions that follow.
3. **List the forced constraints** from `99_constraints.yaml`: tech
   stack musts, environment limits, compliance requirements. Each
   component decision must cite a constraint when it goes beyond the
   tier's default shape.

### Phase 1 — Component Decomposition (`components.md`)

**Purpose:** a small, complete, business-legible set of parts.

1. **Map contexts to components.** Start from the bounded contexts
   (`03_data/er.md`) and the process lanes/steps
   (`01_business/business_process.md`). Typical procurement example:
   request management, approval execution, authorization &
   audit, external adapters (budget), notification. Merge tiny contexts;
   split none without a reason.
2. **Write each component's row:** `CMP-xx | Name | Responsibility
   (one sentence) | Owns (entities from 03_data) | Depends on
   (CMP-xx) | Notes (tier/constraint)`. "Owns" must be consistent with
   `03_data/ownership.md` — one entity, one owning component.
3. **Draw the dependency diagram** (Mermaid `flowchart LR`). Verify
   acyclicity; document any accepted cycle.
4. **Name the interfaces to be defined** in Phase 2 (draft the IF-xx
   list here so the contract index is complete).

### Phase 2 — Interface Contracts (`interface_contracts/`)

**Purpose:** contract-first — nothing gets built against an undefined
handshake.

1. **List the contracts:** one interface per meaningful dependency edge
   (CMP -> CMP) plus the application boundary interfaces that the UI
   layer calls. Keep it minimal — one contract per real collaboration,
   not per function.
2. **Write each contract** (`IF-xx_<name>.md`, OpenAPI snippet or
   field-mapping table as appropriate):
   - Purpose (one line) | Provider | Consumers
   - Operations/shape: operations table (name, input, output) or the
     OpenAPI/Schema block
   - Errors: code system consistent with the backend error envelope
     conventions (cross-ref `backend-implementation.md`); no ad-hoc
     error shapes
   - Versioning note + stability expectation
3. **Index them** in `interface_contracts/README.md` (`IF-xx | Name |
   Provider -> Consumer | Kind | File`), and reference the index from
   `components.md`.
4. **External boundaries:** reference the integration view
   (`views/integration.md`) explicitly — external contracts live there;
   this directory covers application-internal and application-boundary
   interfaces only.

### Phase 3 — View Consolidation (`views/`)

**Purpose:** bind the three modeling artifacts under
`02_application/views/` with provenance, without touching their content.

1. **Consolidate each view** into the package:
   - `views/workflow.md` <- workflow-modeling's `workflow_state_model.md`
   - `views/permission_audit.md` <- security-audit-modeling's
     `permission_matrix.md` + `audit_policy.md`
   - `views/integration.md` <- integration-boundary's
     `integration_boundary.md` + `notification_policy.md`
2. **Add the standard consolidation header** above the content:

   ```markdown
   <!-- consolidated view
        source: <skill id> / <source artifact>
        run: <run_id> | consolidated_at: <date>
   -->
   ```

3. **Fix references only** (entity names per `03_data/er.md`, role names
   per `01_business/roles_permissions.md`, component mentions per
   `components.md`). Keep semantics verbatim; do not restate or
   summarize.
4. **Check cross-view consistency** and write a short "Consistency
   notes" block at the top of each view naming what was fixed and what
   remains open.

### Phase 4 — Cross-Checks (AA x DA, AA x Views) — TASK-DSN-008

**Purpose:** the batch's last gate before the package leaves the design
team's hands.

1. **AA x DA table** (in `components.md`):
   - every entity in `03_data/er.md` has exactly one owning component;
     ownership rows match `ownership.md`
   - every consistency rule in `03_data/consistency_rules.md` is
     implementable by its owning component's mechanisms (same-transaction
     writes, events, snapshots) — flag any rule whose mechanism the
     component layout cannot support
   - naming: entity and component-of-record names agree across both
     files
2. **AA x Views table:** every state in the workflow view is owned by a
   component's responsibility; every permission gate maps to a
   component; every external system in the integration view has its
   adapter component.
3. **Resolve or escalate:** fix naming/reference issues directly; send
   behavioral disagreements back to the owning skill's artifact; list
   anything unresolvable as an open question. Never silently re-author.
4. **Mark the batch step complete** with the cross-check tables filled
   (`pass` / `fixed` / `open` per row).

### Phase 5 — Decisions and Trace

**Purpose:** close the layer with its review surface and traceability.

1. **Write the Key Decisions table** (ADR-lite): context | decision |
   consequences | alternatives. Include every non-obvious choice from
   Phases 1-3 (component split, contract boundary, consolidation fixes).
2. **Trace entries:** append to `04_trace/trace_matrix.yaml` —
   design elements `CMP-xx` / `IF-xx` mapped to requirement IDs (carried
   through from the business layer's step/rule references where
   possible).
3. **Set package state:** when Phases 1-5 pass, mark the layer ready
   (`meta.yaml` status to `pending_confirm` for the batch review).

---

## Output Artifacts

### 1. `components.md`

```
# <System> — Application Architecture
## 1. Context & constraints   (project tier; forced constraints from 99_constraints.yaml)
## 2. Components              (table below)
## 3. Dependency diagram      (mermaid flowchart LR; acyclic; cycles noted + decisions)
## 4. Interface index         (IF-xx pointer to interface_contracts/README.md)
## 5. View index              (views/* + source refs)
## 6. Cross-checks            (AA x DA table; AA x views table — TASK-DSN-008 evidence)
## 7. Key decisions           (context | decision | consequences | alternatives)
## 8. Open questions
```

| ID | Component | Responsibility (one sentence) | Owns (entities) | Depends on | Notes |
|---|---|---|---|---|---|
| CMP-01 | ... | ... | ... | ... | ... |

### 2. `interface_contracts/`

```
interface_contracts/
├── README.md                  # index: IF-xx | Name | Provider -> Consumer | Kind | File
├── IF-01_<name>.md            # purpose / provider / consumers / operations / errors / versioning
└── ...
```

### 3. `views/`

```
views/
├── workflow.md                # <- workflow_state_model.md  (consolidation header + verbatim + notes)
├── permission_audit.md        # <- permission_matrix.md + audit_policy.md
└── integration.md             # <- integration_boundary.md + notification_policy.md
```

---

## Common Mistakes (check before finishing)

| Mistake | Fix |
|---|---|
| Components split by technical layer (ui / services / db) | Split by business capability; layer inside components |
| Pattern-heavy architecture for a small tool | Apply the project tier ceiling; require a constraint for anything above it |
| Dependency cycles ignored | Document the inversion decision or the accepted cycle |
| Contract written after "implementation decides" | Contract first; shape + errors + versioning recorded before anything is built |
| External system contracts duplicated here | They live in the integration view; link them |
| Views summarized or "cleaned up" | Verbatim content + provenance header; notes only |
| Owning component differs from data ownership | One entity, one owner; align with `03_data/ownership.md` |
| Silent rename to make cross-checks pass | Request the rename upstream; never alias |
| Decisions table empty | If nothing needed a rationale, the decomposition was too shallow to check |
| Cross-check rows marked pass without evidence | Cite the row/cell that was compared |

## Verification Checklist

1. Project tier stated; every above-default choice cites a constraint.
2. Components table complete: responsibility one-liner, owned entities,
   dependencies; every component business-legible.
3. Dependency diagram renders and is acyclic (accepted cycles
   documented with their breaking decision or rationale).
4. Interface index complete; every contract has purpose / provider /
   consumers / operations / errors / versioning; error shapes align with
   the backend envelope conventions.
5. Views consolidated with provenance headers; content verbatim;
   consistency notes present; no semantic edits.
6. AA x DA table: ownership matches; every consistency rule implementable
   by its owning component; naming agrees. AA x views table complete.
7. Key decisions table filled with consequences and alternatives.
8. Trace entries written (`CMP-xx`, `IF-xx` -> requirement IDs).
9. No code, no deployment topology, no tech selection produced.
10. Package state moves to `pending_confirm` only when all of the above
    pass.

## Maintenance (how this document evolves)

- Living document; the registry pins `skill_path`, not a snapshot.
  Minor edits: bump `version` (patch) + `updated`.
- Substantive changes (phases, artifact structure) follow the
  gold-standard workflow: discuss, update the design package spec
  (`pre-generation/pre-gen-spec-v1.md`) if the contract changes, then
  edit here and register.
- If the consolidation header format or the cross-check table shape
  changes, coordinate with workflow-modeling, security-audit-modeling,
  and integration-boundary (their artifacts are bound here) and with
  the design batch task doc.
- New source materials can be synthesized in; log them in
  `docs/SKILL_SOURCE_USAGE.md`.

## References

Synthesized from the following source skills (in `references/skills_ref/`):

- `9/2/software-solution-architecture/SKILL.md` — boundary rules,
  required output shape, integration style decision framing, team
  topology check, verification checklist discipline
- `9/2/software-architecture-design/SKILL.md` — architecture pattern
  decision tree for tier-internal choices, output guidelines, known
  traps (taken at the depth the project tier allows)
- `6/10/architecture-patterns/SKILL.md` — layering enforcement and
  dependency direction inside components, context-aware sizing
- `6/10/scope-appropriate-architecture/SKILL.md` — the 6 project tiers
  and the pattern appropriateness matrix (the over-engineering guard
  behind the right-sizing rule)
- `6/10/architecture-decision-record/SKILL.md` — ADR format adapted to
  the Key Decisions table (context / decision / consequences /
  alternatives, immutability of recorded decisions)
- `6/10/api-design/SKILL.md` — contract conventions: REST resource
  shape, versioning note, RFC 9457-compatible error behavior for the
  contract error blocks
- `6/10/domain-driven-design/SKILL.md` — bounded contexts as the
  component decomposition seed (tactical patterns stay in the code
  layer)
- AISEP-internal synthesis: design package v0 spec
  (`pre-generation/pre-gen-spec-v1.md` §3), business-design and
  data-architecture outputs, `software_engineering_templates/`
  alignment (architecture_design / quality_attribute templates)

Cross-references (living `skills/` docs): `business-design.md` (process
/ rules / roles / items), `data-architecture.md` (entities, ownership,
consistency, lifecycle), `workflow-modeling.md` / 
`security-audit-modeling.md` / `integration-boundary.md` (view
semantics owners), `backend-implementation.md` (error envelope and
service structure conventions that contracts must respect).
