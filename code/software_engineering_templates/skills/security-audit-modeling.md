---
name: security-audit-modeling
version: 1.0.0
updated: 2026-09-08
title: "Security & Audit Modeling"
summary: >-
  Design role-based access control and audit policy for a business system:
  RBAC/ABAC model selection (NIST), role hierarchies with anti-explosion rules,
  segregation-of-duties constraints, a three-layer data permission model
  (function/row/field), audit logging policy (what to log, retention,
  tamper evidence), and a privilege-overreach checklist. Composes with
  workflow-modeling: allowed = RBAC(action, role) AND stateAllowed(state,
  action, role). Produces permission_matrix.md and audit_policy.md.
capabilities: [rbac_design, role_hierarchy, segregation_of_duties, data_permission, audit_policy, abac, privilege_checklist]
description: >-
  Use to design the authorization model and audit strategy for a business
  system: roles, permissions, role hierarchies, SoD constraints, row/field data
  scope, audit logging policy, and privilege-overreach guards. Use after
  workflow-modeling (the state-role-action matrix) and data-architecture (the audit
  table schema). Do NOT write authorization code, middleware, or RLS DDL while
  using this skill — the model is a contract for implementation.
---

# Security & Audit Modeling

Design the authorization model and audit strategy. This skill answers: who may
do what (RBAC), who may do what **now** (composing with the state matrix),
which rows/fields they may see (data permission), and what must be proven later
(audit policy). It is the ACCESS and EVIDENCE layer of the architecture.

## Position in AISEP

- **Registry entry:** `security_design_skill` (security_audit_model class;
  `skill_path` added when synthesized)
- **Serviced tasks:** TASK-ARCH-003 (design role permissions and audit strategy)
- **Required inputs:**
  - `workflow_state_model.md` — state-role-action matrix (§4) and transition
    table: the state half of every permission decision
  - `domain_model.md` / `data_schema.yaml` — entities, ownership fields
    (applicant_id, department_id), master data tables, and the audit table
    schema (`audit_logs`, `status_change_logs`)
  - `functional_requirements.md` — who-needs-what from the elicitation phase
- **Output artifacts:**
  - `permission_matrix.md` — L1 role × action matrix, L2 row visibility
    matrix, L3 field visibility matrix, SoD conflict matrix
  - `audit_policy.md` — audit taxonomy, mandatory/forbidden log lists,
    retention & compliance map, tamper-evidence rules
- **Downstream:** backend-implementation (middleware, enforcement functions),
  security-testing (test matrix from the permission matrix), qa-verification.

## Agent Behavior Contract

1. **Role for capability, attribute for scope.** RBAC decides *which action a
   role may perform*; data scope (own rows, own department) is an *attribute
   predicate*, not a role. A "finance" role that sees "all finances" is a
   design smell the moment there are multiple entities.
2. **Two orthogonal checks on every request** — never one:
   `allowed(action) = RBAC(action, role) AND stateAllowed(state, action, role)`.
   RBAC without the state gate lets a manager approve a `draft`; the state gate
   without RBAC lets any logged-in user approve.
3. **Three gates on every write** (permission, state, scope — see Phase 4.4);
   a write that skips the state or scope gate is a privilege-overreach bug even
   with perfect RBAC.
4. **Audit rows are facts, not breadcrumbs.** If a row cannot later answer
   "who must be accountable for what", it probably should not be an audit row.
   One event goes to **at most one** of audit / business / monitoring logs —
   never triple-written.
5. **Deny by default.** No implicit permit. An unmatched request is denied;
   an unmatched row is invisible.
6. **Scope is derived from the session, never from request parameters.**
   Client-supplied scope identifiers are hints to be validated, never authority.
7. **SoD exceptions are temporary, time-boxed, audited** — never standing grants.
8. **Do NOT write authorization code, middleware, RLS DDL, or policy engine
   rules.** The output is the model/contract; implementation consumes it.
