---
name: data-architecture
version: "2.0.0"
updated: 2026-10-07
title: "Data Architecture"
summary: >-
  Turn requirements, the business data items, and domain knowledge into the
  data layer of the design package: bounded contexts, entity identification
  with DDD, aggregate design, ER diagrams, normalization (1NF-3NF), field
  constraints, data dictionary, reusable business patterns, naming
  conventions — plus the architecture layer added in v2: data ownership
  (single accountable owner, system of record), consistency rules
  (transactional / event / snapshot strategy per fact), and data lifecycle
  (classification, retention, archival, disposal). Produces
  design_package/03_data/ (er.md, data_dictionary.yaml, ownership.md,
  consistency_rules.md, lifecycle.md).
capabilities: [domain_modeling, ddd, er_diagram, normalization, data_dictionary, schema_design, data_ownership, data_consistency, data_lifecycle]
description: >-
  Use to turn a project's functional requirements and business data items
  into the data layer of the design package: bounded contexts, entities,
  aggregate boundaries, relationships, field constraints, data dictionary,
  reusable business patterns (approval flows, audit logs, status history),
  data ownership (one accountable owner per fact, writers/readers, system
  of record), consistency rules (strategy and mechanism per cross-context
  fact), and data lifecycle (classification, retention, archival,
  disposal). Do NOT generate migrations or implementation code while
  using this skill.
---

# Data Architecture

Turn a requirement package and the business data items into a structured,
normalized, documented data layer — and then answer the three architecture
questions the v1 "data modeling" scope left open: **who owns it**
(ownership), **how does it stay consistent** (consistency rules), and **what
is its life** (lifecycle). This is the DATA layer of the design package:
what the system stores, how those stores relate, who answers for them, and
when they end. The model is a *requirements contract* — migrations, code,
and frontend contracts are handled by later skills.

> **Supersedes `data-modeling.md` v1.0.0 (2026-09-05).** Registry id renamed
> `data_modeling_skill` -> `data_architecture_skill` on 2026-10-07
> (design package v0 spec, `pre-generation/pre-gen-spec-v1.md` §5.3).
> Older runs keep the v1 id in their historical routing files; the v1
> output names (`domain_model.md`, `data_schema.yaml`) remain valid
> working aliases (see Output Artifacts).

## Position in AISEP

- **Registry entry:** `data_architecture_skill` (`skill_path:
  skills/data-architecture.md`)
- **Serviced tasks:** TASK-ARCH-001 (legacy: design domain and data
  model — still routed via task_type `data_model`) and TASK-DSN-007
  (design batch: data architecture — the upgraded scope).
- **Required inputs:**
  - `functional_requirements.md` / `scope_decision.md` from
    requirement-elicitation (narratives, use cases with Data sections,
    domain glossary)
  - `01_business/data_items.md` from business-design — the business
    view of data items (DI-xx): meaning, origin, owning role,
    sensitivity; every DI item must be covered by an entity
  - the frozen requirement baseline reference (`02c@rN`) and any
    stakeholder context relevant to data ownership
  - `99_constraints.yaml` — compliance constraints that drive lifecycle
    and retention
- **Output artifacts (`design_package/03_data/`):**
  - `er.md` — bounded contexts, entities/aggregates, relationships
    (system-wide ER overview + per-area diagrams, entity IDs ENT-xx),
    business patterns, key modeling decisions
  - `data_dictionary.yaml` — authoritative field-level spec: tables,
    columns, types, constraints, indexes, and data dictionary entries
  - `ownership.md` — one accountable owner per fact: owning context,
    owner (business role), writers/readers, system-of-record notes
  - `consistency_rules.md` — per cross-context fact: strategy
    (transactional / event / snapshot / derived), mechanism, failure
    handling, verification
  - `lifecycle.md` — per entity: classification, retention, archive
    trigger, post-archive access, disposal
- **Downstream:** `er.md` and `data_dictionary.yaml` feed
  workflow-modeling (status machines), security-audit-modeling
  (permission boundaries, audit retention), backend implementation
  (migrations), and QA (test data). `ownership.md` and
  `consistency_rules.md` feed application-architecture-design (AA x DA
  cross-check: entity ownership vs components; consistency mechanisms
  vs component capabilities). `lifecycle.md` feeds the audit-policy
  retention map (security-audit-modeling) and the freeze gate's
  compliance review.

## Agent Behavior Contract

1. **Model the domain, not the UI.** Schema reflects business entities and
   invariants, not screens. If a concept exists in the business, it exists in
   the model even without a UI; reverse is not true.
2. **DDD is a tool, not a ritual.** Skip aggregates/bounded-context ceremony for
   simple domains (rule of thumb: under ~5 entities, use plain entities with
   validation). Never present DDD as database modeling — aggregates are
   transaction boundaries, not ER tables.
