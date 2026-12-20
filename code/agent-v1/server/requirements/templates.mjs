// Explicit adapters for the generic model. These read the original Markdown as
// source snapshots; quotation/inventory fixture sidecars are not generic packs.
//
// T11 review of the seven requirement-stage templates (DESIGN §9.1):
// - requirement_engineering / domain_modeling / quality_attribute stay real
//   executable adapters (their existing obligations are unchanged);
// - traceability / runnable_acceptance / ui_ux_flow stay explicit review
//   projections (owned by template-manifest.mjs);
// - inventory_management moves from `unsupported-manual` to a source-constrained
//   adapter registered with its own adapter version, selection condition,
//   requiredInputs and per-clause mappings. Clauses that cannot be executed
//   structurally (warehouse model, supplier boundary, counting rule, request
//   idempotency and movement traceability) are kept
//   manual *and* reported as explicit `TEMPLATE_CLAUSE_UNSUPPORTED` gaps instead
//   of disappearing.
//
// Templates only ask questions. They never create business policy: a template
// ask can become a structural diagnostic, a query/observation obligation or an
// external measurement-contract gap, but a threshold, policy, rule or quality
// value must still come from the immutable user source.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { qualityMeasurementGaps } from './quality-measurement.mjs';

const DEFAULT_ROOT = fileURLToPath(new URL('../../../software_engineering_templates/', import.meta.url));
// Exported so the maintained template manifest can pin the exact adapter
// version and compare its own mapping table against the runtime one. Exporting
// metadata must not change assessRequirementTemplates behavior.
export const ADAPTER_VERSION = 'requirements-model/1';
// A new adapter starts at its own version; a semantic change to *its* mappings
// must bump this value and is detected as template-manifest drift.
export const INVENTORY_ADAPTER_VERSION = 'inventory-management-adapter/2';
export const REQUIRED_INPUTS_HEADING = '## Required Inputs / Expected Fields';
// Version of the additional template-ask evaluation (observation / measurement /
// structural diagnostics). It is pinned by the template manifest assessment so
// a changed rule version makes previous approvals/runs stale.
export const TEMPLATE_ASK_EVALUATOR_VERSION = 'requirements-template-ask/1';
// Where a template ask is allowed to land. A template ask that lands nowhere is
// a maintenance defect, not silently ignored.
export const TEMPLATE_ASK_DESTINATIONS = Object.freeze([
  'semantic-plan-slot',
  'query-observation',
  'structural-diagnostic',
  'external-measurement-contract',
  'review-projection',
  'manual',
]);
export const TEMPLATE_EVALUATORS = Object.freeze([
  'assessRequirementTemplates',
  'assessTemplateAskGaps',
  'projectRequirementReviews',
]);
// Source-constrained selection signals for the inventory adapter. They are a
// *selection* trigger only: matching text never creates a business fact.
export const INVENTORY_SOURCE_SIGNALS = Object.freeze(['inventory', 'stock', 'warehouse', 'receipt', 'issue', 'supplier', '库存', '仓库', '入库', '出库', '盘点', '供应商']);

const array = value => Array.isArray(value) ? value : [];
const present = value => typeof value === 'string' ? Boolean(value.trim()) : value !== undefined && value !== null;
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const escapePointer = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');

