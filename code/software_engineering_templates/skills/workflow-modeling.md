---
name: workflow-modeling
version: 1.0.0
updated: 2026-09-05
title: "Workflow Modeling"
summary: >-
  Model lifecycle and approval behavior of business documents: state machines
  (states/events/transitions/guards/actions, transition tables, illegal-state
  protection), BPMN gateways (XOR routing / AND countersign / event-based sign),
  state-role-action permission matrices, exception paths (reject/withdraw/
  timeout/resubmit/delegate), and Mermaid state diagrams. Produces
  workflow_state_model.md.
capabilities: [state_machine, transition_table, bpmn_gateway, state_role_action_matrix, exception_patterns]
description: >-
  Use to model the lifecycle and approval behavior of business documents:
  state machines (states, events, transitions, guards, actions), approval
  process expression (serial/parallel/conditional routing, countersign),
  state-role-action permission matrices, and exception paths (reject, withdraw,
  timeout, resubmit, delegate). Covers the three-model decision (state machine
  vs state diagram vs workflow), complete transition tables with illegal-
  transition protection, a minimal BPMN gateway subset (XOR/AND/event-based),
  Mermaid stateDiagram conventions, and cross-artifact consistency with
  domain_model.md and data_schema.yaml. Produces workflow_state_model.md.
  Do NOT generate workflow engine code or UI while using this skill.
---

# Workflow Modeling

Model the lifecycle and approval behavior of business documents. This is the
BEHAVIOR layer of the architecture: what states a document can be in, which
events legally move it, which roles may act in which state, and what happens on
exception paths. The model is a *requirements contract* — the workflow engine,
API, and UI all read from it; none of them invent their own transition logic.

## Position in AISEP

- **Registry entry:** `architecture_skill` (workflow_model class)
- **Serviced tasks:** TASK-ARCH-002 (design approval workflow state model)
- **Required inputs (from the requirement graph):**
  - `functional_requirements.md` — use cases with courses (Data/Primary/Error/
    Cancel), narratives defining which behaviors need state
  - `domain_model.md` — entities whose lifecycle is modeled (e.g.
    `purchase_requests`, `approval_instances`), glossary, business patterns
  - `data_schema.yaml` — status columns and their enums (schema stores the
    state; this skill defines what is legal)
- **Output artifacts:**
  - `workflow_state_model.md` — the single source of truth for lifecycle
    legality: transition table, approval path model, state-role-action matrix,
    exception patterns, diagrams
- **Downstream:** workflow engine implementation (backend), UI action
  visibility, QA test case generation (the transition table is the test
  oracle), security-audit-modeling (permission composition).

## Agent Behavior Contract

1. **One object, one state machine.** Business states live on the lifecycle
   object (document/order/request). Never invent states per screen or per
   button; never store derived states ("approved || closed") in the model.
2. **Never draw a state diagram for a workflow.** A document's legality is a
   state machine; the approval *process* (steps of people) is a workflow.
   Mixing them is how impossible states sneak in.
3. **The transition table is complete.** Every (state, event) pair appears
   exactly once — as a legal transition or as an explicit "not allowed" row.
   Incompleteness is the source of illegal-state bugs.
4. **Guards are computable predicates, not prose.** `is_current_approver()`
   expands to "actor is the assignee of the current pending task" — a predicate
   that can be implemented, indexed, and tested.
5. **Timer/auto transitions are rows in the table**, never hidden code
   conditions ("if status == 'approving' and overdue..."). `timeout` is a
   first-class event.
6. **One enforcement path.** Exactly one `assert_transition(current, event,
   actor, context)` function; API, UI visibility, and job processing all call
   it. Three copies of transition logic will drift.
7. **Historical facts are immutable** (aligned with data-architecture): events are
   appended (`approval_actions`), closed instances never mutate, resubmit
   creates a new instance.
8. **Do NOT write workflow engine code, BPMN XML for a specific engine, or UI
   action wiring.** Produce the model; implementation consumes it.
9. **Terminology stays consistent** with requirement-elicitation and
   data-architecture (`purchase request`, `approval instance`, `approval task`).

---

## Workflow