9. Terminology stays consistent with workflow-modeling (state, action,
   assignee) and data-architecture (entity names, audit table fields).

---

## Workflow

### Phase 0 — Input Checklist

Verify before modeling (ask, do not invent):

| Required | Question | Source |
|---|---|---|
| Role inventory | Which actor roles exist (applicant, dept manager, finance, director, admin, auditor, supplier)? | requirement-elicitation stakeholder matrix |
| Object inventory | Which business objects need permission/audit (PR, PO, GRN, payment, supplier, user, role)? | domain_model.md |
| Ownership fields | Which fields define row scope (applicant_id, department_id, supplier_id)? | data_schema.yaml |
| Existing state matrix | The state-role-action matrix from workflow-modeling | workflow_state_model.md §4 |
| Existing audit schema | `audit_logs` / `status_change_logs` columns | data_schema.yaml |

### Phase 1 — Authorization Model Selection

**Pick the model tier, not a binary RBAC-vs-ABAC debate.** Most enterprise
systems need both: RBAC for structural access, ABAC-style attribute predicates
for contextual data scope.

**NIST RBAC progressive levels (ANSI INCITS 359-2012):**

| Level | Name | Components | Use when |
|---|---|---|---|
| RBAC0 | Core | Users, Roles, Permissions, Sessions, UA/PA | minimum viable |
| RBAC1 | Hierarchical | + role hierarchies (inheritance) | org-structured roles |
| RBAC2 | Constrained | + constraints (SoD, cardinality, prerequisite) | needs segregation of duties |
| RBAC3 | Symmetric | Hierarchical + Constrained | full enterprise |

**ABAC (NIST SP 800-162) when RBAC alone falls short:**

| Scenario | Why RBAC fails | ABAC policy pattern |
|---|---|---|
| Multi-tenant/isolation | roles per tenant explode | `subject.tenant_id == resource.tenant_id` |
| Data classification | roles per level too rigid | `subject.clearance >= resource.classification` |
| Time windows | temporal roles complex | `environment.time within resource.access_window` |
| Owner-based access | role per owner impractical | `subject.id == resource.owner_id` |
| Department scope | role per department explodes | `subject.department_id == resource.department_id` |

Decision: **RBAC for coarse structure, attribute predicate for fine data scope** —
the default recommendation for the purchase domain (Phase 4).

### Phase 2 — Roles and Hierarchy Design

1. **Inheritance flows upward** — senior roles inherit junior permissions.
2. **Maximum 3 levels** — deeper hierarchies become unauditable.
3. **Roles reflect job functions, not persons** — person-specific roles cause explosion.
4. **Base role first** — common access in one base role (e.g. `employee-base`).
5. **Functional roles layered on base** — `developer`, `finance-analyst`...
6. **Privileged roles separate and JIT-activated** — never standing admin grants.

Role explosion indicators (design review): role-to-user ratio > 0.7:1;
> 15% single-user roles; permission duplication across roles; direct
user-permission bypassing roles; no lifecycle (no creation approval, no
periodic review, no retirement).

Purchase-domain role set (illustrative):

| Role | Responsibility | Derived from |
|---|---|---|
| applicant | create/submit/withdraw own requests | OWNER in 3/11 |
| dept_manager | approve own-department requests (amount threshold) | approver assignment |
| finance | financial review, payment approval | approver assignment + finance scope |
| director | high-amount approvals, countersign | approver assignment |
| admin | master data, roles, flow templates, void on approved docs | privileged, JIT |
| auditor | read-only full access + audit log access | separate role, read-only |
| supplier (external, if portal) | own POs only | attribute scope, not a role hierarchy member |

### Phase 3 — Segregation of Duties

**Constraint types (RBAC2):**