// ---------------------------------------------------------------------------
// Runtime check registry. Every mapping entry in the maintained manifest names
// the evaluator that produces its check code; the manifest validator refuses a
// mapping that is not backed by this table. This is what makes the template
// bytes/Markdown obligations actually participate in structural checks instead
// of only being described offline.
// ---------------------------------------------------------------------------
const check = (evaluator, templateIds, destination, options = {}) => Object.freeze({evaluator, templateIds: Object.freeze(templateIds), destination, blocking: options.blocking ?? false});
export const TEMPLATE_CHECK_REGISTRY = Object.freeze({
  // Existing executable adapters (unchanged runtime obligations).
  REQUIREMENTS_GOAL_MISSING: check('assessRequirementTemplates', ['requirement_engineering'], 'structural-diagnostic', {blocking: true}),
  REQUIREMENTS_STAKEHOLDER_UNSPECIFIED: check('assessRequirementTemplates', ['requirement_engineering'], 'structural-diagnostic'),
  REQUIREMENTS_BEHAVIOR_UNMODELED: check('assessRequirementTemplates', ['requirement_engineering'], 'structural-diagnostic'),
  REQUIREMENTS_ACCEPTANCE_MISSING: check('assessRequirementTemplates', ['requirement_engineering'], 'structural-diagnostic', {blocking: true}),
  REQUIREMENTS_QUALITY_SCOPE_UNSPECIFIED: check('assessRequirementTemplates', ['requirement_engineering'], 'structural-diagnostic'),
  REQUIREMENTS_ENTITY_BOUNDARY_MISSING: check('assessRequirementTemplates', ['domain_modeling'], 'structural-diagnostic', {blocking: true}),
  REQUIREMENTS_QUALITY_THRESHOLD_MISSING: check('assessRequirementTemplates', ['quality_attribute'], 'structural-diagnostic', {blocking: true}),
  REQUIREMENTS_QUALITY_PROCEDURE_MISSING: check('assessRequirementTemplates', ['quality_attribute'], 'structural-diagnostic', {blocking: true}),
  // Inventory adapter (new, source-constrained).
  INVENTORY_ITEM_CATALOG_UNMODELED: check('assessRequirementTemplates', ['inventory_management'], 'structural-diagnostic'),
  INVENTORY_STOCK_MOVEMENT_UNMODELED: check('assessRequirementTemplates', ['inventory_management'], 'structural-diagnostic'),
  INVENTORY_THRESHOLD_UNSPECIFIED: check('assessRequirementTemplates', ['inventory_management'], 'structural-diagnostic'),
  TEMPLATE_CLAUSE_UNSUPPORTED: check('assessRequirementTemplates', ['inventory_management'], 'manual'),
  // Additional ask evaluation: observation/query, plan-slot and measurement
  // contract destinations (new in T11).
  REQUIREMENTS_ACCEPTANCE_OBSERVATION_MISSING: check('assessTemplateAskGaps', ['requirement_engineering', 'runnable_acceptance'], 'query-observation'),
  REQUIREMENTS_LIST_READBACK_UNOBSERVED: check('assessTemplateAskGaps', ['requirement_engineering', 'runnable_acceptance'], 'query-observation'),
  REQUIREMENTS_OBSERVATION_SLOT_UNMAPPED: check('assessTemplateAskGaps', ['runnable_acceptance'], 'semantic-plan-slot'),
  DOMAIN_BUSINESS_RULE_UNMODELED: check('assessTemplateAskGaps', ['domain_modeling'], 'structural-diagnostic'),
  QUALITY_MEASUREMENT_CONTRACT_MISSING: check('assessTemplateAskGaps', ['requirement_engineering', 'quality_attribute'], 'external-measurement-contract', {blocking: true}),
  QUALITY_MEASUREMENT_WORKLOAD_MISSING: check('assessTemplateAskGaps', ['quality_attribute'], 'external-measurement-contract', {blocking: true}),
  QUALITY_MEASUREMENT_SETUP_MISSING: check('assessTemplateAskGaps', ['quality_attribute'], 'external-measurement-contract', {blocking: true}),
  QUALITY_MEASUREMENT_PROCEDURE_MISSING: check('assessTemplateAskGaps', ['quality_attribute'], 'external-measurement-contract', {blocking: true}),
  QUALITY_MEASUREMENT_SOURCE_MISSING: check('assessTemplateAskGaps', ['quality_attribute'], 'external-measurement-contract', {blocking: true}),
  // Review projections.
  TRACEABILITY_OBJECT_UNTRACED: check('projectRequirementReviews', ['traceability'], 'review-projection'),
  TRACEABILITY_TEST_MAPPING_MISSING: check('projectRequirementReviews', ['traceability'], 'review-projection'),
  RUNNABLE_ACCEPTANCE_IDENTITY_MISSING: check('projectRequirementReviews', ['runnable_acceptance'], 'review-projection'),
  RUNNABLE_ACCEPTANCE_SCENARIO_CONTRACT_MISSING: check('projectRequirementReviews', ['runnable_acceptance'], 'review-projection'),
  UI_UX_JOURNEY_MISSING: check('projectRequirementReviews', ['ui_ux_flow'], 'review-projection'),
  UI_UX_FORMS_MISSING: check('projectRequirementReviews', ['ui_ux_flow'], 'review-projection'),
  UI_UX_VALIDATION_MISSING: check('projectRequirementReviews', ['ui_ux_flow'], 'review-projection'),
});

