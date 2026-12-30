---
name: frontend-implementation
version: 1.1.0
updated: 2026-10-14
title: "Frontend Implementation"
summary: >-
  Implement the system's frontend to consume the backend contract exactly:
  form component specifications (field types, states, validation display),
  list/approval-queue UI patterns with state×role-driven action visibility,
  the frontend/backend validation boundary, API integration conventions
  (loading/empty/error states, canonical error normalization to the backend
  error codes), and accessibility + responsive basics.
capabilities: [frontend, form_ui, data_table, approval_queue]
description: >-
  Use to implement frontend behavior for tasks derived from the design stage:
  TASK-DEV-004 (submission form UI), TASK-DEV-005 (approval queue and finance
  review UI), and the frontend half of TASK-DEV-006 (audit log UI). Requires
  the backend contract (endpoints, error envelope from backend-implementation),
  the permission matrix and allowed-actions endpoint, and the data schema.
  Do NOT use for backend behavior (backend-implementation owns that), and do
  NOT design navigation or visual identity — that is UI/UX design; this skill
  implements screens whose behavior is already specified. Since 2026-10-14:
  every UI deliverable must be a renderable surface (real HTML output + form
  contract) — view-model-only components do not satisfy the UI atoms — and
  the login surface belongs here when the identity atom exists.
---

# Frontend Implementation

Implement screens that consume the backend contract exactly. The design
decides what the user can do; the backend decides whether it is allowed; the
frontend decides how it is shown. A button rendered when the backend would
reject the action is a defect, not a UX improvement.

## Position in AISEP

- **Registry entry:** `frontend_implementation_skill`
- **Serviced tasks:** TASK-DEV-004 (data-entry form UI), TASK-DEV-005
  (review queue UI), frontend half of TASK-DEV-006 (audit log UI), frontend
  half of TASK-DEV-009 (login surface)
- **Required inputs:**
  - Backend contract — endpoints, request/response shapes, the error
    envelope and error codes from backend-implementation (Phase 6)
  - `data_schema.yaml` — field names, types, validation rules the forms
    mirror (client-side hint only; server is authoritative)
  - `permission_matrix.md` + the `allowed-actions` endpoint — what a role may
    do in what state; drives every button, link, and tab
  - `functional_requirements.md` — requirement IDs each screen traces to
  - `workflow_state_model.md` — state names for badges/status display
- **Output artifacts:** implemented screens (HTML/component files), the
  form/queue business components, a component test suite (Phase 6)
- **Downstream:** `qa_skill` verifies the behavior end-to-end and against the
  permission matrix; defects flow back here.

## Agent Behavior Contract

For visual design, read the AISEP references at `code/docs/ui/DESIGN.md` and `code/docs/ui/generated-app.md` when working from the repository. Apply their page hierarchy, component, responsive layout and interaction patterns to new screens. Use the approved design, data fields, actions and states as the implementation contract.

1. **The backend contract is the source of truth.** No endpoint shape, field
   name, or error code invented on the frontend; no response parsed
   differently from the documented envelope.
2. **Validation exists twice, and only twice.** Client-side validation is a
   UX hint: immediate feedback, same rule text as the data dictionary, no new
   business logic. The server is always authoritative — a client-side rule is
   never the enforcement.
3. **Action visibility mirrors the allowed-actions endpoint.** Never a second
   copy of the matrix (role × state × action) in components. Fetch the
   endpoint; if it fails, hide actions by default (fail-safe).
4. **Every asynchronous view has loading, empty, and error states.** A screen
   that assumes success is a defect.
5. **Errors are normalized, not invented.** Map server errors to the backend
   error codes; unknown errors fall back to a generic message with the
   `trace_id` visible. Never leak internal detail, never show raw stack text.
6. **No state logic in components.** Status is displayed (badge, step), not
   interpreted: an action button's legality comes from allowed-actions, never
   from `status === "approved"` checks in JSX.
7. **Accessible by default.** Native HTML first; keyboard reachability and
   focus management are not optional. Each screen is operable without a mouse.
8. **Framework-neutral implementation.** Patterns below are stack-agnostic;
   the stack's specific idioms (component library, forms library, state
   layer) come from the project's framework notes — see References.
9. Terminology matches backend-implementation and the design skills (states,
   actions, error codes, layers).
10. Do NOT implement backend behavior, business rules, or anything that could
    execute without the server. The frontend is a client, not a second copy
    of the system.
