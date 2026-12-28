---
name: integration-boundary
version: 1.0.0
updated: 2026-09-08
title: "Integration Boundary"
summary: >-
  Define the boundary between the system and everything outside it: external
  system inventory with sync/async and mock decisions, interface contracts
  (OpenAPI / field mapping / error codes), notification rules (channel,
  recipient, trigger, template, quiet hours, batching), and mock-adapter
  design so the prototype runs without real external systems. Separates
  first-version implementation from future integration assumptions.
capabilities: [integration_model, api_contract, notification_policy, mock_adapter]
description: >-
  Use to define the integration and notification boundary for TASK-ARCH-004:
  inventory external systems, decide sync vs async and polling vs webhook
  per integration, write the interface contract, design the notification
  policy, and define mock adapters for prototype phases. Requires
  functional_requirements.md and the constraint list (integration, missing
  scope). Do NOT use for implementing adapters (backend-implementation owns
  the adapter code) or for API security design beyond what the contract
  needs.
---

# Integration Boundary

The integration boundary is the answer to two questions: what is outside the
system, and how does the system talk to it. The design here decides what the
first version really connects to, what it simulates, and what it explicitly
does not do yet — so the prototype is honest about its limits and the future
is a documented assumption, not a surprise.

## Position in AISEP

- **Registry entry:** `integration_modeling_skill`
  (split from `architecture_skill` on 2026-09-08; `architecture_skill` keeps
  architecture_design / component_modeling / api_boundary_design as its
  fallback classes)
- **Serviced task:** TASK-ARCH-004 (Define integration and notification
  boundary)
- **Required inputs:**
  - `functional_requirements.md` — which requirements involve external
    systems or notifications
  - Constraint list — integration constraints, missing-scope feedback
  - `entities` from the requirement model — external_systems entities
  - `scope_decision.md` — what is in/out of scope for the first version
- **Output artifacts:**
  - `integration_boundary.md` — external system inventory, per-integration
    mode (real / mock / none), contracts, the separation of future
    assumptions from first-version implementation
  - `notification_policy.md` — notification rules: trigger × channel ×
    recipient × template × frequency, quiet hours, batching
- **Downstream:** TASK-DEV-006 (audit log + notification behavior),
  TASK-DEV-007 (simulated budget validation adapter),
  backend-implementation (adapter code, port seam, mock implementations),
  qa-verification (contract tests, notification assertions).

## Agent Behavior Contract

1. **The boundary is a decision, not a description.** Every external system
   gets an explicit mode: connect-for-real (v1), connect-mock (v1), or
   deferred (not v1). "We'll figure it out later" is not a decision.
2. **First version connects to the minimum set of real systems.** Anything
   optional runs against a mock with the same contract; a real integration
   that is not confirmed is a mock, never a half-connection.
3. **Every integration is contract-first.** No integration without a written
   contract (shape, error codes, retry/idempotency rules). The contract is
   the interface; implementation follows it.
4. **Sync vs async is chosen per integration by the decision table**, not by
   habit (the default "just call the API" is an anti-pattern for slow or
   unreliable providers).
5. **Notifications are rules, not ad-hoc sends.** Every notification is a
   row in the policy: trigger, channel, recipient, template, frequency
   guard. No notification written without its trigger being traced to a
   requirement or model event.
6. **The prototype must run with mocks.** Every external port has a mock
   adapter with the same contract; the boundary doc states which mode each
   environment uses (dev / test / demo / prod).
7. **Future assumptions are listed separately, not mixed into the design.**
   A separate section states what the future integration will be and what
   would change — the v1 design must not presuppose it.
8. **PII and data residency are part of the boundary.** What data leaves the
   system (recipient data, budget data) is declared per integration,
   consistent with the audit/security policy.
9. Terminology consistent with backend-implementation (ports, adapters,
   error codes) and qa-verification (contract tests, notification
   assertions).
10. No Chinese characters in any artifact.

---

## Workflow

### Phase 0 — Boundary Input Check

| Input | Required | Check |
|---|---|---|
| functional_requirements.md | yes | external-system and notification requirements are identifiable (REQ-IDs) |
| Constraint list | as available | integration constraints (real ERP confirmed? which APIs exist?) |
| scope_decision.md | yes | v1 in/out of scope is explicit |
| Requirement model external entities | as available | external_systems entities the model already declares |