| Constraint | Type | Description | Purchase example |
|---|---|---|---|
| Static SoD (SSoD) | assignment-time | cannot hold two conflicting roles | payment-initiator ↔ payment-approver |
| Dynamic SoD (DSoD) | session/flow-time | may hold both roles, cannot act on both in one flow | applicant may approve *other* people's requests, never their own instance |
| Cardinality | assignment-time | max holders per role | global-admin ≤ 3 |
| Prerequisite | assignment-time | role A before role B | developer before senior-developer |
| Temporal | session-time | activation window only | maintenance-admin in change windows |

**Purchase-domain conflict matrix (design the domain version; pairs, risk, type):**

| Conflicting pair | Risk | Type |
|---|---|---|
| Applicant ↔ Approver (same instance) | self-approval | **DSoD** per instance |
| Approver ↔ PO executor | reviewer executes what they reviewed | DSoD per instance |
| PO creator ↔ Payment approver | controls both sides of a spend | SSoD |
| Payment initiator ↔ Payment approver | self-payment fraud | SSoD |
| Supplier master editor ↔ Payment approver | self-serving supplier change | SSoD |
| Payment approver ↔ GRN recorder | pays for goods they accepted | DSoD per flow |
| Audit-log reader ↔ Business transaction roles | evidence tampering | SSoD |
| Role/perm admin ↔ SoD exception approver | self-granted exceptions | SSoD |

**Implementation notes:**

- **Self-approval is resolved by skipping, not blocking silently.** The flow
  template carries an explicit `skip_if_applicant` rule on the step; the
  instance is instantiated with the step skipped (workflow-modeling alignment).
- **Action-time DSoD** — acting user must not be any previous actor of the
  instance for the conflicting action set; hard reject + audit row.
- **Compensating control** — an allowed conflict is a *temporary, time-boxed,
  audited exception* approved by someone outside the conflict pair.

### Phase 4 — Data Permission: Three-Layer Model

**The three layers compose on every request:**

| Layer | Question | Mechanism | Failure response |
|---|---|---|---|
| **L1 Function** | may this actor perform this action? | role → permission (RBAC) + state matrix | 403, no leak |
| **L2 Row** | which rows are visible/affected? | attribute predicate (ABAC/RLS) | 404 ("does not exist" — no existence leak) |
| **L3 Field** | which columns may be read/written? | column allow-list / view / serialization | field absent or masked |

**L1 → L2 → L3 ordering matters:** L1 fail = 403; L1 pass + L2 fail = 404;
L3 applies at serialization (object exists, field omitted/masked).

#### Step 4.1: Row visibility matrix (L2, purchase domain)

| Actor | PR rows visible | PO/GRN/Payment rows | Predicate |
|---|---|---|---|
| Applicant | own requests only | own requests' derived docs | `subject.id == resource.applicant_id` |
| Department manager | own department's PRs | own department's POs | `subject.department_id == resource.department_id` |
| Finance | all PRs, all financial fields | all; payments fully | `subject.role == 'finance'` |
| Approver (task assignee) | instances with pending task for actor | — | current task assignment |
| Admin | all | all | `subject.role == 'admin'` |
| Auditor | all, **read-only** | all, read-only | separate role; L3 masks per policy |
| Supplier (external) | — | own POs only | `subject.supplier_id == resource.supplier_id` |

These are **predicates, not role checks**: one `scope_for(actor, entity)`
function used by list, detail, export, and bulk — never a filter only in the
list query.

#### Step 4.2: Field visibility (L3, purchase domain)

| Field | Allowed for |
|---|---|
| unit_price / amount | finance, admin, auditor; masked for others |
| supplier bank account | finance, admin |
| applicant phone/email | applicant, admin, approvers of that instance |
| budget_amount | applicant, dept manager, finance |
| reason (free text) | instance roles only; not in bulk exports |

Implementation in order of preference: view-per-role (most static) →
serialization allow-list (common; UI is never the enforcement point) →
column-level grants (strongest at DB level).

#### Step 4.3: Row-level security as a predicate