3. **Every business term has one name.** Use the domain glossary from
   requirement-elicitation; extend it here without contradiction. A domain
   rename is atomic across all artifacts.
4. **Historical facts are immutable.** Anything representing what happened
   (approval actions, audit records, status changes) is append-only. In-flight
   documents snapshot the template/version they were created under.
5. **Every non-obvious decision has a rationale recorded** in the Key Modeling
   Decisions table. Changing a decision means updating that table, not silently
   rewriting the model.
6. **Constraints first, performance later.** Data integrity (PK/FK/UNIQUE/NOT
   NULL/CHECK) before optimization; denormalize only after profiling shows a
   bottleneck, and record the trade-off.
7. **No migrations, no code, no implementation frameworks.** This skill produces
   the model and schema contract; Alembic/SQLAlchemy/ORM specifics belong to the
   migration and backend-implementation skills.
8. **Money is `numeric`, never `float`; quantities carry units; currency is
   explicit (`currency` column, ISO 4217).**
9. **One accountable owner per fact (v2).** Every entity has exactly one
   owning context and one accountable business role. Duplicated storage is
   allowed but must declare its direction (who writes, who copies, how).
   A read model is a reader, never an owner.
10. **Consistency is chosen, not assumed (v2).** Every fact that spans
    contexts declares a strategy (transactional / event / snapshot /
    derived), the mechanism that implements it, and its failure handling.
    "Eventually consistent" without a mechanism is not a rule.
11. **Data has a lifecycle end (v2).** Every entity declares a
    classification, a retention, an archive trigger, and a disposal
    method. Confidential data never lives unbounded silently — if the
    retention is genuinely indefinite, say so explicitly and why.

---

## Workflow

Run phases in order; each consumes the previous outputs. Scale depth to the
domain — a small internal tool needs fewer bounded contexts, but never skip
the decision table (Phase 11): that is what makes the model reviewable.
Phases 1-7 are the model; Phases 8-10 are the architecture layer added in
v2; Phase 11 closes with decisions, mapping, and trace.

### Phase 0 — Input Check and Scope Lock

1. **Read the frozen baseline:** requirement package (use cases with Data
   sections, glossary, constraints), the review answers, and the freeze
   reference (`02c@rN`).
2. **Read the business data items** (`01_business/data_items.md`); note
   every DI-xx with its meaning, origin, owning role, and sensitivity —
   these are the coverage obligation for the entity model.
3. **Note compliance constraints** from `99_constraints.yaml` (retention
   rules, sensitive categories) — they will drive Phase 10.
4. **Scope lock:** the entities in scope are exactly those needed to
   carry the in-scope requirements; note deliberate exclusions.

### Phase 1 — Domain Partitioning (Bounded Contexts)

**Purpose:** establish where the model boundaries are before drawing tables.

1. **Re-read the domain glossary** from requirement-elicitation and the use case
   Data sections. These are the candidate domain concepts.
2. **Sketch bounded contexts.** Group business concepts by business capability
   (not by technical layer). Typical procurement example: Organization &
   Master Data / Approval Domain / Procurement Execution / Audit & History.
3. **Classify each context** as Core (competitive differentiator), Generic, or
   Support. This decides modeling depth: Core gets the most rigor, Support gets
   the simplest adequate model.
4. **Decide how contexts communicate:** upstream/downstream relationships, or
   an anti-corruption layer when a legacy/external model must be translated.
   (These relationships become consistency rules in Phase 9 and ownership
   rows in Phase 8.)
5. **Decide whether DDD aggregates are warranted** (see Phase 2 walk).

### Phase 2 — Entity Identification and Aggregate Design

**Purpose:** decide what is an entity, what is a value object, and which
entities form a consistency boundary.

#### Step 2.1: Entity vs Value Object

| Decision | Choice | Rationale |
|---|---|---|
| Entity vs VO | Has unique ID + lifecycle/mutable state? → **Entity**. Otherwise **VO** | Identity equality vs structural equality |
| Entity equality | By ID, not attributes | Attributes change; ID does not |
| Value object mutability | Always immutable | Money(amount, currency), Address — safe to share |
| Repository scope | One per aggregate root | — |
| Domain events | Collected in entity, published after persist | Cross-aggregate coordination, never shared transactions |

Avoid over-engineering: only wrap a value object when invariants or ubiquitous
language demand it (Money for multi-currency math is warranted; wrapping every
string is not).

#### Step 2.2: Aggregate rules (when aggregates are warranted)

- **Root controls access** — external code references only the aggregate root;
  children are reachable only through it.
- **One aggregate per transaction** — never update two aggregates in one
  transaction; use domain events for cross-aggregate coordination.
- **Reference by ID** — never hold object references to other aggregates
  (`customer_id`, not `customer`).
