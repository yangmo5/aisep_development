---
name: backend-implementation
version: 1.1.0
updated: 2026-10-14
title: "Backend Implementation"
summary: >-
  Implement the system's backend to match the design models exactly:
  framework-neutral layered project structure, CRUD conventions (read/write
  paths, rule ownership), a data-driven state-machine engine that executes the
  workflow-modeling state spec, a three-layer permission middleware (L1
  function / L2 row scope / L3 field mask), mock adapters for external
  interfaces, input validation with a canonical error envelope, unit tests
  proven able to fail, and a pre-submit self-check gate.
capabilities: [backend, crud, workflow_engine, authorization, unit_testing]
description: >-
  Use to implement backend behavior for tasks derived from the design stage:
  TASK-DEV-001 (data model and validation), TASK-DEV-002 (approval workflow
  engine), TASK-DEV-003 (role-based authorization), TASK-DEV-008 (persistence
  layer), TASK-DEV-009 (authentication and session), TASK-DEV-007 (simulated
  external adapter), and the backend half of TASK-DEV-006 (audit log and
  notification). Since 2026-10-14 the skill also owns the persistence and
  identity atoms (BE-STORAGE / BE-IDENTITY in component_catalog.yaml) — see
  Phase 4B, and the runnable standard's R2/R3. Requires the design artifacts
  from workflow-modeling, security-audit-modeling, data-architecture, and
  integration-modeling. Do NOT use for UI work (frontend-implementation owns
  that), and do NOT implement workflow/BPMN runtime logic — the engine
  consumes the state spec; step orchestration is a separate concern.
---

# Backend Implementation

Implement the backend so that behavior matches the design exactly, and the
code stays in sync with the models for the life of the system. The design
artifacts are the contract: `data_schema.yaml` defines what data exists,
`workflow_state_model.md` defines what states exist, `permission_matrix.md`
defines who may act, `audit_policy.md` defines what must be recorded. Code
does not invent, relax, or duplicate any of these — it executes them.

## Position in AISEP

- **Registry entry:** `backend_implementation_skill`
- **Serviced tasks:** TASK-DEV-001 (data model + validation),
  TASK-DEV-002 (workflow engine), TASK-DEV-003 (authorization),
  TASK-DEV-008 (persistence layer — BE-STORAGE), TASK-DEV-009
  (authentication + session — BE-IDENTITY), TASK-DEV-007 (simulated external
  adapter), backend half of TASK-DEV-006 (audit log + notification events)
- **Required inputs:**
  - `data_schema.yaml` — tables, columns, types, constraints, validation rules
  - `workflow_state_model.md` — YAML state spec (states, transitions, guards,
    actions), transition table, exception patterns
  - `permission_matrix.md` — role × action × state cells, L1/L2/L3 layers,
    SoD conflict pairs
  - `audit_policy.md` — mandatory audit events, field rules, retention classes
  - `integration_boundary.md` — external ports, mock adapter contracts
  - `functional_requirements.md` / `quality_requirements.md` — requirement IDs
    the code must trace to
- **Output artifacts:** source code (layered structure per Phase 1), a unit /
  integration / contract test suite (Phase 7), a pre-submit trace record
  (Phase 8)
- **Downstream:** `qa_skill` verifies the implementation against the same
  models; defects flow back here for fixing.

## Agent Behavior Contract

1. **The models are the contract.** No field, rule, status, or error code
   that is not in the design artifacts; no requirement implemented without
   its requirement ID referenced.
2. **The engine is the only writer of lifecycle columns.** No
   `if status == "approved"` branches anywhere outside `domain/engine`; a
   second copy of state logic is drift.
3. **The middleware is the only authority on permission.** No permission
   decision in a handler; a second copy of an L1/L2/L3 rule is drift.
4. **Status codes are intentional.** 403 for L1 deny, 404 for L2 out-of-scope
   (identical body whether the row exists or not), 200-with-mask for L3,
   409 for state/guard problems, 422 for business validation, 400 for schema
   validation. Never translate one into another.
5. **State change + audit + notification is one transaction.** A transition
   that commits without its audit row is a bug.
6. **Guards are pure; actions are idempotent.** A guard that writes is a bug;
   an action that double-runs inside a retry is a bug.
7. **Every entry point is idempotency-keyed** (API, worker, timeout job).
8. **Every check is proven able to fail.** For each new test, break the code
   path it covers and watch the suite go red — a check that has never been
   red tests nothing.
9. **Stay in scope.** No BPMN/step orchestration, no scheduling logic, no UI
   wiring — the engine only applies events; a job probes overdue instances;
   the allowed-actions endpoint is the single UI-visibility source.
10. Terminology matches the design skills (states, events, guards, roles,
    layers) so QA and support refer to the same names.

---

## Workflow

### Phase 0 — Implementation Input Check