The same predicates become RLS policies. Deny-by-default: RLS enabled, no
policy match = no rows (404 semantics at L2). Session context comes from
`current_setting('app.actor_id')` set by the app/pooler — never from request
parameters. Bulk and export queries run under the same RLS.

#### Step 4.4: Three gates on every write

```
write(actor, action, object):
  gate 1  permission: actor role has `action`              (L1, Phase 1)
  gate 2  state:       action legal in object.status       (workflow-modeling transition table)
  gate 3  scope:       actor owns / department-matches     (L2 predicate)
  → L3 field allow-list applied before persisting changed columns
```

### Phase 5 — Audit Policy

#### Step 5.1: Log taxonomy — one event, one home

| Log type | Answers | Owner | Mutation | Retention (typical) |
|---|---|---|---|---|
| **Audit log** | who did what to which object, before/after, result | security/compliance | append-only, unmodifiable | 3–7 years |
| **Business log** | what happened to this document's lifecycle (status_change_logs, approval_actions) | business | append-only, business-readable | life of document + archival |
| **Monitoring log** | is the system healthy and fast | ops | mutable, rotated | 7–30 days hot |

Decision rule: choose by the question the event must answer (lifecycle →
business log; compliance evidence → audit log; health → metrics). Never write
all three for one change.

#### Step 5.2: What MUST be audited

Audit any operation that changes **state, money, access, or helps reconstruct
who was responsible** — regardless of success:

- Authentication events (success + failure), password resets, session revocations
- Authorization changes: role assignment/revocation, permission grants, SoD exceptions
- **Every row of the transition table** (workflow-modeling) fires one audit row
- Money movements: payment create/approve/pay, amount edits, currency changes
- Master data changes: supplier, material, bank account, flow template publish
- Export/report generation of sensitive data (even reads here)
- Access to audit logs themselves
- System-triggered transitions: timeout, auto-cancel — actor = `system`, reason mandatory
- Failed attempts on sensitive operations (denied 403s, payment API failures)

#### Step 5.3: What must NOT be audited

Pure reads / GET by id (volume, no state change) → monitoring only; health
checks and cron ticks → ops logs; intermediate computation → implementation
noise; session heartbeats → monitoring; form keystrokes → nothing/anonymized
analytics; successful authz denials on low-sensitivity resources → sampled app
logs. Exception: sensitive exports ARE audited (§5.2).

#### Step 5.4: Tamper evidence and access separation

| Requirement | Implementation |
|---|---|
| Append-only at DB level | audit DB role has INSERT + SELECT only; no UPDATE/DELETE/TRUNCATE |
| No app-path updates | audit model exposes no update method; test asserts insert-only |
| Row chaining (optional, high-risk) | `prev_hash` column; checker job verifies the chain |
| WORM storage (very high-risk) | archive to append-only storage after N days |
| Access separation | audit readers are a separate role with their own audit trail |
| Time source | `created_at` set by DB default `now()`, never by the app |

Anti-patterns: same role writes business and audit rows; client-supplied
timestamps; `DELETE WHERE created_at < X` without archiving first; backup
restores that roll back audit rows.

#### Step 5.5: Retention and compliance

| Data type | Default period | Archival |
|---|---|---|
| Auth events | 3 years | cold storage |
| Document transitions | life of document, then 7 years | object store |
| Money movements | 10 years | WORM |
| Approval actions/decisions | 7 years | cold |
| Audit-access records | 3 years | — |
| System/auto events | 3 years | cold |

**Retention is a system attribute, not a manual chore**: each audit row carries
a `retention_class`; a scheduled (itself audited) job migrates expired rows.

Compliance mapping (illustrative; confirm with counsel): GDPR Art. 30/32
(actor/object/time; erasure handled by pseudonymizing actor refs, never
deleting evidence rows); SOX 404 (payment approval + amounts + SoD as audit
rows); ISO 27001 A.12.4 (log list + retention classes + access separation);
PIPL (minimization; mask free-text where possible); MLPS 2.0, China's
multi-level protection scheme for cybersecurity (6-month retention floor,
defaults exceed it).