Six phases. Depth scales with domain complexity, but the transition table
(Phase 2) and the exception patterns (Phase 4) are never skipped — they are
where incorrect behavior and legal exposure hide.

### Phase 0 — Input Sufficiency Check

Before modeling anything, verify the four input dimensions are complete. If any
is missing, ask — do not invent:

| Dimension | Question | Source |
|---|---|---|
| **Who does what** | All actors (roles, not names) and their concrete actions | requirement-elicitation: stakeholder matrix + narratives |
| **When** | Trigger, order of actions, handoffs, where the process ends | use cases (Primary courses) |
| **With what** | Tools/systems involved per action (email, Excel, ERP...) | use cases + integration boundaries |
| **Decisions** | Every "if... then..." the user told you is a gateway — clarify YES/NO branches | use cases (Alternative/Error courses) |

Ruling: a plausible-but-invented diagram is worse than one clarifying question.

### Phase 1 — Choose the Modeling Lens

| Model | Center | Answers | Used for |
|---|---|---|---|
| **State machine** (finite state machine) | states + events + transitions | "What states can this object be in, and which events move it?" | Behavior specification, transition tables |
| **State diagram** (UML Statechart) | same machine, drawn | "How does it look, incl. composite/history states?" | Communication, documentation |
| **Activity diagram / workflow** | activities + control flow | "Who does what, in what order, with which branches/joins?" | Approval process expression (BPMN territory) |

Decision rule:
- One **lifecycle object** (a document, an order, an approval) → state machine.
- One **process with human/automation steps** (submit → review → notify) →
  workflow / BPMN.
- If you can name the states of the object and the events that change them, it
  is a state machine. If you can only name steps, it is a workflow.

The approval domain needs **both**: the PR document has a state machine; the
approval process is a workflow. This skill models both halves and links them.

### Phase 2 — Lifecycle State Machine

#### Step 2.1: Model procedure (from first principles)

1. **List all possible states** of the lifecycle object (stable, externally
   observable modes — `draft`, `approving`, `approved`, `rejected`,
   `cancelled`).
2. **List all events/triggers** (user acts, timers, external system signals —
   `submit`, `approve`, `reject`, `withdraw`, `resubmit`, `void`, `timeout`).
3. **Define valid transitions** for each (state × event) pair.
4. **Identify impossible states to prevent** (e.g., approved-but-cancelled).
5. **Add guards** for conditional transitions.
6. **Define entry/exit actions** per state (side effects on enter/leave).

#### Step 2.2: Canonical elements

| Element | Definition | Example (purchase approval) |
|---|---|---|
| **State** | stable, externally observable mode | `draft`, `approving`, `approved` |
| **Event** | signal that something happened | `submit`, `approve`, `reject`, `timeout` |
| **Transition** | `event [guard] / action`: from one state to another | `approving -- approve [is_approver] / record_action --> approved` |
| **Guard** | condition that must hold for the transition to fire | `is_approver`, `amount <= 10000`, `has_quorum` |
| **Action** | side effects executed on the transition | write approval action, notify |
| **Entry action** | side effect on *entering* a state | entering `approving` → create approval tasks |
| **Exit action** | side effect on *leaving* a state | leaving `approving` → cancel pending tasks |
| **Do activity** | ongoing activity while in a state (rare) | `approving` → waiting-for-approval |

Mapping to the data model (from data-architecture / ER example):
- **State** = `purchase_requests.status` / `approval_instances.status`
- **Event** = user action or timer, persisted in `approval_actions.action`
- **Entry action** = at `submit`: instance creation + task creation
- **Exit action** = at transition out of `approving`: tasks closed

#### Step 2.3: The transition table (core artifact)

```
| Current state | Event    | Guard                  | Next state | Entry/exit actions              |
|---------------|----------|------------------------|------------|---------------------------------|
| draft         | submit   | is_applicant()         | approving  | create instance + tasks (entry) |
| draft         | void     | is_applicant()         | cancelled  | (none)                          |
| approving     | approve  | is_current_approver()  | approved   | close tasks; notify requestor   |
| approving     | reject   | is_current_approver()  | rejected   | close tasks; notify + reason    |
| approving     | withdraw | no_task_acted()        | draft      | cancel instance (exit)          |
| approving     | timeout  | timer_5_business_days  | rejected   | record timeout; notify          |
| rejected      | resubmit | is_applicant()         | approving  | NEW instance (old stays archived) |
| approved      | void     | is_admin()             | cancelled  | record in status_change_logs    |
```

