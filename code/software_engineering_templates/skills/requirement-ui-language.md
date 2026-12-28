---
name: requirement-ui-language
version: 1.0.0
updated: 2026-10-17
title: "Requirement UI Language (RIL)"
summary: >-
  Turn a clarified requirement frame into two auditable views in one closed
  declarative language: a requirement-text view (req.*) and a clickable
  prototype view (ui.*), with per-node requirement refs, coverage and
  line-numbered diagnostics. Use when a reviewer needs to see the intended
  system and verify it against the requirement text at the same time.
capabilities: [requirement_visualization, prototype_generation, requirement_traceability, coverage_analysis, interface_contract, dual_pane_review]
description: >-
  Use to render an AISEP requirement frame as a reviewable interface: author or
  repair RIL specs, bind each page / table / form to requirement-item ids, run
  the RIL compiler, and report coverage plus diagnostics. The prototype is not
  free-form UI code — it is a controlled catalog (req.* and ui.*), so every
  visible node can be traced back to requirement text and every illegal
  component or broken reference is a compile diagnostic. Do NOT use this skill
  to design database schemas or production frontend code.
---

# Requirement UI Language (RIL)

RIL makes the requirement frame reviewable. One grammar produces two views:
`req.*` lays out the requirement text and open questions; `ui.*` lays out a
clickable prototype. Both are compiled from the same frame; every prototype
node carries `refs=[SR-…]`, so the right-hand ledger can show the exact
requirement original text behind the selected row, table, form or page.

## Position in AISEP

- **Layer:** P1.3 requirement confirmation, the primary review surface (v0.4).
- **Inputs:** the effective requirement frame (`02f_frozen_frame_r<N>.yaml`
  when frozen, else `01c_integrated_r<N>.yaml`), and the page set implied by
  the scenarios.
- **Outputs:** `spec_requirement_v<N>.ril`, `spec_prototype_v<N>.ril`, AST,
  diagnostics, coverage, review report, `payload.json` under
  `runs/<id>/ril/`; on acceptance, `02h_requirement_baseline.yaml`.
- **Upstream:** requirement items v2 (scored + status + flags), template match,
  clarification gate (hidden in v0.4).
- **Downstream:** human review of the prototype; on `这就是我要的需求` the
  server auto-freezes the baseline and later generation can reuse the page /
  field inventory as design evidence. RIL itself is not implementation code.

## Simplified P1.3 loop (v0.4)

1. Open P1.3: if no prototype exists, generate the deterministic prototype
   automatically (LLM is a deliberate regeneration option).
2. Reviewer clicks through the prototype; the right ledger shows the
   requirement text behind each node.
3. Reviewer drags a box, writes one sentence, regenerates; repeat.
4. Reviewer presses `这就是我要的需求`. The server calls
   `POST /api/runs/<id>/requirement/accept`, auto-closes the hidden gates with
   recommended options, refreshes the template match against the accepted frame
   (D2 auto-confirmed; it runs after clarification, not before), freezes the
   baseline and returns a read-only summary.
5. Do not show clarification / template / freeze / overview panels in P1.3;
   do not add a second confirmation dialog. The acceptance button is the one
   human decision.

## Procedure

1. **Read the frame, not the prose.** Work from the normalized frame
   (`frame.items`, `frame.groups`, `frame.questions`). Do not invent
   requirement ids, statuses or scores.
2. **Choose the smallest page set that covers the scenarios.** One page per
   business object or workflow step beats decorative dashboards. A home page
   with metrics + one alert is enough orientation.
3. **Author the requirement view first.** `req.summary`, `req.filters`,
   `req.board` with one `req.group where=group:<scenario>` per scenario,
   `req.coverage`, `req.questions`. This view is the reviewer's index.
4. **Author the prototype view.** Each page gets an appbar and, where relevant,
   a toolbar, table, detail, form or log. Bind datasets that exist in
   `data.json`; navigation targets must exist.
5. **Bind requirements at table level.** Every table / detail / form / log
   gets `refs=[…]` covering the items it implements. Rows inherit the table's
   refs. Do not attach refs to pure layout nodes (appbar, toolbar).