const expressionReferencesField = (expression, fieldId, seen = new Set()) => {
  if (!expression || typeof expression !== 'object') return false;
  if (Array.isArray(expression)) return expression.some(item => expressionReferencesField(item, fieldId, seen));
  if (seen.has(expression)) return false;
  seen.add(expression);
  if (expression.op === 'field' && expression.id === fieldId) return true;
  return Object.values(expression).some(value => expressionReferencesField(value, fieldId, seen));
};
const sourceText = source => (plainObject(source) && typeof source.text === 'string' ? source.text : '');
const inventorySourceIds = model => new Set(
  array(model?.sources)
    .filter(source => plainObject(source) && typeof source.id === 'string' && INVENTORY_SOURCE_SIGNALS.some(signal => sourceText(source).toLowerCase().includes(signal.toLowerCase())))
    .map(source => source.id),
);

// This maintained table is the executable mapping, not a claim that Markdown
// paragraphs, workflow stages or all registered template packs are executable.
export const TEMPLATE_ADAPTERS = {
  requirement_engineering: {
    selected: () => true,
    sourceFields: ['business goal', 'stakeholders', 'functional requirements', 'nonfunctional requirements', 'acceptance criteria'],
    obligations: model => [
      ['/goals', array(model.goals).length > 0, 'REQUIREMENTS_GOAL_MISSING', 'What business outcome should this software achieve?', true],
      ['/roles', array(model.roles).length > 0, 'REQUIREMENTS_STAKEHOLDER_UNSPECIFIED', 'Who uses the software or depends on its outcome?', false],
      ['/actions', array(model.actions).length > 0, 'REQUIREMENTS_BEHAVIOR_UNMODELED', 'Would explicit behavioral actions help explain any requirement in this iteration?', false],
      ['/acceptance', array(model.acceptance).length > 0, 'REQUIREMENTS_ACCEPTANCE_MISSING', 'Which acceptance criteria establish accepted behavior?', true],
      ['/qualities', array(model.qualities).length > 0, 'REQUIREMENTS_QUALITY_SCOPE_UNSPECIFIED', 'Which quality attributes matter, or are none in scope for this iteration?', false],
    ],
  },
  domain_modeling: {
    selected: model => array(model.entities).length > 0,
    sourceFields: ['entities', 'business rules', 'relationships', 'state transitions', 'domain vocabulary'],
    obligations: model => array(model.entities).flatMap((entity, index) => [
      [`/entities/${index}/fields`, array(entity?.fields).length > 0, 'REQUIREMENTS_ENTITY_BOUNDARY_MISSING', `Which typed fields define ${entity?.name || entity?.id || 'this entity'}?`, true],
    ]),
  },
  quality_attribute: {
    selected: model => array(model.qualities).length > 0,
    sourceFields: ['reliability', 'performance', 'security', 'maintainability', 'usability', 'compatibility'],
    obligations: model => array(model.qualities).flatMap((quality, index) => [
      [`/qualities/${index}/target`, present(quality?.target), 'REQUIREMENTS_QUALITY_THRESHOLD_MISSING', `What measurement threshold defines ${quality?.id || 'this quality'}?`, true],
      [`/qualities/${index}/verification/procedure`, present(quality?.verification?.procedure), 'REQUIREMENTS_QUALITY_PROCEDURE_MISSING', `How will ${quality?.id || 'this quality'} be measured?`, true],
    ]),
  },
  // inventory_management was reported as `unsupported-manual` before T11. It is
  // now a source-constrained adapter: selected only when an immutable source
  // explicitly signals inventory/stock/warehouse/supplier content, and each of
  // its six Required Inputs clauses is either evaluated or reported as an
  // explicit unsupported clause gap. It never invents stock policy.
  inventory_management: {
    version: INVENTORY_ADAPTER_VERSION,
    selection: {kind: 'source-predicate', expression: 'a source text explicitly mentions inventory/stock/warehouse/movement/threshold/supplier/counting signals', terms: [...INVENTORY_SOURCE_SIGNALS]},
    selected: model => inventorySourceIds(model).size > 0,
    sourceFields: ['item catalog', 'warehouse', 'stock movement', 'threshold', 'supplier', 'counting rule'],
    manualClauses: [
      {source: 'warehouse', message: 'Which warehouse/location model applies (single store, multiple warehouses, transfers)? The template cannot infer the warehouse model from its own presence.'},
      {source: 'supplier', message: 'Is supplier-linked inventory in scope, and which supplier boundary must be modeled? Template presence is not a business answer.'},
      {source: 'counting rule', message: 'Which counting/reconciliation process applies (cycle count, period count, variance rule)? The template names the ask; the user/source supplies the rule.'},
      {source: 'idempotent stock requests', message: 'Are unique request IDs and replaying the original result for repeated replenishment/delivery requests in scope? The inventory template names this unsupported clause; the immutable user source must supply and confirm the policy.'},
      {source: 'stock movement traceability', message: 'Which order, request and batch references must trace each stock movement for reconciliation? This template clause remains manual; it does not create trace fields, behavior or accepted implementation evidence.'},
    ],
    obligations: model => [
      ['/entities', array(model.entities).some(entity => array(entity?.fields).length > 0), 'INVENTORY_ITEM_CATALOG_UNMODELED', 'Which typed item-catalog entity/fields model the stocked items? Stock tracking without an item boundary is a behavioral gap.', false],
      ['/actions', array(model.actions).some(action => array(action?.effects).length > 0), 'INVENTORY_STOCK_MOVEMENT_UNMODELED', 'Which commands record stock movements (receipt/issue/count) and write the stock fields?', false],
      ['/constraints', array(model.constraints).length > 0 || array(model.actions).some(action => action?.guard), 'INVENTORY_THRESHOLD_UNSPECIFIED', 'Which explicit threshold/policy (reorder point, alert rule, count variance) applies? The threshold must come from the user source, never from the template.', false],
    ],
  },
};