#### Step 5.6: Audit field policy rules

| Field | Policy rule |
|---|---|
| actor_id | app user; NULL only for system jobs, and then action starts with `sys:` |
| action | white-listed vocabulary shared with approval_actions: create/update/submit/approve/reject/transfer/withdraw/timeout/resubmit/void/export/permission-grant |
| before/after_value | JSONB **diff** (changed keys only); NULL on create; never secrets; mask privacy-mapped fields |
| result | success/failure; failures carry `{"error_code": ...}` in after_value |
| created_at | DB default; immutable |
| retention_class | auth / document / money / decision / audit-access / system |

#### Step 5.7: Who calls the audit writer

1. **One writer** — a single `audit(action, object, before, after, result)`
   service; no ad-hoc audit rows in controllers.
2. **Audit on state change, not on request** — at transition commit (same tx or
   outbox); a failed commit must not leave an audit row claiming success.
3. **Failure events at the point of failure** — separate from transitions.
4. **Never from the frontend** — actor identity from the session only.

### Phase 6 — Privilege-Overreach Checklist

| Pattern | What it is | Guard |
|---|---|---|
| **Horizontal (IDOR/BOLA)** | accessing another user's object by ID | ownership predicate on every object access; automated test: foreign id → 403/404; non-sequential ids |
| **Vertical escalation** | lower role calls higher-privileged API | deny-by-default: every endpoint declares required permission; per-role tests |
| **Batch/bulk overreach** | bulk action with insufficient scoping | bulk ops share the same row filter (L2); sensitive export = §5.2 |
| **Cross-tenant/department** | client-supplied scope | RLS as last line; client scope = hint, validated against session |
| **Field-level overreach** | field visible in UI but leaking through API | L3 at serialization; response-shape tests per role |
| **State-level overreach** | action legal for role, illegal in current state | the single transition guard (workflow-modeling); stale UI is harmless |
| **ID enumeration/timing** | sequential ids leak volume; timing leaks existence | uuid keys; no "not found" vs "forbidden" distinction for checkers |

**Sensitive operations** (two of three: second confirmation, extra audit,
strict time/role limits) — each must appear in BOTH the permission matrix AND
the audit policy: void/cancel approved documents; amount edit after approval;
batch delete/bulk status change; export with personal/financial data; supplier
bank account change; flow template publish; role/permission assignments; SoD
exception grants; audit log read/export.

---

## Output Artifacts

### 1. `permission_matrix.md`

```
# <System> — Permission Matrix
## 1. Authorization Model        (RBAC level chosen + ABAC attribute predicates used)
## 2. Roles & Hierarchy          (base/functional/privileged, inheritance, JIT notes)
## 3. Role × Action Matrix (L1)  (per doc type; aligned with workflow-modeling matrix)
## 4. Row Visibility Matrix (L2) (per doc type: actor → predicate)
## 5. Field Visibility (L3)      (per entity: field → allowed roles/masking)
## 6. SoD Conflict Matrix        (pairs, risk, SSoD/DSoD, skip_if_applicant rules)
## 7. Three-Gate Notes           (write gates + shared scope_for function contract)
```

### 2. `audit_policy.md`

```
# <System> — Audit Policy
## 1. Log Taxonomy            (audit / business / monitoring — one event, one home)
## 2. Mandatory Audit List    (by category, incl. every transition-table row)
## 3. Excluded Events         (and why / where they belong)
## 4. Tamper Evidence         (append-only role, chaining, WORM, access separation)
## 5. Retention & Compliance  (per-class periods + compliance map)
## 6. Field Policy Rules      (actor/action vocabulary/diff/secrets/retention_class)
## 7. Writer Contract         (one writer, at commit, sys: convention, no frontend)
```

---

## Common Mistakes (check before finishing)

