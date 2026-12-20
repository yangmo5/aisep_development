// Maintained manifest for the requirements-stage template adapters and review
// projections. This module is offline evidence and change detection only:
// - it never makes an unsupported Markdown section executable;
// - it never turns a template edit into a business fact;
// - a "current" mapping only proves the reviewed projection is unchanged, it
//   never proves external business, UI or acceptance evidence.
//
// Maintenance flow (see docs/requirements-compilation/live-2026-11-15/next-iteration/TEMPLATE-MAINTENANCE.md):
// edit Markdown -> review Required Inputs and body obligations -> update this
// manifest and/or adapterVersion -> positive/negative tests -> new package with
// expired pins -> explicit human re-review.
//
// T11 additions:
// - every mapping entry names its `destination` (a plan slot, query/observation,
//   structural diagnostic, external measurement contract, review projection or
//   manual) and the runtime evaluator/check codes that back it; the schema
//   validation refuses a mapping with no registered runtime evaluator;
// - inventory_management is registered as a source-constrained adapter with its
//   own adapter version and explicit unsupported-clause gaps;
// - the template-ask evaluator version is pinned, so a rule change invalidates
//   previous approvals/runs/packages instead of silently reinterpreting them;
// - `evaluateRequirementTemplateRuntime` is the service-callable surface that
//   combines the executable adapter assessment, the additional ask gaps, the
//   review projections, the routing and the quality measurement contract.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  ADAPTER_VERSION,
  INVENTORY_ADAPTER_VERSION,
  REQUIRED_INPUTS_HEADING,
  TEMPLATE_ADAPTERS,
  TEMPLATE_ASK_DESTINATIONS,
  TEMPLATE_ASK_EVALUATOR_VERSION,
  TEMPLATE_CHECK_REGISTRY,
  TEMPLATE_EVALUATORS,
  assessRequirementTemplates,
  assessTemplateAskGaps,
  readRequiredInputs,
} from './templates.mjs';
import {
  QUALITY_MEASUREMENT_SCHEMA,
  compileQualityMeasurements,
} from './quality-measurement.mjs';

export const MANIFEST_SCHEMA = 'aisep-requirement-template-manifest/1';
export const ASSESSMENT_SCHEMA = 'aisep-requirement-template-manifest-assessment/1';
export const CURRENT_SCHEMA = 'aisep-requirement-template-current/1';
export const PINS_SCHEMA = 'aisep-requirement-template-pins/1';
export const PROJECTION_SCHEMA = 'aisep-requirement-review-projection/1';
export const ROUTING_SCHEMA = 'aisep-requirement-missing-information-routing/1';
export const RUNTIME_SCHEMA = 'aisep-rdl-template-runtime/1';
export const MANIFEST_VERSION = '2026-12-16/english-guidance-2';
export const PROJECTION_ADAPTER_VERSION = 'requirements-review-projection/1';
export const DEFAULT_TEMPLATE_ROOT = fileURLToPath(new URL('../../../software_engineering_templates/', import.meta.url));
export const DEFAULT_REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

// Missing information can only go to one of these destinations. There is no
// "skip to save tokens" route; quality thresholds/procedures stay questions.
export const MISSING_INFORMATION_ROUTES = Object.freeze([
  'existing-source',
  'genuine-question',
  'pending-interpretation',
  'external-verification-contract',
]);
export const MAPPING_KINDS = Object.freeze(['evaluated', 'structure-only', 'manual', 'external-pending']);
export const MAPPING_DESTINATIONS = TEMPLATE_ASK_DESTINATIONS;
export const PROJECTION_KINDS = Object.freeze(['clause-traceability', 'independent-scenario-contract', 'interaction-requirements']);
export const SELECTION_RULE_KINDS = Object.freeze(['always', 'model-predicate', 'review', 'source-predicate']);
export const OWNER_ROLE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-maintainer$/;

const array = value => Array.isArray(value) ? value : [];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Stable canonical form so pins/hashes do not depend on object key order.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
const stableHash = value => sha256(Buffer.from(JSON.stringify(canonical(value))));
const sameJson = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const basenameOf = sourceRef => path.basename(String(sourceRef || ''));

const GUIDANCE_ONLY = Object.freeze(['Decision rules', 'Worked example', 'Boundary check', 'Change review']);
const REFERENCE_ONLY = Object.freeze([...GUIDANCE_ONLY, 'Delivery evidence']);

const mapping = (source, target, kind, destination, options = {}) => ({
  source,
  target,
  kind,
  destination,
  blocking: options.blocking ?? false,
  ...(options.checks ? {checks: options.checks.map(entry => ({code: entry.code, evaluator: entry.evaluator}))} : {}),
  ...(options.note ? {note: options.note} : {}),
});