- **Invariants enforced by the root** — every mutation checks business rules
  before changing state (e.g., approval instance can only be acted on in
  `running` status; reject requires a comment).
- **Right-size aggregates:**

  | Signal | Action |
  |---|---|
  | < 20 children | Keep as single aggregate |
  | 20–100 children | Consider splitting by access pattern |
  | 100+ children | Must split — reference by ID |
  | Unbounded collection | Always split — never allow unbounded growth |
  | Different change rates | Split into separate aggregates |
  | Lock contention measured | Split |

#### Step 2.3: Recommended pattern for approval subjects (procurement example)

The document under approval (e.g. purchase_request) is its own aggregate root.
The approval execution (instance/tasks) is a **separate aggregate** that
references the document by ID (`biz_type` + `biz_id`) and owns the state machine
of approval. This keeps the document aggregate small, lets approval be reused
across document types, and prevents unbounded growth inside the document.

---

### Phase 3 — Relationships and ER Diagrams

**Purpose:** make the model visible and reviewable before field-level work.

#### Step 3.1: Cardinality conventions

| Symbol | Meaning | Example |
|---|---|---|
| `||--o{` | one-to-many | `PURCHASE_REQUESTS ||--o{ PURCHASE_REQUEST_ITEMS : lists` |
| `||--||` | one-to-one | — |
| `}o--o{` | many-to-many | `USERS }o--o{ ROLES : has_roles` |
| `||--o\|` | one-to-(zero-or-one) | — |

Crow's-foot: `||` exactly one, `o{` zero-or-many, `|{` one-or-many, `o|` zero-or-one.

#### Step 3.2: Mermaid rules (so it renders)

- Start with `erDiagram`; entity names in UPPER_SNAKE.
- Attribute block: `ENTITY { type name PK }`; mark `PK`, `FK`, `UK` after the type.
- Quote relationship labels containing spaces: `: "appears in"`.
- One `erDiagram` per ER diagram; keep the system-wide overview diagram separate
  from per-area diagrams with key fields.

#### Step 3.3: Structure the diagrams

- **§System-wide overview** — every table with cardinality only (no attributes).
  Use it to present the full model up front.
- **§Per-area diagrams** — one per bounded context, with key fields on each
  entity (keys + fields that make the relationship meaningful; not every column).
- **Stable entity IDs (v2):** assign `ENT-xx` IDs to entities in the
  per-area tables; the cross-checks (application architecture), trace
  matrix, ownership, and lifecycle files all cite entities by this ID.
  The ID is a design-package convention, not a database column.

#### Step 3.4: Quality checks

- [ ] Every relationship has explicit cardinality — "related" is not a model
- [ ] PK/FK marked; many-to-many resolved with a join entity where appropriate
- [ ] Foreign keys are modeled — they are how relationships are enforced
- [ ] Entity names consistent with the domain glossary (one name per concept)
- [ ] Every entity has a stable ENT-xx ID; IDs unique across the model
- [ ] Every Mermaid block renders without edits

---

### Phase 4 — Fields, Constraints, and Normalization

**Purpose:** move from "entities with key fields" to a complete field spec.

#### Step 4.1: Field type conventions

| Type | Convention | Notes |
|---|---|---|
| `uuid` | PK by default (uuidv7: time-ordered, better B-tree locality) | Business number (`pr_no`) as separate UK keeps human readability |
| `varchar(n)` | bounded text | business numbers, codes, names, statuses |
| `text` | unbounded | reasons, comments (cap length in validation, not schema) |
| `numeric(18,2)` | money; never float | field names use `*_amount` |
| `numeric(18,4)` | quantities | `quantity`, `unit_price` |
| `varchar(3)` | currency | ISO 4217 (`CNY`) |
| `timestamptz` | all timestamps | `*_at` naming; `now()` defaults |
| `jsonb` | optional structured payloads | `*_json` naming (e.g. `before_value`/`after_value`) |
| `boolean` | `is_*` / `has_*` naming | — |
| `varchar(n)` | status/enum | store codes (`approved`), not display text; enforce via app layer or CHECK |

#### Step 4.2: Normalization (1NF → 3NF)

- **1NF:** atomic columns, no repeating groups — never `product_ids '101,102,103'`; use a junction/line-item table.
- **2NF:** all non-key columns depend on the whole PK — `order_date` does not belong in `order_items`.
- **3NF:** no transitive dependencies — `country_name` does not belong on `users` next to `country_code`; reference the code table.
- **When to denormalize** (only after profiling shows a bottleneck): materialized counters maintained by trigger, or denormalized display fields — and record the trade-off in Key Modeling Decisions.
- **JSON vs normalized** table:

  | Use JSON When | Use Normalized When |
  |---|---|
  | Schema flexible/evolving | Need FK constraints |
  | Data rarely queried individually | Frequent filtering/sorting |
  | Structure varies per row | Complex joins/aggregations |

  A hybrid (FK + JSONB payload) is common and legitimate.