11. **Every UI deliverable is a renderable surface.** Components ship real
    rendering (HTML output / server-rendered pages or the stack's equivalent)
    plus a form contract (stable action URL + hidden fields such as ids and
    versions). A view-model-only module that never renders is not a UI
    deliverable — the assembly's `web` shape requires renderable surfaces
    (2026-10-13 lesson: `*_ui` view models forced a run back to CLI + static
    pages).
12. **The login surface is a UI deliverable when the identity atom exists**
    (frontend half of TASK-DEV-009): a login form calling the identity
    module's API, with error display — no client-side shortcut.

---

## Workflow

### Phase 0 — Input Check

| Task | Required | Question |
|---|---|---|
| TASK-DEV-004 | functional_requirements.md, data_schema.yaml, backend endpoints | Are fields, types, and validation texts (client hints) specified? Does the create endpoint + error envelope exist? |
| TASK-DEV-005 | workflow_state_model.md, permission_matrix.md, allowed-actions endpoint | Are states and state×role action sets defined per queue view? |
| TASK-DEV-006 | audit endpoints + field policy per role | Which fields are visible to the audit-log reader role (L3)? |

If the backend contract is missing, stop for that task — do not infer an
endpoint shape.

### Phase 1 — Form Component Specs

Every form is built from the same component vocabulary. Framework notes may
map these to a library (e.g., a forms library with schema validation); the
spec is the contract.

#### 1.1 Field types and their rendering

| Field type | Element | Notes |
|---|---|---|
| Text | single input | max length from schema; counter only if user-facing |
| Number / money | numeric input | no float stepping surprises; explicit unit label |
| Date | date picker | timezone marked for deadlines; fixed clock for tests |
| Enum (single) | select | options from the data dictionary, not hardcoded twice |
| Enum (multi) | multi-select | tag display; search for long lists |
| Entity reference | fetch + search select | searches the list endpoint (L2-scoped, same predicate) |
| Money + currency | paired inputs | currency code list from schema |
| Boolean / flag | checkbox or switch | labels are full sentences, never "Yes/No" |
| File | upload | progress bar per interaction-patterns loading table; size/type limits from schema |
| Readonly display | plain text / mask | from server data, never re-computed client-side |

#### 1.2 Field states

| State | Behavior |
|---|---|
| Default | label above, top-aligned; Fitts's Law touch target ≥44px on mobile |
| Focus | visible focus ring; keyboard reachable (tab order = visual order) |
| Disabled | server-driven (permission/state), not client-computed; `aria-disabled` + reason tooltip |
| Readonly | value shown, not editable; same visual treatment each place |
| Loading | field-level busy indicator if the field fetches (entity search) |
| Error | message below the field, linked via `aria-describedby`; field marked `aria-invalid`; focus first error on submit |
| Async validating | blur/change validation shows a subtle indicator; avoid double validation conflicts |

#### 1.3 Submit states

| State | Behavior |
|---|---|
| Idle | primary action enabled only when required fields present? **No** — validate on submit; an initially-disabled submit hides validation errors (Poka-Yoke: blur validation + submit-time final check) |
| Submitting | spinner on the button (indeterminate, short-lived); form controls disabled; no double submit (idempotency + disabled) |
| Server error | button re-enabled; error summary at top + field-level mapping via error `field`; scroll to first error |
| Success | navigate or stay with confirmation; no stale state left behind (reset or refetch) |

#### 1.4 Form structure rules

- One field per line on mobile; two columns only where field pairs belong
  together (amount + currency).
- Group fields by the requirement/use case they serve; each group maps to a
  data dictionary section.
- Dynamic rows (line items): the "add row" button is always visible; rows are
  removable while the row is untouched-by-server; totals shown after each
  change.
- Unsaved-changes guard on navigation; the draft/autosave path follows the
  workflow model (draft state), never a client-only copy.

### Phase 2 — List & Approval-Queue UI

#### 2.1 List pattern (search & browse)

- Filters: server-side, whitelisted fields (same list as backend Phase 2);
  filter + sort + page state lives in the URL (shareable, back-button safe).
- Table: sort headers (server-side), column count ≤7 on mobile (collapse to
  card); sticky header with horizontal scroll; row selection only where a
  bulk action exists.
- Pagination: page/size from the response envelope (`items, total, page,
  size`); results count shown; empty state has a "clear filters" action.
- Status display: badge/step from the state names (workflow modeling) —
  display-only, no branching logic.
- Loading: skeleton matching content shape (per interaction-patterns:
  list → skeleton; background sync → subtle indicator).

#### 2.2 Approval queue views (TASK-DEV-005)

Three views, one list component, three filter sets (all against the same
endpoint + L2 scope):

| View | Filter | Primary action |
|---|---|---|
| My Todo | tasks where current step assignee = me | approve / reject / (transfer) |
| My Done | tasks I completed | view (readonly) |
| In Progress (all) | instances in my scope, active steps | view / take over if allowed |

Rules:

- **Every action button comes from the allowed-actions endpoint** for the
  row's instance. Rendering a button the endpoint does not return is the #1
  frontend defect in this system (fail-safe: hide on fetch error).
- Row-level actions (approve/reject/transfer) open a confirmation or a
  small form — never execute on click without a guard (a reject without a
  comment is illegal per the workflow model; the form makes the requirement
  visible, the server enforces it).
- Bulk actions: only on rows where the action is allowed (checked per row via
  allowed-actions, not a bulk assumption); confirmation with count preview.
- Unauthorized users see no restricted actions — not a disabled button with
  an error on click (that is UI leakage of the matrix).
- Finance review view: budget information visible per the L3 field allow-list
  (finance role sees what the backend returns; masking is server-side).

#### 2.3 Detail / instance view

- Header: business number, state badge, timeline/step indicator.
- Tabs or sections: content (readonly + masks by role), approval history
  (from audit/step data), actions (from allowed-actions).
- Exceptions (reject/withdraw/timeout/resubmit/delegate) render as explicit
  UI affordances only when the endpoint allows them in the current state.

### Phase 3 — Frontend/Backend Validation Boundary

The division of validation labor is a decision table, not an accident:

| Rule kind | Frontend | Server | Why |
|---|---|---|---|
| Required / empty | yes, immediate | yes, authoritative | hint; server is the rule |
| Type / format (email, number) | yes | yes | hint; server re-checks |
| Cross-field business rules (budget > 0, balance) | **no** | yes | business logic belongs server-side; client copy is drift |
| State legality (approve in draft) | **no** (display only via allowed-actions) | yes (engine) | visibility comes from allowed-actions, legality from the engine |
| SoD / permission | **no** | yes (middleware) | a client check is a leak, not a control |
| Length / max | yes (mirror schema) | yes | cosmetic mirror: same limit text as data dictionary |

Rules:

- Every client-side rule is a **mirror of the data dictionary validation
  column** — same constraint, same message text; if they diverge, the server
  wins and the mirror is fixed.
- Client validation runs on blur (and on submit) — not on every keystroke
  (Poka-Yoke: blur-only validation avoids premature errors).
- Server 422 (field list) maps to field-level messages: read `details` /
  `field` from the error envelope; unknown fields → top-level error summary.
- Never pre-validate a rule the server owns just to "help" — a client
  rejection with a different message than the server is worse than waiting.

### Phase 4 — API Integration Conventions

#### 4.1 Client layer

- One API client wrapper: base URL, auth header, timeout, response parsing,
  error normalization to the backend envelope (single place, not per call).
- Requests carry the request id / trace id header (server links logs);
  responses pass `trace_id` through to errors.
- Types/contracts generated or copied from the backend contract — never
  retyped by hand differently from the schema.

#### 4.2 View-state model (loading / empty / error / data)

Every data-backed view is a state machine:

```
loading -> data
        -> empty   (data with zero rows -> empty message + clear-filter action)
        -> error   (server error -> error panel with retry; NO partial data render)
```

| State | Pattern (per interaction-patterns decision table) |
|---|---|
| List/card content loading | skeleton matching shape |
| Form submission | spinner (indeterminate button) |
| File upload | progress bar |
| Route transition | skeleton preserving layout |
| Background sync | none / subtle indicator, non-blocking |

Error-state rules:

- Normalize every failure to the backend error code; unknown → `UNKNOWN` with
  generic message.
- Retry button on transient failures (network, 5xx, EXT-*); no automatic
  retry on 4xx (except auth → re-login flow).
- Never render stale data under an error banner as if it were current — the
  state machine has exactly one visible state.

#### 4.3 Data freshness & mutation

- After a successful mutation: refetch the affected list/detail (pessimistic)
  or apply the server response locally only when the endpoint returns the
  full updated object (optimistic only for non-authoritative fields like
  likes/typing state — never for status/approval mutations).
- Polling for long-running effects (timeout events, async background): poll
  the instance detail or a status endpoint; fixed interval from the backend
  contract, stops on terminal state; no polling for sync endpoints.
- Pending mutations: keep a visible indicator; block the same-action button
  (idempotency key from backend contract + disabled button) so a double click
  cannot double-submit.

### Phase 5 — Accessibility & Responsive Basics

#### 5.1 Accessibility (WCAG 2.2 AA, native HTML first)

| Area | Minimum |
|---|---|
| Semantic HTML | real `button`/`label`/`table`/`input`; no div-only interactive elements; label tied via `for`/`id` |
| Forms | error messages linked (`aria-describedby`), `aria-invalid`, focus to first error |
| Focus | every focusable element keyboard-visible; focus trap in modals; focus returns to the trigger on close; skip-link on dense pages |
| Contrast | text ≥4.5:1 (3:1 large); interactive elements distinguishable not by color alone |
| Motion | `prefers-reduced-motion` honored; no autoplay unattended |
| Keyboard | full task (create → submit → approve) completable without a mouse |
| Testing | automated checks in CI (axe or equivalent) for static rules + manual keyboard pass on the 3 critical screens |

Static anti-patterns to grep: div with click handler only, `<img>` without
alt, `onclick` on non-interactive elements, hardcoded color hexes below
contrast, missing labels.

#### 5.2 Responsive basics

- Mobile-first; container queries over media queries where the layout
  depends on the panel width, not the viewport.
- Tables → cards on narrow container widths (the business list is the target:
  ≤7 columns → card; >7 → horizontal scroll within the container).
- Touch targets ≥44px (Fitts's Law); forms single-column on mobile.
- Fluids: fluid type via clamp; images/cards shrink without layout shift
  (`aspect-ratio` or blur placeholder).
- The 3 critical screens (form, queue, detail) are verified at 375px / 768px /
  1280px before handoff.

### Phase 6 — Component Tests (self-check layer)

*What* must behave is defined by qa-verification (acceptance criteria, matrix
cells); *this* phase is the developer self-check that the component behaves as
specified. Test each business component:

| Component | Tests |
|---|---|
| Form | renders required fields; submit disabled during request; server 422 maps to field + summary; no double submit |
| Submit button wiring | allowed-actions drives visibility; fail-safe hides on endpoint error |
| Queue list | loading/empty/error rendering; filters update URL; row actions match allowed-actions |
| Status badge | renders state names; never branches |
| Error panel | normalizes known codes; unknown → generic; retry on 5xx only |
| Audit log view | masks per role (L3): field absent/masked exactly as the server sends |

Rules (same honesty standard as backend Phase 7): every new test proven able
to fail; no false green (a passing test with the component unrendered is not a
test); tests name the spec cell/acceptance criterion they cover.

### Phase 7 — Pre-Submit Self-Check (frontend)

**Machine gate:** lint/format/type check; the component test suite green;
a11y automated checks pass; no new console errors; bundle/diff size change
noted.

**Self-review:**

- [ ] No state logic in components (no `status ===` in JSX); visibility from
      allowed-actions only
- [ ] No field invented: every field consumed exists in `data_schema.yaml`;
      masks are server-provided
- [ ] Error handling: every fetch has loading/empty/error; errors normalized;
      no raw stack/API text shown
- [ ] No client-only business rule (Phase 3 table: cross-field/state/SoD are
      server-owned)
- [ ] No double-submit path; idempotency respected; buttons disabled while
      pending
- [ ] Keyboard pass on 3 critical screens; focus management tested
- [ ] Responsive pass at 375/768/1280
- [ ] Trace comment (same convention as backend Phase 8): task / why / refs /
      checks
- [ ] No Chinese characters in user-facing text, comments, or docs

---

## Output Artifacts

- **Implemented screens** — form, list, detail, queue views; each traces to a
  requirement ID.
- **Business components** — form field set, action button (allowed-actions
  driven), queue list, status badge, error panel.
- **Component test suite** — per Phase 6, spec-cell named.
- **Renderable surfaces** — every UI component delivers its rendering and
  form contract; the login surface when the identity atom exists
  (2026-10-14).

## Common Mistakes

| Mistake | Fix |
|---|---|
| Button rendered when the backend would reject | visibility from allowed-actions; fail-safe hide |
| `status === "x"` branches in components | status is display; legality comes from the endpoint |
| Client-side copy of a business rule | Phase 3 table: cross-field/state/SoD stay server-side |
| No empty/error state | the view state machine (loading/empty/error/data) is mandatory |
| Error handling swallowed | normalize to the backend envelope; unknown → generic + trace_id |
| Blur-less validation spamming errors | blur + submit validation (Poka-Yoke) |
| Submit disabled until "valid" | keep the submit enabled; validate on submit so errors surface |
| Optimistic status updates | status/approval mutations are pessimistic; refetch after success |
| Second copy of the permission matrix in JS | matrix data comes from the allowed-actions endpoint only |
| Inaccessible keyboard path | native HTML + focus management; keyboard pass per screen |
| Auto-retrying 4xx | retry only transient (network/5xx); 4xx shows the error |
| Comments/docs in Chinese | all user-facing text, comments, and docs in English |
| View-model-only components with no rendering | deliver HTML renderers + form contracts; the web shape needs renderable surfaces (2026-10-14) |

## Verification Checklist

1. Every form field mirrors `data_schema.yaml` (name/type/limit/validation text).
2. Field states (default/disabled/readonly/loading/error/async) behave as
   Phase 1.2; submit states per Phase 1.3.
3. Queue views: 3 views, correct filters; action buttons exactly equal to
   allowed-actions output per row; unauthorized sees no restricted action.
4. Validation boundary respected: client rules are mirrors only; no business
   rule implemented client-side (Phase 3 table checked one by one).
5. API layer: one wrapper; error normalization; loading/empty/error per view;
   no partial data under error.
6. Mutations: no double submit; pessimistic status updates; polling only for
   the declared async cases.
7. Accessibility: WCAG 2.2 AA checklist green; keyboard task pass; focus
   management; contrast; reduced motion.
8. Responsive: 375/768/1280 pass; tables→cards; touch targets ≥44px.
9. Component tests exist per business component, proven able to fail, and
   named with the spec cell.
10. Pre-submit: machine gate + self-review answered; trace block present;
    requirement/artifact references in the change description.
11. No Chinese characters anywhere.
12. Terminology consistent with backend-implementation (error codes, states,
    actions) and qa-verification (coverage references).
13. Every UI component renders (real HTML output) and carries its form
    contract; forms post to their own action URLs (2026-10-14).

## References

Synthesized from the following source materials (in `references/skills_ref/6/`):

- `6/10/` (OrchestKit) — `ui-components` (form/component library patterns →
  Phase 1, shadcn/Radix idioms), `interaction-patterns` (loading-state
  decision table → Phase 4.2; skeleton/infinite scroll/progressive
  disclosure/modal-drawer-inline → Phase 2; Form UX: 44px touch targets,
  top-aligned labels, blur-only validation → Phase 1/3; toast, cognitive
  thresholds), `responsive-patterns` (container queries vs media queries,
  fluid typography, mobile-first → Phase 5.2), `accessibility` (WCAG 2.2
  POUR exit criteria, static anti-patterns, focus management, React Aria,
  native HTML first → Phase 5.1), `zustand-patterns` (state layer idioms →
  Phase 4 References), `storybook-testing` (component test idioms → Phase 6),
  `design-to-code` / `ai-ui-generation` (generation-flow review checklists →
  Phase 6/7 background), `api-design` (RFC 9457 shape alignment for Phase 4.2)
- Cross-references (design artifacts, `skills/`):
  - `backend-implementation.md` — error envelope + error codes (Phase 6),
    allowed-actions/L1-L3 contract (Phase 4), endpoint shapes (Phase 2)
  - `security-audit-modeling.md` — L3 field masking origin (server-side)
  - `workflow-modeling.md` — state names, exception patterns behind the UI
  - `data-architecture.md` — data dictionary validation column (mirror source)
  - `qa-verification.md` — what the tests must cover; the permission-matrix
    and acceptance-criteria oracles

## Maintenance

- Living document: minor edits bump the version; substantive changes follow
  the gold-standard workflow (discuss → confirm → update docs → implement).
- New sources: append to References + `docs/SKILL_SOURCE_USAGE.md`.
- If backend-implementation changes its error envelope or endpoint contract,
  the client layer sections (Phase 3/4) change in the same pass.
- Framework-specific idioms stay in References; this document never
  hard-codes a framework.