Missing constraint info does not block the boundary design — it triggers the
**assumption register** (Phase 2.4): what is assumed, what would change the
answer, and who confirms it. A constraint marked "not confirmed" always
resolves to mock for v1.

### Phase 1 — External System Inventory

List every system or service that touches the system boundary. For each:

| Field | Content |
|---|---|
| System | name, purpose, owner (if known) |
| Direction | inbound (they call us) / outbound (we call them) / both |
| Data involved | which fields/entities cross; PII or financial flag |
| Mode (v1) | real / mock / deferred |
| Sync style | sync request-response, async job, event push (see Phase 3) |
| Failure profile | availability, latency, rate limits; what the system does when it is down |
| Contract | reference to Phase 2 (or "none — deferred") |
| Confirmation | who confirmed this exists/works; date |

Inventory rules:

- Include every external dependency found in requirements AND in the design
  of other steps (notifications, document numbering, payment, supplier data).
- **External = anything not owned by this system's data model.** An
  organization internal service is still external if it is a separate
  deployment/owner.
- The prototype's own components (state engine, permission middleware) do
  NOT appear here — they are internal.
- For the procurement example: ERP (budget validation), email/IM gateway
  (notifications), payment provider (if in scope), document numbering (if
  not internal), supplier master data (if external).

### Phase 2 — Interface Contract (per integration)

#### 2.1 Contract content

Every contract (real or mock — both must implement it) states:

- **Shape:** request/response fields, types, optionality (per the payload
  contract conventions in model-specs-and-contracts: Type/Property tables,
  markers for optional, nested-object tables).
- **Endpoint / channel:** HTTP resource + method, or queue/topic/event name,
  or webhook endpoint.
- **Error contract:** which error codes map to which failure (boundary-level
  codes join the backend error envelope: EXT-xxx per port, with retry policy
  per error kind).
- **Idempotency:** what makes a call replay-safe (key source, dedup rule).
- **Versioning:** contract version, deprecation window (API design rules:
  version in URL or header, never silent breaking changes).
- **Auth:** scheme (API key / OAuth / mTLS), who holds credentials, where
  (never in code; env/secret store).
- **Data leaving the system:** list of fields that cross the boundary; PII
  declaration; masking rules per the L3 policy.

Formats: OpenAPI 3.1 for sync HTTP; AsyncAPI (or equivalent) for
event/stream contracts; a field-mapping table when translating between
systems (source field → target field → transformation, with conflict rules
for required-only-on-one-side).

#### 2.2 Mock contract parity

The mock implements the SAME contract, plus three test-facing extensions:

- Scenario selectors (happy / empty / slow / error) driven by fixture name.
- Failure injection knobs (latency_ms, error_rate, error_kind).
- Observable call log (for test assertions and demo evidence).

No mock-only fields in the wire shape — the contract is identical; the mock
adds behavior knobs, not fields.

#### 2.3 Contract-first workflow

```
requirement → inventory row → draft contract → mock + tests against the
contract → review with the counterparty (or its documentation) → freeze
```

A contract is frozen only after the mock exists and its contract tests pass
(mock tests outlive the mock: they re-run against the real provider via a
stub server, see qa-verification contract tests).

#### 2.4 Assumption register

| Assumption | On what | If wrong, what changes | Confirmed by / date |
|---|---|---|---|
| ERP exposes budget balance API | budget validation | v2 mock stays, v1 ships with simulated only | not yet confirmed |

Rules: every "not confirmed" constraint yields an assumption row; every
assumption names the trigger that invalidates it. The register is a
first-class section of `integration_boundary.md`, not a footnote.

### Phase 3 — Sync vs Async, Polling vs Callback

Choose per integration with the comparison table (from event-driven API
design, polling/websocket notes, async-job source):

| Mechanism | Latency | Direction | Delivery guarantee | Complexity | Best for |
|---|---|---|---|---|---|
| Polling | high (interval-bound) | pull | at-least-once (client-driven) | low | simple; client-controlled; rarely-changing data |
| Webhooks | medium (seconds) | server → client | at-least-once (with retry) | medium | server-to-server; async workflows; third-party integrations |
| SSE | low (<1s) | server → browser | best-effort | low | browser clients; real-time dashboards |
| WebSockets | very low (<100ms) | bidirectional | best-effort | high | chat; collaborative editing; bidirectional |
| Message queue | low-medium | any | at-least-once / exactly-once | high | high-volume; fan-out; durable; replay |