#### Step 4.3: Constraints

- Every FK gets an index (joins and cascades need it).
- Document-number columns get UNIQUE indexes (`pr_no`, `po_no`, `instance_no`...).
- CHECK for value ranges where the DB should hold the line (`quantity > 0`, `price >= 0`).
- Optionality: `NULL allowed` is a modeling decision, not an accident — state it.
- Status columns: define the legal state machine in the workflow model, enforce
  legality in the app layer, keep the column as a plain varchar code.

#### Step 4.4: Index strategy (record in the schema, implement later)

- Index columns in WHERE / ORDER BY / GROUP BY; composite index column order:
  most selective first (leftmost-prefix rule).
- Partial index for hot filtered subsets:
  `CREATE INDEX ... ON approval_tasks (assignee_type, assignee_ref) WHERE status = 'pending'` — small, high hit rate.
- Covering indexes (`INCLUDE`) for report-style queries.
- **Never index speculatively** — every index slows writes; index actual query patterns.
- Typical index set for a business document: unique doc number; status+created_at
  composite for worklists; applicant/department FKs for "my requests" and
  statistics; audit tables indexed on `(object_type, object_id, created_at)`.

---

### Phase 5 — Data Dictionary

**Purpose:** the authoritative field-level reference, per table.

Template — one table per business table:

```
### <table_name>

| Field | Type | Len | Constraints / Default | Description | Source | Validation |
|---|---|---|---|---|---|---|
```

Column meanings:

| Column | What goes in it |
|---|---|
| Field | column name (snake_case) |
| Type | SQL type (uuid / varchar / numeric / timestamptz / jsonb ...) |
| Len | length/precision (36 for uuid, 18,2 for money, — for unbounded) |
| Constraints / Default | PK/UK/FK→target/NOT NULL/NULL allowed/default value |
| Description | one line, business meaning |
| Source | where the requirement came from: **BR** business requirement, **SI** stakeholder interview, **AP** approval/policy standard, **SYS** system convention |
| Validation | illustrative rule (format regex, range, membership); authoritative rules live in `data_dictionary.yaml` and the backend validation layer |

Rules:
- Every field of every table appears in the dictionary. New fields get
  registered here **before** entering the schema.
- `id` is always SYS ("generated, not input").
- Business-number fields carry SYS + the format regex in Validation.
- Source column is what makes the model traceable to requirement-elicitation
  artifacts — do not leave it blank.

---

### Phase 6 — Reusable Business Patterns

**Purpose:** recognize recurring shapes and apply the standard structure
instead of re-inventing per table. These are templates: when the business domain
changes (contract approval, leave approval), only the configuration changes —
the table structure stays.

#### Pattern A: Approval-flow three-table model (definition / runtime / log)

| Concern | Tables | Responsibility | Lifecycle |
|---|---|---|---|
| Definition | `approval_flows` + `approval_flow_steps` | Flow template: steps, conditional routing (amount threshold / department / role / countersign) | Versionable (publish version+1; old instances keep their snapshot) |
| Runtime | `approval_instances` + `approval_tasks` | One approval session and its todo steps per submitted document | Same lifecycle as the document; resubmit after rejection = new instance |
| Log | `approval_actions` | Every action taken by approvers | Append-only; never updated or deleted |

Key rules:
- **Snapshot at instantiation:** the instance snapshots `flow_version` and the
  task snapshots `step_name` / `assignee_ref`. Later template changes never
  affect in-flight or historical documents.
- **Conditional routing is evaluated at instantiation time**, not dynamically
  at runtime (the instance's steps are already resolved to concrete
  assignees).
- **Assignment modes** via one pair: `assignee_type` ∈ role/user/department_manager
  + `assignee_ref` (role code / user id / 'dept_manager').

#### Pattern B: Generic polymorphic audit log

One table referencing any business object:

```
| Field | Type | Note |
|---|---|---|
| id | uuid PK | — |
| actor_id | uuid FK→users | NULL allowed (system jobs) |
| action | varchar | allow-listed vocabulary (create/update/submit/approve/export...) |
| object_type | varchar | entity name (polymorphic) |
| object_id | uuid | id of the object (polymorphic) |
| before_value | jsonb | NULL on create |
| after_value | jsonb | — |
| result | varchar | success/failure |
| ip | varchar(45) | IPv6-capable; mandatory when compliance requires |
| created_at | timestamptz | default now(); **immutable** |
```

Index on `(object_type, object_id, created_at)`; optional time-based partitioning.

Trade-off: the polymorphic pair means the DB cannot enforce referential
integrity — the application validates object existence on write. If DB-level
integrity is mandatory, use the per-object audit table alternative instead.