/**
 * Parse the exact bullets under `## Required Inputs / Expected Fields`.
 * Returns [] when the section is absent. Kept as one shared parser so the
 * runtime assessor and the maintained manifest detect the same field changes.
 */
export function readRequiredInputs(bytes) {
  const source = (Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes))).toString('utf8');
  const section = source.split(REQUIRED_INPUTS_HEADING)[1]?.split('\n## ')[0] || '';
  return section.split(/\r?\n/).filter(line => line.startsWith('- ')).map(line => line.slice(2).trim());
}

/** Read selected local templates and project their explicitly supported asks. */
export function assessRequirementTemplates(model, { root = DEFAULT_ROOT } = {}) {
  model = model && typeof model === 'object' && !Array.isArray(model) ? model : {};
  const selected = [];
  const gaps = [];
  const diagnostics = [];
  for (const [id, adapter] of Object.entries(TEMPLATE_ADAPTERS)) {
    if (!adapter.selected(model)) continue;
    const filename = `${id}_template.md`;
    let bytes;
    try {
      bytes = fs.readFileSync(path.join(root, filename));
    } catch (error) {
      diagnostics.push({ code: 'REQUIREMENTS_TEMPLATE_SOURCE_MISSING', severity: 'error', path: `/${id}`, templateId: id, message: `Cannot read template source ${filename}: ${error.code || 'read failed'}` });
      continue;
    }
    const adapterVersion = adapter.version ?? ADAPTER_VERSION;
    selected.push({ id, version: 'source_snapshot', adapterVersion, contentHash: createHash('sha256').update(bytes).digest('hex'), sourceRef: `software_engineering_templates/${filename}` });
    const sourceFields = readRequiredInputs(bytes);
    if (adapter.sourceFields.length !== sourceFields.length || !adapter.sourceFields.every(field => sourceFields.includes(field))) {
      diagnostics.push({ code: 'REQUIREMENTS_TEMPLATE_ADAPTER_UNSUPPORTED', severity: 'error', path: `/${id}`, templateId: id, message: `The ${id} input fields changed; its explicit ${adapterVersion} adapter requires review.` });
      continue;
    }
    for (const [pointer, satisfied, code, message, blocking] of adapter.obligations(model)) {
      if (!satisfied) gaps.push({ code, path: pointer, message, blocking, templateId: id });
    }
    // Unsupported clauses are explicit gaps; they are never silently dropped.
    for (const clause of array(adapter.manualClauses)) gaps.push({
      code: 'TEMPLATE_CLAUSE_UNSUPPORTED',
      path: `/${id}/clauses/${escapePointer(clause.source)}`,
      message: clause.message,
      blocking: false,
      templateId: id,
      clause: clause.source,
      destination: 'manual',
    });
  }
  const questions = gaps.map(({ code, path: pointer, message, blocking, templateId, clause, destination }) => ({ id: `${templateId}:${code}:${pointer}`, path: pointer, question: message, blocking, templateId, ...(clause ? {clause} : {}), ...(destination ? {destination} : {}) }));
  return { selected, gaps, questions, suggestions: [], diagnostics };
}