| Task | Artifacts required | Question |
|---|---|---|
| TASK-DEV-001 | `data_schema.yaml`, requirement IDs | Do tables, types, and validation rules cover every required field and rule? |
| TASK-DEV-002 | `workflow_state_model.md`, `permission_matrix.md` | Is the YAML state spec valid (load-time checks pass)? Are guards/actions named and described? |
| TASK-DEV-003 | `permission_matrix.md` | Are L1/L2/L3 layers and SoD pairs defined for every role × action × state? |
| TASK-DEV-008 | `data_schema.yaml` (+ numbering rules) | Can every entity persist to the declared store, with numbering surviving restarts? |
| TASK-DEV-009 | `permission_matrix.md`, role list | Who authenticates, how are sessions kept, who may administer accounts? |
| TASK-DEV-006 | `audit_policy.md` | Is the mandatory audit list explicit per event, with field rules and retention class? |
| TASK-DEV-007 | `integration_boundary.md` | Are external ports and their mock contracts declared? |

If an artifact is missing, do not invent behavior — report the gap and stop
for that task. A missing guard means the state spec is unfinished, not that
the engine may guess.

### Phase 1 — Project Structure & Layering

Structure is framework-neutral; adopt the following shape (concrete
conventions of the chosen stack live in the project scaffolding; see
References for stack notes):

```
src/
├── api/                 # HTTP layer: routes, request/response models, middleware wiring
│   ├── routes/          # one module per domain area (mirrors the bounded contexts)
│   ├── middleware/      # auth -> permission pipeline (Phase 4)
│   └── schemas/         # request/response models; L3 field allow-list applied here
├── application/         # use cases (one per requirement): services, validators
│   ├── services/        # orchestrates: validate -> transition -> respond
│   ├── validators/      # business rules (deep validation, Phase 6 L1)
│   └── ports/           # interfaces to adapters (Phase 5)
├── domain/              # framework-free core
│   ├── engine/          # Phase 3: TransitionTable, GuardRegistry, ActionRegistry
│   ├── permissions/     # matrices, scope predicates (Phase 4)
│   └── entities/        # lifecycle objects (status enums from data_schema.yaml)
├── infrastructure/      # adapters: db, outbox, notifications, externals
│   ├── db/              # migrations, repositories, RLS policies
│   ├── outbox/          # notification outbox + dispatcher
│   ├── notifications/
│   └── externals/       # real + mock adapters (Phase 5)
└── tests/               # unit / integration / contract (Phase 7)
```

Structure rules:

1. **Dependency direction:** `api → application → domain`; infrastructure
   implements ports. The domain imports no framework and no DB — hexagon
   discipline, so the engine and permissions are testable without the stack.
2. **One package owns one concern.** A "can this transition happen" check
   belongs in `domain/engine`, never in `api/routes`. A permission check
   belongs in the middleware, never in a validator.
3. **Mirror the requirement structure.** One service per requirement ID
   family; every module comment references the artifact it implements
   (`workflow_state_model.md §6.2`, `REQ-FN-0xx`), so traceability survives
   in code.
4. **Naming follows data-architecture conventions** for code symbols too
   (snake_case files/modules, `*_at` timestamps, `is_*` booleans).

### Phase 2 — CRUD Shape

CRUD is the *shape*; the rules stay where the design skills put them:

| Rule | Owned by |
|---|---|
| state legality | engine (Phase 3) — never in a service `if status ==` |
| permission | middleware (Phase 4) |
| number/amount validation | validators (application layer) |
| audit/retention | audit policy (Phase 3 per-transaction write) |

**Read path** — `GET /api/{entity}` (list) and `GET /api/{entity}/{id}` (detail):

- List params: `page, size, sort, filter`; filterable fields are whitelisted —
  never arbitrary columns.
- Response envelope: `{items, total, page, size}`.
- Detail's 404 body is **identical** for missing and out-of-scope (Phase 4).
- **Every list/detail/export/bulk query carries the same L2 predicate** — one
  shared `l2_scope(actor, entity)` function, never re-derived per endpoint
  (the classic list-vs-detail divergence).

**Write path** — create/update/delete:

- Create: unique business number generated server-side per the schema rule
  (e.g. `PR-2026-00001`); `created_at` DB default; audit row in the **same
  transaction** as the insert.
- Update: `updated_at`/`updated_by` maintained; immutable fields documented
  per entity (e.g., applicant/requester id); row version (optimistic lock) on
  high-contention entities.
- Delete: business documents are never deleted — status to `void`/`cancelled`
  with a reason; soft delete (`deleted_at`) is allowed only on master data,
  and existing references are checked before use.
- Bulk writes: count-preview confirmation, same L2 scope, audited by filter
  (the filter, not the row count, is the audit fact).

**Generated-code checklist** (for any scaffolded CRUD module):

- [ ] Controller is thin: parse → call service → map response; no business logic
- [ ] Request/response DTOs separated; L3 mask applied at response mapping
- [ ] Query objects use whitelisted sort/filter fields only
- [ ] Every mutation: transaction + audit row + outbox row if a notification
      is due (Phase 3 §4.1)
- [ ] Unique constraints declared in the schema, not only checked in the service
- [ ] Schema-change changelog entry exists for every schema change