// Reviewed scope for every requirement-stage template. `sourceHash` is the
// reviewed byte identity: any Markdown body edit (even when Required Inputs stay
// identical) must be re-reviewed and this pin updated deliberately.
// `supportedFields` for executable adapters is the structural Required Inputs
// list the adapter requires; `mapping[].kind` says how each template ask is
// actually bound (evaluated / structure-only / manual / external-pending) and
// `mapping[].destination` says where the ask lands (plan slot, query/observation,
// structural diagnostic, external measurement contract, review projection,
// manual). `unsupportedSections` lists whole sections that remain manual; it is
// never a claim that the template is fully executed.
export const TEMPLATE_MANIFEST = [
  {
    kind: 'adapter',
    templateId: 'requirement_engineering',
    sourceRef: 'software_engineering_templates/requirement_engineering_template.md',
    sourceHash: '5cde1726a0b0da24f0e29f3c5a06c05382a7a4e9f11dccf7263ea3f4a40b3f36',
    adapterVersion: ADAPTER_VERSION,
    requiredInputs: ['business goal', 'stakeholders', 'functional requirements', 'nonfunctional requirements', 'acceptance criteria'],
    supportedFields: ['business goal', 'stakeholders', 'functional requirements', 'nonfunctional requirements', 'acceptance criteria'],
    unsupportedSections: [...REFERENCE_ONLY, 'Applies When'],
    partiallySupportedSections: ['Ambiguities / Gap Checks'],
    selectionRule: {kind: 'always', expression: null, description: 'Selected for every requirement set: the adapter always evaluates its base goals/roles/behavior/acceptance/quality obligations.'},
    ownerRole: 'requirements-engineering-maintainer',
    tests: ['test/template-mapping.test.mjs', 'test/english-libraries.test.mjs'],
    mapping: [
      mapping('business goal', '/goals', 'evaluated', 'structural-diagnostic', {blocking: true, checks: [{code: 'REQUIREMENTS_GOAL_MISSING', evaluator: 'assessRequirementTemplates'}]}),
      mapping('stakeholders', '/roles', 'evaluated', 'structural-diagnostic', {checks: [{code: 'REQUIREMENTS_STAKEHOLDER_UNSPECIFIED', evaluator: 'assessRequirementTemplates'}]}),
      mapping('functional requirements', '/actions', 'evaluated', 'structural-diagnostic', {checks: [{code: 'REQUIREMENTS_BEHAVIOR_UNMODELED', evaluator: 'assessRequirementTemplates'}]}),
      mapping('nonfunctional requirements', '/qualities', 'evaluated', 'structural-diagnostic', {checks: [{code: 'REQUIREMENTS_QUALITY_SCOPE_UNSPECIFIED', evaluator: 'assessRequirementTemplates'}]}),
      mapping('nonfunctional requirements', 'qualityMeasurements[] (aisep-rdl-quality-measurement/1)', 'evaluated', 'external-measurement-contract', {
        checks: [{code: 'QUALITY_MEASUREMENT_CONTRACT_MISSING', evaluator: 'assessTemplateAskGaps'}],
        note: 'A declared quality terminates in a versioned measurement contract (metric/operator/target/unit/workload/setup/procedure). The template asks; the user/source supplies the values.',
      }),
      mapping('acceptance criteria', '/acceptance', 'evaluated', 'structural-diagnostic', {blocking: true, checks: [{code: 'REQUIREMENTS_ACCEPTANCE_MISSING', evaluator: 'assessRequirementTemplates'}]}),
      mapping('acceptance criteria', 'acceptance -> executable scenario/query observation', 'evaluated', 'query-observation', {
        checks: [
          {code: 'REQUIREMENTS_ACCEPTANCE_OBSERVATION_MISSING', evaluator: 'assessTemplateAskGaps'},
          {code: 'REQUIREMENTS_LIST_READBACK_UNOBSERVED', evaluator: 'assessTemplateAskGaps'},
        ],
        note: 'Each core behavior needs an observation. A persisted list written by a command also needs list read-back (query projection/source observation).',
      }),
    ],
    claims: {executableObligations: true, executesWorkflow: false, executesGates: false, automatesProductUi: false, automatesAllTests: false, externalVerification: 'pending'},
  },
  {
    kind: 'adapter',
    templateId: 'domain_modeling',
    sourceRef: 'software_engineering_templates/domain_modeling_template.md',
    sourceHash: 'a1025823c94a567b2a624c40f459904efe09d61c2b408825fcdb4d6f10b0c45d',
    adapterVersion: ADAPTER_VERSION,
    requiredInputs: ['entities', 'business rules', 'relationships', 'state transitions', 'domain vocabulary'],
    supportedFields: ['entities', 'business rules', 'relationships', 'state transitions', 'domain vocabulary'],
    unsupportedSections: [...REFERENCE_ONLY, 'Dependent quantities', 'Amounts and rounding', 'Decimal measures'],
    partiallySupportedSections: ['Applies When', 'Ambiguities / Gap Checks'],
    selectionRule: {kind: 'model-predicate', expression: 'entities.length > 0', description: 'Selected only when the model declares at least one entity; the trigger clauses about business-rule-dependent data/workflow are not evaluated.'},
    ownerRole: 'domain-modeling-maintainer',
    tests: ['test/template-mapping.test.mjs', 'test/english-libraries.test.mjs'],
    mapping: [
      mapping('entities', '/entities/*', 'evaluated', 'structural-diagnostic', {blocking: true, checks: [{code: 'REQUIREMENTS_ENTITY_BOUNDARY_MISSING', evaluator: 'assessRequirementTemplates'}]}),
      mapping('business rules', '/constraints, action.guard', 'evaluated', 'structural-diagnostic', {
        checks: [{code: 'DOMAIN_BUSINESS_RULE_UNMODELED', evaluator: 'assessTemplateAskGaps'}],
        note: 'Only the missing structural surface (no guard/constraint at all) is diagnosed. Rule content must still enter the DSL through explicit human-confirmed guards/constraints; template presence never creates a rule.',
      }),
      mapping('relationships', null, 'manual', 'manual', {note: 'No relationship projection is maintained; relationship facts from the template are not adopted.'}),
      mapping('state transitions', null, 'manual', 'manual', {note: 'Transitions are authored as DSL actions when explicitly confirmed, never inferred from this section.'}),
      mapping('domain vocabulary', null, 'manual', 'manual', {note: 'Vocabulary/term conflicts remain a human review item.'}),
    ],
    claims: {executableObligations: true, executesWorkflow: false, executesGates: false, automatesProductUi: false, automatesAllTests: false, externalVerification: 'pending'},
  },
  {
    kind: 'adapter',
    templateId: 'quality_attribute',
    sourceRef: 'software_engineering_templates/quality_attribute_template.md',
    sourceHash: 'd7eb76189c6f6490af2af9bd59ab5a9349f70500da55afbcb3bd1860195a9618',
    adapterVersion: ADAPTER_VERSION,
    requiredInputs: ['reliability', 'performance', 'security', 'maintainability', 'usability', 'compatibility'],
    supportedFields: ['reliability', 'performance', 'security', 'maintainability', 'usability', 'compatibility'],
    unsupportedSections: REFERENCE_ONLY,
    partiallySupportedSections: ['Applies When', 'Ambiguities / Gap Checks'],
    selectionRule: {kind: 'model-predicate', expression: 'qualities.length > 0', description: 'Selected only when at least one quality attribute is declared; the six template attribute names are structurally compared, not semantically mapped.'},
    ownerRole: 'quality-attribute-maintainer',
    tests: ['test/template-mapping.test.mjs', 'test/english-libraries.test.mjs'],
    mapping: [
      mapping('reliability', '/qualities/*/target, /qualities/*/verification/procedure (declared qualities only)', 'structure-only', 'structural-diagnostic', {note: 'The adapter checks declared qualities generically; the template attribute name creates no quality kind, threshold or business fact.'}),
      mapping('performance', '/qualities/*/target, /qualities/*/verification/procedure (declared qualities only)', 'structure-only', 'structural-diagnostic'),
      mapping('security', '/qualities/*/target, /qualities/*/verification/procedure (declared qualities only)', 'structure-only', 'structural-diagnostic'),
      mapping('maintainability', '/qualities/*/target, /qualities/*/verification/procedure (declared qualities only)', 'structure-only', 'structural-diagnostic'),
      mapping('usability', '/qualities/*/target, /qualities/*/verification/procedure (declared qualities only)', 'structure-only', 'structural-diagnostic'),
      mapping('compatibility', '/qualities/*/target, /qualities/*/verification/procedure (declared qualities only)', 'structure-only', 'structural-diagnostic'),
      mapping('measurement threshold unknown', '/qualities/*/target', 'evaluated', 'structural-diagnostic', {blocking: true, checks: [{code: 'REQUIREMENTS_QUALITY_THRESHOLD_MISSING', evaluator: 'assessRequirementTemplates'}]}),
      mapping('measurement procedure', '/qualities/*/verification/procedure', 'evaluated', 'structural-diagnostic', {blocking: true, checks: [{code: 'REQUIREMENTS_QUALITY_PROCEDURE_MISSING', evaluator: 'assessRequirementTemplates'}], note: 'Threshold and procedure stay blocking human questions; an external verification contract cannot discharge them.'}),
      mapping('quality measurement contract', 'qualityMeasurements[] (aisep-rdl-quality-measurement/1)', 'evaluated', 'external-measurement-contract', {
        checks: [
          {code: 'QUALITY_MEASUREMENT_CONTRACT_MISSING', evaluator: 'assessTemplateAskGaps'},
          {code: 'QUALITY_MEASUREMENT_SOURCE_MISSING', evaluator: 'assessTemplateAskGaps'},
        ],
        note: 'A declared quality without a versioned contract, or a contract with no immutable source, cannot be handed downstream.',
      }),
      mapping('measurement workload', 'qualityMeasurements[].workload', 'evaluated', 'external-measurement-contract', {
        blocking: true,
        checks: [{code: 'QUALITY_MEASUREMENT_WORKLOAD_MISSING', evaluator: 'assessTemplateAskGaps'}],
        note: 'Load conditions are a measurement condition stated by the user/source; a template cannot supply them and external evidence cannot replace them.',
      }),
      mapping('measurement preparation', 'qualityMeasurements[].setup, procedure', 'evaluated', 'external-measurement-contract', {
        blocking: true,
        checks: [
          {code: 'QUALITY_MEASUREMENT_SETUP_MISSING', evaluator: 'assessTemplateAskGaps'},
          {code: 'QUALITY_MEASUREMENT_PROCEDURE_MISSING', evaluator: 'assessTemplateAskGaps'},
        ],
        note: 'Environment preparation and the measurement procedure are part of the static contract; real measurement evidence stays external and pending.',
      }),
    ],
    claims: {executableObligations: true, executesWorkflow: false, executesGates: false, automatesProductUi: false, automatesAllTests: false, externalVerification: 'pending'},
  },
  {
    kind: 'review-projection',
    projectionKind: 'clause-traceability',
    templateId: 'traceability',
    sourceRef: 'software_engineering_templates/traceability_template.md',
    sourceHash: '398007d0a84f81574c56834cd93caaa5e7ebf5207e9e72bb5538ef214650a060',
    adapterVersion: PROJECTION_ADAPTER_VERSION,
    requiredInputs: ['requirement ids', 'design links', 'code artifacts', 'test cases', 'release evidence'],
    supportedFields: ['requirement ids', 'test cases'],
    unsupportedSections: REFERENCE_ONLY,
    partiallySupportedSections: ['Required Inputs / Expected Fields', 'Ambiguities / Gap Checks'],
    selectionRule: {kind: 'review', expression: 'every-requirements-review', description: 'Evaluated as a clause-traceability review projection for every requirement set; never selected as an executable adapter.'},
    ownerRole: 'requirements-traceability-maintainer',
    tests: ['test/template-mapping.test.mjs', 'test/english-libraries.test.mjs'],
    mapping: [
      mapping('requirement ids', 'explicit model object ids (goals/roles/actions/acceptance/qualities/entities)', 'evaluated', 'review-projection', {checks: [{code: 'TRACEABILITY_OBJECT_UNTRACED', evaluator: 'projectRequirementReviews'}], note: 'Reviews source<->object trace links; presence does not prove clause completeness.'}),
      mapping('test cases', 'acceptance.scenarioIds <-> scenarios', 'evaluated', 'review-projection', {checks: [{code: 'TRACEABILITY_TEST_MAPPING_MISSING', evaluator: 'projectRequirementReviews'}]}),
      mapping('design links', null, 'external-pending', 'review-projection', {note: 'Downstream contract only; no design artifact is delivered at the requirements stage.'}),
      mapping('code artifacts', null, 'external-pending', 'review-projection', {note: 'Downstream contract only; no code artifact is delivered at the requirements stage.'}),
      mapping('release evidence', null, 'external-pending', 'review-projection', {note: 'Downstream contract only; evidence stays pending independent verification.'}),
    ],
    claims: {executableObligations: false, executesWorkflow: false, executesGates: false, automatesProductUi: false, automatesAllTests: false, productUiDelivered: false, externalVerification: 'pending'},
  },
  {
    kind: 'review-projection',
    projectionKind: 'independent-scenario-contract',
    templateId: 'runnable_acceptance',
    sourceRef: 'software_engineering_templates/runnable_acceptance_template.md',
    sourceHash: '4c20fd464ff84557f810b41c1d36be7ce9ee36dbf80eadb31a49a10b05829f0d',
    adapterVersion: PROJECTION_ADAPTER_VERSION,
    requiredInputs: null,
    supportedFields: ['R2 identity and gates', 'observation contract'],
    unsupportedSections: [...GUIDANCE_ONLY, 'Applies When', 'Ambiguities / Gap Checks', 'Delivery evidence'],
    partiallySupportedSections: ['The standard'],
    selectionRule: {kind: 'review', expression: 'every-acceptance-review', description: 'Evaluated for every requirements review as the independent scenario/acceptance contract projection; it neither runs tests nor claims R1-R7 pass.'},
    ownerRole: 'acceptance-contract-maintainer',
    tests: ['test/template-mapping.test.mjs', 'test/english-libraries.test.mjs'],
    mapping: [
      mapping('R2 identity and gates', '/roles, action.allowedRoles', 'evaluated', 'review-projection', {checks: [{code: 'RUNNABLE_ACCEPTANCE_IDENTITY_MISSING', evaluator: 'projectRequirementReviews'}], note: 'Reviews explicit actor identity and allowed roles at spec level; refusal behavior evidence stays external.'}),
      mapping('observation contract', 'acceptance -> existing scenario; persisted list -> query/source observation', 'evaluated', 'query-observation', {
        checks: [
          {code: 'REQUIREMENTS_ACCEPTANCE_OBSERVATION_MISSING', evaluator: 'assessTemplateAskGaps'},
          {code: 'REQUIREMENTS_LIST_READBACK_UNOBSERVED', evaluator: 'assessTemplateAskGaps'},
        ],
        note: 'Observation is a first-class semantic object; "the field exists" is never reported as observation coverage.',
      }),
      mapping('observes slot binding', 'aisep-rdl-semantic-plan/1 observes mapping -> query target', 'evaluated', 'semantic-plan-slot', {
        checks: [{code: 'REQUIREMENTS_OBSERVATION_SLOT_UNMAPPED', evaluator: 'assessTemplateAskGaps'}],
        note: 'When composed semantic plans are supplied, the list read-back observation must be reviewable as an observes->query mapping instead of only implied.',
      }),
      mapping('independent scenario contract', 'acceptance.scenarioIds <-> scenarios', 'evaluated', 'review-projection', {checks: [{code: 'RUNNABLE_ACCEPTANCE_SCENARIO_CONTRACT_MISSING', evaluator: 'projectRequirementReviews'}]}),
      mapping('R1 — Zero-install start', null, 'external-pending', 'review-projection', {note: 'Runtime start evidence is implementation-stage evidence.'}),
      mapping('R3 — Durable data and restart continuity', null, 'external-pending', 'review-projection'),
      mapping('R4 — Main flow end to end', null, 'external-pending', 'review-projection', {note: 'Requires an implementation walkthrough; not delivered here.'}),
      mapping('R5 — Runtime rule enforcement', null, 'external-pending', 'review-projection'),
      mapping('R6 — Audit traceability', null, 'external-pending', 'review-projection'),
      mapping('R7 — One-command verification', null, 'external-pending', 'review-projection', {note: 'No test harness or smoke script is delivered or claimed.'}),
      mapping('R8 — Domain face (optional)', null, 'external-pending', 'review-projection'),
    ],
    claims: {executableObligations: false, executesWorkflow: false, executesGates: false, automatesProductUi: false, automatesAllTests: false, productUiDelivered: false, externalVerification: 'pending'},
  },
  {
    kind: 'review-projection',
    projectionKind: 'interaction-requirements',
    templateId: 'ui_ux_flow',
    sourceRef: 'software_engineering_templates/ui_ux_flow_template.md',
    sourceHash: 'a8d783d322cbcb37016849b8f79dd93a6f93bcdcbfc8e83ee900f79f04b1fc2b',
    adapterVersion: PROJECTION_ADAPTER_VERSION,
    requiredInputs: ['user journey', 'screens', 'states', 'forms', 'validation', 'empty/error states'],
    supportedFields: ['user journey', 'forms', 'validation'],
    unsupportedSections: [...REFERENCE_ONLY, 'Time-based annotations', 'Geometry and scale', 'Image annotations', 'Board movement', 'Print layout', 'Visual comparison', 'Reveal and reset', 'Local media preview', 'Source and preview'],
    partiallySupportedSections: ['Required Inputs / Expected Fields', 'Ambiguities / Gap Checks'],
    selectionRule: {kind: 'review', expression: 'every-interaction-review', description: 'Evaluated as an interaction-requirements review projection; it does not deliver, render or verify any product UI.'},
    ownerRole: 'interaction-requirements-maintainer',
    tests: ['test/template-mapping.test.mjs', 'test/english-libraries.test.mjs'],
    mapping: [
      mapping('user journey', '/roles, /actions (explicit journey contract only)', 'evaluated', 'review-projection', {checks: [{code: 'UI_UX_JOURNEY_MISSING', evaluator: 'projectRequirementReviews'}]}),
      mapping('screens', null, 'manual', 'manual', {note: 'No screen is modeled or delivered; product UI claims remain unverified.'}),
      mapping('states', null, 'external-pending', 'review-projection', {note: 'State coverage is part of implementation verification.'}),
      mapping('forms', 'action.inputFields', 'evaluated', 'review-projection', {checks: [{code: 'UI_UX_FORMS_MISSING', evaluator: 'projectRequirementReviews'}]}),
      mapping('validation', 'action.guard, /constraints', 'evaluated', 'review-projection', {checks: [{code: 'UI_UX_VALIDATION_MISSING', evaluator: 'projectRequirementReviews'}]}),
      mapping('empty/error states', null, 'manual', 'manual', {note: 'Empty/error and accessibility states are not modeled by the executable requirements DSL.'}),
    ],
    claims: {executableObligations: false, executesWorkflow: false, executesGates: false, automatesProductUi: false, automatesAllTests: false, productUiDelivered: false, externalVerification: 'pending'},
  },
  {
    // New in T11: previously reported as `unsupported-manual`.
    kind: 'adapter',
    templateId: 'inventory_management',
    sourceRef: 'software_engineering_templates/inventory_management_template.md',
    // The source keeps the reviewed input fields. Adapter /2 exposes the two additional
    // reconciliation/traceability asks as manual gaps, never as business policy.
    sourceHash: '07350296d416925914c5e412fd6c30e01ae72389bbe0e040c1535a3076deb531',
    adapterVersion: INVENTORY_ADAPTER_VERSION,
    requiredInputs: ['item catalog', 'warehouse', 'stock movement', 'threshold', 'supplier', 'counting rule'],
    supportedFields: ['item catalog', 'warehouse', 'stock movement', 'threshold', 'supplier', 'counting rule'],
    unsupportedSections: [...REFERENCE_ONLY, 'Material reservations', 'Lot lineage', 'Loans and returns'],
    partiallySupportedSections: ['Applies When', 'Ambiguities / Gap Checks'],
    selectionRule: {
      kind: 'source-predicate',
      expression: 'a source text explicitly mentions inventory/stock/warehouse/movement/threshold/supplier/counting signals',
      terms: ['inventory', 'stock', 'warehouse', 'receipt', 'issue', 'supplier', '库存', '仓库', '入库', '出库', '盘点', '供应商'],
      description: 'Selected only when an immutable source explicitly signals inventory content; never selected from model field names alone, and the template presence never creates stock policy.',
    },
    ownerRole: 'inventory-domain-maintainer',
    tests: ['test/template-mapping.test.mjs', 'test/english-libraries.test.mjs'],
    mapping: [
      mapping('item catalog', '/entities/*/fields', 'evaluated', 'structural-diagnostic', {checks: [{code: 'INVENTORY_ITEM_CATALOG_UNMODELED', evaluator: 'assessRequirementTemplates'}], note: 'Checks that a typed item-catalog boundary exists; it does not invent items.'}),
      mapping('stock movement', 'action.effects on stock fields', 'evaluated', 'structural-diagnostic', {checks: [{code: 'INVENTORY_STOCK_MOVEMENT_UNMODELED', evaluator: 'assessRequirementTemplates'}]}),
      mapping('threshold', '/constraints, action.guard', 'evaluated', 'structural-diagnostic', {checks: [{code: 'INVENTORY_THRESHOLD_UNSPECIFIED', evaluator: 'assessRequirementTemplates'}], note: 'The threshold/alert policy is a user answer; the template only asks whether one is stated.'}),
      mapping('warehouse', 'explicit unsupported-clause gap', 'manual', 'manual', {checks: [{code: 'TEMPLATE_CLAUSE_UNSUPPORTED', evaluator: 'assessRequirementTemplates'}], note: 'The warehouse model is not inferred from the template; it stays a manual clause and is reported as an explicit gap until the user/source models it.'}),
      mapping('supplier', 'explicit unsupported-clause gap', 'manual', 'manual', {checks: [{code: 'TEMPLATE_CLAUSE_UNSUPPORTED', evaluator: 'assessRequirementTemplates'}], note: 'Supplier-linked inventory scope stays a manual clause with an explicit gap.'}),
      mapping('counting rule', 'explicit unsupported-clause gap', 'manual', 'manual', {checks: [{code: 'TEMPLATE_CLAUSE_UNSUPPORTED', evaluator: 'assessRequirementTemplates'}], note: 'Counting/reconciliation process stays a manual clause with an explicit gap.'}),
      mapping('idempotent stock requests', 'explicit unsupported-clause gap', 'manual', 'manual', {checks: [{code: 'TEMPLATE_CLAUSE_UNSUPPORTED', evaluator: 'assessRequirementTemplates'}], note: 'A repeated shipment can require rejection, an original response or an independent posting. The project selects the identity and outcome. The reference supplies no executable command or approval.'}),
      mapping('stock movement traceability', 'explicit unsupported-clause gap', 'manual', 'manual', {checks: [{code: 'TEMPLATE_CLAUSE_UNSUPPORTED', evaluator: 'assessRequirementTemplates'}], note: 'Order/request/batch traceability for stock reconciliation stays a visible manual gap. Fields and behavior require an explicit user source and independently verified implementation.'}),
    ],
    claims: {executableObligations: true, executesWorkflow: false, executesGates: false, automatesProductUi: false, automatesAllTests: false, externalVerification: 'pending'},
  },
];

