# Galaxy iPhone appearance inspection scope

Updated: 2026-11-28

Authority: explicit project scope update recorded in knowledge.json. This is current requirements context and target-artifact guidance; it does not amend old adopted requirements or historical execution receipts.

## Product boundary

The product is a Web application for per-device appearance inspection of iPhones/iOS devices. The device platform restriction does not change the Web delivery platform.

Galaxy supplies each phone's hardware parameters and existing functional-test information before this agent runs. Those inputs are available requirements context from the start of the AISEP conversation. For the local case, clearly identified synthetic upstream records can simulate the supplier feed.

The new agent examines appearance evidence for one phone at a time and proposes observations and appearance outcomes. It does not acquire CPU/GPU parameters, run functional tests, or infer dynamic functionality from a still photograph. Every final device result requires authenticated human final approval. Retain the established two independent Administrator reviews and conflict escalation to a separate Senior Administrator; this scope change does not remove them or require senior adjudication when there is no conflict.

## Standard applicability

The supplied ecoATM document has nine PDF pages and SHA-256 b4fef4fdc392117f9f462f93f26d43bded2a05a3b1fb028618603ed2ef877b99. It does not define iOS/Android branches or CPU/GPU grading rules. iPhone-only is the project's device scope; CPU/GPU values are upstream metadata, not invented ecoATM score inputs.

The canonical source text and interpretation ledger remain unchanged. This document assigns responsibility for obtaining and using evidence; it does not replace supplier criteria.

| Input or observation | Owner in this case | Source and boundary |
| --- | --- | --- |
| Device model, platform and installed storage information | Upstream device record | Project input contract; actual unit configuration, not ecoATM grading rules |
| Chip and published CPU/GPU descriptions | Pinned public model profile matched to the supplied model | Apple model specifications, not measured unit health or performance |
| Charger connection and observed vibration, sounds, lights, screen illumination and computer detection | Upstream functional-test record | PDF p4, clause.ecoatm.power; the source's including-list is not claimed exhaustive |
| Actual powers-on state and whether the display illuminates | Upstream functional-test record | PDF p7-p8; Power Y is not interchangeable with actual powers on |
| Visible screen defects and available illuminated-screen appearance | Appearance agent candidate plus human review | PDF p5-p7, clause.ecoatm.lcd-y, clause.ecoatm.lcd-y-continued and clause.ecoatm.lcd-n |
| Front/back glass cracks, edge chips, lens cracks, visible bend, missing buttons, possible housing separation and paint delamination | Appearance agent candidate plus human review | PDF p8-p9, clause.ecoatm.mechanical-y and clause.ecoatm.mechanical-n |
| Defect size relative to the Pinky Tool | Supplied calibrated evidence or a documented physical/human check | PDF p5 and p7; no numeric size or pixel conversion is invented |
| Whether a SIM tool can enter a housing seam | Supplied physical-test record or a documented manual check | PDF p8-p9; a visible gap alone cannot establish the insertion test |
| Conditional bend exemption | Rule application using supported visual and upstream facts | PDF p8; requires actual powers on, illumination, LCD Y and no applicable front/back cracks |
| Full RPG tuple and Alpha result, if included | Derived report using sufficient current source-backed inputs | PDF p3, clause.ecoatm.alpha; not a claim that this agent performed all functional tests |

The visual scope includes externally observable screen condition when usable lit-screen evidence exists. It does not add touchscreen, camera-function, battery-health, CPU-performance or GPU-performance testing. A black-screen photo alone does not prove failure to illuminate.

Keep the source exceptions: pink hue, burn-in and yellowing edges are listed among LCD Y conditions; edge chips are not automatically cracks; lens cracks can be acceptable; paint delamination is not housing separation. Apply any removable-back exception only when the particular device's documented construction makes it applicable. Do not generalize exceptions from the appearance of an example photograph.

## Upstream record contract

At minimum, link every supplied record to a device, acquisition session, upstream record revision and provenance. Carry supplied hardware parameters and functional results as separate sections. Preserve the supplier's original payload, its English interpretation if needed, source identity and immutable revision/hash when integrated.