### Phase 3 — State-Machine Engine

The engine executes the state spec produced by workflow-modeling. It treats
the spec as **data, not code**: adding a state or transition requires only a
spec change (and its guard/action registration) — never an engine change.

#### 3.1 Input contract

The engine loads, at startup, the YAML state spec (`workflow_state_model.md`):

```yaml
state_machine:
  object: purchase_request
  states:
    - { id: draft,      kind: simple,  entry: null,                 exit: null }
    - { id: approving,  kind: simple,  entry: create_instance_and_tasks,
                                       exit: cancel_pending_tasks }
    - { id: approved,   kind: simple,  entry: notify_requestor }
    - { id: rejected,   kind: simple,  exit: null }
    - { id: cancelled,  kind: simple }
  transitions:
    - { from: draft,     to: approving, event: submit,   guard: is_applicant }
    - { from: approving, to: approved,  event: approve,  guard: is_current_approver,
        action: record_action }
    - { from: approving, to: rejected,  event: reject,   guard: is_current_approver,
        action: record_action }
    - { from: approving, to: draft,     event: withdraw, guard: no_task_acted,
        action: cancel_instance }
    - { from: approving, to: rejected,  event: timeout,  guard: timer_5_business_days }
    - { from: rejected,  to: approving, event: resubmit, guard: is_applicant,
        action: new_instance }
  initial_state: draft
  terminal_states: [approved, rejected, cancelled]
```

#### 3.2 Load-time validation (fail fast)

| Check | Rule |
|---|---|
| initial_state | exists in states; exactly one |
| terminal_states | all exist; every terminal state reachable or explicitly a dead end |
| Completeness | every (state, event) pair appears exactly once — missing or duplicate pair rejects the spec |
| Guard/action names | every guard/action named in the spec is registered, else load fails |
| Reachability | every non-initial state is reachable (BFS) — an unreachable state is a modeling bug |
| Exit legality | no transition targets an unknown state; entry/exit names exist in the registry |
| Schema contract | spec state ids match the enum in `data_schema.yaml` (loader check, not runtime) |

#### 3.3 Component architecture

```
spec loader --> TransitionTable (immutable, in-memory: (state, event) -> Transition)
                    |
command --> TransactionalTransitionService (entry point: assert + execute)
                    |
        +-----------+-------------------+-------------------+
     GuardRegistry   ActionRegistry         Persistence
     (pure fn)       (side-effect fns)      (same DB txn)
```

| Component | Responsibility | Rules |
|---|---|---|
| `TransitionTable` | lookup `(state, event)` → `Transition{to, guard, action, entry, exit}` | immutable after load; O(1) lookup |
| `GuardRegistry` | guard name → predicate `(actor, ctx) -> bool` | pure, no side effects, no writes; reads allowed (e.g., current task assignee) |
| `ActionRegistry` | action name → function | side effects run inside the same transaction (approval rows, status change logs, audit logs, outbox) |
| `TransitionService.assert` | decides legality only | returns the Transition or raises IllegalTransition(reason, state, event) — no writes |
| `TransitionService.execute` | assert + apply | one transaction; optimistic lock; idempotency key; action order (3.6) |

#### 3.4 Invariant 1 — state change + audit in the same transaction

```
execute(obj, event, actor, ctx, idempotency_key):
  with db.transaction():                    # ONE transaction
    row = lock(obj)                         # optimistic lock, 3.4.3
    if dup_key_exists(idempotency_key): return first_result   # 3.4.2
    t = table.lookup(row.status, event)     # IllegalTransition if absent
    if t.guard and not GuardRegistry(t.guard)(actor, ctx): raise GuardFailed(t.guard)
    old = row.status
    row.status = t.to
    for fn in ActionRegistry.collect(t): fn(obj, actor, ctx)   # exit -> action -> entry
    audit.write(action=event, before=old, after=t.to, actor=actor, result="success")
    insert(idempotency_key=..., result=first_result)
  # notifications: outbox rows committed above, dispatched by a worker
```

- The audit row and the state row **commit or roll back together**. A
  succeeded transition without its audit row is a bug.
- Notifications are written as **outbox rows in the same transaction**, then
  dispatched asynchronously — never sent mid-transaction.
- The engine writes only lifecycle columns, audit/business-log rows, and the
  outbox. All other business writes belong to the application service
  **before** the transition call, sharing the same unit of work.

#### 3.5 Invariant 2 — idempotency (replaying the event is harmless)

| Source of replay | Protection |
|---|---|
| API retry (same request twice) | idempotency key = `(object_type, object_id, event, actor, client_request_id)`; unique index; duplicate insert → return stored first result |
| Worker re-delivery (notifications/timeout) | idempotency key = `(object_type, object_id, 'timeout', scheduled_job_id)` |
| User double-click | same as API retry; plus buttons disabled by the allowed-actions endpoint |

The dedup row stores the computed result, so a replay returns the **same**
outcome (new status, same audit row id) instead of failing.