| Mistake | Fix |
|---|---|
| Role = data scope ("finance role sees all finances") | role for capability, attribute for scope |
| RBAC-only checks (approve a draft) | always compose: RBAC AND stateAllowed |
| State checks in UI only | single backend enforcement function (workflow-modeling) |
| SoD enforced at UI only | assignment-time + action-time server checks |
| One giant admin role | functional admins + JIT activation |
| SoD exceptions standing forever | time-boxed, dual approved, auto-expire |
| Row filter only in list query | one shared predicate for list/detail/export/bulk |
| Client-supplied department_id | derive scope from the session; treat client as hint |
| Field masking in the UI only | server-side allow-list at serialization |
| Audit = everything + nothing (both wrong) | taxonomy: one event, one home; facts not breadcrumbs |
| Audit table writable by app role | INSERT+SELECT only; separate reader role |
| Client timestamps / client actor | DB default now(); actor from session |
| Transition without audit row | every transition-table row fires exactly one audit row |

## Verification Checklist

1. Authorization model tier chosen (RBAC level + ABAC predicates) with rationale.
2. Roles with hierarchy ≤ 3 levels, function-based, base role present,
   privileged roles JIT.
3. SoD matrix complete with SSoD/DSoD types and owners; applicant-vs-approver
   resolved by explicit skip rule, not silent blocking.
4. L1/L2/L3 defined per entity; composition order 403 → 404 → mask.
5. Row predicates derived from session context and shared by all queries.
6. Field allow-list at serialization or views; UI-only masking absent.
7. Every write defined as three gates (permission, state, scope).
8. Audit taxonomy done: every event class has exactly one home; no triple-write.
9. Mandatory audit list includes every transition-table row and sensitive ops.
10. Append-only enforced (role privileges, no model update path); time from DB.
11. Retention classes + compliance map present; archive job is audited.
12. Privilege-overreach checklist applied with tests named per pattern.
13. Consistent with workflow-modeling matrix (isomorphic) and data-architecture
    schema (same entity names, same audit fields).
14. No code, middleware, or DDL produced — model only.

## References

Synthesized from the following source materials (in `references/skills_ref/`):

- `4/1/SKILL.md` — NIST RBAC/ABAC design: RBAC0–3 progressive models, role
  hierarchy principles, constraint types (SSoD/DSoD/cardinality/prerequisite/
  temporal), permission boundaries, ABAC policy structure, role mining,
  assessment indicators (explosion metrics)
- `4/2/audit-logging-policy.md` — audit strategy: log taxonomy, mandatory/
  excluded lists, tamper evidence, retention & compliance, field policy rules,
  writer contract
- `4/3/sod-overreach-checklist.md` — purchase domain SoD conflict matrix,
  conflict detection by layer, seven privilege-overreach patterns, sensitive
  operations list, anti-patterns
- `4/4/data-permission-layers.md` — three-layer model (L1 function / L2 row /
  L3 field), row visibility matrix, RLS-as-predicate implementation, three-gate
  write rules, testing per layer
- `3/11/state-role-action-matrix.md` — composition interface:
  `allowed = RBAC AND stateAllowed`; `state_action_roles` table; drift guard
- `3/7/SKILL.md` — permission matrix generation (role × resource dimension)
- `2/7/data-modeling-er-example.md` — `audit_logs` / `status_change_logs`
  schema, entity names, terminology
- `2/5/rules/versioning-changelog.md` — audit pattern decision matrix
  (row-version / temporal / CDC / immutable)

## Maintenance

- Living document (see Maintenance in data-architecture.md): minor edits → bump
  version; substantive changes → gold-standard workflow; new sources → append
  to References + SKILL_SOURCE_USAGE.md.
- If this model changes (permission matrix shape, audit vocabulary), update
  workflow-modeling (state matrix isomorphism), backend-implementation
  (enforcement), and security-testing (test matrix) in the same pass.