Functional values distinguish known positive, known negative, unknown and not provided. Never convert absence into pass. Synthetic records carry synthetic origin and are not factory measurements or actual Galaxy business data. The current v2 fixtures use a verified public iPhone 13 model profile for CPU/GPU, clearly separated from synthetic per-unit capacity and observations. The retained v1 fixture has fictional profiles and is superseded for this story. See [input availability research](upstream-data-research.md) for retrieval methods and [official source references](upstream-research-sources.json).

A proposal's basis includes the device, upstream revision, image/evidence revision and applicable standard identity. Replacing an upstream fact or image evidence invalidates affected dependent judgments and final approval; retain historical results. A parameter unrelated to a particular appearance rule does not automatically invalidate every appearance observation.

The user identifies Phonecheck as a historical upstream solution. Its documented collection and export capabilities justify the simulated contract, not a claim that the current Galaxy service is integrated. A vendor LCD pass is not ecoATM LCD Y; Working is not automatically Power Y. Grade/Cosmetics and other supplier visual opinions are excluded from the appearance agent and its independent-review basis. Public CPU/GPU enrichment is model context, not a unit measurement.

Imported functional facts with verified meaning can support a rule prerequisite. They are not image-model predictions and are not directly editable as if the appearance agent had measured them. Corrections replace the upstream record with a new attributable revision.

## Per-device operation

1. Select a supplied phone record with its hardware and functional context already available.
2. Attach that phone's photos and any required calibrated or manual evidence.
3. Run the appearance agent for that exact phone and input basis.
4. Store located observations, candidate outcomes, source clauses and unsupported or missing evidence separately from the imported facts.
5. Obtain the existing independent human reviews and any required senior conflict adjudication.
6. Record explicit human final approval before an eligible result is released. Agreement alone does not silently publish a report.
7. Retain per-device delivery and the batch summary of unfinished devices.

An unknown function result does not prevent inspection of unrelated visible appearance. A missing photo blocks only the appearance claims that require that view. Neither state can justify a complete unsupported grade.

Primary output: a human-approved appearance inspection result. A full ecoATM RPG/Alpha field is secondary and remains unavailable unless every required current component and prerequisite is supported. Do not describe an appearance-only assessment as a complete diagnostic or commercial acceptance decision.

## AISEP conversation and canvas targets

Authored opening prompt:

> We need an agent to inspect the appearance of iPhones and send each result for human final review.

Attach the project context and upstream sample batch before clarification. AISEP must already know iPhone/iOS scope, supplied hardware/function records, ecoATM applicability and mandatory human final approval. Do not ask whether these records can be obtained or ask the user to type CPU/GPU information for each phone.

Clarify only remaining choices, such as required capture views, insufficient-photo recovery and requested report presentation. Reuse the established review policy. The target story can show that policy evolving from single review to two independent reviews, but imported functional context remains present on both sides.

| Canvas surface | Target presentation |
| --- | --- |
| Prototype | Read-only supplied hardware/function section; appearance-photo workspace, findings and human-review/final-approval controls |
| Understanding | Explicit responsibility boundary: supplied inputs, visual agent work, physical-evidence dependencies, human final authority |
| DSL | Separate imported state/facts from appearance commands, evidence bindings, review invariants and final-approval gates |
| Build | Upstream import/binding, image inspection, review and evidence-basis work; no new hardware-diagnostic task |
| App | The same per-device workflow with real authorization and persistence when locally implemented and verified |

Keep requirement-change comparisons at the same device, page and viewport. Review-policy edits change review-related semantics; they do not silently replace upstream functional data or supplier clauses.

## Fixture status

[fixtures/ios-appearance-upstream-v2.json](fixtures/ios-appearance-upstream-v2.json) contains six synthetic upstream device records and target scenario setups. They are authored input fixtures, not observed agent runs or evaluated ground truth. Photo slots and agent results are not fabricated. Standard illustrations, if later attached, keep their figure/page provenance and are source examples rather than photos of six independent real devices.

Historical r3/r4 and r10/r11 remain useful for review and batch-change semantics. They predate this scope update and do not establish that appearance-only iPhone inspection or upstream import has been implemented.