#### 3.6 Invariant 3 — concurrency (exactly one winner)

| Mechanism | Detail |
|---|---|
| Optimistic lock (default) | `UPDATE ... SET status = :to WHERE id = :id AND status = :old` → rowcount 1 = won; 0 = lost race → re-load, re-assert, return Conflict(state_changed) |
| Approve-vs-timeout race | both claim `approving`; the loser does nothing but audit `result=failure, error=concurrent_transition` (failed attempts are audited per policy) |
| Pessimistic lock (when needed) | `SELECT ... FOR UPDATE` on the instance row inside the transaction — high-contention flows only |
| Retry policy | no automatic retry for guards (external state may have changed); re-run the assertion once and surface the outcome |

#### 3.7 Guard evaluation & action order

- Guards are **pure predicates** over actor + context. `is_current_approver`
  reads the current pending task (read-only); `timer_5_business_days` evaluates
  against the instance snapshot (spec-version-pinned), not live config —
  immutability is a workflow-modeling contract.
- Guard evaluation **never writes**. A failed guard raises
  `GuardFailed(guard_name)`; the application maps it to 409 with the guard
  name in the payload — the same name in `workflow_state_model.md`, so
  support and QA refer to the same rule.
- Action order per transition: `exit(current_state)` → `transition action` →
  `entry(next_state)`. Example (`approving --approve--> approved`): exit runs
  `cancel_pending_tasks` for steps that are not the acting step; the
  transition action `record_action` appends the approval row; entry runs
  `notify_requestor`.
- Actions are **themselves idempotent** (e.g., `record_action` inserts under
  a unique `(task_id, action)` constraint) to survive transaction retries.

#### 3.8 What the engine deliberately does NOT do

- No UI action wiring (allowed-actions endpoint is a separate concern).
- No `timeout` scheduling: the engine only *applies* the `timeout` event; a
  job probes overdue instances and calls `execute(obj, 'timeout', ...)`.
- No business validation of the object's other fields — that is the
  application service's job before the transition call.
- No workflow/BPMN execution (which steps, in what order, parallel gates) —
  the approval-flow runtime is separate; it *uses* this engine per step.

#### 3.9 Tests the engine requires (code tests, checked in CI)

| Test | Assertion |
|---|---|
| Table completeness | loader rejects a spec with one (state, event) pair removed or duplicated |
| Happy paths | one test per legal transition; state and audit rows committed |
| Illegal transitions | every "not allowed" pair raises IllegalTransition and writes **no** audit row (failed attempts are audit facts only when the policy says so) |
| Guard failures | GuardFailed raised with guard name; no state change |
| Idempotency | same key replayed → identical result; no duplicate audit rows |
| Concurrency | two concurrent transitions → exactly one success, one Conflict |
| Rollback | forcing an action to fail inside the transaction → no state change, no audit row, no outbox row |
| Spec-driven | every guard/action in the YAML has a registered implementation (load-time test) |

### Phase 4 — Permission Middleware (L1 / L2 / L3)

Generic RBAC middleware exists in every stack; what is ours is the
**three-layer combination rule** and its intentional status-code asymmetry,
derived from the security-audit-modeling layers and the state-role-action
matrix.

#### 4.1 Pipeline (one middleware, every route)

```
request -> authenticate -> authorize(request) -> handler
                            |
                            +- L1 function: RBAC(role, action) AND stateAllowed(state, action, role) -> 403
                            +- L2 row scope: scope_predicate(actor, entity) applied to query or RLS       -> 404 (no rows)
                            +- L3 field:     field_allowlist(actor, action, object) -> mask/omit at serialization
```

One middleware class, three resolvers (injected). No handler ever
re-implements a layer.

#### 4.2 Status-code contract (intentional asymmetry)

| Layer | Failure response | Why |
|---|---|---|
| L1 function | **403** `{code: PERMISSION_DENIED, action, state, required_roles}` | the caller is who they say they are; deny openly |
| L2 row scope | **404** `{code: NOT_FOUND}` — never 403 | existence-leak prevention; identical to a genuinely missing row |
| L3 field | **200** with field absent or masked | visibility is not an error; stable shape per role |
| Engine guard (3.3) | **409** `{code: ILLEGAL_TRANSITION, guard, from, to}` | the action is permitted; the *state* is not — a different problem |

Anti-patterns: translating L2 to 403 (lets callers enumerate existence),
L1 to 404 (users cannot distinguish "no such endpoint"), L3 to 400 (client
cannot fix it).

#### 4.3 Layer definitions

```python
# L1 — permission + state matrix (matrix data becomes code)
l1(actor, action, object_type, state):
    if action not in rbac_actions_for(actor.role):  raise Forbidden(action)
    if not state_allowed(object_type, state, action, actor.role, ...):
        raise Forbidden(action, state)

# L2 — row scope predicate: the SAME predicate everywhere
l2_scope(actor, entity):   # returns predicate or "no restriction"
    admin/auditor          -> no restriction
    applicant              -> {entity}.applicant_id == actor.id
    dept_manager           -> {entity}.department_id == actor.department_id
    finance                -> all departments (per matrix) or none
    default                -> deny-by-default (false predicate)

# L3 — field allow-list at serialization
l3_fields(actor, action, object_type):   # set of visible fields, or ALL
    finance/admin/auditor  -> ALL
    read on purchase_request -> everything except unit_price, budget_amount
```

