import {firstDenial} from './denial-messages.mjs';
// space/drafting/draft-compiler.mjs — 把领域草稿确定性展开为完整 `aisep-rdl-space/1`（LLM-CONTRACT §3）。
//
// 固定生成规则：背景模型来自草稿；stage/observer/trajectory/seeds/module/stageContracts/
// final checklist 全部由本模块按固定 ID 规则生成，LLM 不能直接给这些对象命名。
// `compileDraft` 不抛异常：草稿问题返回 `diagnostics`，输出空间仍交给 draft-gate 复核。
import {createHash} from 'node:crypto';
import {roleAudience} from './role-audience.mjs';

import {canonicalHash} from '../../identity.mjs';
import {MAX_TRAJECTORY_OBSERVATIONS, SPACE_KERNEL, SPACE_SCHEMA, isSafeSpaceId, spaceIdentity, validateSpace} from '../schema.mjs';
import {
  DEFAULT_DRAFT_HOLE_TARGET_STAGE,
  DRAFT_ROLE_EXTENSION_KEYS,
  DRAFT_TARGET_STAGE_IDS,
  assignDraftSourceIds,
  clauseSourceIds,
  compileExpression,
  defaultClauseTargetStage,
  deriveDraftAccessMatrix,
  splitInputClauses,
  fieldValueType,
  firstFieldId,
  validateDraft,
} from './draft-schema.mjs';
import {normalizeConfigConditions} from './draft-config.mjs';
import {KNOWLEDGE_MODULES, buildKnowledgeInstances, buildKnowledgeObservers, knowledgeFactSlug, knowledgeObligationIds} from './knowledge-catalog.mjs';

export const DRAFT_COMPILER_VERSION = 'aisep-rdl-draft-compiler/1';
export {KNOWLEDGE_MODULES};

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const arrayOf = value => (Array.isArray(value) ? value : []);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

function slugify(value, fallback = '') {
  const text = String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return text || fallback;
}
const tailOf = id => {
  const parts = String(id).split('.');
  return parts[parts.length - 1] || String(id);
};
const upperCamel = kebab => kebab.split('-').filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join('') || 'Fragment';
const uniqueSlug = (base, used) => {
  let candidate = base || 'item';
  let counter = 2;
  while (used.has(candidate)) candidate = `${base || 'item'}-${counter++}`;
  used.add(candidate);
  return candidate;
};
const uniqueList = values => [...new Set(values)];
const ACCESS_OPERATION_ORDER = ['read', 'create', 'update', 'delete'];
const sortAccessOperations = operations => [...new Set(operations)].sort((left, right) => ACCESS_OPERATION_ORDER.indexOf(left) - ACCESS_OPERATION_ORDER.indexOf(right));

// v4：Role 扩展 / Presentation 的规范化（固定顺序，保证同草稿+同 manifest 的编译结果确定）。
const normalizeRecordRules = rules => rules.map(rule => ({
  entityId: rule.entityId,
  operations: sortAccessOperations(rule.operations),
  scope: rule.scope.kind === 'all' ? {kind: 'all'} : rule.scope.kind === 'allOf'
    ? {kind: 'allOf', clauses: rule.scope.clauses.map(clause => ({kind: clause.kind, fieldId: clause.fieldId,
      ...(clause.rowField ? {rowField: structuredClone(clause.rowField)} : {})}))}
    : {kind: rule.scope.kind, fieldId: rule.scope.fieldId,
      ...(rule.scope.rowField ? {rowField: structuredClone(rule.scope.rowField)} : {})},
})).sort((left, right) => compareUnits(left.entityId, right.entityId) || compareUnits(left.scope.kind, right.scope.kind) || compareUnits(left.scope.fieldId ?? '', right.scope.fieldId ?? ''));
const normalizeRoleExtensions = role => ({
  ...(Array.isArray(role.odooGroups) && role.odooGroups.length ? {odooGroups: [...new Set(role.odooGroups)].sort(compareUnits)} : {}),
  ...(typeof role.userType === 'string' ? {userType: role.userType} : {}),
  ...(typeof role.privilege === 'string' ? {privilege: role.privilege} : {}),
  ...(Array.isArray(role.recordRules) && role.recordRules.length ? {recordRules: normalizeRecordRules(role.recordRules)} : {}),
});
const sortedBindings = bindings => [...bindings].sort((left, right) => compareUnits(String(left.ref), String(right.ref)) || compareUnits(String(left.id), String(right.id)));
const sortRoleIds = roleIds => [...roleIds].sort(compareUnits);
/** v4 presentation.odoo：只保留声明过且非空的绑定种类；每类按 (ref,id) 固定排序。 */
const normalizePresentationOdoo = odoo => {
  if (!isPlainObject(odoo)) return null;
  const normalized = {};
  if (Array.isArray(odoo.menus) && odoo.menus.length) normalized.menus = sortedBindings(odoo.menus).map(menu => ({
    id: menu.id,
    ref: menu.ref,
    ...(typeof menu.entityId === 'string' ? {entityId: menu.entityId} : {}),
    ...(Array.isArray(menu.roles) && menu.roles.length ? {roles: sortRoleIds(menu.roles)} : {}),
    ...(typeof menu.actionRef === 'string' ? {actionRef: menu.actionRef} : {}),
  }));
  if (Array.isArray(odoo.actions) && odoo.actions.length) normalized.actions = sortedBindings(odoo.actions).map(action => ({
    id: action.id,
    ref: action.ref,
    entityId: action.entityId,
    ...(typeof action.variant === 'string' ? {variant: action.variant} : {}),
    ...(typeof action.mode === 'string' ? {mode: action.mode} : {}),
    ...(Array.isArray(action.roles) && action.roles.length ? {roles: sortRoleIds(action.roles)} : {}),
    ...(typeof action.queryId === 'string' ? {queryId: action.queryId} : {}),
  }));
  if (Array.isArray(odoo.views) && odoo.views.length) normalized.views = sortedBindings(odoo.views).map(view => ({
    id: view.id,
    ref: view.ref,
    entityId: view.entityId,
    type: view.type,
    primary: view.primary === true,
  }));
  if (Array.isArray(odoo.reports) && odoo.reports.length) normalized.reports = sortedBindings(odoo.reports).map(report => ({
    id: report.id,
    ref: report.ref,
    entityId: report.entityId,
    format: report.format,
    ...(Array.isArray(report.roles) && report.roles.length ? {roles: sortRoleIds(report.roles)} : {}),
  }));
  return Object.keys(normalized).length ? normalized : null;
};

/** Resolve the complete authored assignment before mapping selected options to compiled alternatives. */
export function resolveDraftProposedOptions(draftHoles) {
  const selected = draftHoles.map(hole => {
    if (!hole?.defaultOptionBasis) return null;
    const optionIndex = arrayOf(hole.options).findIndex(option => option?.id === hole.defaultOptionId);
    return optionIndex < 0 ? null : {hole, optionIndex, option: hole.options[optionIndex]};
  });
  return selected.some(choice => choice === null) ? null : selected;
}

/**
 * Compile a validated draft into a complete requirement space.
 * @param {object} draft
 * @param {{now?: string}} [options]
 * @returns {{space: object|null, warnings: array, identity: object|null, diagnostics: array}}
 */