#### Pattern C: Status change history

For every table with a `status` field in a state machine, append a row per
transition:

`object_type` + `object_id` (polymorphic), `from_status`, `to_status`,
`changed_by`, `reason`, `changed_at`.

Division of labor:
- `status_change_logs` = **business-readable** history: who moved a document
  from A to B, when, why. One index query gives the full status trail of a
  document.
- `audit_logs` = **compliance evidence**: before/after values of any field,
  source IP, result. A status change writes both tables; each serves its own
  queries.
- Legal transitions are enforced by the application/workflow layer, not the schema.

#### Pattern D: Row-level versioning / CDC (when the 3 patterns above are not enough)

| Pattern | Use Case | Complexity |
|---|---|---|
| Row-level versioning (`version` int, `is_current` bool, `valid_from`/`valid_to`) | Simple history needs | Low |
| Temporal tables | Point-in-time queries | Medium |
| CDC (`change_log` with INSERT/UPDATE/DELETE + old/new JSONB) | Full audit compliance | High |

Guardrails:
- An audit log is **append-only**: revoke UPDATE/DELETE from the app role; a
  mutable audit log is not an audit log.
- PostgreSQL 18 `PRIMARY KEY ... WITHOUT OVERLAPS` provides temporal uniqueness
  and referential integrity only — it does **not** capture system-versioned
  history (that still needs the `temporal_tables` extension). Do not present it
  as row history.

---

### Phase 7 — Naming Conventions

Apply project-wide, uniformly, including to `data_dictionary.yaml`:

| Rule | Convention | Example |
|---|---|---|
| Case | lowercase snake_case | `purchase_requests`, `approval_tasks` |
| Table name | plural nouns | `users`, `goods_receipts` |
| Prefix | none (`no tbl_` / `t_`) | — |
| Suffix | none (`no _table` / `_info`) | — |
| Foreign key | `<singular entity>_id` | `supplier_id` |
| Business number | `<abbreviation>_no` + UK | `pr_no`, `po_no` |
| Timestamps | `*_at`, type timestamptz | `created_at`, `acted_at` |
| Soft delete | master data only: `deleted_at` | `suppliers.deleted_at` |
| Booleans | `is_*` / `has_*` | `is_active`, `need_countersign` |
| Status | `status` varchar(20) + codes | `approved`, `partially_received` |
| Money | `numeric(18,2)`, `*_amount` | `budget_amount` |
| Quantity | `numeric(18,4)`, `quantity` | `unit_price` |
| Currency | `currency` varchar(3) | `CNY` |
| JSON | `*_json`, type jsonb | `before_value` / `after_value` |
| Polymorphic pair | `object_type` + `object_id` together | audit_logs / status_change_logs |
| Version | `version` int, incremented on publish | approval_flows.version |

Soft-delete rule: only master data (suppliers, materials) gets `deleted_at`.
Documents must not be soft-deleted — the state machine (cancelled/voided)
preserves auditable facts.

---

### Phase 8 — Data Ownership (v2)

**Purpose:** every fact gets one accountable home before consistency and
lifecycle are decided.

1. **Assign ownership per entity:** exactly one owning context (from
   Phase 1) and one accountable owner — a **business role**, not a
   person and not "the system". For the procurement example:
   `suppliers` -> Master Data context -> Procurement Admin;
   `purchase_requests` -> Procurement Execution -> Requester
   (department accountable); `approval_actions` -> Approval context ->
   Approver roles (system written, business accountable).
2. **List writers and readers per entity:** who may write, who may
   read. A fact written by two contexts is a **duplicate** — either
   remove one writer, or declare the direction explicitly (owner writes,
   other side copies via its mechanism — cross-cut to Phase 9).
3. **Declare the system of record:** for each fact the answer to "which
   store would we trust in a dispute". Read models, denormalized copies,
   and caches are readers — never owners.
4. **Master data rule:** master data (org units, users, suppliers,
   materials) is owned by its master-data context; consuming contexts
   reference by ID and never re-own the fact.
5. **Write `ownership.md`** (skeleton in Output Artifacts); cross-check
   every row against `01_business/data_items.md` owning roles — the
   business view and the data view must agree (or the divergence is an
   explicit open question).

### Phase 9 — Consistency Rules (v2)

**Purpose:** make every cross-boundary consistency claim concrete and
testable.

1. **Classify each fact's consistency need:**
   - **transactional** — fact and its evidence change together (same
     transaction / same aggregate): e.g. status change + its log row.
   - **event** — cross-context propagation, eventual: e.g. budget
     consumption updates after approval.
   - **snapshot** — historical copies frozen at a point in time:
     in-flight documents snapshot template versions (see Pattern A).
   - **derived** — recomputed or maintained values: totals, counters.