// ---------------------------------------------------------------------------
// Additional template-ask evaluation (T11).
//
// These are the asks that are *not* simple model-field presence checks:
// every core behavior needs an observation, a persisted list needs list
// read-back, a quality ask needs an external measurement contract, domain rules
// need explicit guards/constraints, and the observation must be bound to the
// readable `observes` plan slot (T03's schema) instead of a free-text summary.
// ---------------------------------------------------------------------------
const askGap = (templateId, code, fields) => ({
  templateId,
  code,
  destination: TEMPLATE_CHECK_REGISTRY[code]?.destination ?? 'structural-diagnostic',
  blocking: TEMPLATE_CHECK_REGISTRY[code]?.blocking ?? false,
  path: fields.path ?? '',
  message: fields.message,
  ...fields,
});
const askQuestions = gaps => gaps.map(gap => ({
  id: `${gap.templateId}:${gap.code}:${gap.path || gap.qualityId || gap.objectId || ''}`,
  path: gap.path ?? null,
  question: gap.message,
  blocking: gap.blocking,
  templateId: gap.templateId,
  code: gap.code,
  destination: gap.destination,
  ...(gap.planSlot ? {planSlot: gap.planSlot, targetKind: gap.targetKind} : {}),
}));

/**
 * Evaluate the additional template asks that map to plan slots, query
 * observations, structural diagnostics or external measurement contracts.
 *
 * `qualityMeasurements` are `aisep-rdl-quality-measurement/1` entries (or
 * drafts); `qualityContract` may be the compile result of
 * `quality-measurement.mjs`. `semanticPlans` is optional: when supplied (even as
 * `[]`) the `observes` slot binding is evaluated, otherwise it is only reported
 * as not evaluated.
 */