With row-level security enabled, the L2 predicate *is* the DB policy; the
application adds the same predicate to list/detail/export/bulk queries
identically.

#### 4.4 Request-path wiring

| Endpoint | Layers applied | Notes |
|---|---|---|
| `GET /api/pr/{id}` | L1 → L2 → L3 | L2 predicate added to the single-row query (or RLS) |
| `GET /api/pr` (list) | L1 → L2 → L3 | same predicate as detail — shared `l2_scope` prevents list/detail divergence |
| `POST /api/pr` | L1 → L3 → service → engine | L1 must include `create`; transition happens via the engine after business validation |
| `POST /api/pr/{id}/actions` | L1 (allowed-actions) → engine | **boundary rule:** middleware answers "may this actor call this action"; engine answers "is this action legal in this state". Both must pass; never replace one with the other |
| `GET /api/pr/{id}/allowed-actions` | L1 only | drives UI visibility — same data as the matrix, one endpoint, no second copy |
| `POST /api/pr/export` | L1 (separate export permission) → **L2 via RLS** | bulk-overreach prevention: scoped by RLS, not by a form filter |
| `GET /api/audit-logs` | L1 (audit-reader role) → time-scope | reading audit logs is itself audited |

#### 4.5 The two gates (middleware × engine)

```
POST /api/pr/{id}/actions  body: {action: "approve"}
  -> authorize:
       L1: role has "approve" AND stateAllowed('approving','approve', role)   (403)
  -> service:
       business checks (amount, items, ...)                                  (422)
  -> engine:
       assert_transition(current_status, "approve", actor, ctx)              (409)
       execute -> status + audit + outbox in one transaction
  -> response: 200 {status: "approved", ...}
```

Failure to separate: middleware checking only the role and the engine only
the state leaves the composition uncovered (403-vs-409 semantics leak). If
the middleware also checks the state — fine — but the engine's `assert`
remains required for worker/timeout paths, which bypass HTTP middleware.

#### 4.6 Permission test matrix (executed in Phase 7)

| Dimension | Values |
|---|---|
| Role | applicant / dept_manager / finance / director / admin / auditor / external |
| Action | approve / reject / transfer / void / export / read / create |
| State | draft / approving / rejected / approved / cancelled |
| Object scope | own / same-department / other-department / nonexistent |

Every combination asserted: legal → 200 with the correct per-role field
shape; L1 illegal → 403 with action+state; L2 illegal → **404 identical body**
whether the row exists or not (existence-leak test compares bodies); L3 → 200
with field masked/absent; export/bulk endpoints run the same scope tests.

### Phase 4B — Persistence and Identity atoms (TASK-DEV-008 / TASK-DEV-009; added 2026-10-14)

Two atoms added by the write-back (`component_catalog.yaml`: BE-STORAGE,
BE-IDENTITY) so runs are durable and identified by default — the runnable
standard's R3 and R2. Both slots exist because the 2026-10-13 run produced
neither: the assembled system kept everything in process memory and had no
login.

**TASK-DEV-008 — persistence layer (BE-STORAGE).** Deliverable: the storage
module behind the repositories. Single-node default: an embedded single-file
database (stdlib `sqlite3`), schema derived from `data_dictionary.yaml` /
`data_schema.yaml`. No in-memory-only business facts.

- One writer path per fact; writes commit atomically — readers never observe
  half-written state. The posting pattern is the model: state change + audit
  + journal rows in one transaction.
- Restart continuity: records survive kill + start; document numbering
  continues across restarts — the sequence lives in the store, not in
  process memory (no reuse, no reset to the first number).
- Tests: restart-continuity (kill/start assertions), numbering continuity,
  atomic-write rollback.

**TASK-DEV-009 — authentication and session (BE-IDENTITY).** Deliverable:
the identity module (accounts, credential check, session lifecycle) plus the
login surface (frontend half). Minimal single-node scope:

- Accounts with salted password hashes (stdlib `hashlib.scrypt` /
  `pbkdf2_hmac`); session token with expiry; logout invalidates.
- No anonymous business actions: the middleware's authenticate step refuses
  unauthenticated requests (401) before authorization runs.
- One evaluation point: the actor identity the L1/L2/L3 middleware evaluates
  is the one login established — no side-door actor header/persona injection
  in production paths.
- Account administration is a matrix cell (who may create or reset
  accounts), not a special case outside the permission model.
- Tests: unauthenticated refusal per route; login / logout / session expiry;
  forbidden-role refusal end to end.