2. **Fill the rule row:** `CR-xx | Scope (ENT-xx..) | Fact | Strategy |
   Mechanism | Failure handling | Verification`.
   - Mechanism examples: same-transaction write; domain event + outbox
     worker; FK + shared table read; recount job; version column +
     optimistic lock.
   - Failure handling: retry/idempotency (event), compensation, or
     "inconsistency window accepted: N seconds" — unstated failure
     behavior is how consistency quietly breaks.
   - Verification: how QA proves it (cross-ref qa-verification test
     design; counts reconcile, stale-window test, replay test).
3. **Respect the aggregate rule:** if a claimed transactional rule spans
   two aggregates, it is wrong by construction — re-express it as an
   event rule or move the facts into one aggregate (record the decision).
4. **One writer per fact** (from Phase 8): the writer side owns the
   mechanism; readers consume.
5. **Write `consistency_rules.md`;** every cross-context relationship
   sketched in Phase 1 must produce at least one rule (or an explicit
   "no cross-context facts" statement).

### Phase 10 — Data Lifecycle (v2)

**Purpose:** decide, per entity, how data ages and ends — while it is
still cheap.

1. **Classify every entity:** public / internal / confidential /
   restricted (business-level classification; map to compliance
   categories from `99_constraints.yaml` where they exist).
2. **Set retention per entity:** from legal/policy constraints where
   they exist (e.g. financial records N years; audit logs per the
   audit retention map — cross-ref security-audit-modeling); otherwise
   state the business default. Indefinite retention is allowed only as
   an explicit decision.
3. **Define the archive trigger:** what moves data out of the hot store
   (age, terminal state reached + N days, volume), and what stays
   queryable after archiving (search? export? nothing?).
4. **Define disposal:** anonymize vs hard delete vs retain
   indefinitely — chosen per entity, consistent with the audit rule
   (append-only facts are never disposed before their retention ends).
5. **Write `lifecycle.md`;** confidential and restricted rows must
   have a retention and a disposal — blanks here are findings, not
   defaults.

### Phase 11 — Key Modeling Decisions, Mapping, and Trace

**Purpose:** close the layer with its review surface, its package
mapping, and its traceability.

1. **Record key decisions** (extended v2 table below): every
   non-obvious choice from Phases 1-10 — PK strategy, snapshot policy,
   normalization trade-offs, plus the new v2 decisions: ownership
   model, per-fact consistency strategies that rejected the default,
   unusual retention/disposal choices.
2. **Map artifacts to the package:** confirm the five files under
   `design_package/03_data/` are complete and internally consistent
   (every ENT-xx in er.md appears in ownership + lifecycle; every
   cross-context fact has a CR-xx).
3. **Write trace entries** into `04_trace/trace_matrix.yaml`:
   `requirement_id -> design_elements [ENT-xx, CR-xx]`, sourced from
   the DI-xx coverage established against `01_business/data_items.md`.
4. **Set the layer ready** (`meta.yaml` status toward
   `pending_confirm`) only when the checklist passes.

For every non-obvious choice, record: Decision | Choice | Rationale.

| Decision | Choice | Rationale |
|---|---|---|
| Primary key | uuidv7 (time-ordered) | Distributed generation, good B-tree locality; business number UK keeps human readability |
| PR → PO | 1 to 0..* | One request may split into multiple orders; `pr_id` nullable (direct order allowed) |
| Document status | state-machine varchar; no history strings in the table | History queries go to status_change_logs |
| Snapshot vs FK | tasks/instances snapshot step_name and flow_version | Template evolution must not affect historical facts |
| Normalization | line items in separate tables; master-data name/spec denormalized into lines | Line rows are purchase facts; master-data renames must not alter historical orders (write redundancy for read stability) |
| Money | numeric(18,2) + currency column | Multi-currency via the column; conversion at reporting time, never stored |
| Soft delete | master data only | Documents keep auditable facts via state machine |
| Audit | generic polymorphic table + JSONB before/after | Avoids per-table audit columns; compliance export aggregates per object |
| Ownership (v2) | one accountable business role per entity; master data owned by its context | Disputes resolve to one named owner; re-owning master facts is how copies rot |
| Consistency default (v2) | transactional inside aggregate; event + outbox across contexts; snapshots for history | Matches the aggregate rule; failure behavior explicit per rule |
| Lifecycle (v2) | per-entity classification + retention + disposal; append-only facts follow audit retention | Cheap to decide now, expensive to retrofit after go-live |

Changing a decision is allowed — but update the rationale in the table with the
new reasoning. That table is the review surface.

---

## Output Artifacts

Package paths under `design_package/03_data/`:

### 1. `er.md`