Decision rules (each integration picks one, with one-line justification):

1. **Do not poll unless the data is client-triggered and cheap to fetch.**
   Polling is acceptable when: the client controls the cadence, freshness
   tolerance ≥ interval, and throughput is low. Otherwise use a push.
2. **Webhook for server-to-server async events** — third-party systems,
   payment status, ERP result callbacks. Webhooks need: verification
   (signature/secret), idempotent handling (event ID dedup), retry backoff,
   and a management API for dynamic subscribers when fan-out is needed.
3. **SSE for server → browser one-way streams** (progress, status feeds).
4. **WebSockets only for true bidirectional real-time** (collab editing);
   anything else is overkill in a business system.
5. **Message queue when volume is high, fan-out is needed, or events must be
   replayable** — notification publisher, outbox dispatcher, batch
   processing. In a small system, the outbox + worker is the queue; do not
   add Kafka to satisfy a pattern.
6. **Long-running operation pattern (job-based polling) is the reliable
   default for external batch APIs:** submit → get job ID → poll status →
   callback when done. Prefer this to synchronous calls for anything not
   sub-second.
7. **Sync request-response only when the provider answers within the
   timeout budget; otherwise async with the job pattern.**

Anti-patterns: polling a queue instead of consuming it; webhooks without
verification or dedup; SSE for request-response; a message queue just to
decouple two calls that could be sync; inconsistent timeout/retry per
integration (one policy, overridden per port).

### Phase 4 — Notification Rules (notification_policy.md)

Every notification is a row in the policy table:

| Trigger | Channel | Recipient | Template | Frequency guard |
|---|---|---|---|---|
| approve → approved | in-app + email | requester (applicant) | approval_notification | per-event |
| status timeout | email + IM | current assignee(s) | timeout_alert | once per instance |
| budget result failed (mock) | in-app | finance reviewer | budget_failure | once per instance |
| resubmit | in-app | new assignee(s) | task_assignment | per-instance |
| delegate | in-app | new approver | task_assignment | per-instance |
| audit anomaly | email | auditor role (per policy) | audit_anomaly | batched daily |

#### 4.1 Decision framework (per trigger)

| Question | Answer choices |
|---|---|
| When? | event-fired, digest, or threshold (e.g., N failures in an hour) |
| Who? | role-based recipients resolved at send time (assignee, requester, watchers), never a hardcoded person |
| Which channel? | in-app (default), email (non-interactive but durable), IM (high urgency), SMS (only time-critical, e.g., external service) |
| Content? | template + placeholders from the event context; no freeform admin text |
| How often? | once per event, cooldown period, or digest (batching: group same-template/recipient events into one delivery) |

#### 4.2 Channel & recipient rules

- In-app notifications are the baseline channel — email/IM/SMS are
  escalations or supplements, not replacements. Every trigger has an in-app
  row.
- Recipients are roles/relations resolved at dispatch time from the
  workflow/state model (current assignee, requester, per role), so
  reassignments and delegation do not stale the recipient list.
- **User preferences**: opt-in/opt-out per channel per category;
  **quiet hours** per channel (no delivery inside the window; defer, never
  drop unless the category is marked overridable).
- **Never send on behalf of a user without the system's own event** — a
  notification is the model event's projection, not an initiative of the
  channel layer.

#### 4.3 Reliability & uniqueness

- **Dedup**: one notification per (trigger-instance, recipient, template);
  a retried event or a repeated state change does not double-send. Message
  hash (event id + recipient + template + content snapshot) stored with a
  unique constraint as the final guard.
- **Idempotent delivery**: at-least-once to the channel provider, dedup at
  our side; the provider's 429/5xx is retried with backoff, never dropped.
- **Provider rate limiting**: size the rate at ~90% of provider quota so
  retries and clock skew do not push into 429s; on quota-full, sleep and
  retry (queue, not drop).
- **Delivery tracking**: per notification row — status (queued/sent/
  failed/delivered), attempt count, error code. The audit policy decides
  which notification rows are audit facts.
- **Batching**: digest for low-urgency categories (e.g., audit anomalies,
  weekly summaries); immediate for operational ones (approval assigned,
  timeout).

#### 4.4 Template management