The atoms' acceptance contracts live in `component_catalog.yaml`
(BE-STORAGE, BE-IDENTITY); the system-level gates that verify them end to
end live in `system-assembly.md` (Persistence gate, Identity gate).

### Phase 5 — External Interface Mock Adapters

External effects always sit behind ports (`application/ports`), implemented
by adapters (`infrastructure/externals`). The domain never imports an
adapter, and production switching is config, not code.

Example ports for the purchase domain (each system declares its own):

| Port | Real adapter | Mock adapter (dev/test) |
|---|---|---|
| Notifier | email / IM gateway | in-memory outbox reader + recorded messages |
| DocumentNumberGenerator | DB sequence per type | same real sequence — numbers are a contract, do not mock |
| SupplierApi | supplier portal integration | fixtures file + latency/error injection |
| BankPayment | payment provider API | Fake: configurable result queue (success / declined / timeout) |
| Clock | system clock | fixed/advanceable clock (timeout paths) |
| ApprovalFlowTemplateProvider | DB query | same DB; mock only for legacy/edge fixtures |

Rules:

1. **Mock at the port boundary, never at the HTTP/DB level** — HTTP mocks
   hide real request/response shape drift; port mocks keep the contract visible.
2. **Fixtures are versioned** next to the adapter, with a "what it covers"
   header (happy / empty / slow / error). QA's exception tests select fixtures
   by scenario name.
3. **Failure injection is config-driven** — a `MockSpec {latency_ms,
   error_rate, error_kind}` per port; the same knobs drive deterministic
   tests and load tests.
4. **Timeouts are tested with the fake Clock advancing** — never `sleep()`
   in a test.
5. **Idempotency is verified against retrying adapters**: the fake payment
   records call counts; a retry must not create two payments.
6. **Contract test per port**: one test suite running against the fake, with
   the same assertions run against a stub server in CI — signature, timeout
   mapping, error mapping (Phase 6 codes), retry behavior.

### Phase 6 — Input Validation & Error Mapping

Client-side hints are cosmetic; all validation is server-side and layered:

| Layer | Catches | Failure |
|---|---|---|
| L0 Schema (shallow) | type, length, format, enum membership on the request body | 400 |
| L1 Business (deep) | cross-field rules: amount > 0, budget balance, currency, supplier active — exact rule text from the data dictionary's validation column | 422 with field+code list |
| L2 State/guard | transition legality (engine, Phase 3) | 409 — the request is well-formed; the *state* is wrong |

Rules:

- One error envelope everywhere; codes are stable, documented, audited
  (failure events store the code in the audit record).
- `message` is a template with a `message_key` for i18n — never inline
  assembled prose.
- `details` carries machine-readable facts only; no secrets; L3 masking
  applies to error details too (an unauthorized reader must not learn the
  amount from the error).
- Never leak internals: no SQL, no stack traces, no internal ids.

```
{ "code": "PR-BUDGET-EXCEEDED", "message": "Request budget exceeds the
  department annual budget balance", "field": "budget_amount",
  "trace_id": "c7f3...", "details": { "balance": 12000.00, "requested": 15000.00 } }
```

Error code catalog (seeded; extend per entity, register in one place):

| Code | HTTP | Meaning |
|---|---|---|
| `AUTH-001` | 401 | unauthenticated |
| `PERM-001` | 403 | role/action denied (L1) |
| `PERM-002` | 403 | state-action denied in matrix (L1) |
| `NF-001` | 404 | not found — also foreign-scope (identical body) |
| `ST-001` | 409 | illegal transition (guard in details) |
| `ST-002` | 409 | transition lost race / concurrent change |
| `ENT-XXX` | 422 | business validation (entity-specific) |
| `EXT-001..n` | 502/504 | upstream adapter failure/timeout (per port) |

The envelope is Problem-Details-compatible so any client library can parse
it; the full API contract authority is the integration-modeling skill — this
phase fixes only the error semantics.

### Phase 7 — Unit, Integration & Contract Tests

*What* to test is defined by `qa-verification.md` (acceptance criteria,
state-spec tests, permission matrix tests, audit assertions). This phase
defines *how* the tests are written.

Test pyramid:

| Level | Target | Rules |
|---|---|---|
| Unit | domain logic: table lookup, guard predicates, validators | no DB, no HTTP; guards pure |
| Integration | one transaction boundary: engine execute + audit + outbox | real DB (scratch, migrated); RLS policies active |
| Contract | ports vs adapters; API shape incl. L3 masks | response-shape assertions per role |
| End-to-end | acceptance-criteria flows (happy + exception paths) | selected by requirement ID; runs in CI |

What "meaningful" means (tests-skill rules applied):

1. **Every check can fail.** For each new test, break the code path it
   covers and confirm red — if it stays green, the test tests nothing.
2. **Honest verdict.** No swallowed exceptions, no `assert True`
   placeholders, no test that passes when the system is down; capture the
   real command status (`PIPESTATUS[0]` — a pipe swallows it) and read the
   log even when the exit code is 0.