Rules for a good table:
1. **Every (state, event) pair is a row** — impossible pairs are rows with
   `not allowed` (+ why), never missing rows.
2. **Guards are predicates over data**, not prose: `is_current_approver()` →
   actor is the assignee of the current pending task.
3. **Every state has at least one outgoing transition** (no dead ends) and a
   documented route to terminal states.
4. **The table is the test oracle**: a parameterized test `for each (state,
   event): assert only the allowed rows change the object`.

#### Step 2.4: Illegal-transition protection

| Hazard | Protection |
|---|---|
| Missing pair (transitions invented in code) | Complete table + tests iterating all (state, event) pairs; unlisted pair = rejected |
| Guard holes (approver of step 2 acts on step 1) | Guard references the *current task* record, not the role alone |
| Race (two approvers click at once) | Optimistic lock on instance row (`UPDATE ... WHERE status='approving'` and rowcount=1) |
| Re-entry after terminal (rejected → approved by stale page) | Terminal states have no incoming transitions except explicit ones (resubmit) |
| Time-based transitions not in the table | `timeout` is a first-class event row, triggered by a job |
| Composite/derived states hidden in code | Keep one status enum; derive display states, never store derived values |

### Phase 3 — Approval Process Expression (gateways)

**Purpose:** model the *path* of approvals (who, in what order, under what
conditions), distinct from the document's lifecycle.

#### Step 3.1: Minimal BPMN 2.0 subset (enough for approval flows)

| BPMN element | Meaning | Approval usage |
|---|---|---|
| Start event | process begins | form submitted |
| End event | process ends | approved / rejected |
| User task | human step | one approval step |
| Service task | automated action | send email, write audit log |
| **Exclusive gateway (XOR)** | exactly one outgoing path by condition | routing by amount/department |
| **Parallel gateway (AND)** | all outgoing paths run; join waits for all | countersign (all must approve) |
| **Event-based gateway** | first event wins, others cancelled | alternative sign (first approval wins) |
| Multi-instance marker | loop over a set | n-of-m approvals, list items |
| Timer event | time trigger | timeout |

Deliberately excluded (overkill for approval domains): complex gateways,
boundary events, compensation, subprocess choreography.

#### Step 3.2: The three gateways (decision table)

| Gateway | Semantics | Approves when | Costs |
|---|---|---|---|
| **Exclusive (XOR)** | exactly **one** branch by evaluated condition | routing: amount < 10k → dept manager only | mutually exclusive conditions required; missing condition = dead branch |
| **Parallel (AND)** | **all** branches execute; join waits for **all** | countersign: dept manager AND finance AND director | waits for the slowest approver; show progress per branch |
| **Event-based** | the **first** event wins, others cancelled | alternative sign: any of (manager \| finance) approves | cancelled paths cleaned up; only one resolution |

Rules of thumb:
- XOR for **routing** (which path); AND for **gathering** (which approvals).
- Never use an AND join to express "someone approves after someone else" —
  that is ordering, which belongs to sequence flow steps, not gateways.
- Conditions must be mutually exclusive and exhaustive; a missing condition is
  a dead branch.

#### Step 3.3: Approval flow model (aligned with data-architecture)

The flow model maps onto the three-table pattern from data-architecture
(`approval_flows` + `approval_flow_steps` = definition; `approval_instances` +
`approval_tasks` = runtime; `approval_actions` = log):

- **Definition:** serial steps (`step_order`), conditional routing
  (`min_amount`, `approver_type` ∈ role/user/department_manager), countersign
  (`need_countersign` = AND gateway), alternative sign (event-based gateway).
- **Runtime:** routing conditions evaluated **at instantiation time** — the
  instance's steps are resolved to concrete assignees when it is created.
  Template changes never affect in-flight documents.
- **Snapshot rule:** tasks snapshot `step_name`/`assignee_ref`; the instance
  snapshots `flow_version`.

