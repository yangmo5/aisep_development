# Galaxy Phone Inspection Domain Context

This document summarizes supplied domain background and explicit project decisions. The [knowledge manifest](knowledge.json) preserves the original user wording and its English interpretation. Inspection clauses and rule locators belong to the [canonical ecoATM ledger](../../agent-v1/server/cases/phone-inspection-v2/ecoatm-source-ledger.json); this summary does not duplicate or replace its thresholds and exceptions.

## Active source and interpretation status

ecoATM is the only active grading standard. CTIA is reference-only, and no cross-standard mapping is adopted. The active source covers Power, LCD and Mechanical inspection and the source-defined RPG tuple-to-alpha mapping.

The 2026-11-28 project scope narrows this case to per-device appearance inspection of iPhones/iOS devices. Hardware parameters and functional-test information are supplied upstream by default and may be simulated for the local case. The appearance agent does not rerun those tests. Mandatory human final approval, independent reviews and senior conflict adjudication remain. See [Appearance scope](appearance-scope.md) for the detailed responsibility and source-applicability map, and [input research](upstream-data-research.md) for the verified Apple/Phonecheck acquisition boundary. Phonecheck is a user-reported historical provider; this round uses a synthetic feed and implements no provider integration. Old adopted artifacts keep their original scope and identity.

The supplied ecoATM PDF has SHA-256 `b4fef4fdc392117f9f462f93f26d43bded2a05a3b1fb028618603ed2ef877b99`. Its ledger source version is `copyright-2021-unversioned`; 2021 is the copyright year, not an established revision. Page numbers below are PDF page numbers.

| Ledger source ID | PDF page | Subject |
| --- | --- | --- |
| `source.ecoatm.alpha` | 3 | Exact Power/LCD/Mechanical tuple-to-alpha mapping |
| `source.ecoatm.power` | 4 | Charger procedure and observable signs of power |
| `source.ecoatm.lcd-y` | 5 | LCD passing criteria |
| `source.ecoatm.lcd-y-continued` | 6 | Continuation of LCD passing criteria |
| `source.ecoatm.lcd-n` | 7 | LCD failing criteria |
| `source.ecoatm.mechanical-y` | 8 | Mechanical passing criteria and exceptions |
| `source.ecoatm.mechanical-n` | 9 | Mechanical failing criteria |

Each ledger entry carries the PDF hash, extracted-text hash, exact clause span, interpretation and affected object references. All current clause interpretation statuses are `pending_review`. Original source text, its interpretation and the project's adoption decision are separate records.

## Source-backed background

Power assessment refers to the charging procedure and observed signs of power in `source.ecoatm.power`. Full boot is not a prerequisite. The source's including-list must not be silently turned into an exhaustive supplier requirement.

LCD assessment uses the available illuminated screen and the source's conditions and exceptions. The physical Pinky Tool reference must remain tied to the source; the supplied material does not establish a numeric tool dimension or an equality rule. A photograph without calibrated measurement cannot establish a physical size.

Mechanical assessment includes the source's exceptions, the conditional bend exemption and a physical SIM-tool condition. Preserve the exact cross-component prerequisites in the ledger. Do not substitute a generic cosmetic defect rule or infer a physical insertion test from a photograph.

Alpha grading is an exact tuple lookup from `source.ecoatm.alpha`. A defined mapping row alone does not establish that a physical device can produce that tuple, that evidence is compatible, or that Galaxy commercially accepts the device. Maintain the distinction between observations, an agent's component candidate, a human decision and a derived report.

## Explicit project decisions

These are recorded project decisions, distinct from supplier clauses. Their identifiers resolve to the original wording in [knowledge.json](knowledge.json).

| Decision ID | Established scope |
| --- | --- |
| `active-standard` | Use ecoATM for active grading; retain CTIA as reference only |
| `human-review` | Retain component-level agent judgments and require human review before final use |
| `partial-batch-delivery` | Deliver an eligible device independently while its batch retains devices pending evidence or review |
| `complete-software` | Deliver usable Web software with frontend, backend, a real database, migrations, runtime configuration and a deployable package |
| `english-interface` | Use English interfaces and canonical development artifacts; preserve original evidence and user wording verbatim |
| `standard-illustration-fixtures` | Start with illustrations from the supplied standards as source examples; they are not an independent field-accuracy benchmark |
| `ios-appearance-with-upstream-inputs` | Inspect iPhone appearance per device; use default upstream hardware/function records, optionally synthetic; retain human final approval and existing review policies |

## Policies kept separate from supplier rules

The ledger labels the following as operational policies or a product requirement. They must not be attributed to the supplier standard:

| Policy ID | Kind | Recorded boundary |
| --- | --- | --- |
| `policy.unknown-evidence` | Operational policy | Missing, contradictory or unsupported physical facts remain unknown; review does not rewrite original observations |
| `policy.same-session` | Operational policy | Final assembly uses coherent records for the same device and inspection in one explicit acquisition session; the source supplies no numeric freshness interval |
| `policy.lcd-tool-boundary` | Operational policy | Do not invent physical dimensions or infer them from pixels; unsupported equality cases remain unresolved unless another explicit failing criterion is decisive |
| `policy.power-checklist` | Operational policy | The declared acquisition checklist is a conservative operationalization, not proof that the supplier's including-list is exhaustive |
| `policy.review-required` | Product requirement | Each current component candidate needs an authenticated human decision before a compatible known tuple produces an exportable grade |

Applicable engineering templates propose how to represent and enforce these boundaries. Candidate details such as schemas, invalidation transitions or role examples still require explicit specification and adoption; publication alone does not establish them.

## Unresolved dependent claims

The manifest records these unresolved matters. Ask for missing facts only when they change a dependent behavior or acceptance outcome; do not invent values during generation.

| Unresolved ID | Dependent claim or behavior |
| --- | --- |
| `commercial-acceptance-policy` | Commercial pass/fail, procurement eligibility and pricing; alpha grading alone establishes none of these |
| `physical-measurement-boundaries` | Numeric Pinky Tool dimensions, equality classification and pixel-to-physical measurement |
| `model-quality-targets` | Accuracy, false-positive or false-negative targets, holdout protocol and confidence-based autonomous decisions |
| `enterprise-access-policy` | Production record visibility, reviewer assignment and separation of duties |
| `retention-and-service-levels` | Automatic deletion, retention compliance and quantified performance service levels |

An unresolved business or physical fact blocks affected behavior or claims. Independent tasks can proceed only when their own contracts are complete. The required evidence is listed in [Generation readiness](generation-readiness.md).