- Templates are versioned, typed YAML/markdown per category; placeholders
  bind from the event payload only (no server-rendered free text).
- Placeholder names match the event context fields (same naming as the data
  model); a missing placeholder fails the render (surfaces drift), never
  renders an empty string silently.
- Content rules apply equally to all channels: no secrets, no internal
  error text, masked values per L3.

#### 4.5 Prototype scope

For the prototype: in-app + email via mock gateway; IM/SMS deferred (rows in
the policy marked deferred with the re-entry condition). The mock gateway
records messages; qa-verification asserts against the records.

### Phase 5 — Mock Adapter Design

Per integration with mode = mock (and for mode = real, the test/stub path):

| Component | Design |
|---|---|
| Port (interface) | in `application/ports` — the contract as an interface; the rest of the system depends on the port, never the adapter |
| Mock adapter | `infrastructure/externals/<name>_mock.py` — implements the port; fixtures per scenario; failure-injection knobs; call log |
| Real adapter | same interface; selected by config (env: dev/test/demo/prod) |
| Fixtures | versioned, scenario-labeled (happy / empty / slow / error), with what-it-covers header |
| Contract tests | one suite against the mock; the same assertions run against the real adapter in CI via a stub server |

Rules (consistent with backend-implementation Phase 5):

- Mock at the port boundary, never at the HTTP/DB level.
- Same contract for mock and real; mock adds knobs, not fields.
- Fake clock for time-dependent behavior; idempotency tested via retry
  simulation.
- Scenario names are stable and documented — QA and demo select fixtures by
  name ("budget over limit", "payment declined", "ERP timeout").

For the procurement example: `BudgetApi` (ERP) is mock in v1 (assumption
register: real budget API not confirmed); `Notifier` mock records messages;
`Payment` mock has a configurable result queue; `Clock` is fake in tests.

### Phase 6 — Boundary Verification (self-check)

- Inventory complete: every external touchpoint in requirements has a row.
- Every row has mode, sync style, contract, or explicit "deferred".
- Contract parity: mock and contract agree; contract tests pass against the
  mock.
- Notification policy complete: every notification trigger in the model
  (workflow events, exception patterns, timeout, audit anomaly, budget
  failure) has a row.
- Notification dedup/digest/quiet-hours rules stated; no notification
  without a traced trigger.
- Assumption register current: every "not confirmed" constraint has a row.
- Prototype runs fully with mocks: no integration requires a live external
  system to demo (except those explicitly marked real v1).

---

## Output Artifacts

### `integration_boundary.md`
Sections: External system inventory · Per-integration contracts (shape,
errors, idempotency, versioning, auth, data-leaving list) · Sync/async
decisions with justification · Integration style table · Mock adapter design
per port · Assumption register · Future assumptions separated from v1.

### `notification_policy.md`
Sections: Notification rules table (trigger × channel × recipient × template
× frequency) · Channel & recipient rules · Reliability (dedup, idempotent
delivery, rate limiting, delivery tracking) · Templates · Prototype scope and
deferred rows.

## Common Mistakes

| Mistake | Fix |
|---|---|
| Real integration attempted without confirmation | not confirmed → mock + assumption register row |
| Contract written after the adapter | contract first; mock + tests validate before freeze |
| Mock-only fields in the wire shape | mock adds knobs, never fields |
| "We'll call the API" as a sync/async decision | decision table per integration with justification |
| Polling a queue | consume it via worker/event loop |
| Webhook without verification/dedup | signature check + event-id dedup + retry policy |
| Queue added just to decouple | small systems: outbox + worker is the queue |
| Notification sent ad-hoc | policy row per notification; trigger traced |
| Recipients hardcoded | role/relation resolved at send time |
| User preferences ignored | opt-in/opt-out + quiet hours per channel |
| Batching missing for high-volume categories | digest rule per low-urgency category |
| Future ERP assumptions mixed into v1 | separate section; v1 design presupposes nothing |
| Mock that differs from contract | contract parity test; same suite against stub server |
| PII crossing without declaration | per-integration data-leaving list + masking |

## Verification Checklist

1. Inventory: every external touchpoint in requirements has a row with mode,
   sync style, contract or explicit deferred.
2. Contracts: shape/errors/idempotency/versioning/auth per integration;
   OpenAPI or AsyncAPI or field-mapping table as appropriate.
3. Sync/async: decision table applied per integration with a one-line
   justification; no habit-defaults.