### Phase 4 — State × Role × Action Matrix

**Purpose:** the third permission dimension. Plain RBAC answers "who may do X
at all"; workflow needs "who may do X **now**". On every request:

```
allowed(action) = RBAC(action, role)              -- security-audit-modeling
               AND stateAllowed(state, action, role)  -- this matrix
```

The state matrix is **not** a replacement for RBAC; it is the workflow gate.
Both rules must live in the same table set so they cannot drift.

#### Step 4.1: Matrix template

Rows = states; columns = actions; cells = role set (`ALL` / `OWNER` /
`cond(text)` / `—`). Legend: `OWNER` = applicant or current-task assignee (a
guard, not a role — keep it distinct); `—` = not allowed (keep the cell; an
empty cell is a bug).

```
| State      | submit | withdraw | approve | reject | transfer | resubmit | void |
|------------|--------|----------|---------|--------|----------|----------|------|
| draft      | OWNER  | —        | —       | —      | —        | —        | OWNER |
| approving  | —      | OWNER    | STAFF   | STAFF  | STAFF    | —        | —    |
| rejected   | —      | —        | —       | —      | —        | OWNER    | —    |
| approved   | —      | —        | —       | —      | —        | —        | ADMIN |
| cancelled  | —      | —        | —       | —      | —        | —        | —    |
```

Completeness check = every cell filled. Column order = event order of the
lifecycle; row order = state order.

#### Step 4.2: Guard predicates bind to cells

| Cell | Guard predicate |
|---|---|
| `approving × approve` | actor == current_task.assignee AND current_task.status == pending |
| `approving × reject` | same as above; comment mandatory |
| `approving × transfer` | same as above; target must be valid for this step |
| `approving × withdraw` | no approval_actions with approve/reject/transfer on the instance |
| `rejected × resubmit` | actor == applicant; new instance created (old stays archived) |

Store the matrix as **data, not code**, e.g.:

```sql
CREATE TABLE state_action_roles (
  id            uuid PRIMARY KEY,
  object_type   varchar(50) NOT NULL,
  state         varchar(40) NOT NULL,
  action        varchar(40) NOT NULL,
  allowed_roles varchar(255) NOT NULL,
  owner_only    boolean NOT NULL DEFAULT false,
  guard_ref     varchar(100),
  UNIQUE (object_type, state, action)
);
```

#### Step 4.3: The matrix is also the visibility spec

UI buttons = matrix cells that are non-empty for the current actor; backend
enforcement = the same cells. Never compute visibility in one place and
permission in another. One allowed-actions endpoint drives both.

**Drift guard:** a test iterates every matrix row and asserts it exists in the
transition table (same state, same action) — the artifacts must be isomorphic.

### Phase 5 — Exception Paths and Branch Patterns

**Purpose:** the five standard approval exceptions, modeled explicitly. Each is
a row in the transition table (Phase 2) or it is not modeled.

| Pattern | Trigger | State transition | Instance | Audit trail |
|---|---|---|---|---|
| **Reject** | approver rejects | `approving → rejected` | closed (rejected) | action `reject` + reason |
| **Withdraw** | applicant cancels before anyone acts | `approving → draft` | cancelled (archived) | action `withdraw` |
| **Timeout** | timer fires | `approving → rejected` (auto) | closed (rejected, auto) | action `timeout` (system actor) |
| **Resubmit** | applicant resubmits after reject | `rejected → approving` | **new** instance | old untouched; diff in audit_logs |
| **Delegate/Transfer** | approver hands off | stay `approving` | same instance, new task | action `transfer` (from → to, kept in chain) |

#### Step 5.1: Pattern-specific decisions (state explicitly, do not mix silently)

**Reject:** where does the document go — `draft` (full rework) or the previous
approval step (re-review only)? Recommendation: route by rejection reason
(`rework` → draft; `needs_review` → previous step); default to draft. Who
re-enters: **new instance** (immutable audit). Can a rejected document be
edited: applicant only, in `rejected` state, edits logged before/after.