export function compileDraft(draft, {now, trustedSources = null} = {}) {
  const validation = validateDraft(draft, trustedSources ? {trustedSources} : {});
  if (!validation.valid) return {space: null, warnings: [], identity: null, diagnostics: validation.diagnostics};
  const diagnostics = [];
  const warnings = [];
  const draftHoles = arrayOf(draft.holes).map(hole => Object.hasOwn(hole, 'targetStage')
    ? hole : {...hole, targetStage: DEFAULT_DRAFT_HOLE_TARGET_STAGE});
  const at = typeof now === 'string' && now.length ? now : new Date().toISOString();
  const fail = (code, objectId, path, message) => diagnostics.push({code, objectId: objectId || '', path: path || '', message, severity: 'error'});

  // ---- 来源与命名 ----------------------------------------------------------
  const sources = assignDraftSourceIds(draft.sources);
  const sourceIds = sources.map(source => source.id);
  const spaceSlug = slugify(draft.domain || draft.title, '');
  const resolvedSlug = spaceSlug || `generated-${canonicalHash({title: draft.title}).slice(0, 6)}`;
  if (!spaceSlug) warnings.push({code: 'DRAFT_SPACE_ID_FALLBACK', message: `The title/domain cannot produce an ASCII slug; using ${resolvedSlug}`, path: '/title'});
  const spaceId = `space.llm.${resolvedSlug}`;
  const scopeId = `scope.${resolvedSlug}`;
  const canonicalNarrative = arrayOf(draft.clauses).some(clause => Array.isArray(clause.objectRefs));
  const narrative = (english, legacy) => canonicalNarrative ? english : legacy;

  // ---- P0-1 来源台账（P0-CONTRACT §2.2）：分句 / 来源义务 / 覆盖率 -------------
  let sourceLedger = null;
  if (typeof draft.inputText === 'string' && draft.inputText.length && Array.isArray(draft.clauses) && draft.clauses.length) {
    const split = splitInputClauses(draft.inputText);
    const ledgerClauses = split.map((entry, index) => ({
      id: `clause.${index + 1}`,
      text: entry.text,
      start: entry.start,
      end: entry.end,
      sourceIds: clauseSourceIds(sources, entry.text),
      obligationIds: [`source-obligation.${index + 1}`],
    }));
    const ledgerObligations = draft.clauses.map((clause, index) => {
      const ledgerClause = ledgerClauses[index];
      if (!ledgerClause) return null;
      const targetStage = clause.targetStage ?? defaultClauseTargetStage(clause.kind);
      const obligationText = typeof clause.interpretation === 'string' && clause.interpretation.trim().length
        ? clause.interpretation.trim()
        : ledgerClause.text;
      return {
        id: `source-obligation.${index + 1}`,
        clauseId: ledgerClause.id,
        kind: clause.kind,
        text: obligationText,
        ...(Array.isArray(clause.objectRefs) ? {objectRefs: clause.objectRefs.map(id => id === 'scope' ? scopeId : id)} : {}),
        targetStageId: DRAFT_TARGET_STAGE_IDS[targetStage],
        basis: [...ledgerClause.sourceIds],
        status: 'pending_review',
        reviewedAt: null,
        reviewer: null,
        note: '',
      };
    }).filter(Boolean);
    const uncovered = ledgerClauses.filter(clause => clause.sourceIds.length === 0).map(clause => clause.id);
    const coverage = {
      totalClauses: ledgerClauses.length,
      coveredClauses: ledgerClauses.length - uncovered.length,
      uncoveredClauseIds: uncovered,
    };
    const inputTextHash = createHash('sha256').update(draft.inputText, 'utf8').digest('hex');
    sourceLedger = {
      schema: 'aisep-rdl-source-ledger/1',
      inputTextHash,
      clauses: ledgerClauses,
      obligations: ledgerObligations,
      coverage,
      coverageHash: canonicalHash({inputTextHash, clauses: ledgerClauses, obligations: ledgerObligations}),
    };
    for (const clause of ledgerClauses) {
      if (!clause.sourceIds.length) warnings.push({code: 'DRAFT_SOURCE_COVERAGE_INCOMPLETE', message: `Clause ${clause.id} has no source coverage`, path: `/sourceLedger/clauses/${clause.id}`});
    }
  }

  // ---- 字段 / 动作索引 -----------------------------------------------------
  const fieldIndex = new Map();
  const entities = [];
  for (const entity of arrayOf(draft.entities)) {
    const fields = [];
    for (const field of arrayOf(entity.fields)) {
      const meta = {
        id: field.id,
        name: field.name,
        entityId: entity.id,
        type: field.type,
        unit: field.type === 'integer' ? (field.unit ?? '1') : undefined,
        element: Array.isArray(field.element?.fields) ? field.element.fields : undefined,
        valueType: fieldValueType(field.type, field.unit, field.element?.fields),
        default: field.default,
        minimum: field.minimum,
        sourceIds: Array.isArray(field.sourceIds) ? field.sourceIds : undefined,
      };
      fieldIndex.set(field.id, meta);
      fields.push(meta);
    }
    entities.push({id: entity.id, name: entity.name, fields, ...(typeof entity.odooModel === 'string' ? {odooModel: entity.odooModel} : {})});
  }
  const actionIndex = new Map();
  const inputFieldIndex = new Map();
  for (const action of arrayOf(draft.actions)) {
    const inputs = new Map();
    for (const input of arrayOf(action.inputFields)) {
      inputs.set(input.id, {
        id: input.id,
        name: input.name,
        type: input.type,
        unit: input.type === 'integer' ? (input.unit ?? '1') : undefined,
        valueType: fieldValueType(input.type, input.unit, input.element?.fields),
        minimum: input.minimum,
      });
      inputFieldIndex.set(input.id, inputs.get(input.id));
    }
    actionIndex.set(action.id, {...action, inputs});
  }
  const roles = arrayOf(draft.roles);
  // v4 特性出现时才写入扩展键/访问矩阵：旧草稿（无扩展字段）编译结果逐字节不变。
  const usesV4RoleExtensions = roles.some(role => DRAFT_ROLE_EXTENSION_KEYS.some(key => Object.hasOwn(role ?? {}, key)));
  const presentationOdoo = normalizePresentationOdoo(draft.presentation?.odoo);
  const derivedAccess = usesV4RoleExtensions
    ? deriveDraftAccessMatrix({actions: arrayOf(draft.actions), queries: arrayOf(draft.queries), fields: fieldIndex})
    : [];

  const compileAst = (dsl, options) => {
    const result = compileExpression(dsl, options);
    if (result.diagnostics.length) { diagnostics.push(...result.diagnostics); return null; }
    return result.ast;
  };
  const appendRecordTargetFor = (fields, fieldId) => {
    const field = fields.get(fieldId);
    const valueType = field?.valueType ?? (field ? fieldValueType(field.type, field.unit, field.element) : null);
    return valueType?.kind === 'list' && valueType.elementType?.kind === 'record'
      ? {fieldId, elementType: valueType.elementType}
      : null;
  };
  const compileEffectAst = (dsl, {fields, inputs, path, objectId, targetFieldId}) => compileAst(dsl, {
    fields,
    inputs,
    path,
    objectId,
    appendRecordTarget: appendRecordTargetFor(fields, targetFieldId),
  });
  const sourceRefsFor = ids => (Array.isArray(ids) && ids.length ? ids : sourceIds);
  const v2Field = field => ({ // v2 field object; defaults are not part of the v2 field
    id: field.id,
    name: field.name ?? tailOf(field.id),
    valueType: field.valueType ?? fieldValueType(field.type, field.unit, field.element),
    nullable: false,
    nonEmpty: false,
    sourceRefs: sourceRefsFor(field.sourceIds),
  });

  const withInputLimits = (guard, inputs) => {
    const limits = [...inputs.values()].filter(input => Number.isSafeInteger(input.minimum)).map(input => ({
      op: 'compare', operator: 'gte', left: {op: 'field', id: input.id},
      right: {op: 'literal', valueType: input.valueType, value: input.minimum},
    }));
    if (!limits.length) return guard;
    if (guard) limits.push(guard);
    return limits.length === 1 ? limits[0] : {op: 'all', args: limits};
  };

  // ---- base.model ---------------------------------------------------------
  const baseEntities = entities.map(entity => ({
    id: entity.id,
    name: entity.name ?? tailOf(entity.id),
    sourceRefs: [...sourceIds],
    fields: entity.fields.map(field => v2Field(field)),
    ...(typeof entity.odooModel === 'string' ? {odooModel: entity.odooModel} : {}),
  }));
  const baseActions = arrayOf(draft.actions).map(action => {
    const inputs = actionIndex.get(action.id).inputs;
    const inputMap = new Map([...inputs.values()].map(input => [input.id, input]));
    const astFields = new Map([...fieldIndex].map(([id, field]) => [id, field]));
    const guard = action.guard ? compileAst(action.guard, {fields: astFields, inputs: inputMap, path: `/actions/${action.id}/guard`, objectId: action.id}) : null;
    const effects = [];
    for (const effect of arrayOf(action.effects)) {
      const ast = compileEffectAst(effect.expr, {fields: astFields, inputs: inputMap, path: `/actions/${action.id}/effects`, objectId: action.id, targetFieldId: effect.fieldId});
      if (ast) effects.push({fieldId: effect.fieldId, value: ast});
    }
    return {
      id: action.id,
      name: action.name ?? tailOf(action.id),
      entityId: action.entityId,
      sourceRefs: [...sourceIds],
      inputFields: [...inputs.values()].map(input => v2Field(input)),
      allowedRoles: [...arrayOf(action.allowedRoles)],
      guard: withInputLimits(guard, inputs),
      ...(action.denialMessages ? {notices:[firstDenial(guard,action.denialMessages)]} : action.notices?.length ? {notices: action.notices.map((notice, index) => ({status: notice.status,
        condition: notice.condition === null ? null : compileAst(notice.condition, {fields: astFields, inputs: inputMap,
          path: `/actions/${action.id}/notices/${index}/condition`, objectId: action.id}),
        message: {op: 'literal', valueType: {kind: 'text'}, value: notice.message},
      }))} : {}),
      effects,
    };
  });
  const baseConstraints = arrayOf(draft.invariants).map(invariant => {
    const ast = compileAst(invariant.condition, {fields: fieldIndex, inputs: new Map(), path: `/invariants/${invariant.id}/condition`, objectId: invariant.id});
    const fieldId = ast ? firstFieldId(ast) : null;
    const entityId = fieldId ? fieldIndex.get(fieldId)?.entityId : null;
    if (!entityId) fail('DRAFT_INVARIANT_FIELD_REQUIRED', invariant.id, `/invariants/${invariant.id}`, "An invariant must reference a declared field to infer its owning entity");
    return {
      id: invariant.id,
      text: invariant.text ?? tailOf(invariant.id),
      entityId,
      condition: ast,
      sourceRefs: [...sourceIds],
    };
  });
  if (diagnostics.length) return {space: null, warnings, identity: null, diagnostics};

  // ---- 能力 / 政策事实（含 knowledge 自动能力） ---------------------------
  const baseCapabilities = [];
  const knownCapabilityIds = new Set();
  for (const capability of arrayOf(draft.capabilities)) {
    if (knownCapabilityIds.has(capability.id)) continue;
    knownCapabilityIds.add(capability.id);
    baseCapabilities.push({
      id: capability.id,
      kind: capability.kind,
      ...(Object.hasOwn(capability, 'targetId') ? {targetId: capability.targetId} : {}),
      ...(Object.hasOwn(capability, 'fact') ? {fact: capability.fact} : {}),
      ...(Object.hasOwn(capability, 'audience') ? {audience: capability.audience} : {}),
      basis: [...sourceIds],
    });
  }
  const basePolicyFacts = arrayOf(draft.policyFacts).map(fact => ({
    name: fact.name,
    value: fact.value,
    sourceId: fact.sourceId ?? sourceIds[0],
    ...(typeof fact.axisId === 'string' ? {axisId: fact.axisId} : {}),
    basis: [...sourceIds],
  }));
  const draftCapabilityIndex = new Map(arrayOf(draft.capabilities).map(capability => [capability.id, capability]));
  const knowledge = buildKnowledgeInstances(draft, {sources, fields: fieldIndex, capabilities: draftCapabilityIndex});
  warnings.push(...knowledge.warnings);
  for (const capability of knowledge.capabilities) {
    if (knownCapabilityIds.has(capability.id)) continue;
    knownCapabilityIds.add(capability.id);
    baseCapabilities.push({...capability, basis: [...arrayOf(capability.basis).length ? capability.basis : sourceIds]});
  }

  // ---- 默认值 -------------------------------------------------------------
  const defaults = {};
  for (const [fieldId, field] of fieldIndex) {
    if (Object.hasOwn(field, 'default') && field.default !== undefined) defaults[fieldId] = structuredClone(field.default);
    else if (field.type === 'integer') defaults[fieldId] = 0;
    else if (field.type === 'bool') defaults[fieldId] = false;
    else if (field.type === 'list') defaults[fieldId] = [];
    else defaults[fieldId] = '';
  }
  // Fixture overrides belong only to their trajectory, never the model defaults.
  // scenarioDefs applies them below and ignores legacy trajectory data when scenarios exist.
  const modelFieldIds = new Set(fieldIndex.keys());
  for (const fieldId of Object.keys(defaults)) if (!modelFieldIds.has(fieldId)) delete defaults[fieldId];

  // ---- 轨迹 / 多场景（P0-2：scenarios 提供时优先） -------------------------
  const overlayActionDefs = new Map();
  for (const hole of draftHoles) {
    for (const option of arrayOf(hole.options)) {
      for (const actionDef of arrayOf(option.overlay?.actions)) {
        if (isPlainObject(actionDef) && !actionIndex.has(actionDef.id)) overlayActionDefs.set(actionDef.id, actionDef);
      }
    }
  }
  const scenarioDefs = arrayOf(draft.scenarios).length
    ? arrayOf(draft.scenarios)
    : (draft.trajectory ? [{id: draft.trajectory.id ?? 'trajectory.main', name: draft.trajectory.name, initial: draft.trajectory.initial ?? {}, steps: draft.trajectory.steps}] : []);
  if (arrayOf(draft.scenarios).length && draft.trajectory) warnings.push({code: 'DRAFT_TRAJECTORY_IGNORED', message: "The draft provides both scenarios and trajectory; the contract gives scenarios precedence and ignores trajectory", path: '/trajectory'});
  const scenarios = scenarioDefs.map((scenario, scenarioIndex) => {
    const scenarioId = scenario.id ?? `scenario.${scenarioIndex + 1}`;
    const scenarioSlug = uniqueSlug(slugify(scenarioId.startsWith('scenario.') ? scenarioId.slice('scenario.'.length) : scenarioId, 'scenario'), new Set());
    const initialValues = {...structuredClone(defaults)};
    for (const [fieldId, value] of Object.entries(scenario.initial ?? {})) if (fieldIndex.has(fieldId)) initialValues[fieldId] = structuredClone(value);
    const stepSlugs = new Set();
    const stepSlugById = new Map();
    for (const step of arrayOf(scenario.steps)) stepSlugById.set(step.id, uniqueSlug(slugify(step.id.startsWith('step.') ? step.id.slice('step.'.length) : step.id, 'step'), stepSlugs));
    const steps = arrayOf(scenario.steps).map(step => {
      const action = actionIndex.get(step.actionId);
      const actionDef = action ?? overlayActionDefs.get(step.actionId);
      return {
        id: step.id,
        label: step.label ?? tailOf(step.id),
        kind: 'action',
        actionId: step.actionId,
        entityId: actionDef?.entityId,
        ...(Object.hasOwn(step, 'actorRoles') ? {actorRoles: [...step.actorRoles]} : {actorRolesByAction: 'auto'}),
        ...(Object.hasOwn(step, 'actorId') ? {actorId: step.actorId} : {}),
        input: structuredClone(step.input),
        ...(Object.hasOwn(step, 'expect') ? {expect: structuredClone(step.expect)} : {}),
      };
    });
    return {
      id: scenarioId,
      slug: scenarioSlug,
      name: scenario.name ?? scenarioId,
      description: narrative(`Shared scenario: ${scenario.name ?? scenarioId}`, `Shared scenario: ${scenario.name ?? scenarioId}`),
      initialValues,
      steps,
      stepSlugById,
    };
  });
  const primaryScenario = scenarios[0];
  const trajectories = scenarios.map(scenario => ({
    id: scenario.id,
    name: scenario.name,
    description: scenario.description,
    initial: {values: structuredClone(scenario.initialValues)},
    steps: scenario.steps,
  }));
  const trajectory = scenarios.length === 1 ? {id: primaryScenario.id, name: primaryScenario.name} : null;

  // ---- 洞 / 片段 / 产生式 --------------------------------------------------
  const holeSlugs = new Set();
  const holeSlugById = new Map();
  const universProductions = [];
  const fragments = [];
  const holes = [];
  // P6（task-65）：policyFact 名称在空间层必须**全局唯一**（space/schema.mjs DUPLICATE_ID），但
  // draft 允许同一名称出现在同一洞的不同选项 overlay 中（选项互斥、各自成为 fragment）。这里按
  // 全局出现次数做**确定性命名空间化**：唯一名称保持原样（旧编译输出不变）；出现 ≥2 次的名称
  // 在 fragment 内加 `.<holeSlug>-<optionSlug>` 后缀（同 fragment 重复再加 -2、-3）。
  const policyFactNameCounts = new Map();
  const countPolicyFactName = name => policyFactNameCounts.set(name, (policyFactNameCounts.get(name) ?? 0) + 1);
  for (const fact of arrayOf(draft.policyFacts)) if (typeof fact?.name === 'string') countPolicyFactName(fact.name);
  for (const hole of draftHoles) for (const option of arrayOf(hole?.options)) for (const fact of arrayOf(option?.overlay?.policyFacts)) if (typeof fact?.name === 'string') countPolicyFactName(fact.name);
  for (const hole of draftHoles) {
    const holeSlug = uniqueSlug(slugify(hole.id.startsWith('hole.') ? hole.id.slice('hole.'.length) : hole.id, 'hole'), holeSlugs);
    holeSlugById.set(hole.id, holeSlug);
    const nonterminal = upperCamel(holeSlug);
    const targetStageId = DRAFT_TARGET_STAGE_IDS[hole.targetStage];
    const alternatives = [];
    const optionSlugs = new Set();
    let provisionalAlternativeId = null;
    for (const option of arrayOf(hole.options)) {
      const optionSlug = uniqueSlug(slugify(option.id.startsWith('option.') ? option.id.slice('option.'.length) : option.id, 'option'), optionSlugs);
      const fragmentId = `fragment.${holeSlug}.${optionSlug}`;
      const productionId = `production.${holeSlug}.${optionSlug}`;
      universProductions.push({id: productionId, nonterminal, fragmentId});
      const compiled = compileOverlay(option.overlay, {holeId: hole.id, optionId: option.id, fragmentSlug: holeSlug + '-' + optionSlug});
      if (compiled.diagnostics.length) diagnostics.push(...compiled.diagnostics);
      const fragment = {
        id: fragmentId,
        nonterminal,
        productionId,
        label: option.label,
        consequence: option.consequence,
        introducedObjectIds: uniqueList(compiled.introducedObjectIds),
        model: compiled.model,
        defaults: compiled.defaults,
        slots: {},
        capabilities: compiled.capabilities,
        policyFacts: compiled.policyFacts,
      };
      fragments.push(fragment);
      const alternativeId = `alt.${holeSlug}.${optionSlug}`;
      alternatives.push({id: alternativeId, fragmentId, label: option.label, consequence: option.consequence});
      if (option.id === hole.defaultOptionId) provisionalAlternativeId = alternativeId;
    }
    const affects = {
      interaction: ['observe.interaction.shapes'],
      behavior: ['observe.behavior.trajectory'],
      system: ['observe.system.validation'],
    }[hole.targetStage];
    holes.push({
      id: hole.id,
      kind: 'fragment',
      nonterminal,
      status: 'undecided',
      title: hole.title,
      question: hole.question,
      alternatives,
      ...(provisionalAlternativeId ? {provisionalAlternativeId} : {}),
      basis: hole.sourceIds ?? [...sourceIds],
      affects,
      decisionRole: 'business_owner',
      targetStageId,
    });
  }

  function compileOverlay(overlay, {holeId, optionId, fragmentSlug = 'fragment'}) {
    const overlayDiagnostics = [];
    const compiled = {model: {}, defaults: {}, capabilities: [], policyFacts: [], introducedObjectIds: []};
    const localFields = new Map(fieldIndex);
    const localEntities = new Map(entities.map(entity => [entity.id, entity]));
    if (arrayOf(overlay.entities).length) {
      compiled.model.entities = [];
      for (const entity of arrayOf(overlay.entities)) {
        const known = localEntities.has(entity.id);
        const fields = arrayOf(entity.fields).map(field => {
          const meta = {
            id: field.id,
            name: field.name,
            entityId: entity.id,
            type: field.type,
            unit: field.type === 'integer' ? (field.unit ?? '1') : undefined,
            element: Array.isArray(field.element?.fields) ? field.element.fields : undefined,
            valueType: fieldValueType(field.type, field.unit, field.element?.fields),
            default: field.default,
            sourceIds: undefined,
          };
          localFields.set(meta.id, meta);
          if (Object.hasOwn(field, 'default') && field.default !== undefined) compiled.defaults[meta.id] = structuredClone(field.default);
          return v2Field(meta);
        });
        if (known) {
          compiled.model.entities.push({id: entity.id, fields});
          compiled.introducedObjectIds.push(...fields.map(field => field.id).filter(fieldId => !fieldIndex.has(fieldId)));
        } else {
          localEntities.set(entity.id, entity);
          compiled.model.entities.push({id: entity.id, name: entity.name ?? tailOf(entity.id), sourceRefs: [...sourceIds], fields});
          compiled.introducedObjectIds.push(entity.id, ...fields.map(field => field.id));
        }
      }
    }
    if (arrayOf(overlay.roles).length) {
      compiled.model.roles = arrayOf(overlay.roles).map(role => ({id: role.id, name: role.name ?? tailOf(role.id), sourceRefs: [...sourceIds]}));
      compiled.introducedObjectIds.push(...compiled.model.roles.map(role => role.id));
    }
    if (arrayOf(overlay.actions).length) {
      compiled.model.actions = [];
      for (const actionOverlay of arrayOf(overlay.actions)) {
        const baseAction = actionIndex.get(actionOverlay.id);
        const isNewAction = !baseAction;
        const inputs = new Map(isNewAction ? [] : [...baseAction.inputs]);
        const appendedInputs = [];
        for (const entry of arrayOf(actionOverlay.inputFields)) {
          let meta = null;
          if (typeof entry === 'string') meta = inputFieldIndex.get(entry) ?? (isNewAction ? null : baseAction.inputs.get(entry)) ?? null;
          else if (isPlainObject(entry)) {
            meta = {
              id: entry.id,
              name: entry.name,
              type: entry.type,
              unit: entry.type === 'integer' ? (entry.unit ?? '1') : undefined,
              valueType: fieldValueType(entry.type, entry.unit),
              minimum: entry.minimum,
            };
          }
          if (!meta) continue;
          inputs.set(meta.id, {...meta, actionId: actionOverlay.id});
          appendedInputs.push(v2Field(meta));
        }
        if (isNewAction) {
          // P0-2：新增 action 必须是完整 v2 声明（校验器已保证 entityId/effects/inputFields）。
          compiled.model.actions.push({
            id: actionOverlay.id,
            name: actionOverlay.name ?? tailOf(actionOverlay.id),
            entityId: actionOverlay.entityId,
            sourceRefs: Array.isArray(actionOverlay.sourceRefs) && actionOverlay.sourceRefs.length ? [...actionOverlay.sourceRefs] : [...sourceIds],
            inputFields: appendedInputs,
            allowedRoles: [...arrayOf(actionOverlay.allowedRoles)],
            guard: withInputLimits(actionOverlay.guard ? compileAst(actionOverlay.guard, {fields: localFields, inputs,
              path: `/holes/${holeId}/options/${optionId}/overlay/actions/${actionOverlay.id}/guard`, objectId: actionOverlay.id}) : null, inputs),
            effects: arrayOf(actionOverlay.effects).map(effect => ({
              fieldId: effect.fieldId,
              value: compileEffectAst(effect.expr, {fields: localFields, inputs, path: `/holes/${holeId}/options/${optionId}/overlay/actions/${actionOverlay.id}/effects`, objectId: actionOverlay.id, targetFieldId: effect.fieldId}),
            })).filter(effect => effect.value !== null),
          });
          compiled.introducedObjectIds.push(actionOverlay.id);
          continue;
        }
        const action = {id: actionOverlay.id};
        if (Object.hasOwn(actionOverlay, 'allowedRoles')) action.allowedRoles = [...arrayOf(actionOverlay.allowedRoles)];
        if (Object.hasOwn(actionOverlay, 'inputFields')) action.inputFields = appendedInputs;
        const changedGuard = actionOverlay.guard !== null && Object.hasOwn(actionOverlay, 'guard');
        if (changedGuard || arrayOf(actionOverlay.inputFields).some(input => Number.isSafeInteger(input?.minimum))) {
          const expression = changedGuard ? actionOverlay.guard : baseAction.guard;
          const ast = expression ? compileAst(expression, {fields: localFields, inputs,
            path: `/holes/${holeId}/options/${optionId}/overlay/actions/${actionOverlay.id}/guard`, objectId: actionOverlay.id}) : null;
          action.guard = withInputLimits(ast, inputs);
        }
        if (Object.hasOwn(actionOverlay, 'effects')) {
          action.effects = [];
          for (const effect of arrayOf(actionOverlay.effects)) {
            const ast = compileEffectAst(effect.expr, {fields: localFields, inputs, path: `/holes/${holeId}/options/${optionId}/overlay/actions/${actionOverlay.id}/effects`, objectId: actionOverlay.id, targetFieldId: effect.fieldId});
            if (ast) action.effects.push({fieldId: effect.fieldId, value: ast});
          }
        }
        compiled.model.actions.push(action);
      }
    }
    for (const capability of arrayOf(overlay.capabilities)) {
      compiled.capabilities.push({
        id: capability.id,
        kind: capability.kind,
        ...(Object.hasOwn(capability, 'targetId') ? {targetId: capability.targetId} : {}),
        ...(Object.hasOwn(capability, 'fact') ? {fact: capability.fact} : {}),
        ...(Object.hasOwn(capability, 'audience') ? {audience: capability.audience} : {}),
        basis: [...sourceIds],
      });
    }
    const usedPolicyFactNames = new Set();
    for (const fact of arrayOf(overlay.policyFacts)) {
      let name = fact.name;
      if ((policyFactNameCounts.get(fact.name) ?? 0) > 1) {
        const base = name + '.' + fragmentSlug;
        name = base;
        for (let suffix = 2; usedPolicyFactNames.has(name); suffix += 1) name = base + '-' + suffix;
        usedPolicyFactNames.add(name);
      }
      compiled.policyFacts.push({name, value: fact.value, sourceId: fact.sourceId ?? sourceIds[0], basis: [...sourceIds]});
    }
    compiled.diagnostics = overlayDiagnostics;
    return compiled;
  }

  // ---- 查询声明（P0-2） ----------------------------------------------------
  const buildQueryDeclaration = query => {
    const sourceField = fieldIndex.get(query.sourceFieldId);
    const elementType = sourceField?.valueType?.elementType ?? {kind: 'record', fields: []};
    const projectionFields = {};
    for (const elementField of arrayOf(elementType.fields)) {
      projectionFields[elementField.id] = {op: 'get', record: {op: 'variable', name: 'row'}, fieldId: elementField.id};
    }
    if(query.summaryAccess){
      const {groupField,summaryField,reviewerRole,reviewerGroups,releaseOn}=query.summaryAccess;
      const group=projectionFields[groupField];
      const string=value=>({op:'literal',valueType:{kind:'text'},value});
      const belongs=roleId=>({op:'compare',operator:'eq',left:group,right:string(roleId)});
      const groups=roles.filter(r=>reviewerGroups?reviewerGroups.some(p=>p.group===r.id):r.id!==reviewerRole&&query.allowedRoles.includes(r.id));
      const reviewAccess=reviewerGroups?reviewerGroups.map(p=>({op:'all',args:[{op:'hasRole',roleId:p.reviewer},belongs(p.group)]})):
        [{op:'hasRole',roleId:reviewerRole}];
      const allowed={op:'any',args:[...reviewAccess,
        ...groups.map(r=>({op:'all',args:[{op:'hasRole',roleId:r.id},belongs(r.id)]})),
        ...(releaseOn?[projectionFields[releaseOn]]:[])]};
      const name=groups.reduceRight((other,r)=>({op:'if',condition:belongs(r.id),then:string(r.name??r.id),else:other}),string(''));
      for(const {id,valueType} of elementType.fields){
        if(id===summaryField||query.businessKey.columns.includes(id))continue;
        projectionFields[id]={op:'if',condition:allowed,then:id===groupField?name:projectionFields[id],
          else:{op:'literal',valueType,value:valueType.kind==='bool'?false:valueType.kind==='list'?[]:''}};
      }
    }
    const inputFields = [];
    const comparisons = arrayOf(query.filters).map(filter => {
      const {valueType} = elementType.fields.find(field => field.id === filter.fieldId);
      let right = {op: 'literal', valueType, value: filter.equals};
      if (Object.hasOwn(filter, 'inputFieldId')) {
        inputFields.push({id: filter.inputFieldId, name: tailOf(filter.fieldId), valueType,
          nullable: false, nonEmpty: false, sourceRefs: [...sourceIds]});
        right = {op: 'field', id: filter.inputFieldId};
      }
      return {op: 'compare', operator: 'eq', left: projectionFields[filter.fieldId], right};
    });
    // Keep the trusted session identity in the query, including reads outside the editor.
    const audience = query.audience;
    // Old drafts retain their original OR (including a public whenTrue).
    const visibility = audience?.roleWhen ? compileAst(roleAudience(audience, 'row'), {
      locals: new Map([['row', elementType]]), objectId: query.id, path: '/audience',
    }) : audience ? {op:'any',args:[
      ...(audience.whenTrue?[projectionFields[audience.whenTrue]]:[]),
      ...audience.actorFields.map(key=>({op:'compare',operator:'eq',left:projectionFields[key],right:{op:'actorId'}})),
      ...(audience.wholeRoles??[]).map(roleId=>({op:'hasRole',roleId})),
    ]} : {op:'literal',valueType:{kind:'bool'},value:true};
    const predicate = comparisons.length === 0 ? {op: 'literal', valueType: {kind: 'bool'}, value: true}
      : comparisons.length === 1 ? comparisons[0] : {op: 'all', args: comparisons};
    return {
      id: query.id,
      name: query.name ?? tailOf(query.id),
      sourceRefs: [...sourceIds],
      inputFields,
      allowedRoles: [...arrayOf(query.allowedRoles)],
      source: {op: 'field', id: query.sourceFieldId},
      rowVariable: 'row',
      visibility,
      predicate,
      projection: {op: 'record', valueType: elementType, fields: projectionFields},
      resultType: sourceField?.valueType ?? {kind: 'list', elementType},
      orderBy: query.orderByFieldId ? [{fieldId: query.orderByFieldId, direction: 'asc', nulls: 'last'}] : [],
      window: {offsetInputId: null, limitInputId: null},
      ...(query.businessKey ? {businessKey: structuredClone(query.businessKey)} : {}),
    };
  };
  const queryDeclarations = arrayOf(draft.queries).map(buildQueryDeclaration);

  // ---- 观察者（P0-2：多场景 / 查询 / 新 action 与字段） --------------------
  const overlayFieldIds = [];
  const overlayActionIds = [];
  for (const fragment of fragments) {
    for (const entity of arrayOf(fragment.model.entities)) for (const field of arrayOf(entity.fields)) overlayFieldIds.push(field.id);
    for (const action of arrayOf(fragment.model.actions)) if (!actionIndex.has(action.id)) overlayActionIds.push(action.id);
  }
  const allFieldIds = [...new Set([...fieldIndex.keys(), ...overlayFieldIds])].sort(compareUnits);
  const allActionIds = [...new Set([...actionIndex.keys(), ...overlayActionIds])].sort(compareUnits);
  const fieldSlugs = new Set();
  const fieldSlugById = new Map(allFieldIds.map(fieldId => [fieldId, uniqueSlug(slugify(fieldId.startsWith('field.') ? fieldId.slice('field.'.length) : fieldId, 'field'), fieldSlugs)]));
  const usesLegacyTrajectory = scenarios.length === 1 && !arrayOf(draft.scenarios).length;
  const reservedObserverIds = new Set([
    ...sourceIds,
    ...scenarios.map(scenario => scenario.id),
    ...holes.map(hole => hole.id),
    ...arrayOf(draft.invariants).map(invariant => invariant.id),
  ]);
  const behaviorProjections = scenarios.flatMap(scenario => {
    const observerId = `observe.behavior.${usesLegacyTrajectory ? 'trajectory' : scenario.slug}`;
    const obligationId = usesLegacyTrajectory ? 'obligation.behavior.observation' : `obligation.scenario.${scenario.slug}.observation`;
    const stepObservations = [
      ...scenario.steps.map(step => ({stepId: step.id, source: 'status', as: 'status'})),
      ...scenario.steps.map(step => ({stepId: step.id, source: 'reasonCodes', as: 'reasons'})),
    ];
    // Keep each field's full trace together. The primary projection also owns the step outcomes.
    const fieldsPerProjection = Math.floor(MAX_TRAJECTORY_OBSERVATIONS / scenario.steps.length);
    const primaryFieldCount = Math.floor((MAX_TRAJECTORY_OBSERVATIONS - stepObservations.length) / scenario.steps.length);
    const fieldGroups = [allFieldIds.slice(0, primaryFieldCount)];
    for (let start = primaryFieldCount; start < allFieldIds.length; start += fieldsPerProjection) {
      fieldGroups.push(allFieldIds.slice(start, start + fieldsPerProjection));
    }
    return fieldGroups.map((fieldIds, index) => {
      const suffix = index === 0 ? '' : `.part-${index + 1}`;
      let groupObserverId = `${observerId}${suffix}`;
      let groupObligationId = `${obligationId}${suffix}`;
      if (index > 0 && (reservedObserverIds.has(groupObserverId)
        || !isSafeSpaceId(groupObserverId) || !isSafeSpaceId(groupObligationId))) {
        // Source-authored IDs share the space namespace, and the primary ID can use its full length budget.
        const partKey = canonicalHash({scenarioId: scenario.id, part: index + 1}).slice(0, 24);
        groupObserverId = uniqueSlug(`observe.behavior.part.${partKey}`, reservedObserverIds);
        groupObligationId = groupObserverId.replace(/^observe\./, 'obligation.');
      }
      const observes = scenario.steps.flatMap(step => fieldIds.map(fieldId => ({
        stepId: step.id,
        source: 'field',
        fieldId,
        as: `${scenario.stepSlugById.get(step.id)}.${fieldSlugById.get(fieldId)}`,
      })));
      if (index === 0) observes.push(...stepObservations);
      return {
        obligationId: groupObligationId,
        observer: {
          id: groupObserverId,
          kind: 'trajectory',
          title: narrative(`Business behavior trace: ${scenario.name}`, `Business behavior trace: ${scenario.name}`),
          includeIn: ['stage.behavior'],
          projection: {kind: 'trajectory', trajectoryId: scenario.id, queryIds: [], observes},
        },
      };
    });
  });
  const observers = [
    {
      id: 'observe.interaction.shapes',
      kind: 'interface-shape',
      title: narrative('Interaction structure', "Interaction structure"),
      includeIn: ['stage.interaction-shape'],
      projection: {
        kind: 'interface',
        actions: [...allActionIds],
        queries: [],
        fields: [...allFieldIds],
        includeRoles: true,
        includeFieldTypes: true,
      },
    },
    ...behaviorProjections.map(({observer}) => observer),
    {
      id: 'observe.system.validation',
      kind: 'system-validation',
      title: narrative('System verification', "System verification"),
      includeIn: ['stage.system-validation'],
      projection: {
        kind: 'system-validation',
        trajectoryId: primaryScenario.id,
        checks: ['persistence-readback', ...(roles.length ? ['role-refusals'] : [])],
      },
    },
  ];
  const queryObservers = queryDeclarations.map(query => ({
    id: `observe.query.${slugify(query.id.startsWith('query.') ? query.id.slice('query.'.length) : query.id, 'query')}`,
    kind: 'trajectory',
    title: narrative(`Query observation: ${query.name}`, `Query observation: ${query.name}`),
    includeIn: ['stage.behavior'],
    projection: {kind: 'trajectory', trajectoryId: primaryScenario.id, queryIds: [query.id], observes: []},
  }));
  observers.push(...queryObservers);
  const knowledgeObservers = buildKnowledgeObservers(draft, {trajectoryId: primaryScenario.id, steps: primaryScenario.steps, fieldIds: allFieldIds, canonicalNarrative});
  observers.push(...knowledgeObservers);
  const behaviorObserverIds = [...behaviorProjections.map(({observer}) => observer.id), ...queryObservers.map(observer => observer.id)];
  for (const hole of holes) {
    if (hole.targetStageId === 'stage.behavior') hole.affects = [...behaviorObserverIds];
  }

  // ---- 义务 ---------------------------------------------------------------
  const seedObligations = [];
  const holeObligationsByStage = {interaction: [], behavior: [], system: []};
  for (const hole of draftHoles) {
    const resolvedSlugForHole = holeSlugById.get(hole.id);
    const targetStageId = DRAFT_TARGET_STAGE_IDS[hole.targetStage];
    const stageKey = hole.targetStage;
    const decisionId = `obligation.${resolvedSlugForHole}.decision`;
    const structureId = `obligation.${resolvedSlugForHole}.structure`;
    const basis = hole.sourceIds ?? [...sourceIds];
    seedObligations.push({id: decisionId, kind: 'decision', targetId: hole.id, discharge: 'explicit-business-decision-confirmation', targetStageId, basis});
    seedObligations.push({id: structureId, kind: 'structure', targetId: hole.id, discharge: 'structure-materialized-in-all-valid-candidates', targetStageId, basis});
    holeObligationsByStage[stageKey].push(decisionId, structureId);
  }
  const behaviorObservationObligations = behaviorProjections.map(({obligationId, observer}) => ({
    id: obligationId,
    kind: 'observation',
    targetId: observer.id,
    discharge: 'complete-domain-projection-check',
    targetStageId: 'stage.behavior',
    basis: [...sourceIds],
  }));
  const queryObservationObligations = queryObservers.map(observer => ({
    id: `obligation.query.${slugify(observer.id.startsWith('observe.query.') ? observer.id.slice('observe.query.'.length) : observer.id, 'query')}.observation`,
    kind: 'observation',
    targetId: observer.id,
    discharge: 'finite-query-result-projection-check',
    targetStageId: 'stage.behavior',
    basis: [...sourceIds],
  }));
  seedObligations.push(
    {id: 'obligation.interaction.observation', kind: 'observation', targetId: 'observe.interaction.shapes', discharge: 'interface-shape-projection-stable', targetStageId: 'stage.interaction-shape', basis: [...sourceIds]},
    ...behaviorObservationObligations,
    ...queryObservationObligations,
    {id: 'obligation.system.validation', kind: 'validation', targetId: 'observe.system.validation', discharge: 'executed-isolated-system-validation-evidence', targetStageId: 'stage.system-validation', basis: [...sourceIds]},
  );
  const knowledgeProducedIds = [];
  for (const instance of arrayOf(knowledge.instances)) {
    for (const rule of arrayOf(instance.rules)) for (const produce of arrayOf(rule.produces)) knowledgeProducedIds.push({id: produce.id, kind: produce.kind, stageId: produce.targetStageId});
  }
  const knowledgeBehaviorIds = knowledgeProducedIds.filter(entry => entry.stageId === 'stage.behavior').map(entry => entry.id);
  const knowledgeSystemIds = knowledgeProducedIds.filter(entry => entry.stageId === 'stage.system-validation').map(entry => entry.id);

  // ---- 阶段契约 -----------------------------------------------------------
  const behaviorKnowledgeObservers = knowledgeObservers.filter(observer => observer.includeIn.includes('stage.behavior')).map(observer => observer.id);
  const systemKnowledgeObservers = knowledgeObservers.filter(observer => observer.includeIn.includes('stage.system-validation')).map(observer => observer.id);
  const stageContracts = [
    {
      id: 'stage.interaction-shape',
      title: narrative('Interaction structure', "Interaction structure"),
      order: 1,
      deliveryTask: narrative('Confirm the shared interaction structure defined by entities, fields, actions and roles.', "Confirm the shared interaction structure defined by entities, fields, actions and roles."),
      scopeId,
      requiredStageIds: [],
      observerIds: ['observe.interaction.shapes'],
      mandatoryObligationIds: uniqueList(['obligation.interaction.observation', ...holeObligationsByStage.interaction]),
      deferrableObligationIds: [],
      evidencePolicy: 'nonempty-plus-shared-semantic-slice-plus-source-review',
      decisionAuthorityRole: 'business_owner',
      deliveryOutputs: ['stage.interaction-shape.output.specification', 'stage.interaction-shape.output.artifact'],
    },
    {
      id: 'stage.behavior',
      title: narrative('Business behavior', "Business behavior"),
      order: 2,
      deliveryTask: narrative('Confirm the decisions that change business behavior or observable business results.', "Confirm the decisions that change business behavior or observable business results."),
      scopeId,
      requiredStageIds: ['stage.interaction-shape'],
      observerIds: uniqueList([...behaviorObserverIds, ...behaviorKnowledgeObservers]),
      mandatoryObligationIds: uniqueList([...behaviorObservationObligations.map(obligation => obligation.id), ...queryObservationObligations.map(obligation => obligation.id), ...holeObligationsByStage.behavior, ...knowledgeBehaviorIds]),
      deferrableObligationIds: [],
      evidencePolicy: 'nonempty-plus-complete-domain-projection-check-plus-source-review',
      decisionAuthorityRole: 'business_owner',
      deliveryOutputs: ['stage.behavior.output.specification', 'stage.behavior.output.artifact'],
    },
    {
      id: 'stage.system-validation',
      title: narrative('System verification', "System verification"),
      order: 3,
      deliveryTask: narrative('Verify persistent readback and role-based denial in an isolated execution environment.', "Verify persistent readback and role-based denial in an isolated execution environment."),
      scopeId,
      requiredStageIds: ['stage.behavior'],
      observerIds: uniqueList(['observe.system.validation', ...systemKnowledgeObservers]),
      mandatoryObligationIds: uniqueList(['obligation.system.validation', ...holeObligationsByStage.system, ...knowledgeSystemIds]),
      deferrableObligationIds: [],
      evidencePolicy: 'independent-executed-evidence-with-command-observed-output-and-bound-model-identity',
      decisionAuthorityRole: 'business_owner',
      deliveryOutputs: ['stage.system-validation.output.evidence', 'stage.system-validation.output.artifact'],
    },
  ];

  // ---- 最终清单 / 警告 -----------------------------------------------------
  const allObligationIds = uniqueList([...seedObligations.map(obligation => obligation.id), ...knowledgeProducedIds.map(entry => entry.id)]);
  const finalDeliveryChecklist = {
    scopeId,
    requiredStageIds: stageContracts.slice(0, 2).map(contract => contract.id),
    unconditionalObligationIds: allObligationIds,
    conditionalObligationIds: [],
    coveragePolicy: narrative('This release establishes interaction and business behavior. System execution and quality measurements are handed over as verification obligations.', "This release establishes interaction and business behavior. System execution and quality measurements are handed over as verification obligations."),
  };
  // 追加输入字段 vs 共享场景：候选会多一个必填输入，场景步骤没有取值时会 blocked。
  const scenarioActionIds = new Set(scenarios.flatMap(scenario => scenario.steps.map(step => step.actionId)));
  for (const fragment of fragments) {
    for (const action of arrayOf(fragment.model.actions)) {
      if (arrayOf(action.inputFields).length && scenarioActionIds.has(action.id)) {
        warnings.push({code: 'DRAFT_OVERLAY_INPUT_TRAJECTORY_GAP', message: `Option fragment ${fragment.id} appends input fields to action ${action.id}, which already has a shared-scenario step; the candidate smoke test will lack input values`, path: `/fragments/${fragment.id}`});
      }
    }
  }
  for (const action of arrayOf(draft.actions)) {
    if (!scenarioActionIds.has(action.id)) {
      warnings.push({code: 'DRAFT_TRAJECTORY_ACTION_UNCOVERED', message: `Action ${action.id} appears in no shared scenario; behavior observations cannot cover it`, path: `/actions/${action.id}`});
    }
  }
  for (const hole of draftHoles) {
    if (hole.targetStage !== 'interaction') continue;
    const changesInteraction = arrayOf(hole.options).some(option => arrayOf(option.overlay.roles).length
      || arrayOf(option.overlay.actions).some(action => arrayOf(action.allowedRoles).length || arrayOf(action.inputFields).length));
    if (!changesInteraction) warnings.push({code: 'DRAFT_NO_INTERACTION_EFFECT', message: `Hole ${hole.id} targets the interaction stage, but its options do not change roles or input shape`, path: `/holes/${hole.id}`});
  }

  const scopeDescription = draft.scope?.description ?? draft.summary ?? draft.title;
  const proposedOptions = resolveDraftProposedOptions(draftHoles);
  const proposedAssignment = proposedOptions ? {
    values: Object.fromEntries(holes.map((hole, index) => [hole.id, hole.alternatives[proposedOptions[index].optionIndex].id])),
    basis: Object.fromEntries(proposedOptions.map(({hole}) => [hole.id, structuredClone(hole.defaultOptionBasis)])),
  } : null;
  const space = {
    schema: SPACE_SCHEMA,
    // DSL-2：语义版本只在草稿显式声明时写入；旧 draft 不产生新键（哈希不变）。
    ...(typeof draft.dslVersion === 'string' ? {dslVersion: draft.dslVersion} : {}),
    // DSL-P0（P0-2）：结构化配置轴只在草稿声明时写入（旧 draft 无此键，哈希不变）。
    ...(arrayOf(draft.configConditions).length ? {configConditions: normalizeConfigConditions(draft.configConditions)} : {}),
    id: spaceId,
    revision: 1,
    title: draft.title,
    createdAt: at,
    updatedAt: at,
    kernel: {...SPACE_KERNEL},
    scope: {
      id: scopeId,
      description: scopeDescription,
      sourceIds: [...sourceIds],
      deliveryCapabilityIds: baseCapabilities.map(capability => capability.id),
      environmentSourceIds: sources.filter(source => source.kind === 'environment' || source.kind === 'knowledge').map(source => source.id),
    },
    sources: sources.map(source => ({id: source.id, kind: source.kind, text: source.text, clauseIds: []})),
    ...(sourceLedger ? {sourceLedger} : {}),
    universe: {
      id: `universe.llm.${resolvedSlug}`,
      grammarVersion: 'llm-draft/1',
      maxCandidates: 4096,
      productions: universProductions,
    },
    base: {
      model: {
        goals: [{id: 'goal.main', text: draft.summary ?? draft.title, sourceRefs: [...sourceIds]}],
        terms: [],
        roles: roles.map(role => ({id: role.id, name: role.name ?? tailOf(role.id), sourceRefs: [...sourceIds], ...normalizeRoleExtensions(role)})),
        entities: baseEntities,
        actions: baseActions,
        constraints: baseConstraints,
        qualities: arrayOf(draft.qualities).map(({sourceIds: qualitySources, ...quality}) => ({
          ...quality, sourceRefs: [...qualitySources],
        })),
        questions: [],
        acceptance: [],
        scenarios: [],
        queries: queryDeclarations,
        ...(derivedAccess.length ? {access: derivedAccess} : {}),
      },
      defaults,
      slots: {},
      capabilities: baseCapabilities,
      policyFacts: basePolicyFacts,
      knowledgeModuleInstances: knowledge.instances,
    },
    fragments,
    holes,
    ...(proposedAssignment ? {proposedAssignment} : {}),
    constraints: arrayOf(draft.invariants).map(invariant => {
      const ast = compileAst(invariant.condition, {fields: fieldIndex, inputs: new Map(), path: `/invariants/${invariant.id}/condition`, objectId: invariant.id});
      return {
        id: invariant.id,
        kind: 'invariant',
        authority: 'source_policy',
        basis: [...sourceIds],
        ...(ast ? {predicate: ast} : {}),
        // P0-2：结构化 invariant 元数据（可选；仅在草稿声明时写入）。
        ...(typeof invariant.kind === 'string' ? {invariantKind: invariant.kind} : {}),
        ...(typeof invariant.axisId === 'string' ? {axisId: invariant.axisId} : {}),
        ...(typeof invariant.configConditionId === 'string' ? {configConditionId: invariant.configConditionId} : {}),
        ...(typeof invariant.violationPolicy === 'string' ? {violationPolicy: invariant.violationPolicy} : {}),
        ...(Array.isArray(invariant.sourceIds) && invariant.sourceIds.length ? {invariantSourceIds: [...invariant.sourceIds]} : {}),
      };
    }),
    seeds: {obligations: seedObligations},
    observers,
    trajectories,
    stageContracts,
    finalDeliveryChecklist,
    presentation: {historyColumns: [], queryLabels: Object.fromEntries(arrayOf(draft.queries).map(query => [query.id,
      Object.fromEntries(arrayOf(draft.entities.flatMap(entity => entity.fields).find(field => field.id === query.sourceFieldId)?.element?.fields)
        .filter(field => field.name).map(field => [field.id, field.name]))])), ...(presentationOdoo ? {odoo: presentationOdoo} : {}),
      ...(draft.presentation?.effects ? {effects: structuredClone(draft.presentation.effects)} : {}),
      ...(draft.presentation?.surface ? {surface: structuredClone(draft.presentation.surface)} : {}),
      ...(draft.presentation?.activity ? {activity: structuredClone(draft.presentation.activity)} : {}),
      ...(draft.presentation?.recordForm ? {recordForm: structuredClone(draft.presentation.recordForm)} : {}),
      ...(draft.presentation?.approvalThreshold ? {approvalThreshold: structuredClone(draft.presentation.approvalThreshold)} : {})},
    decisions: [],
    evidence: [],
    artifacts: [],
    events: [],
  };

  // Retain the ledger's exact transcript after semantic source bindings are fixed.
  // This archive adds no scope, clause, obligation or object authority.
  if (sourceLedger && !space.sources.some(source => source.text === draft.inputText)) {
    const usedIds = new Set();
    const pending = [space];
    while (pending.length) {
      const value = pending.pop();
      if (!value || typeof value !== 'object') continue;
      if (typeof value.id === 'string') usedIds.add(value.id);
      pending.push(...Object.values(value).filter(entry => entry && typeof entry === 'object'));
    }
    const baseId = `source.transcript.${sourceLedger.inputTextHash.slice(0, 24)}`;
    let id = baseId;
    for (let suffix = 2; usedIds.has(id); suffix += 1) id = `${baseId}.${suffix}`;
    space.sources.push({id, kind: 'transcript_archive', text: draft.inputText, clauseIds: []});
  }

  const checked = validateSpace(space);
  if (!checked.valid) diagnostics.push(...checked.diagnostics);
  const identity = (() => {
    const full = spaceIdentity(space);
    return {
      spaceId,
      revision: 1,
      spaceHash: full.spaceHash,
      universeHash: full.universeHash,
      sourceSetHash: full.sourceSetHash,
      scopeHash: full.scopeHash,
      knowledgeHash: full.knowledgeHash,
    };
  })();
  return {space, warnings, identity, diagnostics};
}

export {knowledgeFactSlug, knowledgeObligationIds};