```
# <System> — Data Architecture: Entities & Relationships
## 1. Business Domain         (flow summary + glossary/ubiquitous language table)
## 2. System-wide ER Overview (mermaid, cardinality only)
## 3. Domain Diagrams          (one per bounded context, key fields, ENT-xx IDs)
## 4. Reusable Business Patterns (approval three-table model / audit / status history)
## 5. Key Modeling Decisions   (Decision | Choice | Rationale)
```

### 2. `data_dictionary.yaml`

Authoritative field-level spec. One section per table; every field that appears
in the data dictionary appears here with its authoritative constraints.

```yaml
schema_version: 1
tables:
  purchase_requests:
    comment: "The approval subject — a requestor's purchase need"
    entity_id: ENT-04            # stable design-package ID (see Phase 3.3)
    columns:
      id:            { type: uuid, pk: true, default: "uuidv7()", source: SYS }
      pr_no:         { type: varchar, length: 20, unique: true, not_null: true,
                       validation: "^PR-\\d{4}-\\d{5}$", source: SYS }
      title:         { type: varchar, length: 200, not_null: true, source: BR }
      applicant_id:  { type: uuid, fk: "users.id", not_null: true, source: SI }
      budget_amount: { type: numeric, precision: [18,2], not_null: true,
                       check: "> 0", source: BR }
      status:        { type: varchar, length: 20, not_null: true,
                       default: draft, source: AP }
      current_instance_id: { type: uuid, fk: "approval_instances.id", source: SYS }
      created_at:    { type: timestamptz, default: "now()", source: SYS }
    indexes:
      - { columns: [status, created_at], order: DESC, purpose: "worklist" }
      - { columns: [applicant_id], purpose: "my requests" }
    # unique indexes for pr_no documented via column.unique: true
```

### 3. `ownership.md`

```
# <System> — Data Ownership
| Entity (ENT-xx) | Table(s) | Owning context | Accountable owner (business role) | Writers | Readers | System-of-record note |
```

Rules: exactly one accountable owner per fact; owners are business roles;
duplicates declare their direction; read models are readers. Cross-check
with `01_business/data_items.md` owning roles.

### 4. `consistency_rules.md`

```
# <System> — Consistency Rules
| Rule ID | Scope (ENT-xx) | Fact | Strategy | Mechanism | Failure handling | Verification |
```

Strategy: transactional / event / snapshot / derived. Every cross-context
fact has a rule; every rule names its mechanism, its failure handling, and
how it is verified.

### 5. `lifecycle.md`

```
# <System> — Data Lifecycle
| Entity (ENT-xx) | Classification | Retention | Archive trigger | Post-archive access | Disposal |
```

Classification: public / internal / confidential / restricted. Confidential
and restricted rows must not leave retention or disposal blank.

**Legacy name mapping (v1 compatibility):** older tasks and runs used
`domain_model.md` (~ `er.md`) and `data_schema.yaml` (~ `data_dictionary.yaml`);
both name sets are accepted, the package uses the names above.

---

## Common Mistakes (check before finishing)

| Mistake | Fix |
|---|---|
| DDD ceremony on a CRUD app | Skip aggregates/bounded contexts; plain entities + validation |
| Treating aggregates as ER tables | Aggregates are transaction boundaries; ER is the storage view |
| Anemic "everything is String" schema | Domain types: uuid, varchar(n), numeric, timestamptz, jsonb |
| Money as float / INT | numeric(18,2) + currency column |
| History as a string column ("a→b→c") | Dedicated status_change_logs table |
| Mutable audit log | Revoke UPDATE/DELETE; append-only |
| Template change altering in-flight documents | Snapshot flow_version + step content at instantiation |
| Condition routing evaluated at runtime | Resolve steps to concrete assignees at instantiation |
| No data dictionary / no source column | Every field registered with source (BR/SI/AP/SYS) before schema |
| Speculative indexes | Index actual query patterns; every index slows writes |
| Polymorphic pair without app-layer validation | Validate object existence on write, or use per-object audit tables |
| Denormalizing without profiling | Denormalize after bottleneck proof; record in Key Modeling Decisions |
| FK without index | Every FK gets an index |
| status varchar storing display text | Store codes; map to display text at the edge |
| Two writers for one fact (v2) | Single writer; duplicates declare direction; read models never own |
| Owner column blank or "the system" (v2) | Name the accountable business role per entity |
| "Eventually consistent" with no mechanism (v2) | Strategy + mechanism + failure handling + verification per rule |
| Retention/disposal blank for sensitive data (v2) | Set from constraints or record an explicit open question |
| Audit disposal contradicting append-only (v2) | Disposal only after retention ends; state it in lifecycle.md |

## Verification Checklist

1. Bounded contexts sketched; Core/Generic/Support classified.
2. Entity vs VO decision made per concept (identity or attributes).
3. Aggregates (where used) follow: root controls access, one per transaction,
   reference by ID, invariants enforced, right-sized.