Sequence (data effects):
1. `approval_actions` insert: action=`reject`, before=`approving`, after=`rejected`, comment (mandatory).
2. `purchase_requests.status` → `rejected`; instance closed, `finished_at` set.
3. Pending tasks closed (status=`cancelled`).
4. `status_change_logs` insert: `approving → rejected`, changed_by=actor, reason.
5. Notify applicant (with reason); reviewers on earlier steps if re-review.
6. `audit_logs` insert: object=PR, before/after JSONB diff.

**Timeout:** choose **strict** (timer → auto reject; compliance flows) or
**grace** (reminders → auto reject or escalate to the step owner's manager;
human fairness) per workflow. Rules: timeout is a first-class event row; the
duration is an attribute of the flow step (`timeout_hours`), snapshotted at
creation; every timeout path writes `approval_actions` with actor=`system` —
the audit must show human vs timer; escalation target is a step attribute.

**Resubmit:** new approval instance every time; the resubmitted document
carries a **diff** (previous rejected version vs new, rendered from audit_logs
before/after) visible to the first approver. Keep `submitted_at` (first submit
date); count rejects for abuse detection; optional max-resubmits policy (then
reject → terminal `cancelled`).

**Delegate/Transfer:** two shapes, choose one — **transfer** (handoff: current
task reassigned; original row records `transferred` + target; new task row
created) or **delegate** (proxy: approver keeps ownership; task row records
`delegate_of_user_id`). Rules: transfer targets satisfy the same step rules;
the transfer chain is recursively limited (e.g. 2 hops); either shape leaves an
`approval_actions` row so "who actually decided" is derivable.

#### Step 5.2: Cross-pattern rules

1. **Nothing is erased** — every pattern appends rows; closed instances never mutate.
2. **Notifications are side effects of state transitions** (entry/exit actions), never ad-hoc: notify(actor set, reason, channel).
3. **Timers run off the instance snapshot**, not live template config.
4. **Concurrency:** all patterns act on the instance row; the transition is
   guarded by optimistic locking — a reject racing a timeout yields exactly one winner.

### Phase 6 — Diagrams and Machine-Readable Spec

#### Step 6.1: Mermaid stateDiagram conventions

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> approving : submit [is_applicant]
    approving --> approved : approve [is_current_approver] / notify_requestor
    approving --> rejected : reject [is_current_approver] / notify_reason
    approving --> draft : withdraw [no_task_acted] / cancel_instance
    approving --> rejected : timeout [timer_5_business_days] / record_timeout
    rejected --> approving : resubmit [is_applicant] / new_instance
    draft --> cancelled : void [is_applicant]
    approved --> cancelled : void [admin]
    approved --> [*]
    rejected --> [*]
    cancelled --> [*]