export function assessTemplateAskGaps(model = {}, {
  queryModule = null,
  qualityMeasurements = [],
  semanticPlans = null,
  qualityContract = null,
} = {}) {
  const safeModel = plainObject(model) ? model : {};
  const gaps = [];
  const diagnostics = [];
  const selectedAdapters = Object.entries(TEMPLATE_ADAPTERS).filter(([, adapter]) => adapter.selected(safeModel)).map(([id]) => id);
  const selectedReviewTemplates = ['traceability', 'runnable_acceptance', 'ui_ux_flow'];
  const requirementEngineering = selectedAdapters.includes('requirement_engineering');
  const runnableAcceptance = selectedReviewTemplates.includes('runnable_acceptance');
  const domainModeling = selectedAdapters.includes('domain_modeling');
  const qualityAttribute = selectedAdapters.includes('quality_attribute');

  // 1. Acceptance criteria need an executable scenario observation, not just text.
  if (requirementEngineering || runnableAcceptance) {
    const scenarioIds = new Set(array(safeModel.scenarios).filter(plainObject).map(scenario => scenario.id));
    for (const [index, criterion] of array(safeModel.acceptance).entries()) {
      if (!plainObject(criterion)) continue;
      const refs = array(criterion.scenarioIds).filter(ref => scenarioIds.has(ref));
      if (!refs.length) gaps.push(askGap('requirement_engineering', 'REQUIREMENTS_ACCEPTANCE_OBSERVATION_MISSING', {
        path: `/acceptance/${index}`,
        objectId: criterion.id ?? null,
        planSlot: 'observes',
        targetKind: 'scenario',
        message: `Acceptance ${criterion.id || `#${index}`} has no existing scenario observation; text alone does not establish that each core behavior is observable.`,
      }));
    }
  }

  // 2. A persisted, command-written list must have list read-back (a query whose
  //    typed source reads the list field, or a scenario expectation observing it).
  const queries = array(queryModule?.queries).filter(plainObject);
  const observedQueriesByField = new Map();
  for (const query of queries) {
    for (const entity of array(safeModel.entities)) {
      for (const field of array(entity?.fields)) {
        if (plainObject(field) && typeof field.id === 'string' && expressionReferencesField(query.source, field.id)) {
          if (!observedQueriesByField.has(field.id)) observedQueriesByField.set(field.id, []);
          observedQueriesByField.get(field.id).push(query.id);
        }
      }
    }
  }
  const listReadbackNeeds = [];
  for (const [entityIndex, entity] of array(safeModel.entities).entries()) {
    for (const [fieldIndex, field] of array(entity?.fields).entries()) {
      if (!plainObject(field) || field.valueType?.kind !== 'list') continue;
      const written = array(safeModel.actions).some(action => array(action?.effects).some(effect => effect?.fieldId === field.id));
      if (!written) continue;
      const queryObservers = observedQueriesByField.get(field.id) ?? [];
      const scenarioObservation = array(safeModel.scenarios).some(scenario => array(scenario?.steps).some(step => plainObject(step?.expect?.state) && Object.hasOwn(step.expect.state, field.id)));
      const need = {fieldId: field.id, path: `/entities/${entityIndex}/fields/${fieldIndex}`, queryObservers, scenarioObservation};
      listReadbackNeeds.push(need);
      if (queryObservers.length || scenarioObservation) continue;
      gaps.push(askGap('runnable_acceptance', 'REQUIREMENTS_LIST_READBACK_UNOBSERVED', {
        path: need.path,
        objectId: field.id,
        planSlot: 'observes',
        targetKind: 'query',
        message: `${field.id} is written by a command but no query reads it back and no scenario observes it; "save the value" and "list read-back" are separate observation obligations.`,
      }));
    }
  }
  // 3. When the composed semantic plans are available, the observation has to be
  //    bound to the readable `observes` slot (a query target), not only implied.
  if (runnableAcceptance && Array.isArray(semanticPlans)) {
    const observesQueryIds = new Set(array(semanticPlans).flatMap(plan => array(plan?.mappings).filter(mapping => mapping?.slot === 'observes' && mapping?.targetKind === 'query').map(mapping => mapping.objectId)));
    for (const need of listReadbackNeeds) {
      if (need.queryObservers.some(queryId => observesQueryIds.has(queryId))) continue;
      gaps.push(askGap('runnable_acceptance', 'REQUIREMENTS_OBSERVATION_SLOT_UNMAPPED', {
        path: need.path,
        objectId: need.fieldId,
        planSlot: 'observes',
        targetKind: 'query',
        message: `${need.fieldId} read-back has no readable semantic-plan observes mapping to a query target; the observation capability is not reviewable as a plan slot.`,
      }));
    }
  }

  // 4. Domain business rules need an explicit structural surface (guard or constraint).
  if (domainModeling) {
    const hasRuleSurface = array(safeModel.constraints).length > 0 || array(safeModel.actions).some(action => action?.guard);
    if (!hasRuleSurface) gaps.push(askGap('domain_modeling', 'DOMAIN_BUSINESS_RULE_UNMODELED', {
      path: '/constraints',
      planSlot: 'exceptions',
      targetKind: 'invariant',
      message: 'The domain-modeling template asks for business rules, but the model has no guard or constraint surface; rule text must enter through explicit human-confirmed guards/constraints, never through the template.',
    }));
  }

  // 5. Quality asks terminate in the external measurement contract: a declared
  //    quality without workload/setup/procedure is a measurement-contract gap.
  if (qualityAttribute || array(safeModel.qualities).length) {
    const measurementGaps = qualityContract?.gaps ?? qualityMeasurementGaps({model: safeModel, measurements: qualityMeasurements}).gaps;
    for (const gap of measurementGaps) gaps.push(askGap('quality_attribute', gap.code, {...gap, blocking: gap.blocking ?? true}));
  }

  const byDestination = Object.fromEntries(TEMPLATE_ASK_DESTINATIONS.map(destination => [destination, gaps.filter(gap => gap.destination === destination).map(gap => gap.code)]));
  const byTemplate = Object.fromEntries(safeModel && Object.keys(TEMPLATE_ADAPTERS).concat(selectedReviewTemplates).map(templateId => [templateId, gaps.filter(gap => gap.templateId === templateId).length]));
  return {
    schema: 'aisep-rdl-template-ask-gaps/1',
    version: TEMPLATE_ASK_EVALUATOR_VERSION,
    selected: [...selectedAdapters, ...selectedReviewTemplates],
    evaluatedDestinations: TEMPLATE_ASK_DESTINATIONS,
    queriesObserved: [...observedQueriesByField.entries()].map(([fieldId, queryIds]) => ({fieldId, queryIds})),
    gaps,
    questions: askQuestions(gaps),
    byDestination,
    byTemplate,
    diagnostics,
    claims: {
      templatesAskOnly: true,
      createsBusinessPolicy: false,
      executesQueries: false,
      externalMeasurementDelivered: false,
      externalBusinessVerification: 'pending',
    },
  };
}