4. System-wide ER diagram + per-area diagrams render (Mermaid verified) with
   explicit cardinality, PK/FK marked; every entity has a unique ENT-xx ID.
5. 1NF–3NF applied with documented justification for any denormalization.
6. Every table has FK indexes, unique doc-number columns, and CHECK where value
   ranges matter.
7. Data dictionary covers every field with type/length/constraints/description/
   source/validation; sources are not blank.
8. Business patterns applied: approval three-table model; polymorphic audit log
   (append-only); status change history separate from audit log.
9. Naming conventions applied uniformly (snake_case, plural tables, `_id` FKs,
   `*_at` timestamps, `is_*` booleans, `*_amount` money).
10. Key Modeling Decisions table complete with rationale; no unexplained choices.
11. No migrations or implementation code produced — model and schema only.
12. Domain terms consistent with requirement-elicitation glossary; glossary
    extended, never contradicted.
13. Every entity has exactly one owning context and one accountable
    business role; writers/readers listed; duplicates declare direction
    (v2).
14. Every cross-context fact has a consistency rule with strategy,
    mechanism, failure handling, and verification (v2).
15. Every entity has classification, retention, archive trigger, and
    disposal; confidential/restricted rows have explicit retention (v2).
16. Ownership rows agree with `01_business/data_items.md` (or the
    divergence is an open question); trace entries written for ENT-xx /
    CR-xx (v2).

## Maintenance (how this document evolves)

- This is a **living document**. The registry pins a `skill_path`, not a
  snapshot — editing this file takes effect on the next execution; no registry
  change is needed for content updates.
- **Minor edits** (wording, examples, one added rule): edit directly and bump
  `version` (patch) + `updated` in the front matter.
- **Substantive changes** (new phases, output-artifact structure changes,
  methodological shifts): follow the gold-standard workflow — discuss first,
  update README/PIPELINE_STEPS if the pipeline contract changes, then edit.
- **New source materials** can be synthesized in at any time; append the
  source to the References table and log it in
  `docs/SKILL_SOURCE_USAGE.md`.
- If a change affects what other skills produce/consume (e.g. `er.md`
  section layout, ENT-xx conventions), coordinate the change with the
  downstream skill documents (workflow-modeling, security-audit-modeling,
  backend-implementation, application-architecture-design).

## References

Synthesized from the following source skills (in `references/skills_ref/`):

- `2/1/SKILL.md` — DDD principles (Evans/Vernon): ubiquitous language, bounded
  contexts, aggregates, value objects, event storming, anti-patterns
- `2/2/SKILL.md` — Mermaid ER diagram conventions, cardinality, quality checks
- `2/5/rules/schema-normalization.md` — 1NF/2NF/3NF, denormalization, JSON vs normalized
- `2/5/rules/schema-indexing.md` — index strategy, composite order, index types
- `2/5/rules/versioning-changelog.md` — schema versioning, row-level versioning,
  CDC, audit pattern decision matrix
- `2/5/references/ork-delta.md` — PG18 temporal constraint caveat (WITHOUT
  OVERLAPS ≠ row history)
- `2/6/SKILL.md` + `rules/aggregate-*.md` — entity vs VO decision, aggregate
  boundaries/invariants/sizing, DDD applicability matrix
- `2/7/data-modeling-er-example.md` — worked purchase-approval example: full
  derivation chain, approval three-table model, polymorphic audit, status change
  log, index/constraint checklist, naming conventions, key decisions
- `1/17/skills/requirements-engineering/references/model-specs-and-contracts.md`
  — Property/Type table and type conventions (bridge to API contracts)
- `9/2/software-database-design/SKILL.md` (v2) — normalization decision
  table, indexing strategy, partitioning decision gates, relational
  defaults (PostgreSQL 18 / uuidv7) for the schema-level guidance
- `6/10/database-patterns/SKILL.md` (v2) — schema design conventions,
  versioning, FORBIDDEN migration anti-patterns (awareness only — migration
  execution belongs to the migration skill)
- `6/10/domain-driven-design/SKILL.md` (v2) — bounded context and context
  mapping vocabulary behind ownership boundaries and consistency rules

Cross-references (living `skills/` docs): `requirement-elicitation.md`
(glossary, use case Data sections), `business-design.md` (data_items.md —
the business seed this layer must cover), `workflow-modeling.md` (status
machines and transition tables), `security-audit-modeling.md` (audit
retention map feeding lifecycle.md), `application-architecture-design.md`
(AA x DA cross-check: entity ownership vs components, consistency
mechanisms vs component capabilities), `backend-implementation.md` (schema
consumers; error envelope), `qa-verification.md` (test oracles from
dictionary and consistency rules).