function diagnostic(code, message, details = {}) {
  return {code, severity: 'error', templateId: details.templateId ?? null, ...details, message};
}

const requiredRecordFields = record => {
  const common = ['kind', 'templateId', 'sourceRef', 'sourceHash', 'adapterVersion', 'supportedFields', 'unsupportedSections', 'selectionRule', 'ownerRole', 'tests', 'mapping', 'claims'];
  if (record?.kind === 'adapter') return [...common, 'requiredInputs'];
  if (record?.kind === 'review-projection') return [...common, 'requiredInputs', 'projectionKind'];
  return null;
};

// Every check code a reviewed mapping table must contain for a template: the
// runtime registry is the source of truth, so a stale manifest that missed a new
// mapping is detected as `TEMPLATE_MANIFEST_CHECK_MISSING`.
const requiredChecksFor = (templateId, registry = TEMPLATE_CHECK_REGISTRY) => Object.entries(registry)
  .filter(([, entry]) => entry.templateIds.includes(templateId))
  .map(([code, entry]) => ({code, evaluator: entry.evaluator, destination: entry.destination}));
const mappingChecks = entry => array(entry?.checks).filter(item => item && typeof item.code === 'string');

/**
 * Schema/grounding checks that do not read the Markdown bodies: required fields,
 * hash shape, role ownership, test refs, selection rule, claims and the runtime
 * adapter table. Returns an array of error diagnostics.
 */