```

Rules:
- `stateDiagram-v2`; states with lowercase ids; `[*]` initial/terminal.
- Label every transition: `event [guard] / action` — an unlabeled arrow is not
  a specification.
- Composite/choice syntax when needed: `state "Name" as id { [*] --> s1; s1 --> s2 }`;
  `[*] --> choice`, `choice --> s1 : cond`.
- Quote labels containing spaces.

#### Step 6.2: Workflow view (approval steps, optional)

The approval *process* (who, in what order) is best shown with a sequence-flow
diagram (`flowchart` Mermaid) or a swimlane-style grouping; keep it inside
`workflow_state_model.md` and label it clearly as "workflow view" to avoid
confusion with the state diagram.

#### Step 6.3: Machine-readable state spec

For each state machine in the model, emit a structured spec (JSON/YAML) that
consumers (workflow engine, QA, permission system) share:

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

---

## Output Artifacts

### `workflow_state_model.md`

```
# <System> — Workflow State Model
## 1. Modeling Lens Decisions        (state machine vs workflow split, with the reason)
## 2. Lifecycle State Machines        (one per lifecycle object: transition table + Mermaid diagram)
## 3. Approval Flow Models            (steps, gateways, route conditions; per doc type)
## 4. State × Role × Action Matrix    (per doc type, with guard predicates)
## 5. Exception Patterns              (reject / withdraw / timeout / resubmit / delegate)
## 6. Machine-Readable Spec           (YAML per state machine)
## 7. Consistency Notes               (cross-references to domain_model.md / data_schema.yaml / requirement artifacts)
```

---

## Common Mistakes (check before finishing)

| Mistake | Fix |
|---|---|
| State diagram for a workflow / activity diagram for document legality | Apply Phase 1 lens split; each object has both, clearly labeled |
| Missing (state, event) pairs | Complete transition table; impossible pairs are explicit "not allowed" rows |
| Guards as prose ("manager can approve") | Computable predicates (`is_current_approver()` → current task assignee) |
| Timer as an implicit code branch | `timeout` is a first-class event row |
| Roles authorized without state ("RBAC only") | always compose: RBAC AND stateAllowed |
| Visibility in UI, enforcement in API (two copies) | One allowed-actions endpoint + same matrix data |
| AND gateway for ordering | Ordering is sequence flow; gateways are routing/gathering |
| Resubmit mutating the old instance | New instance; old stays archived; diff shown |
| Transfer with unlimited hops | Chain limits (2 hops); each hop logged |
| No optimistic locking on the instance row | Reject racing timeout → exactly one winner |
| Status vocabulary drifting from data_schema | One enum per lifecycle object; schema and model updated together |

## Verification Checklist

1. Input sufficiency check passed (who/when/with what/decisions) — or gaps asked.
2. Modeling lens split documented and reasoned (state machine vs workflow).
3. Every lifecycle object has a complete transition table (all (state, event)
   pairs; "not allowed" rows explicit).
4. Guards are computable predicates; entry/exit actions named.
5. Illegal-transition protection checklist applied (six hazards).
6. Gateways chosen by semantics: XOR routing / AND gathering / event-based
   first-wins; conditions mutually exclusive and exhaustive.
7. State × Role × Action matrix complete (every cell filled, `—` documented);
   OWNER symbol has a guard; isomorphic with the transition table.
8. All five exception patterns explicit with data effects; reject destination
   and timeout mode chosen and configured, not ad-hoc.
9. Mermaid diagrams render and follow the labeling convention (event
   [guard] / action).
10. Machine-readable spec emitted (state/transition/initial/terminal).
11. Cross-artifact consistency: same enums as data_schema.yaml; same terms as
    domain_model.md and requirement-elicitation artifacts.
12. No workflow engine code, BPMN XML for a specific engine, or UI wiring —
    model only.

## References

Synthesized from the following source materials (in `references/skills_ref/`):

- `3/1/SKILL.md` — UI state machine model: states/events/transitions/actions/
  guards, six-step modeling approach (generalized to business objects)
- `3/2/SKILL.md` — diagram drafting spec structure: StateSpec/TransitionSpec
  (id/label/kind/sub_states/entry/exit; from/to/event/guard/action) → the
  machine-readable spec format in §6.3
- `3/4/SKILL.md` — process-builder REGOLA ZERO: the four input dimensions
  (who/what/when/decisions) adopted as Phase 0 sufficiency check
- `3/9/state-machine-modeling.md` — business state machine methodology:
  three-model distinction, canonical elements, transition table, illegal-
  transition protection, purchase approval example, quality checklist
- `3/10/bpmn-gateway-patterns.md` — minimal BPMN subset, three-gateway decision
  table, rules of thumb (XOR routing / AND gathering)
- `3/11/state-role-action-matrix.md` — state × role × action matrix, OWNER
  symbol, composition with RBAC, guard predicates, drift guard
- `3/12/exception-path-patterns.md` — five exception patterns with data
  effects, decisions, and cross-pattern rules
- `1/16/.cursor/skills/qa-diagram-generator/references/state-diagram.md` —
  Mermaid stateDiagram-v2 syntax (composite/choice examples)
- `2/7/data-modeling-er-example.md` — data-model alignment (status columns,
  approval three-table pattern, terminology)

## Maintenance

- Living document (see Maintenance section in data-architecture.md): minor edits →
  bump version; substantive changes → gold-standard workflow; new sources →
  append to References + log in `docs/SKILL_SOURCE_USAGE.md`.
- If this model's outputs change (transition table format, matrix shape), the
  downstream skills (security-audit-modeling for RBAC composition,
  backend-implementation for enforcement, qa-verification for test oracle)
  must be updated in the same pass.