4. Mock parity: same contract; knobs only; contract tests pass; fixtures
   scenario-labeled; fake clock.
5. Notification policy: every model event and exception pattern has a row
   (trigger/channel/recipient/template/frequency); user preferences and
   quiet hours stated; dedup + rate limiting + delivery tracking defined;
   templates versioned with placeholder rules.
6. Prototype runs fully on mocks; only confirmed-real integrations are real.
7. Assumption register lists all unconfirmed constraints with invalidation
   triggers and confirmation owners.
8. Future assumptions separate from v1; v1 presupposes nothing.
9. Data-leaving list per integration; PII and masking declared per L3 policy.
10. Terminology consistent with backend-implementation (ports/adapters/codes)
    and qa-verification (contract tests, notification assertions).
11. No Chinese characters.

## References

Synthesized from the following source materials (in `references/skills_ref/5/`):

- `5/10-polling-vs-websockets.md` — mechanism comparison (polling /
  long-polling / SSE / WebSockets / webhooks): core trade-off, when to pick
  each, hybrid path, decision checklist, common mistakes
- `5/kr-claudiator-skills-main/.../08-api-integration/event-driven-api` —
  mechanism comparison table (latency/direction/guarantee/complexity),
  webhook design + fan-out, webhook management API, anti-patterns, rules
- `5/kr-claudiator-skills-main/.../08-api-integration/async-api-design` —
  three async patterns (job-based polling most reliable / webhook delivery /
  SSE), client-side polling, anti-patterns, 10 rules
- `5/kr-claudiator-skills-main/.../08-api-integration/openapi-design` —
  OpenAPI 3.1 design: schemas, security definitions, response codes,
  examples, SDK generation (contract format reference)
- `5/kr-claudiator-skills-main/.../08-api-integration/third-party-integration` —
  third-party process: OAuth flows, webhook verification, idempotent event
  handling, graceful degradation, integration health monitoring
- `5/kr-claudiator-skills-main/.../08-api-integration/api-mocking-strategy` —
  mock server patterns, contract-based mocking, recording/playback,
  team workflow
- `5/kr-claudiator-skills-main/.../06-system-design/notification-system` —
  notification decision framework, data model, idempotency and dedup (two
  layers), quiet hours, provider rate limiting, template management, worked
  examples (Cartwheel marketplace, Gridwatch B2B alerting), anti-patterns,
  checklist, 10 rules
- `5/scalable-notification-system-main` (reference implementation) —
  multi-channel fan-out, priority-based queuing (transactional /
  informational / promotional), user preferences, quiet hours, duplicate
  prevention via message hash + unique constraint, templating with
  placeholders — implementation reference for the policy's reliability rules

Cross-references (existing `references/skills_ref/` and `skills/`):

- `6/5/mock-adapters.md` — port table shape, mock-at-port-boundary rules,
  contract tests, fake clock (consistent adapter design)
- `6/10/async-jobs` — worker/queue/retry patterns for the outbox dispatcher
- `6/10/api-design` — RFC 9457 error shape, REST conventions, versioning
  (contract layers)
- `1/17/skills/requirements-engineering/references/model-specs-and-contracts.md`
  — Type/Property table conventions, optional markers, payload contract
  template
- `4/2/audit-logging-policy.md` — audit rows for notification events,
  sensitive-operations list for boundary decisions
- `4/4/data-permission-layers.md` — L3 masking on data leaving the system
- `3/12/exception-path-patterns.md` — notification triggers for reject /
  withdraw / timeout / resubmit / delegate
- `backend-implementation.md` — EXT-xxx error codes per port, outbox +
  worker, port/adapters structure
- `qa-verification.md` — contract test expectations, notification assertions
  in the audit/notification verification section

## Maintenance

- Living document: minor edits bump the version; substantive changes follow
  the gold-standard workflow (discuss → confirm → update docs → implement).
- New sources: append to References + `docs/SKILL_SOURCE_USAGE.md`.
- If backend-implementation changes the port/error-code conventions, the
  contract sections (Phase 2) change in the same pass.
- If qa-verification changes its notification verification section, the
  policy's reliability rules (Phase 4.3) change in the same pass.
- When a deferred integration is confirmed, its mode flips from mock to
  real: update inventory, keep the mock (test/stub path), and record the
  change in the assumption register.
