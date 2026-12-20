# iPhone input availability and upstream boundary

Research date: 2026-11-28. Status: verified public documentation, followed by a proposed case input contract. No Galaxy account, physical device, commercial API or real export was accessed.

## Conclusion

The appearance-only case is feasible with a supplied upstream feed. Public Apple model specifications can enrich an identified model. Information about a particular unit and its functional results must come from access to that device, an authorized upstream record or an attributable observation. Public documentation is not public access to arbitrary devices' records.

The user reports that Phonecheck was Galaxy's previous upstream solution. Phonecheck's official documentation establishes an appropriate reference for the input contract; it does not independently establish Galaxy's current subscription, configuration or field coverage. Keep the case provider-neutral and simulate the feed for this round.

## Availability matrix

Source IDs resolve to [the research source register](upstream-research-sources.json). The following is a requirements boundary, not a claim of implemented connectors.

| Information | Availability and acquisition | Use in this case | Sources |
| --- | --- | --- | --- |
| Chip name, published CPU/GPU core descriptions, display specifications, dimensions, offered capacities | Public model-level Apple specifications; select the exact model and variant | Optional model context; not a measurement of this unit's performance or health | apple-iphone13-specs |
| Actual model, iOS version, installed storage capacity | Settings > General > About with access to the phone; alternatively authorized upstream device data | Required device context where provided; distinguish nominal capacity from available space | apple-about, phonecheck-fields |
| Serial number, IMEI and other device identifiers | Device Settings, documented connected-computer methods, original packaging or the owner's account; availability varies | Match upstream records and evidence to an internal device ID; omit real identifiers from authored figures | apple-identifiers |
| Battery health | On-device Battery settings; cycle-count visibility has model/OS conditions | Optional upstream context; not an appearance criterion or a mandatory fixture field | apple-battery |
| Parts/service history | On-device About, with supported iPhone/iOS versions and component coverage; not a complete universal repair history | Optional context, with exact status retained | apple-parts |
| Functional tests: LCD, touch, vibration, audio, camera, buttons and others | Phonecheck documents test results and an official example report for an iPhone; execution mode and coverage vary by test/model/configuration | Import named test outcomes with their meaning and basis; this agent does not execute them | phonecheck-report, phonecheck-matrix |
| Whether the display actually illuminated in this acquisition session | A documented upstream observation or an explicitly validated test mapping | A rule prerequisite when relevant; a generic LCD pass or a black photograph is insufficient to establish it | Project contract; ecoATM p4-p8; phonecheck-report |
| Defect size against the Pinky Tool or SIM-tool insertion at a seam | Attributable calibrated/physical evidence | Request evidence only if the relevant decision depends on it; retain unknown otherwise | Local ecoATM source ledger |
| Appearance grades, cosmetics and visual findings | The legacy Phonecheck dictionary includes user-defined Grade/Cosmetics; Phonecheck also markets cosmetic diagnostics | Retain as separate supplier opinions if received; exclude them from agent inputs and evaluation labels in this case | phonecheck-fields, phonecheck-diagnostics |

For the six authored fixtures, use one verified model profile: iPhone 13, A15 Bionic, six CPU cores and four GPU cores, a 6.1-inch OLED display, and offered capacities of 128/256/512 GB. Each fixture's selected capacity is still synthetic, not a publicly looked-up unit configuration. The profile's source does not establish RAM, clock rates, benchmark scores, genuine installed parts or hardware condition. Do not require these fields.

Battery details are optional: Apple's current instructions distinguish iPhone 14 and earlier from iPhone 15 and later; cycle-count details for the latter require the documented software conditions. Parts history requires iOS 15.2 or later and has model-specific component coverage; only the latest service for a repeatedly serviced part is shown. Neither becomes part of the appearance decision by default.

## Phonecheck: what is established

Phonecheck documents collection of device identity/configuration, stored diagnostic results, searchable records, exports and authenticated APIs. The Cloud API retrieves records processed under an account; it is distinct from online IMEI-check services. Current authentication documentation offers account-based JWTs and managed API tokens. Local JSON/XML export is also documented, although the actual export settings must later be verified against the installed version. For this round, a synthetic file feed is sufficient.