3. **Coverage is a metric of suspicion, not a badge.** The suite's power is
   measured by how much it breaks when the state spec changes — the
   table-completeness test and the permission matrix test are the two
   highest-leverage tests in this system.
4. **Never weaken a check for a green run.** A loosened assertion, skipped
   test, or swallowed error is the code passing a test that no longer asks
   the question.

Spec-driven test list (derived, one test per model row):

| Artifact | Derived tests |
|---|---|
| Transition table | per legal transition: state + audit committed; per illegal pair: no change, no audit row |
| State-role-action matrix | allowed-actions endpoint × role × state |
| Exception patterns | reject destination, withdraw guard, timeout (fake clock), resubmit new instance, transfer chain limit |
| Acceptance criteria | Given/When/Then scenarios as E2E tests |
| Audit policy | audit rows exist on mutations; absent on reads; retention class set; failure events coded |

Fixture & isolation rules:

- Factories per entity, shaped by `data_schema.yaml`; approval instances and
  tasks are built **through the engine**, not hand-inserted (they must
  satisfy the spec).
- Each test names the **spec cell** it exercises (test id contains the matrix
  cell / transition row / requirement id) — traceability in both directions.
- External ports faked (Phase 5); clock faked for timeout paths.

### Phase 8 — Pre-Submit Self-Check

Two gates. The machine gate is automated; the self-review gate is where
design-context questions live (does this match the state spec? does it
respect the permission matrix?) — a commit that passes the machine gate but
fails the self-review gate is **not ready**.

**Machine gate (pre-commit / CI):**

- [ ] Lint, format, and type check pass on the diff
- [ ] No secrets or local paths in the diff
- [ ] Migrations present iff schema changed; up/down tested on a scratch DB
- [ ] `data_schema.yaml` and migrations in sync
- [ ] Transition-table checks pass: no (state, event) pair added without a
      spec change (engine table test)
- [ ] New endpoint covered by the permission-matrix test; matrix row exists
- [ ] New guard/action registered; spec↔code name-parity test passes
- [ ] Test subset for touched packages green; coverage on changed lines at
      or above the project threshold

**Self-review (per change):**

Behavior & contract: implements the claimed requirement ID (task/req ref in
the change description); error paths tested (illegal/foreign/state
combinations per Phase 4 style); no state checks outside the engine; no
permission decision outside the middleware; every new mutation has its audit
row (or a documented exception); notifications via outbox only.

Data & schema: naming conventions per data-architecture; no float money
(`numeric(18,2)` etc.); new FK indexed, new UK declared where the rule
requires; soft delete only on master data; audit-critical writes share the
business-write transaction.

Security: new endpoint passes the L1/L2/L3 contract; no client-supplied scope
values as authority; no new SoD violation (or flagged + compensating
control); sensitive-operation list consulted and extended.

Idempotency & concurrency: operation is idempotency-keyed or naturally
idempotent; concurrent double-action cannot double-apply (proven by test).

**Trace comment** (ownership trace, per change with non-obvious intent):

```markdown
<!-- trace: {task} | {author} | {date} | {version} -->
<!-- what:  one line, the behavior change -->
<!-- why:   one line, the business/technical reason -->
<!-- refs:  requirement id, state spec section, matrix cell -->
<!-- checks: self-review sections passed, any skipped item + reason -->
```

Rules: the trace is mandatory where a reviewer cannot infer the why from the
diff (a state change, a permission cell, a retention decision); traces are
historical — correcting a merged trace requires a new entry; skipped
checklist items are named with the reason — silent skips are the anti-pattern.

**Final gate (before push):** machine gate green; self-review sections
answered with skips justified; trace block present on non-obvious changes;
change description contains task id, requirement ids, artifacts touched;
migration reversible (or documented why not); no TODO/FIXME without a
referenced issue.

---

## Output Artifacts

- **Source code** — layered structure (Phase 1); each module traces to a
  requirement/model reference.
- **Test suite** — unit / integration / contract / E2E per Phase 7,
  naming each spec cell it covers.
- **Pre-submit record** — machine-gate output + self-review answers + trace
  block, attached to the change description (Phase 8).
- **Storage module** (TASK-DEV-008) — persistence behind repositories, schema
  from the data dictionary; restart-continuity and numbering-continuity
  tests.
- **Identity module** (TASK-DEV-009) — accounts, credential check, session
  lifecycle; unauthenticated-refusal tests.

## Common Mistakes