6. **Compile and fix diagnostics.** Treat RIL001–RIL010 as the contract. A
   broken ref is a review defect, not a warning to ignore.
7. **Check coverage before showing it.** Requirement view and prototype view
   should both reach `covered_total == scope_total`; if a gap is intentional,
   say so in the review report instead of hiding it.
8. **Review in the dual pane.** Left = prototype; right = requirement original
   text and metadata. Verify semantics, not just presence: a table with the
   right refs can still render the wrong columns or wrong actions.

## Grammar quick reference

```
view prototype "系统原型"
  ui.page id=customers "客户档案"
    ui.appbar id=appbar_customers title="客户档案" user="销售主管" nav=[home, customers]
    ui.toolbar id=toolbar_customers
      ui.search id=search_customers placeholder="搜索客户档案"
    ui.table id=table_customers bind=customers columns=[code, name, type] select=row refs=[SR-001, SR-002]
    ui.detail id=detail_customers bind=customers refs=[SR-001]
```

- Statement: `component [id=…] ["label"] key=value … -> page_id`.
- Arrays: `[a, b, c]`; comments: `#`; children by indentation.
- `refs` = provenance; `bind` = dataset; `->` = navigation.
- Catalog (v0.1): `req.summary/filters/board/group/coverage/questions`,
  `ui.page/appbar/metrics/alert/toolbar/search/filter/button/table/detail/form/log`.
- Diagnostics: RIL001 catalog, RIL002 unknown prop (warn), RIL003 required prop,
  RIL004 duplicate id, RIL005 invalid ref, RIL006 invalid navigation,
  RIL007 invalid dataset/group, RIL008 missing explicit id (warn), RIL009 wrong
  pack, RIL010 children under leaf (warn).

## LLM authoring (v0.3, opt-in)

When generating the prototype with a model, keep the same contract:

1. Prompt with the catalog, the full item list (id + statement + status), the available
   dataset keys, a small example, and any reviewer instruction (or annotation digest).
2. Ask for raw RIL only — no markdown fences, JSON, or prose.
3. Compile immediately. On errors, feed the code + line + message back with the previous
   spec and ask for a full corrected spec; at most two repair rounds.
4. Accept only zero error-level diagnostics and at least one referenced item. Report coverage;
   flag below 60% for review instead of hiding it.
5. On failure, fall back to the deterministic recipe, record `fallback` + `fallback_reason`
   + last diagnostics in meta, and still show a prototype.
6. Record generator kind, model, rounds, duration and coverage warning in `meta.json`.

Never let the model write production frontend code or bypass the compiler. The requirement
view is always deterministic; only the prototype is model-authored.

## Annotation feedback

- In the prototype view, drag a box over the area that is wrong, write one sentence, save.
- Persist through `/api/runs/<id>/ril/annotations` (`page / node_id / refs / box / comment`);
  the standalone preview keeps annotations in memory only.
- Annotations are review feedback, not requirement edits. Do not mutate the frame from them.
- When regenerating, feed the comments as an additional instruction and keep the same compile /
  repair / fallback path; never bypass validation because "the reviewer asked".

## Guardrails

- No HTML/CSS/JS, no expressions, no arbitrary props. The catalog is closed.
- Stable ids are mandatory on pages and interactive nodes; `parent::child` is
  the fallback for generated row nodes.
- `refs` are requirement ids from the frame. Never use labels or page names as
  refs.
- Table-level refs are the v0.2 contract. Do not fake field-level precision by
  splitting a table's refs across rows.
- Failed compiles must not blank the review: keep the last good payload and
  show the diagnostics with line numbers.
- The view is read-only with respect to the requirement frame; it never edits
  `run.json` or gate state.

## Validation

```
cd "requirement parser langgraph"
PYTHONPATH=. python3 -m aisep_requirement_parser.ril.cli --run-dir runs/<id> --json
PYTHONPATH=. python3 -m pytest tests/test_ril_*.py -q
```

Report `coverage.covered_total / scope_total`, `diagnostics` count, page count,
and the audit line (nodes / bound / layout-only / invalid). A view is not ready
for a business reviewer while any error-level diagnostic remains.