export function validateTemplateManifest(manifest = TEMPLATE_MANIFEST, {
  adapters = TEMPLATE_ADAPTERS,
  adapterVersion = ADAPTER_VERSION,
  projectionAdapterVersion = PROJECTION_ADAPTER_VERSION,
  registry = TEMPLATE_CHECK_REGISTRY,
  evaluators = TEMPLATE_EVALUATORS,
  destinations = MAPPING_DESTINATIONS,
  testRoot = DEFAULT_REPOSITORY_ROOT,
} = {}) {
  const diagnostics = [];
  if (!Array.isArray(manifest) || manifest.length === 0) {
    diagnostics.push(diagnostic('TEMPLATE_MANIFEST_INVALID', 'Manifest must be a non-empty array of template records.'));
    return diagnostics;
  }
  const seenTemplateIds = new Set();
  const adaptersInManifest = new Set();
  for (const [index, record] of manifest.entries()) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      diagnostics.push(diagnostic('TEMPLATE_MANIFEST_INVALID', `Manifest record ${index} is not an object.`, {index}));
      continue;
    }
    const templateId = typeof record.templateId === 'string' && record.templateId.trim() ? record.templateId : null;
    const where = {index, templateId};
    const fields = requiredRecordFields(record);
    if (!fields) {
      diagnostics.push(diagnostic('TEMPLATE_MANIFEST_KIND_INVALID', `Manifest record ${index} has unknown kind "${String(record.kind)}".`, where));
      continue;
    }
    for (const field of fields) if (!Object.hasOwn(record, field)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_FIELD_MISSING', `Manifest record ${index} is missing required field "${field}".`, {...where, field}));
    if (!templateId) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_FIELD_INVALID', 'templateId must be a non-empty string.', {...where, field: 'templateId'}));
    else if (seenTemplateIds.has(templateId)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_DUPLICATE_TEMPLATE', `Duplicate templateId "${templateId}".`, where));
    else seenTemplateIds.add(templateId);
    if (typeof record.sourceRef !== 'string' || !record.sourceRef.endsWith('_template.md') || path.isAbsolute(record.sourceRef)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_FIELD_INVALID', 'sourceRef must be a workspace-relative *_template.md path.', {...where, field: 'sourceRef'}));
    else if (templateId && basenameOf(record.sourceRef) !== `${templateId}_template.md`) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_SOURCE_REF_MISMATCH', `sourceRef basename must be "${templateId}_template.md".`, where));
    if (typeof record.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(record.sourceHash)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_FIELD_INVALID', 'sourceHash must be a lowercase sha256 hex digest of the reviewed template bytes.', {...where, field: 'sourceHash'}));
    if (typeof record.adapterVersion !== 'string' || !record.adapterVersion.trim()) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_FIELD_INVALID', 'adapterVersion must be a non-empty string.', {...where, field: 'adapterVersion'}));
    for (const field of ['supportedFields', 'unsupportedSections', 'partiallySupportedSections', 'tests', 'mapping']) if (Object.hasOwn(record, field) && !Array.isArray(record[field])) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_FIELD_INVALID', `"${field}" must be an array.`, {...where, field}));
    if (!OWNER_ROLE_PATTERN.test(String(record.ownerRole))) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_OWNER_ROLE_INVALID', 'ownerRole must name a maintenance responsibility in kebab-case ending in "-maintainer"; it must not name a person.', {...where, ownerRole: record.ownerRole}));
    if (!record.selectionRule || typeof record.selectionRule !== 'object' || !SELECTION_RULE_KINDS.includes(record.selectionRule.kind)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_SELECTION_RULE_INVALID', 'selectionRule must be an object with kind always|model-predicate|review|source-predicate.', {...where, field: 'selectionRule'}));
    if (!record.claims || typeof record.claims !== 'object' || Array.isArray(record.claims)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_CLAIMS_INVALID', 'claims must be an object describing what is and is not delivered.', {...where, field: 'claims'}));
    else {
      for (const forbidden of ['executesWorkflow', 'executesGates', 'automatesProductUi', 'automatesAllTests']) if (record.claims[forbidden] === true) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_CLAIM_OVERREACH', `claims.${forbidden}=true overstates what this offline projection delivers.`, {...where, claim: forbidden}));
      if (record.claims.externalVerification !== 'pending') diagnostics.push(diagnostic('TEMPLATE_MANIFEST_CLAIM_OVERREACH', 'claims.externalVerification must stay "pending": this manifest never proves external business verification.', {...where, claim: 'externalVerification'}));
    }
    if (!Array.isArray(record.tests) || record.tests.length === 0) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_TESTS_REQUIRED', 'Every template record must list at least one covering test.', {...where, field: 'tests'}));
    else for (const testRef of record.tests) {
      if (typeof testRef !== 'string' || !testRef.endsWith('.test.mjs')) {
        diagnostics.push(diagnostic('TEMPLATE_MANIFEST_FIELD_INVALID', `Covering test "${String(testRef)}" must be a workspace-relative *.test.mjs path.`, {...where, field: 'tests'}));
        continue;
      }
      try { fs.accessSync(path.join(testRoot, testRef)); } catch { diagnostics.push(diagnostic('TEMPLATE_MANIFEST_TEST_MISSING', `Covering test "${testRef}" does not exist.`, {...where, testRef})); }
    }
    if (Array.isArray(record.mapping)) {
      const declared = new Set();
      for (const [mappingIndex, entry] of record.mapping.entries()) {
        if (!entry || typeof entry !== 'object' || typeof entry.source !== 'string' || !MAPPING_KINDS.includes(entry.kind)) {
          diagnostics.push(diagnostic('TEMPLATE_MANIFEST_MAPPING_INVALID', 'Each mapping entry needs a template source and kind evaluated|structure-only|manual|external-pending.', {...where, field: 'mapping', mappingIndex}));
          continue;
        }
        if (!destinations.includes(entry.destination)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_DESTINATION_INVALID', `Mapping "${entry.source}" needs destination ${destinations.join('|')}; got "${String(entry.destination)}".`, {...where, field: 'mapping', mappingIndex}));
        const checks = mappingChecks(entry);
        if (entry.kind === 'evaluated' && checks.length === 0) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_CHECK_MISSING', `Evaluated mapping "${entry.source}" of "${templateId}" names no runtime check code.`, {...where, field: 'mapping', mappingIndex}));
        for (const check of checks) {
          declared.add(check.code);
          const registered = registry[check.code];
          if (!registered) {
            diagnostics.push(diagnostic('TEMPLATE_MANIFEST_CHECK_UNDECLARED', `Mapping "${entry.source}" of "${templateId}" names check ${check.code}, which no runtime evaluator registers.`, {...where, field: 'mapping', mappingIndex, check: check.code}));
            continue;
          }
          if (!evaluators.includes(registered.evaluator) || check.evaluator !== registered.evaluator) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_CHECK_EVALUATOR_MISMATCH', `Check ${check.code} of "${templateId}" must be evaluated by ${registered.evaluator}; got ${String(check.evaluator)}.`, {...where, field: 'mapping', mappingIndex, check: check.code}));
          if (!registered.templateIds.includes(templateId)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_CHECK_TEMPLATE_MISMATCH', `Check ${check.code} is not registered for template "${templateId}".`, {...where, field: 'mapping', mappingIndex, check: check.code}));
          if (entry.destination !== registered.destination) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_DESTINATION_MISMATCH', `Check ${check.code} of "${templateId}" lands in ${registered.destination}, not ${String(entry.destination)}.`, {...where, field: 'mapping', mappingIndex, check: check.code}));
        }
      }
      for (const required of requiredChecksFor(templateId, registry)) {
        if (!declared.has(required.code)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_CHECK_MISSING', `Template "${templateId}" does not record its required runtime check ${required.code} (${required.evaluator}); the reviewed mapping table is stale.`, {...where, field: 'mapping', check: required.code}));
      }
    }
    if (record.kind === 'adapter') {
      adaptersInManifest.add(templateId);
      if (templateId && !adapters[templateId]) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_ADAPTER_UNREGISTERED', `Manifest adapter "${templateId}" has no runtime adapter in templates.mjs.`, where));
      const runtime = templateId ? adapters[templateId] : null;
      if (runtime && Array.isArray(record.supportedFields) && !sameJson(array(runtime.sourceFields), record.supportedFields)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_ADAPTER_MAPPING_CHANGED', `Runtime adapter sourceFields for "${templateId}" no longer match the reviewed manifest mapping.`, {...where, runtimeFields: array(runtime.sourceFields), manifestFields: record.supportedFields}));
      const currentVersion = runtime?.version ?? adapterVersion;
      if (record.adapterVersion !== currentVersion) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_ADAPTER_VERSION_CHANGED', `Manifest adapterVersion "${String(record.adapterVersion)}" does not match runtime adapter version "${currentVersion}"; the mapping needs review.`, {...where, recorded: record.adapterVersion, current: currentVersion}));
      if (runtime?.selection) {
        if (!record.selectionRule || record.selectionRule.kind !== runtime.selection.kind) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_SELECTION_RULE_CHANGED', `Runtime adapter "${templateId}" selects by ${runtime.selection.kind} but the manifest records ${String(record.selectionRule?.kind)}.`, {...where, field: 'selectionRule'}));
        else if (runtime.selection.terms && !sameJson(record.selectionRule.terms ?? null, runtime.selection.terms)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_SELECTION_RULE_CHANGED', `Selection terms for "${templateId}" changed; the reviewed selection condition needs review.`, {...where, field: 'selectionRule'}));
      }
    } else {
      if (!PROJECTION_KINDS.includes(record.projectionKind)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_PROJECTION_KIND_INVALID', 'projectionKind must be one of clause-traceability|independent-scenario-contract|interaction-requirements.', {...where, field: 'projectionKind'}));
      if (record.adapterVersion !== projectionAdapterVersion) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_ADAPTER_VERSION_CHANGED', `Manifest projection adapterVersion "${String(record.adapterVersion)}" does not match runtime projection version "${projectionAdapterVersion}"; the projection needs review.`, {...where, recorded: record.adapterVersion, current: projectionAdapterVersion}));
    }
  }
  for (const templateId of Object.keys(adapters)) if (!adaptersInManifest.has(templateId)) diagnostics.push(diagnostic('TEMPLATE_MANIFEST_ADAPTER_UNREGISTERED', `Runtime adapter "${templateId}" is not recorded in the manifest.`, {templateId}));
  return diagnostics;
}

function inspectTemplateRecord(record, {
  root,
  adapterVersion,
  projectionAdapterVersion,
  adapters,
  registryFiles,
  structuralReasons,
}) {
  const templateId = record.templateId;
  const filename = basenameOf(record.sourceRef);
  const reasons = [...structuralReasons];
  let bytes = null;
  try {
    bytes = fs.readFileSync(path.join(root, filename));
  } catch (error) {
    reasons.push(diagnostic('TEMPLATE_MANIFEST_SOURCE_MISSING', `Cannot read template source "${filename}": ${error.code || 'read failed'}.`, {templateId}));
  }
  let actualSourceHash = null;
  let bodyChanged = null;
  let headings = [];
  const expectedRequiredInputs = Array.isArray(record.requiredInputs) ? record.requiredInputs : null;
  let requiredInputs = {expected: expectedRequiredInputs, actual: null, changed: null, added: [], removed: []};
  if (bytes) {
    actualSourceHash = sha256(bytes);
    if (typeof record.sourceHash === 'string' && /^[a-f0-9]{64}$/.test(record.sourceHash)) {
      bodyChanged = actualSourceHash !== record.sourceHash;
      if (bodyChanged) reasons.push(diagnostic('TEMPLATE_MANIFEST_BODY_CHANGED', `The "${templateId}" template body changed after review (pinned ${record.sourceHash.slice(0, 12)}…, actual ${actualSourceHash.slice(0, 12)}…). Required Inputs equality alone cannot keep the mapping current.`, {templateId, pinned: record.sourceHash, actual: actualSourceHash}));
    }
    const source = bytes.toString('utf8');
    const hasRequiredInputs = source.includes(REQUIRED_INPUTS_HEADING);
    const actualRequiredInputs = hasRequiredInputs ? readRequiredInputs(bytes) : null;
    const changed = !sameJson(expectedRequiredInputs, actualRequiredInputs);
    const actual = actualRequiredInputs ?? [];
    const expected = expectedRequiredInputs ?? [];
    const added = changed ? actual.filter(field => !expected.includes(field)) : [];
    const removed = changed ? expected.filter(field => !actual.includes(field)) : [];
    requiredInputs = {expected: expectedRequiredInputs, actual: actualRequiredInputs, changed, added, removed};
    if (changed) reasons.push(diagnostic('TEMPLATE_MANIFEST_REQUIRED_INPUTS_CHANGED', hasRequiredInputs ? `The Required Inputs of "${templateId}" changed after review.` : `The Required Inputs section of "${templateId}" is absent but was reviewed as present.`, {templateId, added, removed, hasRequiredInputs}));
    headings = [...source.matchAll(/^## (.+)$/gm)].map(match => match[1].trim());
    const unsupported = array(record.unsupportedSections);
    const partiallySupported = array(record.partiallySupportedSections);
    for (const section of [...new Set([...unsupported, ...partiallySupported])]) if (!headings.includes(section)) reasons.push(diagnostic('TEMPLATE_MANIFEST_SECTION_UNKNOWN', `Section "${section}" is listed for "${templateId}" but is not a heading in ${filename}.`, {templateId, section}));
    for (const section of unsupported) if (partiallySupported.includes(section)) reasons.push(diagnostic('TEMPLATE_MANIFEST_SECTION_CONFLICT', `Section "${section}" is listed as both unsupported and partially supported for "${templateId}".`, {templateId, section}));
  }
  if (registryFiles && registryFiles.length && !registryFiles.includes(filename)) reasons.push(diagnostic('TEMPLATE_MANIFEST_TEMPLATE_UNREGISTERED', `"${filename}" is not part of the current software_engineering_templates registry listing.`, {templateId, sourceRef: record.sourceRef}));
  const runtime = record.kind === 'adapter' ? adapters?.[templateId] : null;
  const currentVersion = record.kind === 'adapter' ? (runtime?.version ?? adapterVersion) : projectionAdapterVersion;
  const status = !bytes ? 'missing' : reasons.length ? 'needs-review' : 'current';
  // Affected clauses per review reason: this is what lets a maintainer locate
  // the impacted specs/clauses instead of re-reviewing the whole template.
  const affectedCodes = new Set(reasons.map(reason => reason.code));
  const changedInputFields = new Set(reasons.flatMap(reason => [...array(reason.added), ...array(reason.removed)]));
  const missingChecks = new Set(reasons.filter(reason => reason.code === 'TEMPLATE_MANIFEST_CHECK_MISSING' && reason.check).map(reason => reason.check));
  const affectedMappings = () => {
    const entries = array(record.mapping);
    if (missingChecks.size) {
      const matched = entries.filter(entry => mappingChecks(entry).some(check => missingChecks.has(check.code)));
      return matched.length ? matched : entries;
    }
    if (affectedCodes.has('TEMPLATE_MANIFEST_REQUIRED_INPUTS_CHANGED')) {
      const lowered = new Set([...changedInputFields].map(field => field.toLowerCase()));
      const affected = entries.filter(entry => lowered.has(String(entry.source).toLowerCase()));
      return affected.length ? affected : entries;
    }
    return entries;
  };
  return {
    templateId,
    kind: record.kind,
    ...(record.kind === 'review-projection' ? {projectionKind: record.projectionKind} : {}),
    status,
    sourceRef: record.sourceRef ?? null,
    sourceHash: typeof record.sourceHash === 'string' ? record.sourceHash : null,
    actualSourceHash,
    bodyChanged,
    requiredInputs,
    adapterVersion: {recorded: record.adapterVersion ?? null, current: currentVersion, changed: record.adapterVersion !== currentVersion},
    supportedFields: array(record.supportedFields),
    unsupportedSections: array(record.unsupportedSections),
    partiallySupportedSections: array(record.partiallySupportedSections),
    selectionRule: record.selectionRule ?? null,
    ownerRole: record.ownerRole ?? null,
    tests: array(record.tests),
    mapping: array(record.mapping),
    claims: record.claims ?? null,
    headings,
    executable: record.kind === 'adapter',
    reviewOnly: record.kind === 'review-projection',
    reasons,
    affectedMappings: reasons.length ? affectedMappings() : [],
  };
}

function pinsFor(manifest, adapterVersion, projectionAdapterVersion, askEvaluatorVersion, checks = []) {
  const actual = new Map(checks.map(check => [check.templateId, check.actualSourceHash]));
  return {
    schema: PINS_SCHEMA,
    manifestVersion: MANIFEST_VERSION,
    adapterVersion,
    askEvaluatorVersion,
    projectionAdapterVersion,
    templateManifestHash: stableHash({
      schema: MANIFEST_SCHEMA,
      manifestVersion: MANIFEST_VERSION,
      adapterVersion,
      askEvaluatorVersion,
      projectionAdapterVersion,
      records: manifest,
      actualSourceHashes: manifest.map(record => [record?.templateId ?? null, actual.get(record?.templateId) ?? null]),
    }),
    templates: manifest.map(record => ({templateId: record?.templateId ?? null, kind: record?.kind ?? null, sourceHash: actual.get(record?.templateId) ?? record?.sourceHash ?? null, declaredSourceHash: record?.sourceHash ?? null, adapterVersion: record?.adapterVersion ?? null})),
  };
}

/**
 * Offline change detection for the maintained template manifest.
 *
 * Detects: missing template files, Required Inputs changes, Markdown body
 * changes (even when Required Inputs are identical), adapterVersion drift,
 * runtime adapter mapping drift, missing/undeclared runtime check mappings,
 * selection-condition drift and template-ask evaluator version changes. A
 * non-current assessment means previous approvals/runs/requirement packages can
 * no longer remain current: when `priorPins` is supplied the result reports each
 * previous pin set as stale (never "current"), because the manifest/source
 * identity they were bound to is no longer reviewed.
 *
 * `verification.mapping` describes only the reviewed projection; external
 * business/UI/acceptance verification always stays `pending`.
 */
export function assessTemplateManifest({
  root = DEFAULT_TEMPLATE_ROOT,
  manifest = TEMPLATE_MANIFEST,
  adapters = TEMPLATE_ADAPTERS,
  adapterVersion = ADAPTER_VERSION,
  projectionAdapterVersion = PROJECTION_ADAPTER_VERSION,
  askEvaluatorVersion = TEMPLATE_ASK_EVALUATOR_VERSION,
  registry = TEMPLATE_CHECK_REGISTRY,
  testRoot = DEFAULT_REPOSITORY_ROOT,
  priorPins = null,
} = {}) {
  const records = Array.isArray(manifest) ? manifest.filter(record => record && typeof record === 'object' && !Array.isArray(record)) : [];
  const structuralDiagnostics = validateTemplateManifest(manifest, {adapters, adapterVersion, projectionAdapterVersion, registry, testRoot});
  const structuralByTemplate = new Map();
  const manifestLevelDiagnostics = [];
  for (const item of structuralDiagnostics) {
    if (item.templateId) {
      if (!structuralByTemplate.has(item.templateId)) structuralByTemplate.set(item.templateId, []);
      structuralByTemplate.get(item.templateId).push(item);
    } else manifestLevelDiagnostics.push(item);
  }
  const versionDiagnostics = [];
  if (askEvaluatorVersion !== TEMPLATE_ASK_EVALUATOR_VERSION) versionDiagnostics.push(diagnostic('TEMPLATE_MANIFEST_ASK_EVALUATOR_VERSION_CHANGED', `Template-ask evaluator version "${String(askEvaluatorVersion)}" does not match runtime "${TEMPLATE_ASK_EVALUATOR_VERSION}"; previous approvals/runs/packages must be re-reviewed.`, {recorded: askEvaluatorVersion, current: TEMPLATE_ASK_EVALUATOR_VERSION}));
  let registryFiles = [];
  const registryDiagnostics = [];
  try {
    registryFiles = fs.readdirSync(root).filter(file => file.endsWith('_template.md')).sort();
  } catch (error) {
    registryDiagnostics.push(diagnostic('TEMPLATE_MANIFEST_REGISTRY_UNREADABLE', `Cannot read the template registry directory: ${error.code || 'read failed'}.`));
  }
  const checks = records.map(record => inspectTemplateRecord(record, {
    root,
    adapterVersion,
    projectionAdapterVersion,
    adapters,
    registryFiles,
    structuralReasons: structuralByTemplate.get(record.templateId) ?? [],
  }));
  // Structural diagnostics for a template that is no longer in the manifest
  // (e.g. an old manifest missing the new inventory adapter) have no record to
  // attach to; keep them as manifest-level diagnostics so they are never lost.
  const checkedTemplateIds = new Set(checks.map(check => check.templateId));
  for (const [templateId, items] of structuralByTemplate.entries()) {
    if (!checkedTemplateIds.has(templateId)) manifestLevelDiagnostics.push(...items);
  }

  const diagnostics = [
    ...manifestLevelDiagnostics,
    ...versionDiagnostics,
    ...registryDiagnostics,
    ...checks.flatMap(check => check.reasons),
  ];
  const mappingCurrent = checks.length > 0 && checks.every(check => check.status === 'current') && !diagnostics.some(item => item.severity === 'error');

  const pins = pinsFor(records, adapterVersion, projectionAdapterVersion, askEvaluatorVersion, checks);
  const currentReasons = [];
  if (!mappingCurrent) currentReasons.push({code: 'TEMPLATE_MANIFEST_REVIEW_REQUIRED', message: 'At least one template source, Required Inputs, mapping check, adapter version, selection condition or template-ask rule changed; approvals, runs and requirement packages bound to template pins cannot remain current.'});
  const current = {
    schema: CURRENT_SCHEMA,
    templatesCurrent: mappingCurrent,
    askEvaluatorCurrent: askEvaluatorVersion === TEMPLATE_ASK_EVALUATOR_VERSION,
    approvals: null,
    runs: null,
    requirementsPackages: null,
    reasons: currentReasons,
  };
  if (priorPins && typeof priorPins === 'object' && !Array.isArray(priorPins)) {
    for (const [key, kind] of [['approvals', 'approval'], ['runs', 'run'], ['requirementsPackages', 'requirementsPackage']]) {
      if (!Object.hasOwn(priorPins, kind)) continue;
      const prior = priorPins[kind];
      if (prior === null || prior === undefined) continue;
      const retained = mappingCurrent && sameJson(prior, pins);
      current[key] = retained;
      if (!retained) current.reasons.push({code: 'TEMPLATE_MANIFEST_PRIOR_PINS_STALE', kind, message: `Previous ${kind} pins are stale: template manifest, source bytes, mapping checks, selection condition or template-ask rule identity changed. The old ${kind} must not be reported as current.`});
    }
  }

  const dispositions = registryFiles.map(file => {
    const templateId = file.slice(0, -'_template.md'.length);
    const record = records.find(item => item.templateId === templateId);
    const sourceRef = `software_engineering_templates/${file}`;
    if (record?.kind === 'adapter') return {templateId, sourceRef, disposition: 'executable-adapter', executable: true, reviewOnly: false, adapterVersion: record.adapterVersion ?? null, selectionRule: record.selectionRule ?? null};
    if (record?.kind === 'review-projection') return {templateId, sourceRef, disposition: 'review-projection', executable: false, reviewOnly: true, reason: 'Explicit requirements review projection only; it never delivers product UI, code, all tests or external evidence.'};
    return {templateId, sourceRef, disposition: 'unsupported-manual', executable: false, reviewOnly: false, reason: 'No requirements-stage adapter or review projection is maintained for this registered template; it stays unsupported/manual and must not be advertised as executable.'};
  });
  const executableAdapterIds = dispositions.filter(item => item.disposition === 'executable-adapter').map(item => item.templateId);
  const executableCurrentAdapterIds = checks.filter(check => check.kind === 'adapter' && check.status === 'current').map(check => check.templateId);
  const registryReport = {
    source: 'software_engineering_templates/*_template.md',
    registeredTemplateIds: registryFiles.map(file => file.slice(0, -'_template.md'.length)),
    dispositions,
    executableAdapterIds,
    executableCurrentAdapterIds,
    reviewProjectionIds: dispositions.filter(item => item.disposition === 'review-projection').map(item => item.templateId),
    unsupportedManual: dispositions.filter(item => item.disposition === 'unsupported-manual'),
    diagnosticCodes: Object.keys(registry),
    diagnostics: registryDiagnostics,
  };

  const needsReview = checks.filter(check => check.status !== 'current').map(check => ({
    templateId: check.templateId,
    kind: check.kind,
    status: check.status,
    codes: [...new Set(check.reasons.map(reason => reason.code))],
    messages: check.reasons.map(reason => reason.message),
    affectedMappings: check.affectedMappings.map(entry => ({source: entry.source, destination: entry.destination ?? null, checks: mappingChecks(entry).map(item => item.code)})),
  }));
  if (manifestLevelDiagnostics.length || versionDiagnostics.length) needsReview.push({
    templateId: null,
    kind: 'manifest',
    status: 'invalid',
    codes: [...new Set([...manifestLevelDiagnostics, ...versionDiagnostics].map(item => item.code))],
    messages: [...manifestLevelDiagnostics, ...versionDiagnostics].map(item => item.message),
    affectedMappings: [],
  });

  return {
    schema: ASSESSMENT_SCHEMA,
    manifestSchema: MANIFEST_SCHEMA,
    manifestVersion: MANIFEST_VERSION,
    adapterVersion,
    projectionAdapterVersion,
    askEvaluatorVersion,
    templates: checks.filter(check => check.kind === 'adapter'),
    projections: checks.filter(check => check.kind === 'review-projection'),
    registry: registryReport,
    needsReview,
    diagnostics,
    pins,
    current,
    verification: {
      mapping: mappingCurrent ? 'passed' : 'failed',
      mappingScope: 'reviewed manifest <-> template bytes <-> Required Inputs <-> runtime check registry <-> adapter/projection/ask-evaluator version <-> covering test refs',
      externalBusinessVerification: 'pending',
      externalEvidenceRequired: true,
      productUiDelivered: false,
      testsDelivered: false,
      notes: [
        'Mapping passing only proves the reviewed template projection is unchanged and its runtime checks are registered.',
        'It does not prove any external business behavior, UI, acceptance run or registered-template executability.',
      ],
    },
  };
}

/** Compare pins recorded on an approval/run/package with a fresh assessment. */
export function isTemplatePinsCurrent(pins, assessment) {
  return !!assessment && assessment.current?.templatesCurrent === true && sameJson(pins, assessment.pins);
}

const projectionRecord = templateId => TEMPLATE_MANIFEST.find(record => record.templateId === templateId);
const requirementObjects = model => {
  const objects = [];
  for (const collection of ['goals', 'roles', 'actions', 'acceptance', 'entities', 'qualities', 'constraints', 'terms', 'scenarios']) {
    for (const [index, object] of array(model?.[collection]).entries()) if (object && typeof object === 'object') objects.push({collection, index, object});
  }
  return objects;
};
const refsOf = object => array(object?.sourceRefs).filter(value => typeof value === 'string');
const projectionItem = (templateId, fields) => ({templateId, blocking: false, route: null, external: false, ...fields});
const projectionSummary = items => ({
  total: items.length,
  mapped: items.filter(item => item.status === 'mapped').length,
  missing: items.filter(item => item.status === 'missing').length,
  manual: items.filter(item => item.status === 'manual').length,
  externalPending: items.filter(item => item.status === 'external-pending').length,
});

/**
 * Explicit requirements-review projections for traceability / runnable
 * acceptance / UI-UX flow. These project review asks onto the requirements
 * model and route missing information; they never render or deliver UI, run
 * tests or produce implementation artifacts.
 *
 * New in T11: each projected item carries the stable `code` from the runtime
 * check registry when the ask is a registered mapping, so a maintainer can join
 * a review item back to the manifest clause instead of parsing prose.
 */
export function projectRequirementReviews(model = {}) {
  const safeModel = model && typeof model === 'object' && !Array.isArray(model) ? model : {};
  const sources = array(safeModel.sources).filter(source => source && typeof source === 'object');
  const sourceIds = sources.map(source => source.id).filter(Boolean);
  const objects = requirementObjects(safeModel);
  const roles = array(safeModel.roles);
  const actions = array(safeModel.actions);
  const acceptance = array(safeModel.acceptance);
  const scenarios = array(safeModel.scenarios);
  const scenarioIds = new Set(scenarios.map(scenario => scenario?.id).filter(Boolean));

  // traceability -> clause traceability
  const traceability = [];
  if (!sources.length) traceability.push(projectionItem('traceability', {id: 'traceability:source-baseline', status: 'missing', route: 'genuine-question', message: 'No immutable requirement source exists; requirements cannot be traced before the user states them.'}));
  else for (const [index, source] of sources.entries()) {
    const mapped = objects.filter(entry => refsOf(entry.object).includes(source.id));
    traceability.push(projectionItem('traceability', {
      id: `traceability:source:${source.id}`,
      status: mapped.length ? 'mapped' : 'missing',
      route: mapped.length ? null : 'existing-source',
      path: `/sources/${index}`,
      objectIds: mapped.map(entry => entry.object.id).filter(Boolean),
      message: mapped.length ? `${mapped.length} model object(s) explicitly trace to ${source.id}.` : `No model object explicitly traces to ${source.id}; re-read the existing source before asking the user a new question.`,
    }));
  }
  const untraced = objects.filter(entry => !refsOf(entry.object).some(id => sourceIds.includes(id)));
  if (untraced.length) for (const entry of untraced) traceability.push(projectionItem('traceability', {
    id: `traceability:object:${entry.object.id || `${entry.collection}/${entry.index}`}`,
    code: 'TRACEABILITY_OBJECT_UNTRACED',
    status: 'missing',
    route: 'pending-interpretation',
    path: `/${entry.collection}/${entry.index}`,
    objectId: entry.object.id ?? null,
    message: `${entry.object.id || `/${entry.collection}/${entry.index}`} has no explicit source reference; a human must review the source interpretation. Template presence is not evidence and no mapping is inferred.`,
  }));
  else if (objects.length) traceability.push(projectionItem('traceability', {id: 'traceability:objects', status: 'mapped', message: `All ${objects.length} modeled objects carry explicit source references.`}));
  if (!acceptance.length) traceability.push(projectionItem('traceability', {id: 'traceability:test-mapping', status: 'missing', route: 'genuine-question', message: 'No acceptance criteria exist to map to tests.'}));
  else if (acceptance.every(item => array(item?.scenarioIds).length > 0 && array(item.scenarioIds).every(id => scenarioIds.has(id)))) traceability.push(projectionItem('traceability', {id: 'traceability:test-mapping', status: 'mapped', message: 'Each acceptance criterion names an existing scenario reference.'}));
  else traceability.push(projectionItem('traceability', {id: 'traceability:test-mapping', code: 'TRACEABILITY_TEST_MAPPING_MISSING', status: 'missing', route: 'pending-interpretation', message: 'Acceptance criteria do not all name existing scenarios; the clause-to-test mapping needs explicit human review before it can be trusted.'}));
  traceability.push(projectionItem('traceability', {id: 'traceability:downstream-artifacts', status: 'external-pending', route: 'external-verification-contract', external: true, message: 'Design links, code artifacts, test cases and release evidence are downstream contracts; none are delivered or verified at the requirements stage.'}));

  // runnable acceptance -> independent scenario contract
  const runnableAcceptance = [];
  const actionsWithoutRoles = actions.filter(action => array(action?.allowedRoles).length === 0).map(action => action?.id ?? null);
  const identityMapped = roles.length > 0 && actions.length > 0 && actionsWithoutRoles.length === 0;
  runnableAcceptance.push(projectionItem('runnable_acceptance', {
    id: 'runnable-acceptance:identity-and-gates',
    code: identityMapped ? null : 'RUNNABLE_ACCEPTANCE_IDENTITY_MISSING',
    status: identityMapped ? 'mapped' : 'missing',
    route: identityMapped ? null : 'genuine-question',
    message: identityMapped ? 'Roles and explicit action.allowedRoles establish the identity/refusal contract at spec level; refusal evidence is still external.' : (actionsWithoutRoles.length ? `Actions have no explicitly allowed roles: ${actionsWithoutRoles.join(', ')}. Who may perform them is a genuine question.` : 'No explicit roles/actions exist to state the identity and gate contract; this must be asked, not invented.'),
  }));
  const independentScenarioContract = acceptance.length > 0 && acceptance.every(item => array(item?.scenarioIds).length > 0 && array(item.scenarioIds).every(id => scenarioIds.has(id))) && scenarios.length > 0;
  runnableAcceptance.push(projectionItem('runnable_acceptance', {
    id: 'runnable-acceptance:independent-scenario-contract',
    code: independentScenarioContract ? null : 'RUNNABLE_ACCEPTANCE_SCENARIO_CONTRACT_MISSING',
    status: independentScenarioContract ? 'mapped' : 'external-pending',
    route: independentScenarioContract ? null : 'external-verification-contract',
    external: !independentScenarioContract,
    blocking: false,
    message: independentScenarioContract ? 'Acceptance criteria name explicit model scenarios; this is a declared contract, not independent acceptance evidence.' : 'No complete independent scenario contract exists; scenario and test evidence stay with the verification stage and are not claimed here.',
  }));
  runnableAcceptance.push(projectionItem('runnable_acceptance', {id: 'runnable-acceptance:r1-r7-external-evidence', status: 'external-pending', route: 'external-verification-contract', external: true, message: 'Runnable acceptance R1-R7 (start, persistence, main flow, refusals, audit, one-command verification) needs implementation plus independently executed evidence; this projection does not run or deliver tests.'}));

  // ui/ux flow -> interaction requirements
  const interaction = [];
  const journeyMapped = roles.length > 0 && actions.length > 0;
  interaction.push(projectionItem('ui_ux_flow', {id: 'ui-ux-flow:journey-actors', code: journeyMapped ? null : 'UI_UX_JOURNEY_MISSING', status: journeyMapped ? 'mapped' : 'missing', route: journeyMapped ? null : 'genuine-question', message: journeyMapped ? 'Roles and actions declare an explicit user-journey contract at requirements level.' : 'The primary user journey is not explicit; the acting role(s) must be answered by a human, not inferred from the template.'}));
  interaction.push(projectionItem('ui_ux_flow', {id: 'ui-ux-flow:forms', code: actions.length ? null : 'UI_UX_FORMS_MISSING', status: actions.length ? 'mapped' : 'missing', route: actions.length ? null : 'genuine-question', message: actions.length ? 'Action inputFields declare the form contract at requirements level; rendered forms are not delivered.' : 'No actions/forms are modeled; whether any forms are required is a genuine question.'}));
  const validationMapped = actions.some(action => action?.guard) || array(safeModel.constraints).length > 0;
  interaction.push(projectionItem('ui_ux_flow', {id: 'ui-ux-flow:validation', code: validationMapped ? null : 'UI_UX_VALIDATION_MISSING', status: validationMapped ? 'mapped' : 'missing', route: validationMapped ? null : 'genuine-question', message: validationMapped ? 'Guards/constraints record validation behavior at spec level.' : 'No action guard or constraint records validation behavior; what must be rejected is a genuine question.'}));
  interaction.push(projectionItem('ui_ux_flow', {id: 'ui-ux-flow:empty-error-states', status: 'manual', route: 'external-verification-contract', external: true, message: 'Empty/error states, accessibility and screens are not modeled by the executable requirements DSL; no product UI is delivered, rendered or accessibility-verified by this projection.'}));

  const groups = [
    {templateId: 'traceability', projectionKind: 'clause-traceability', record: projectionRecord('traceability'), items: traceability},
    {templateId: 'runnable_acceptance', projectionKind: 'independent-scenario-contract', record: projectionRecord('runnable_acceptance'), items: runnableAcceptance},
    {templateId: 'ui_ux_flow', projectionKind: 'interaction-requirements', record: projectionRecord('ui_ux_flow'), items: interaction},
  ].map(group => ({
    templateId: group.templateId,
    projectionKind: group.projectionKind,
    sourceRef: group.record?.sourceRef ?? null,
    sourceHash: group.record?.sourceHash ?? null,
    items: group.items,
    summary: projectionSummary(group.items),
  }));
  const items = groups.flatMap(group => group.items);
  return {
    schema: PROJECTION_SCHEMA,
    versions: {adapterVersion: ADAPTER_VERSION, projectionAdapterVersion: PROJECTION_ADAPTER_VERSION},
    templates: groups,
    items,
    summary: projectionSummary(items),
    claims: {
      executableObligations: false,
      automatesProductUi: false,
      automatesAllTests: false,
      productUiDelivered: false,
      testsDelivered: false,
      externalBusinessVerification: 'pending',
    },
    externalVerification: 'pending',
    diagnostics: [],
  };
}

// Codes that stay question obligations: a threshold, workload or procedure must
// be answered/agreed, never skipped to save tokens and never discharged by an
// external verification contract.
const QUALITY_QUESTION_CODES = new Set([
  'REQUIREMENTS_QUALITY_THRESHOLD_MISSING',
  'REQUIREMENTS_QUALITY_PROCEDURE_MISSING',
  'QUALITY_MEASUREMENT_CONTRACT_MISSING',
  'QUALITY_MEASUREMENT_WORKLOAD_MISSING',
  'QUALITY_MEASUREMENT_SETUP_MISSING',
  'QUALITY_MEASUREMENT_PROCEDURE_MISSING',
  'QUALITY_MEASUREMENT_SOURCE_MISSING',
]);
// Observation diagnostics are compile/repair gaps, not new business questions:
// the source already states the behavior, the model just fails to observe it.
const OBSERVATION_REPAIR_CODES = new Set([
  'REQUIREMENTS_ACCEPTANCE_OBSERVATION_MISSING',
  'REQUIREMENTS_LIST_READBACK_UNOBSERVED',
  'REQUIREMENTS_OBSERVATION_SLOT_UNMAPPED',
]);

function routeGap(gap, index, hasSources) {
  const code = String(gap?.code || '');
  const blocking = gap?.blocking === true;
  const templateId = gap?.templateId ?? null;
  const pathValue = gap?.path ?? null;
  const id = gap?.id || `${templateId || 'template'}:${code || 'unknown'}:${pathValue ?? index}`;
  if (QUALITY_QUESTION_CODES.has(code)) return {
    id, code, templateId, path: pathValue, blocking, route: 'genuine-question', skipped: false, qualityObligation: true,
    message: gap.message ?? 'A quality measurement threshold, workload or procedure is missing.',
    guidance: 'Quality thresholds, workload, setup and procedures must be answered/agreed explicitly. An external verification contract cannot discharge them and they must never be skipped to save tokens.',
  };
  if (OBSERVATION_REPAIR_CODES.has(code)) return {
    id, code, templateId, path: pathValue, blocking, route: hasSources ? 'existing-source' : 'genuine-question', skipped: false, repair: true,
    message: gap.message ?? 'The model does not yet observe a behavior the source states.',
    guidance: 'This is a compile/repair gap, not a new policy question: re-read the immutable source and map the observation (query/plan slot/scenario) explicitly before asking the user anything new.',
  };
  if (code === 'DOMAIN_BUSINESS_RULE_UNMODELED') return {
    id, code, templateId, path: pathValue, blocking, route: hasSources ? 'existing-source' : 'genuine-question', skipped: false, repair: true,
    message: gap.message ?? 'Business rules have no explicit guard/constraint surface.',
    guidance: 'Re-read the source; if a rule is really stated, it must enter as an explicit human-confirmed guard/constraint. Never infer the rule from the template.',
  };
  if (code === 'REQUIREMENTS_GOAL_MISSING' || code === 'REQUIREMENTS_ACCEPTANCE_MISSING' || code === 'REQUIREMENTS_ENTITY_BOUNDARY_MISSING') return {
    id, code, templateId, path: pathValue, blocking, route: 'genuine-question', skipped: false,
    message: gap.message ?? 'Required requirement information is missing.',
    guidance: 'Ask the human; the template or an existing source cannot be turned into this business fact.',
  };
  if (hasSources) return {
    id, code, templateId, path: pathValue, blocking, route: 'existing-source', skipped: false,
    message: gap.message ?? 'Template asks for information that may already exist in the immutable sources.',
    guidance: 'Re-read the existing immutable source and cite it explicitly before asking the user a new question; never infer the answer from template presence.',
  };
  return {
    id, code, templateId, path: pathValue, blocking, route: 'genuine-question', skipped: false,
    message: gap.message ?? 'Required requirement information is missing.',
    guidance: 'Ask the human; nothing is auto-filled from the template.',
  };
}

/**
 * Route missing template-review information to exactly one destination:
 * existing-source, genuine-question, pending-interpretation or
 * external-verification-contract. Nothing is skipped; blocking quality
 * measurement obligations stay blocking questions, while observation gaps are
 * routed as compile/repair gaps.
 */
export function routeTemplateMissingInformation(model = {}, gaps = []) {
  const safeModel = model && typeof model === 'object' && !Array.isArray(model) ? model : {};
  const sources = array(safeModel.sources).filter(source => source && typeof source === 'object');
  const hasSources = sources.length > 0;
  const items = array(gaps).map((gap, index) => routeGap(gap, index, hasSources));
  const routes = Object.fromEntries(MISSING_INFORMATION_ROUTES.map(route => [route, items.filter(item => item.route === route).map(item => item.id)]));
  return {
    schema: ROUTING_SCHEMA,
    items,
    routes,
    counts: Object.fromEntries(MISSING_INFORMATION_ROUTES.map(route => [route, routes[route].length])),
    sourceIds: sources.map(source => source.id).filter(Boolean),
    blockingCount: items.filter(item => item.blocking).length,
    skipped: items.filter(item => item.skipped),
    diagnostics: [],
    notes: [
      'Every missing item has exactly one route; the routing never deletes a quality threshold, workload, preparation or procedure obligation.',
      'external-verification-contract is used only for evidence that necessarily lives outside the requirements stage, never to skip a requirements question.',
      'Observation gaps are compile/repair gaps: the source already states the behavior, so re-read and map it instead of inventing a new question.',
    ],
  };
}

/**
 * Service-callable template runtime surface (T11 integration point).
 *
 * This is the one function service→agenda→compiler/context→UI→package should
 * call instead of only `assessRequirementTemplates`: it returns the executable
 * adapter assessment, the additional ask gaps (observation/query/plan-slot/
 * measurement contract), the review projections, the missing-information
 * routing and the compiled quality measurement contract.
 *
 * Wiring note (owned by T06): `service.mjs` still calls
 * `assessRequirementTemplates` directly; replacing that call with this function
 * and exposing `timeline.templateRuntime`/`pins.templateAskHash` is the
 * remaining integration step, deliberately not done here because service.mjs is
 * outside this task's write scope.
 */
export function evaluateRequirementTemplateRuntime(model = {}, {
  root = DEFAULT_TEMPLATE_ROOT,
  queryModule = null,
  qualityMeasurements = [],
  semanticPlans = null,
  presentationBindings = null,
  verifiedMeasurements = [],
} = {}) {
  const assessment = assessRequirementTemplates(model, {root});
  const qualityContract = compileQualityMeasurements(qualityMeasurements, {model, verifiedMeasurements});
  const asks = assessTemplateAskGaps(model, {queryModule, qualityMeasurements, semanticPlans, qualityContract});
  const reviews = projectRequirementReviews(model);
  const gaps = [...assessment.gaps, ...asks.gaps];
  const routing = routeTemplateMissingInformation(model, gaps);
  return {
    schema: RUNTIME_SCHEMA,
    versions: {
      adapterVersion: ADAPTER_VERSION,
      inventoryAdapterVersion: INVENTORY_ADAPTER_VERSION,
      askEvaluatorVersion: TEMPLATE_ASK_EVALUATOR_VERSION,
      projectionAdapterVersion: PROJECTION_ADAPTER_VERSION,
      qualityMeasurementSchema: QUALITY_MEASUREMENT_SCHEMA,
    },
    assessment,
    asks,
    reviews,
    qualityContract,
    routing,
    diagnostics: [...assessment.diagnostics, ...asks.diagnostics, ...qualityContract.diagnostics],
    claims: {
      templatesAskOnly: true,
      createsBusinessPolicy: false,
      executesWorkflow: false,
      executesGates: false,
      executesQueries: false,
      deliversProductUi: false,
      deliversTests: false,
      externalBusinessVerification: 'pending',
      realMeasurementExecuted: false,
    },
    warnings: [
      'Templates/adapters ask and diagnose only; every business policy still comes from immutable user sources, never from a template.',
      'The quality measurement contract is static: external measurement and business acceptance stay pending until independently executed.',
    ],
  };
}