| Mistake | Fix |
|---|---|
| State logic duplicated outside the engine | any `if status ==` outside `domain/engine` goes back into the transition table |
| Permission decided in a handler | route the check through the middleware; a second copy is drift |
| L2 leak reported as 403 | L2 out-of-scope is 404 with an identical body — existence-leak test |
| Role-only middleware, state-only engine | enforce both gates on action endpoints; engine assert also in worker paths |
| Audit row written in a second transaction | state + audit + outbox in one transaction, commit or roll back together |
| Guard with side effects | guards stay pure; writes go to actions |
| Inline error messages | message templates + keys; codes registered in one catalog |
| Notifications sent mid-transaction | outbox rows in-transaction, dispatch outside |
| Spec invented as code | missing guard/rule = stop and report; the design artifact is the contract |
| Mocking at the HTTP level | mock at the port boundary; fixtures versioned and scenario-labeled |
| Tests written, never proven red | falsification pass per new test; a check that never failed is decoration |
| Enum drift between spec and schema | loader/CI check: state ids match `data_schema.yaml` |
| Skipping the self-review because CI is green | machine gate and self-review gate are both required |
| Business facts living only in process memory | persist to the store; restart-continuity test (kill/start) proves it |
| Identity by persona header / query param in production paths | login establishes the actor once; the middleware is the single evaluation point |

## Verification Checklist

1. Code structure follows Phase 1; dependency direction respected; domain is
   framework-free.
2. Every CRUD path: whitelisted filters, shared L2 predicate, audit row in
   the same transaction, no hard deletes on documents.
3. Engine: spec loaded from `workflow_state_model.md`; load-time validation
   in CI; table immutable; no state branches outside the engine.
4. All three invariants tested: same-transaction commit/rollback, idempotent
   replay, exactly-one-winner concurrency.
5. Guards pure and registered; names match the spec exactly.
6. Middleware: one class, three resolvers; 403/404/mask contract enforced;
   existence-leak test passing; allowed-actions endpoint is the single
   UI-visibility source; both gates on action endpoints.
7. Adapters: all external effects behind ports; mock at port boundary;
   fake clock; failure-injection knobs; contract tests per port.
8. Validation: L0/L1/L2 separated; one error envelope; codes audited; no
   internals leaked; L3 masking applied to error details too.
9. Tests: pyramid per Phase 7; every new test proven able to fail; spec-cell
   naming; audit-positive and audit-negative assertions.
10. Pre-submit: machine gate + self-review answered; trace block present;
    change description carries task/requirement/artifact references.
11. No Chinese characters in code comments, messages, or docs.
12. Terminology consistent with workflow-modeling, security-audit-modeling,
    and qa-verification.
13. Storage atom: business facts persist to the declared store; restart
    continuity (data + numbering) and atomic writes tested (2026-10-14).
14. Identity atom: no anonymous business action; login/logout/session expiry
    tested; the middleware evaluates the login-established actor
    (2026-10-14).

## References

Synthesized from the following source materials (in `references/skills_ref/6/`):

- `6/1/backend-project-structure.md` — layered structure, dependency
  direction, one-package-one-concern
- `6/2/crud-patterns.md` — read/write path conventions, rule ownership,
  generated-code checklist (anchors: `3/5/jeecg-codegen`,
  OrchestKit versioning-changelog pattern)
- `6/3/state-machine-engine.md` — engine contract, load-time validation,
  three invariants, guard/action order, non-goals, required tests
- `6/4/permission-middleware.md` — L1/L2/L3 pipeline, status-code contract,
  layer definitions, request-path wiring, middleware×engine boundary,
  test matrix
- `6/5/mock-adapters.md` — port table, mock-at-port rules, contract tests,
  fake clock
- `6/6/validation-error-mapping.md` — L0/L1/L2 layers, error envelope, error
  code catalog
- `6/7/unit-test-standards.md` — test pyramid, spec-driven test list,
  fixture rules
- `6/8/pre-submit-checklist.md` — two gates, self-review sections, trace
  comment, commit convention
- `6/9/` (rokokol/tests-skill) — honest verdict, logs read at exit 0, every
  check proven able to fail, never weaken a check; `references/verdict.md`,
  `tdd.md`, `falsifiability.md`
- `6/10/` (OrchestKit) — `python-backend` (async runtime / DI / session
  container notes for the chosen stack), `testing-unit` (AAA, parametrized
  tests, fixture scoping, factories), `security-patterns` (OWASP, input
  sanitization, PII masking ↔ L3), `async-jobs` (outbox worker, retry
  strategies), `api-design` (RFC 9457 Problem Details compatibility),
  `architecture-patterns` (layering enforcement, context-aware sizing),
  `code-review-playbook` (review conventions)

Cross-references (design artifacts, `skills/`):

- `workflow-modeling.md` — state spec YAML (§6.3), transition table,
  exception patterns, allowed = RBAC AND stateAllowed
- `security-audit-modeling.md` — L1/L2/L3 layers, SoD conflict matrix,
  sensitive-operations list, audit policy
- `data-architecture.md` — table shapes, naming conventions, validation column
- `qa-verification.md` — what the tests must cover; the oracle and matrices

## Maintenance

- Living document: minor edits bump the version; substantive changes follow
  the gold-standard workflow (discuss → confirm → update docs → implement).
- New sources: append to References + `docs/SKILL_SOURCE_USAGE.md`.
- If workflow-modeling, security-audit-modeling, or data-architecture change
  their artifacts, the corresponding sections of this skill change in the
  same pass.
- Framework-spanning notes stay in the References (OrchestKit stack skills);
  this document never hard-codes a stack.