The legacy field dictionary and the newer report example are references, not a frozen universal integration schema. `Memory` refers to device storage in the documented context; do not map it to RAM. Fields such as `Working`, `Passed`, `Failed` and `Pending` describe vendor results, not ecoATM component grades. Preserve their original values and scope. Tests can be automated, assisted or manual; a report example does not prove universal model or OS coverage.

Do not implement an endpoint from a page title alone: the public report page contains a POST title but a GET request example. Exact route, method, authorization scope and schema need a contract check against an authorized installation when integration is requested. No credentials or vendor sample identifiers are needed for this story.

## Proposed canonical input contract

Separate three sections in each imported unit record:

1. **Device context:** internal device ID, supplied model and capacity, optional iOS version and pseudonymized supplier reference. Enrich CPU/GPU from a pinned public model profile after model matching. Label enrichment separately from unit readings.
2. **Upstream observations:** provider record/session/revision, acquisition time if supplied, tester or station if supplied, application/test-plan version if supplied, original payload reference/hash, named tests and their execution/result states. Store corrections as a new revision.
3. **Appearance evidence:** photos for the same unit, view and evidence revision; calibrated or manual evidence only where needed. The agent produces new located observations and proposals from this evidence.

The [v2 fixture set](fixtures/ios-appearance-upstream-v2.json) is an authored AISEP input shape, not Phonecheck's raw response or a production importer. Its functional observations are explicitly simulated. `not-provided` and `unknown` never become negative results or passes. The upstream contract is available by default; individual values can still be unknown.

## Mapping rules that must remain explicit

| Supplier information | Permitted use | Forbidden shortcut |
| --- | --- | --- |
| Exact supplied model | Resolve a public model profile after matching | Infer an arbitrary unit's actual capacity or condition from the model sheet |
| `LCD` in a vendor pass list | Retain a named diagnostic result; use a narrower fact only after verifying the test definition | Automatically assign ecoATM LCD Y, or assume that every source exception was tested |
| `Working=Yes` | Retain vendor operational status | Automatically assign ecoATM Power Y or a complete RPG/Alpha grade |
| Vibration/audio test pass | Retain that specific test's result and procedure | Assert that a vibration/sound occurred while a charger was connected in this inspection session |
| Computer-connected processing | Retain the relevant acquisition record | Invent every other sign-of-power observation |
| `Grade`, `Cosmetics` or vendor visual opinions | Separate supplier-opinion/audit section, if needed | Feed the final appearance label into the appearance agent, or use it as independent ground truth |

Where no mapping is verified, preserve the vendor test verbatim and keep the narrower rule fact unknown. The authored fixtures may directly simulate the canonical observations needed by the story, but their origin must remain simulated. They are not evidence that Phonecheck exports all those primitives.

## Story and UI consequences

Attach this boundary and the synthetic upstream sample as project context before clarification. The sparse user prompt should not enumerate every field. AISEP already knows the iPhone-only appearance scope, available upstream feed, selected ecoATM source and mandatory human final approval. It asks about capture coverage, insufficient-evidence recovery and report choices; it does not ask the user to collect CPU/GPU or implement diagnostics again.

Prototype and App show a compact read-only **Device context** and **Upstream checks** section, then appearance photos/findings and human review. Understanding explains responsibility and origin. DSL separates supplied facts, public model enrichment, image observations, review rules and release gates. Build includes record binding and contract validation, not a new hardware-test engine.

The central change remains single human review to two independent Administrator reviews and eligible Senior Administrator conflict adjudication. Keep the same upstream record, photos and standard on both sides, so the changed review behavior is attributable to the feedback. Follow with the separately scoped batch-delivery extension. Human final approval remains mandatory throughout.

## Remaining evidence needs

Public evidence establishes feasibility. Actual provider integration still needs one authorized, redacted export and its model, software/test-plan versions, field meanings and access scope. That is a later integration check, not a reason to stop the authored storyline. Real appearance performance needs attributable iPhone photos and an independent evaluation protocol; standard illustrations retain their original device/source identity.

Remote pages are referenced with an access date in the source register. Their live content has not been archived as immutable vendor documentation; a future production knowledge pin should preserve the exact licensed source material actually used.
