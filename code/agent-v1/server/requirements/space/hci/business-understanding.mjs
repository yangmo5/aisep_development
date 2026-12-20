// space/hci/business-understanding.mjs — T2：「业务理解」确定性投影（`aisep-business-understanding/1`）。
//
// 边界（与 HCI 契约一致）：
// * 纯函数：不写盘、不联网、不调用模型、不读时钟；同输入必得同输出。
// * 只从真实数据推导：
//   - intake：`turn`（会话轮次：requestId/text/materials/reference）+ 可选 `sourceBundle`；
//   - working：真实物化候选（`buildCandidates` + `chooseWorkingCandidate`）的 model/queryModule、
//     `space.trajectories`、`space.holes`、`space.observers`、`space.scope`，以及可选 `dslView`
//     （`buildHciDslView` 输出）与 `workbench`（`readHciWorkbench` 输出）。
// * 不猜测语义：只能被受限模板解释的表达式才转写成业务前置条件/变更；否则输出
//   `UNDERSTANDING_EXPRESSION_OPAQUE` 诊断并把对应步骤标记为不可执行。
// * 不伪造授权：`permissions` 的 interpret/policy/access 三个状态只从 `reviewContext`
//   携带的 receipt 推导；缺失一律 pending（或 not-applicable），绝不从 `confirmed` 等标记推导。
// * basis 只记录真实标识；缺失字段一律 null（不使用占位哈希）。
import {canonicalHash} from '../../identity.mjs';
import {spaceIdentity} from '../schema.mjs';
import {hasValidSourceBundleAddress, SOURCE_BUNDLE_SCHEMA} from './conversation-sources.mjs';
import {projectOdooRecordRules, recordRulesFromCandidate} from './record-rules.mjs';
import {currentDecision} from '../stage.mjs';

const EMPTY_INPUT = '';

export const BUSINESS_UNDERSTANDING_SCHEMA = 'aisep-business-understanding/1';
export const UNDERSTANDING_PROJECTION_VERSION = 'business-understanding/1';
export const UNDERSTANDING_DIAGNOSTIC_CODES = Object.freeze({
  NO_EXECUTABLE_SPECIFICATION: 'UNDERSTANDING_NO_EXECUTABLE_SPECIFICATION',
  INPUT_EMPTY: 'UNDERSTANDING_INPUT_EMPTY',
  NO_TRAJECTORIES: 'UNDERSTANDING_NO_TRAJECTORIES',
  NO_ROLES: 'UNDERSTANDING_NO_ROLES',
  STEP_NOT_DECLARED: 'UNDERSTANDING_STEP_NOT_DECLARED',
  ROLE_NOT_DECLARED: 'UNDERSTANDING_ROLE_NOT_DECLARED',
  EXPRESSION_OPAQUE: 'UNDERSTANDING_EXPRESSION_OPAQUE',
  PERMISSION_RULE_INVALID: 'UNDERSTANDING_PERMISSION_RULE_INVALID',
  SOURCE_REF_UNKNOWN: 'UNDERSTANDING_SOURCE_REF_UNKNOWN',
  DSL_VIEW_STALE: 'UNDERSTANDING_DSL_VIEW_STALE',
});

// ---------------------------------------------------------------------------
// 通用工具。
// ---------------------------------------------------------------------------
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const arrayOf = value => (Array.isArray(value) ? value : []);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const stringOrNull = value => (typeof value === 'string' && value.length ? value : null);
const integerOrNull = value => (Number.isSafeInteger(value) ? value : null);

function hashOrNull(value) {
  if (value === null || value === undefined) return null;
  try {
    return canonicalHash(value);
  } catch {
    return null;
  }
}

function sourceAddress(bundle, {projectId, requestId} = {}) {
  if (bundle?.schema !== SOURCE_BUNDLE_SCHEMA) return hashOrNull(bundle);
  try {
    if (hasValidSourceBundleAddress(bundle) &&
        (projectId == null || bundle.projectId === projectId) &&
        (requestId == null || bundle.requestId === requestId)) return bundle.hash;
  } catch {
    // Unexpected non-JSON input cannot supply an evidence address.
  }
  return null;
}

/** 稳定 ASCII slug；无法生成时用内容哈希兜底（不引入时钟/随机）。 */
function slug(value, fallback = 'item') {
  const text = String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/gu, '$1-$2')
    .replace(/[^A-Za-z0-9._-]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  if (text) return text;
  return `${fallback}-${canonicalHash({value: String(value ?? '')}).slice(0, 8)}`;
}

function truncateText(value, limit = 40) {
  const text = String(value ?? '').replace(/^[\s。！？!?；;、,，.]+|[\s。！？!?；;、,，.]+$/gu, '');
  const chars = [...text];
  return chars.length <= limit ? text : `${chars.slice(0, Math.max(1, limit - 1)).join('')}…`;
}

function splitClauses(text) {
  return String(text ?? '')
    .split(/[。；;！!？?，,\n]/u)
    .map(part => part.trim())
    .filter(Boolean)
    .slice(0, 16);
}

function refObject(kind, id) {
  return typeof id === 'string' && id ? {kind, id} : null;
}

/**
 * 合并 model.queries 与 queryModule.queries（与 `dsl-view.mjs#modelQueries` 同义，
 * 按 id 去重并保持首次出现顺序）；此处内联以免把投影模块耦合到整条 DSL 视图依赖链。
 */
function mergedQueries(model, queryModule) {
  const seen = new Set();
  const queries = [];
  for (const query of [...arrayOf(queryModule?.queries), ...arrayOf(model?.queries)]) {
    if (!isPlainObject(query) || typeof query.id !== 'string' || !query.id || seen.has(query.id)) continue;
    seen.add(query.id);
    queries.push(query);
  }
  return queries;
}

function pushRef(list, ref) {
  if (!ref) return;
  if (list.some(item => item.kind === ref.kind && item.id === ref.id)) return;
  list.push(ref);
}

function uniqueRefs(refs) {
  const out = [];
  for (const ref of arrayOf(refs)) pushRef(out, ref);
  return out;
}

function makeDiagnostic(code, message, objectRef) {
  return {code, message, objectRef: objectRef ?? {kind: 'space', id: null}};
}

function dedupeDiagnostics(list) {
  const seen = new Set();
  const out = [];
  for (const diagnostic of list) {
    const key = `${diagnostic.code}|${diagnostic.objectRef?.kind ?? ''}|${diagnostic.objectRef?.id ?? ''}|${diagnostic.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(diagnostic);
  }
  return out;
}

function sourceTable(space) {
  return new Set(arrayOf(space?.sources).map(source => source?.id).filter(id => typeof id === 'string' && id));
}

/** 只保留真实声明的 source id；未知 id 交给 sink 记录诊断，绝不伪造 sourceRef。 */
function sourceRefsFor(ids, knownSources, unknownSink = null) {
  const refs = [];
  for (const id of arrayOf(ids)) {
    if (typeof id !== 'string' || !id) continue;
    if (knownSources.has(id)) pushRef(refs, {kind: 'source', id});
    else if (typeof unknownSink === 'function') unknownSink(id);
  }
  return refs;
}

function formatScalar(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return value === EMPTY_INPUT ? 'empty text' : `"${value}"`;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return null;
}

// ---------------------------------------------------------------------------
// intake：只根据原话/资料/明确案例引用整理业务理解。
// ---------------------------------------------------------------------------
const INTAKE_GOALS = Object.freeze([
  Object.freeze({id: 'goal.sales-order-intake', label: 'Sales order intake', terms: Object.freeze(['销售订单', '接单', '下单', '录单', '开单', '销售']) }),
  Object.freeze({id: 'goal.warehouse-dispatch', label: 'Warehouse dispatch', terms: Object.freeze(['仓库', '发货', '出库', '拣货', '配送', '交货']) }),
  Object.freeze({id: 'goal.employee-permissions', label: 'Employee permissions', terms: Object.freeze(['权限', '角色', '可见', '分开', '员工', '只让', '限制', '谁能看'])}),
]);

const PERMISSION_GOAL_TERMS = Object.freeze(['权限', '角色', '可见', '分开', '员工', '只让', '限制', '谁能看']);
const ACTION_GOAL_TERMS = Object.freeze(['发货', '出库', '拣货', '配送', '交货', '接单', '下单', '录单', '开单', '销售订单']);

const INTAKE_ACTORS = Object.freeze([
  Object.freeze({id: 'actor.sales', label: 'Sales', kind: 'role', terms: Object.freeze(['销售', '业务员', '销售员', '销售助理'])}),
  Object.freeze({id: 'actor.warehouse', label: 'Warehouse', kind: 'role', terms: Object.freeze(['仓库', '库管', '仓管', '仓储']) }),
  Object.freeze({id: 'actor.employee', label: 'Employee', kind: 'group', terms: Object.freeze(['员工', '职员', '操作员']) }),
  Object.freeze({id: 'actor.customer', label: 'Customer', kind: 'external', terms: Object.freeze(['客户', '顾客', '买家', '买方']) }),
]);

const DELIVERY_POLICY_ANSWERED = /整单|一次性交付|一次交付|全部交付|不允许部分|不得部分|部分交付|分批|分次|拆单|缺货先|先发/u;
const ACCESS_POLICY_ANSWERED = /仅(?:能|可)?(?:查看|看|操作)(?:自己|本人)|只能(?:查看|看|操作)?(?:自己|本人)|(?:本人|自己)的(?:订单|单据)|全部订单|所有订单|客户(?:只能|可以)(?:查看|看)/u;

function intakeCaseReference(turn, sourceBundle) {
  const reference = isPlainObject(turn?.reference) ? turn.reference : null;
  const objectId = stringOrNull(reference?.objectId);
  if (objectId) return {ref: {kind: 'case-reference', id: objectId}, quote: stringOrNull(reference?.quote)};
  const bundle = isPlainObject(sourceBundle) ? sourceBundle : null;
  const raw = stringOrNull(bundle?.caseReference) ?? (isPlainObject(bundle?.case) ? stringOrNull(bundle.case.id) : null)
    ?? (isPlainObject(bundle?.reference) ? stringOrNull(bundle.reference.objectId) : null)
    ?? (isPlainObject(bundle?.profile) ? stringOrNull(bundle.profile.id) : null);
  if (raw) return {ref: {kind: 'case-reference', id: raw}, quote: isPlainObject(bundle?.case) ? stringOrNull(bundle.case.quote) : null};
  return {ref: null, quote: null};
}

function bundleSourceRefs(sourceBundle) {
  const refs = [];
  const bundle = isPlainObject(sourceBundle) ? sourceBundle : null;
  // 兼容 T1 来源包（userMessages / userMaterials / knowledge）与更早的 messages / sources 形状。
  const messages = arrayOf(bundle?.messages).length ? bundle.messages : bundle?.userMessages;
  for (const message of arrayOf(messages)) {
    if (isPlainObject(message)) pushRef(refs, {kind: 'user-message', id: stringOrNull(message.id)});
  }
  for (const source of arrayOf(bundle?.sources)) {
    if (isPlainObject(source)) pushRef(refs, {kind: 'source', id: stringOrNull(source.id)});
  }
  for (const material of arrayOf(bundle?.userMaterials)) {
    if (isPlainObject(material)) pushRef(refs, {kind: 'source', id: stringOrNull(material.id)});
  }
  for (const knowledge of arrayOf(bundle?.knowledge)) {
    if (isPlainObject(knowledge)) pushRef(refs, {kind: 'source', id: stringOrNull(knowledge.id)});
  }
  return refs;
}

function bundleActors(sourceBundle) {
  const actors = [];
  for (const role of arrayOf(isPlainObject(sourceBundle) ? sourceBundle.roles : null)) {
    const rawId = isPlainObject(role) ? (stringOrNull(role.id) ?? stringOrNull(role.roleId)) : stringOrNull(role);
    if (!rawId) continue;
    const label = isPlainObject(role) ? (stringOrNull(role.label) ?? stringOrNull(role.name) ?? rawId) : rawId;
    actors.push({id: rawId, label, kind: 'role', terms: [], evidence: 'case-reference', sourceRefs: []});
  }
  return actors;
}

/**
 * intake 业务理解：只包含能从用户原话、随附资料或明确案例引用归因的内容。
 * 没有可执行规格身份，也没有任何 executable 效果。
 */
export function buildIntakeUnderstanding({projectId = null, turn = null, sourceBundle = null} = {}) {
  const plainTurn = isPlainObject(turn) ? turn : null;
  const text = typeof plainTurn?.text === 'string' ? plainTurn.text : EMPTY_INPUT;
  const materials = arrayOf(plainTurn?.materials).filter(isPlainObject).map(material => ({
    id: stringOrNull(material.id),
    name: stringOrNull(material.name),
    text: typeof material.text === 'string' ? material.text : EMPTY_INPUT,
  }));
  const requestId = stringOrNull(plainTurn?.requestId);
  const inputDigest = plainTurn
    ? canonicalHash({text, materials: materials.map(material => ({id: material.id, name: material.name, text: material.text}))})
    : null;
  const sourceBundleHash = sourceAddress(sourceBundle, {projectId, requestId});
  if (!sourceBundleHash) sourceBundle = null;
  const diagnostics = [];

  const bundleRefs = bundleSourceRefs(sourceBundle);
  const userRef = bundleRefs.find(ref => ref.kind === 'user-message') ?? refObject('user-message', requestId);
  const materialRefs = materials.filter(material => material.id).map(material => ({kind: 'material', id: material.id}));
  const {ref: caseRef, quote: caseQuote} = intakeCaseReference(plainTurn, sourceBundle);
  const citationRefs = uniqueRefs([userRef, ...materialRefs, caseRef, ...bundleRefs]);

  // ---- actors：只包含文本/案例实际提到的角色词。 ---------------------------------
  const userSegments = [];
  if (text.trim()) userSegments.push({text, refs: uniqueRefs([userRef])});
  for (const material of materials) {
    if (!material.text.trim()) continue;
    userSegments.push({text: material.text, refs: uniqueRefs([refObject('material', material.id)])});
  }
  const caseSegments = caseQuote ? [{text: caseQuote, refs: uniqueRefs([caseRef])}] : [];
  const actors = [];
  const actorById = new Map();
  const addActor = entry => {
    const existing = actorById.get(entry.id);
    if (existing) {
      existing.sourceRefs = uniqueRefs([...existing.sourceRefs, ...entry.sourceRefs]);
      if (entry.evidence === 'user-stated') existing.evidence = 'user-stated';
      return;
    }
    actorById.set(entry.id, entry);
    actors.push(entry);
  };
  for (const definition of INTAKE_ACTORS) {
    const statedIn = userSegments.filter(segment => definition.terms.some(term => segment.text.includes(term)));
    const citedIn = caseSegments.filter(segment => definition.terms.some(term => segment.text.includes(term)));
    if (!statedIn.length && !citedIn.length) continue;
    const segments = statedIn.length ? statedIn : citedIn;
    addActor({
      id: definition.id,
      label: definition.label,
      kind: definition.kind,
      sourceRefs: uniqueRefs(segments.flatMap(segment => segment.refs)),
      evidence: statedIn.length ? 'user-stated' : 'case-reference',
    });
  }
  for (const actor of bundleActors(sourceBundle)) {
    addActor({...actor, sourceRefs: uniqueRefs([caseRef, ...bundleRefs.filter(ref => ref.kind === 'source')])});
  }

  // ---- scope：原话里明确说到的目标 + 明确排除项；演示配置作为暂定项。 --------------
  const included = [];
  const excluded = [];
  let includedIndex = 0;
  let excludedIndex = 0;
  const segmentsForScope = [
    ...splitClauses(text).map(clause => ({text: clause, refs: uniqueRefs([userRef])})),
    ...materials.flatMap(material => splitClauses(material.text).map(clause => ({text: clause, refs: uniqueRefs([refObject('material', material.id)])}))),
  ].slice(0, 16);
  for (const segment of segmentsForScope) {
    if (/^(?:不含|不包括|不包含|不做|不涉及)/u.test(segment.text)) {
      excludedIndex += 1;
      excluded.push({
        id: `scope.excluded.${excludedIndex}`,
        text: segment.text,
        sourceRefs: uniqueRefs(segment.refs),
        provisional: false,
        contested: false,
        objectRefs: [],
      });
      continue;
    }
    // 权限类分句不再同时记为「销售/仓库」业务目标：只有出现明确动作词时才保留动作类目标。
    const permissionHint = PERMISSION_GOAL_TERMS.some(term => segment.text.includes(term));
    const actionHint = ACTION_GOAL_TERMS.some(term => segment.text.includes(term));
    for (const goal of INTAKE_GOALS) {
      if (!goal.terms.some(term => segment.text.includes(term))) continue;
      if (permissionHint && !actionHint && goal.id !== 'goal.employee-permissions') continue;
      if (included.length >= 8) break;
      includedIndex += 1;
      included.push({
        id: `scope.included.${includedIndex}`,
        goalId: goal.id,
        text: segment.text,
        sourceRefs: uniqueRefs(segment.refs),
        provisional: false,
        contested: false,
        objectRefs: [],
      });
    }
  }
  const deployment = sourceBundle?.schema === SOURCE_BUNDLE_SCHEMA
    ? arrayOf(sourceBundle.knowledge).find(entry => entry?.id === 'knowledge.case.deployment'
      && typeof entry.text === 'string' && entry.text.trim()) : null;
  const provisional = deployment ? [{
    id: 'scope.provisional.demo-configuration',
    text: deployment.text,
    sourceRefs: [{kind: 'source', id: deployment.id}],
    provisional: true,
    contested: false,
    objectRefs: [],
  }] : [];

  // ---- unresolved：只提问原话没有回答的业务政策。 --------------------------------
  const inputText = [text, ...materials.map(material => material.text)].filter(Boolean).join('\n');
  const unresolved = [];
  const deliveryRelevant = /订单|交付|交货|发货|出库|库存|缺货/u.test(inputText);
  if (deliveryRelevant && !DELIVERY_POLICY_ANSWERED.test(inputText)) {
    unresolved.push({
      id: 'question.delivery-policy.whole-or-partial',
      question: 'Which delivery policy applies: complete orders only, or allow backorders and partial delivery?',
      affects: [],
      status: 'open',
      sourceRefs: uniqueRefs(citationRefs),
    });
  }
  const accessRelevant = /权限|角色|员工|销售|仓库|客户|可见|能看|查看|操作/u.test(inputText);
  if (accessRelevant && !ACCESS_POLICY_ANSWERED.test(inputText)) {
    unresolved.push({
      id: 'question.record-ownership.who-may-access',
      question: 'Who may view and operate orders: owners only, sales, warehouse, or each customer within their portal scope?',
      affects: [],
      status: 'open',
      sourceRefs: uniqueRefs(citationRefs),
    });
  }

  // ---- summary：只转述用户词句。 ------------------------------------------------
  const userClauses = splitClauses(text);
  const materialClauses = materials.flatMap(material => splitClauses(material.text));
  const quoted = (userClauses.length ? userClauses : materialClauses).slice(0, 3);
  let summaryText = quoted.length
    ? `${userClauses.length ? 'Request excerpts' : 'Material excerpts'}: ${quoted.map(clause => `“${clause}”`).join('; ')}`
    : 'No user request or material is available to summarize.';
  if (materials.length) summaryText += ` Attached materials: ${materials.length}.`;

  if (!text.trim() && !materials.length) {
    diagnostics.push(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.INPUT_EMPTY,
      'This message has no user request or material to summarize.', {kind: 'intake', id: requestId}));
  }
  diagnostics.push(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.NO_EXECUTABLE_SPECIFICATION,
    'No validated executable specification is available. This view summarizes the recorded sources; no model was executed or verified.', {kind: 'intake', id: requestId}));

  return {
    schema: BUSINESS_UNDERSTANDING_SCHEMA,
    maturity: 'intake',
    basis: {
      projectId: stringOrNull(projectId),
      requestId,
      inputDigest,
      sourceBundleHash,
      projectionVersion: UNDERSTANDING_PROJECTION_VERSION,
    },
    summary: {
      text: summaryText,
      sourceRefs: uniqueRefs([userRef, ...materialRefs, ...bundleRefs, caseRef]),
      objectRefs: caseRef ? [{kind: 'case', id: caseRef.id}] : [],
    },
    scope: {included, excluded, provisional},
    actors,
    stories: [],
    graph: {nodes: [], edges: []},
    permissions: [],
    unresolved,
    diagnostics: dedupeDiagnostics(diagnostics),
  };
}

// ---------------------------------------------------------------------------
// working：受限表达式模板（guard / effect 只在这几种结构里转写）。
// ---------------------------------------------------------------------------
const COMPARE_WORDS = Object.freeze({eq: 'equals', ne: 'does not equal', gt: 'is greater than', gte: 'is at least', lt: 'is less than', lte: 'is at most'});
const MAX_EXPRESSION_DEPTH = 12;

function modelFieldIndex(model) {
  const index = new Map();
  for (const entity of arrayOf(model?.entities)) {
    for (const field of arrayOf(entity?.fields)) {
      if (!isPlainObject(field) || typeof field.id !== 'string') continue;
      index.set(field.id, {...field, entityId: typeof entity.id === 'string' ? entity.id : null});
    }
  }
  return index;
}

function expressionContext(inputFields, fieldIndex) {
  const inputs = new Map();
  for (const field of arrayOf(inputFields)) if (isPlainObject(field) && typeof field.id === 'string') inputs.set(field.id, field);
  return {inputFields: inputs, fieldIndex};
}

/** 受限模板：literal / field(input) / input / compare / nonBlank / textLength / not / all / any / hasKey。 */
function describeBoundedExpression(expression, context, depth = 0) {
  if (!isPlainObject(expression) || depth > MAX_EXPRESSION_DEPTH) return null;
  switch (expression.op) {
    case 'literal':
      return formatScalar(expression.value);
    case 'field': {
      const id = stringOrNull(expression.id);
      if (!id) return null;
      const input = context.inputFields.get(id);
      if (input) return `Input "${input.name ?? input.id}"`;
      const field = context.fieldIndex.get(id);
      return field ? `"${field.name ?? field.id}"` : null;
    }
    case 'input': {
      const id = stringOrNull(expression.id) ?? stringOrNull(expression.name);
      if (!id) return null;
      const input = context.inputFields.get(id);
      if (input) return `Input "${input.name ?? input.id}"`;
      const field = context.fieldIndex.get(id);
      return field ? `"${field.name ?? field.id}"` : null;
    }
    case 'compare': {
      const word = COMPARE_WORDS[expression.operator];
      if (!word) return null;
      const left = describeBoundedExpression(expression.left, context, depth + 1);
      const right = describeBoundedExpression(expression.right, context, depth + 1);
      return left && right ? `${left} ${word} ${right}` : null;
    }
    case 'nonBlank':
    case 'textLength': {
      const inner = describeBoundedExpression(expression.arg, context, depth + 1);
      if (!inner) return null;
      return expression.op === 'nonBlank' ? `${inner} is not blank` : `Length of ${inner} (Unicode code points after trimming)`;
    }
    case 'not': {
      const inner = describeBoundedExpression(expression.arg, context, depth + 1);
      return inner ? `Not (${inner})` : null;
    }
    case 'all':
    case 'any': {
      const parts = arrayOf(expression.args).map(item => describeBoundedExpression(item, context, depth + 1));
      if (!parts.length || parts.some(part => !part)) return null;
      return parts.join(expression.op === 'all' ? ' and ' : ' or ');
    }
    case 'hasKey': {
      const from = isPlainObject(expression.from) && expression.from.op === 'field'
        ? context.fieldIndex.get(stringOrNull(expression.from.id)) ?? null : null;
      if (!from || !isPlainObject(expression.key)) return null;
      const parts = [];
      for (const [keyId, valueExpression] of Object.entries(expression.key)) {
        const valueText = describeBoundedExpression(valueExpression, context, depth + 1);
        if (!valueText) return null;
        parts.push(`${keyId}=${valueText}`);
      }
      return parts.length ? `"${from.name ?? from.id}" contains the key ${parts.join(', ')}` : null;
    }
    default:
      return null;
  }
}

function isTrivialTrue(expression) {
  return isPlainObject(expression) && expression.op === 'literal' && expression.value === true;
}

/** 找出受限模板之外的第一处 op（仅用于诊断文案，不改变「不可解释」的判定）。 */
function firstOpaqueOp(expression, context, depth = 0) {
  if (describeBoundedExpression(expression, context, depth)) return null;
  if (!isPlainObject(expression) || depth > MAX_EXPRESSION_DEPTH) return 'unknown';
  switch (expression.op) {
    case 'literal':
    case 'field':
    case 'input':
      return expression.op;
    case 'compare':
      return firstOpaqueOp(expression.left, context, depth + 1)
        ?? firstOpaqueOp(expression.right, context, depth + 1) ?? 'compare';
    case 'nonBlank':
    case 'textLength':
    case 'not':
      return firstOpaqueOp(expression.arg, context, depth + 1) ?? expression.op;
    case 'all':
    case 'any': {
      for (const argument of arrayOf(expression.args)) {
        const op = firstOpaqueOp(argument, context, depth + 1);
        if (op) return op;
      }
      return expression.op;
    }
    case 'hasKey':
      return 'hasKey';
    default:
      return stringOrNull(expression.op) ?? 'unknown';
  }
}

function describeGuard(guard, context) {
  if (!guard) return {ok: true, atoms: [], opaqueOp: null};
  if (isPlainObject(guard) && guard.op === 'all' && arrayOf(guard.args).length) {
    const atoms = [];
    for (const argument of guard.args) {
      const text = describeBoundedExpression(argument, context);
      if (!text) return {ok: false, atoms: [], opaqueOp: firstOpaqueOp(argument, context)};
      atoms.push(text);
    }
    return {ok: true, atoms, opaqueOp: null};
  }
  const text = describeBoundedExpression(guard, context);
  return text ? {ok: true, atoms: [text], opaqueOp: null}
    : {ok: false, atoms: [], opaqueOp: firstOpaqueOp(guard, context)};
}

function isFieldReferenceOf(expression, fieldId) {
  return isPlainObject(expression) && expression.op === 'field' && expression.id === fieldId;
}

function describeRecordValue(expression, context, {allowRowCopy = false, rowVariable = null} = {}) {
  if (!isPlainObject(expression)) return null;
  if (expression.op === 'literal') return formatScalar(expression.value);
  if (expression.op === 'field') {
    const input = context.inputFields.get(stringOrNull(expression.id));
    return input ? `input "${input.name ?? input.id}"` : null;
  }
  if (expression.op === 'get') {
    const record = expression.record;
    if (allowRowCopy && isPlainObject(record) && record.op === 'variable' && record.name === rowVariable) return 'keep the existing value';
    return null;
  }
  return null;
}

function describeRecordValues(fields, context, options = {}) {
  if (!isPlainObject(fields)) return {ok: false, values: [], opaqueOp: 'record'};
  const values = [];
  for (const [columnId, expression] of Object.entries(fields)) {
    const text = describeRecordValue(expression, context, options);
    if (!text) return {ok: false, values: [], opaqueOp: isPlainObject(expression) ? (stringOrNull(expression.op) ?? 'unknown') : 'unknown'};
    values.push({columnId, text});
  }
  return values.length ? {ok: true, values, opaqueOp: null} : {ok: false, values: [], opaqueOp: 'record'};
}

function describeKeyValue(expression, context) {
  if (!isPlainObject(expression)) return null;
  if (expression.op === 'field') {
    const input = context.inputFields.get(stringOrNull(expression.id));
    return input ? `Input "${input.name ?? input.id}"` : null;
  }
  if (expression.op === 'literal') return formatScalar(expression.value);
  return null;
}

/**
 * 识别两种可平凡描述的写回：appendRecord（`concat(list, list(record))`）与
 * updateByKey（`map(list, if(compare(get(row,key), key), record, row))`）。
 * 其它形态（顶层 if、算术、嵌套 if、readByKey 等）一律视为不可解释。
 */
function describeEffect(effect, context) {
  const fieldId = isPlainObject(effect) ? stringOrNull(effect.fieldId) : null;
  const value = isPlainObject(effect) ? effect.value : null;
  const target = fieldId ? context.fieldIndex.get(fieldId) ?? null : null;
  if (!target || !isPlainObject(value)) {
    return {ok: false, fieldId, op: isPlainObject(value) ? stringOrNull(value.op) : null,
      opaqueOp: isPlainObject(value) ? (stringOrNull(value.op) ?? 'unknown') : 'unknown'};
  }
  if (value.op === 'concat'
    && isFieldReferenceOf(value.left, fieldId)
    && isPlainObject(value.right) && value.right.op === 'list'
    && arrayOf(value.right.items).length === 1
    && isPlainObject(value.right.items[0]) && value.right.items[0].op === 'record') {
    const described = describeRecordValues(value.right.items[0].fields, context);
    if (!described.ok) return {ok: false, fieldId, op: 'concat', opaqueOp: described.opaqueOp};
    return {ok: true, mode: 'appendRecord', fieldId, field: target, values: described.values, keyColumn: null, keyText: null};
  }
  if (value.op === 'map'
    && isFieldReferenceOf(value.collection, fieldId)
    && isPlainObject(value.value) && value.value.op === 'if') {
    const branch = value.value;
    const rowVariable = stringOrNull(value.as);
    const condition = branch.condition;
    const then = branch.then;
    const otherwise = branch.else;
    if (rowVariable
      && isPlainObject(condition) && condition.op === 'compare' && condition.operator === 'eq'
      && isPlainObject(condition.left) && condition.left.op === 'get'
      && isPlainObject(condition.left.record) && condition.left.record.op === 'variable' && condition.left.record.name === rowVariable
      && typeof condition.left.fieldId === 'string' && condition.left.fieldId
      && isPlainObject(then) && then.op === 'record'
      && isPlainObject(otherwise) && otherwise.op === 'variable' && otherwise.name === rowVariable) {
      const keyText = describeKeyValue(condition.right, context);
      if (!keyText) {
        return {ok: false, fieldId, op: 'map',
          opaqueOp: isPlainObject(condition.right) ? (stringOrNull(condition.right.op) ?? 'query-key') : 'query-key'};
      }
      const described = describeRecordValues(then.fields, context, {allowRowCopy: true, rowVariable});
      if (!described.ok) return {ok: false, fieldId, op: 'map', opaqueOp: described.opaqueOp};
      return {ok: true, mode: 'updateByKey', fieldId, field: target, values: described.values, keyColumn: condition.left.fieldId, keyText};
    }
    return {ok: false, fieldId, op: 'map', opaqueOp: 'map+if'};
  }
  return {ok: false, fieldId, op: stringOrNull(value.op), opaqueOp: stringOrNull(value.op) ?? 'unknown'};
}

function changeEntry(described, knownSources, unknownSink) {
  const entityId = described.field.entityId ?? null;
  const objectRefs = [];
  pushRef(objectRefs, refObject('field', described.fieldId));
  pushRef(objectRefs, refObject('entity', entityId));
  const shown = described.values.slice(0, 6);
  const valuesText = shown.map(value => `${value.columnId}=${value.text}`).join(', ')
    + (described.values.length > shown.length ? `, ${described.values.length} columns in total` : '');
  const label = described.field.name ?? described.field.id;
  const text = described.mode === 'appendRecord'
    ? `Append a record to "${label}": ${valuesText}.`
    : `Update the matching record in "${label}" by ${described.keyColumn}=${described.keyText}: ${valuesText}.`;
  return {
    kind: described.mode,
    entityId,
    fieldId: described.fieldId,
    text,
    values: described.values.map(value => ({fieldId: value.columnId, text: value.text})),
    objectRefs,
    sourceRefs: sourceRefsFor(described.field.sourceRefs, knownSources, unknownSink),
  };
}

function refusalEntries(action, constraintsByEntity) {
  const refusals = [];
  for (const notice of arrayOf(action?.notices)) {
    if (!isPlainObject(notice) || notice.status !== 'denied') continue;
    const message = isPlainObject(notice.message) && notice.message.op === 'literal' ? notice.message.value : null;
    if (typeof message !== 'string' || !message) continue;
    refusals.push({
      kind: 'notice',
      text: `Refused: ${message}`,
      objectRef: {kind: 'action', id: action.id},
    });
  }
  const entityId = typeof action?.entityId === 'string' ? action.entityId : null;
  for (const constraint of arrayOf(entityId ? constraintsByEntity.get(entityId) : null)) {
    const text = typeof constraint.text === 'string' && constraint.text.trim() ? constraint.text.trim() : null;
    if (!text) continue;
    refusals.push({
      kind: 'constraint',
      text: `Constraint: ${text}`,
      objectRef: {kind: 'constraint', id: constraint.id},
    });
  }
  return refusals;
}

function resolveStepActorRoles(step, action, query) {
  const explicit = Array.isArray(step?.actorRoles) ? step.actorRoles.filter(role => typeof role === 'string' && role) : null;
  const automatic = step?.actorRolesByAction === 'auto' || step?.actorRolesFrom === 'action' || step?.actorRoles === 'auto';
  if (explicit && !automatic) return explicit;
  const declaration = action ?? query ?? null;
  const allowed = [...arrayOf(declaration?.allowedRoles)].filter(role => typeof role === 'string' && role).sort(compareUnits);
  return allowed.length ? [allowed[0]] : [];
}

function formatStepInput(input, inputFields) {
  const pairs = [];
  for (const field of inputFields) {
    const value = isPlainObject(input) ? input[field.id] : undefined;
    const formatted = formatScalar(value);
    if (!formatted) continue;
    pairs.push(`${field.name ?? field.id}=${formatted}`);
  }
  return pairs;
}

// ---------------------------------------------------------------------------
// working：stories（来自 space.trajectories）+ graph（只由声明顺序与结构化条件产生）。
// ---------------------------------------------------------------------------
function unresolvedHolesOf(space) {
  return arrayOf(space?.holes).filter(hole => isPlainObject(hole) && typeof hole.id === 'string'
    && hole.status !== 'resolved' && hole.status !== 'out_of_scope');
}

function buildStories({space, candidate, knownSources, holes, diagnostics, unknownSink}) {
  const model = candidate.model;
  const actions = new Map(arrayOf(model.actions).filter(action => isPlainObject(action) && typeof action.id === 'string').map(action => [action.id, action]));
  const queries = mergedQueries(model, candidate.queryModule);
  const queryMap = new Map(queries.map(query => [query.id, query]));
  const fieldIndex = modelFieldIndex(model);
  const roles = new Map(arrayOf(model.roles).filter(role => isPlainObject(role) && typeof role.id === 'string').map(role => [role.id, role]));
  const constraintsByEntity = new Map();
  for (const constraint of arrayOf(model.constraints)) {
    if (!isPlainObject(constraint) || typeof constraint.entityId !== 'string') continue;
    if (!constraintsByEntity.has(constraint.entityId)) constraintsByEntity.set(constraint.entityId, []);
    constraintsByEntity.get(constraint.entityId).push(constraint);
  }
  const observerByTrajectory = new Map();
  const conditionalObservers = [];
  for (const observer of arrayOf(space?.observers)) {
    if (!isPlainObject(observer)) continue;
    const trajectoryId = stringOrNull(observer.projection?.trajectoryId);
    if (!trajectoryId) continue;
    if (!observerByTrajectory.has(trajectoryId)) observerByTrajectory.set(trajectoryId, []);
    const observerId = stringOrNull(observer.id);
    if (observerId) observerByTrajectory.get(trajectoryId).push(observerId);
    if (isPlainObject(observer.conditional) && stringOrNull(observer.conditional.holeId)) {
      conditionalObservers.push({observerId, trajectoryId, holeId: observer.conditional.holeId});
    }
  }
  const stories = [];
  const nodes = [];
  const edges = [];
  const nodeIds = new Set();
  const pushNode = node => {
    if (!node || nodeIds.has(node.id)) return;
    nodeIds.add(node.id);
    nodes.push(node);
  };

  for (const trajectory of arrayOf(space?.trajectories)) {
    if (!isPlainObject(trajectory) || typeof trajectory.id !== 'string' || !trajectory.id) continue;
    const observerIds = observerByTrajectory.get(trajectory.id) ?? [];
    const decisionRefs = holes
      .filter(hole => arrayOf(hole.affects).some(observerId => observerIds.includes(observerId)))
      .map(hole => hole.id);
    const storySteps = [];
    const nodeIdsForSteps = [];
    for (const step of arrayOf(trajectory.steps)) {
      if (!isPlainObject(step) || typeof step.id !== 'string' || !step.id) continue;
      const stepRef = `step.${trajectory.id}.${step.id}`;
      const actionId = stringOrNull(step.actionId);
      const queryId = stringOrNull(step.queryId);
      const action = actionId ? actions.get(actionId) ?? null : null;
      const query = queryId ? queryMap.get(queryId) ?? null : null;
      const context = expressionContext(action?.inputFields ?? [], fieldIndex);
      const queryContext = expressionContext(query?.inputFields ?? [], fieldIndex);
      const resolvedRoles = resolveStepActorRoles(step, action, query);
      const actorRefs = [];
      let executable = true;
      let text = EMPTY_INPUT;
      let actionRef = null;
      let queryRef = null;
      const preconditions = [];
      const changes = [];
      const refusal = [];
      const objectRefs = [];
      const stepSourceRefs = [];
      const stepDiagnostics = [];
      const addDiagnostic = diagnostic => stepDiagnostics.push(diagnostic);

      if (action) {
        actionRef = action.id;
        const roleLabels = resolvedRoles.filter(roleId => roles.has(roleId)).map(roleId => roles.get(roleId).name ?? roleId);
        const inputPairs = formatStepInput(step.input, arrayOf(action.inputFields).filter(field => isPlainObject(field) && typeof field.id === 'string'));
        const head = roleLabels.length ? `Run "${action.name ?? action.id}" (${roleLabels.join(', ')})` : `Run "${action.name ?? action.id}"`;
        text = inputPairs.length ? `${head}: ${inputPairs.join(', ')}.` : `${head}.`;
        pushRef(objectRefs, refObject('action', action.id));
        for (const sourceRef of sourceRefsFor(action.sourceRefs, knownSources, unknownSink)) pushRef(stepSourceRefs, sourceRef);
        const guard = describeGuard(action.guard, context);
        if (!guard.ok) {
          executable = false;
          addDiagnostic(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.EXPRESSION_OPAQUE,
            `Action "${action.name ?? action.id}" has an unsupported guard structure (${guard.opaqueOp ?? 'unknown'}). No business meaning was inferred; this step is marked non-executable.`,
            {kind: 'action', id: action.id}));
        }
        for (const [index, atom] of guard.atoms.entries()) {
          const precondition = {
            id: `precondition.${trajectory.id}.${step.id}.${index + 1}`,
            text: atom,
            kind: 'guard',
            objectRef: {kind: 'action', id: action.id},
          };
          preconditions.push(precondition);
        }
        for (const effect of arrayOf(action.effects)) {
          const described = describeEffect(effect, context);
          if (!described.ok) {
            executable = false;
            addDiagnostic(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.EXPRESSION_OPAQUE,
              `Action "${action.name ?? action.id}" has an unsupported write expression for "${stringOrNull(described.fieldId) ?? 'unknown field'}" (${described.opaqueOp ?? 'unknown'}). No business meaning was inferred.`,
              {kind: 'action', id: action.id}));
            continue;
          }
          const change = changeEntry(described, knownSources, unknownSink);
          changes.push(change);
          for (const ref of change.objectRefs) pushRef(objectRefs, ref);
        }
        for (const entry of refusalEntries(action, constraintsByEntity)) {
          refusal.push({kind: entry.kind, text: entry.text, objectRef: entry.objectRef});
        }
      } else if (query) {
        queryRef = query.id;
        const roleLabels = resolvedRoles.filter(roleId => roles.has(roleId)).map(roleId => roles.get(roleId).name ?? roleId);
        const head = roleLabels.length ? `Query "${query.name ?? query.id}" (${roleLabels.join(', ')})` : `Query "${query.name ?? query.id}"`;
        const predicate = describeGuard(query.predicate, queryContext);
        if (!predicate.ok) {
          executable = false;
          addDiagnostic(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.EXPRESSION_OPAQUE,
            `Query "${query.name ?? query.id}" has an unsupported predicate structure. No business meaning was inferred.`,
            {kind: 'query', id: query.id}));
        }
        const visibility = describeBoundedExpression(query.visibility, queryContext);
        if (!visibility) {
          executable = false;
          addDiagnostic(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.EXPRESSION_OPAQUE,
            `Query "${query.name ?? query.id}" has an unsupported visibility expression. No business meaning was inferred.`,
            {kind: 'query', id: query.id}));
        }
        const atoms = isTrivialTrue(query.predicate) ? [] : predicate.atoms;
        if (visibility && !isTrivialTrue(query.visibility)) atoms.push(`Visible only when ${visibility}`);
        for (const [index, atom] of atoms.entries()) {
          preconditions.push({
            id: `precondition.${trajectory.id}.${step.id}.${index + 1}`,
            text: atom,
            kind: 'query',
            objectRef: {kind: 'query', id: query.id},
          });
        }
        text = `${head}.`;
        pushRef(objectRefs, refObject('query', query.id));
        for (const sourceRef of sourceRefsFor(query.sourceRefs, knownSources, unknownSink)) pushRef(stepSourceRefs, sourceRef);
      } else {
        executable = false;
        text = actionId || queryId
          ? `Step "${step.label ?? step.id}" references ${actionId ? 'action' : 'query'} "${actionId ?? queryId}", which is not declared in the candidate.`
          : `Step "${step.label ?? step.id}" declares no action or query.`;
        addDiagnostic(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.STEP_NOT_DECLARED,
          text, {kind: 'step', id: stepRef}));
      }

      for (const roleId of resolvedRoles) {
        if (roles.has(roleId)) {
          actorRefs.push(roleId);
          continue;
        }
        addDiagnostic(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.ROLE_NOT_DECLARED,
          `Referenced role "${roleId}" is not declared in the candidate model and was omitted from actorRefs.`,
          {kind: 'role', id: roleId}));
      }
      for (const diagnostic of stepDiagnostics) diagnostics.push(diagnostic);

      const storyStep = {
        id: stepRef,
        text,
        actorRefs,
        actionRef,
        queryRef,
        preconditions,
        changes,
        refusal,
        sourceRefs: uniqueRefs(stepSourceRefs),
        objectRefs: uniqueRefs(objectRefs),
        decisionRefs: [...decisionRefs],
        executable,
      };
      storySteps.push(storyStep);
      const nodeId = `node.${stepRef}`;
      nodeIdsForSteps.push(nodeId);
      const nodeRefs = [refObject('step', storyStep.id)];
      if (actionRef) pushRef(nodeRefs, refObject('action', actionRef));
      if (queryRef) pushRef(nodeRefs, refObject('query', queryRef));
      pushNode({
        id: nodeId,
        label: truncateText(step.label ?? action?.name ?? query?.name ?? step.id),
        kind: 'step',
        refs: nodeRefs,
      });
    }
    stories.push({
      id: `story.${trajectory.id}`,
      title: stringOrNull(trajectory.name) ?? trajectory.id,
      scenarioRef: trajectory.id,
      expectationBasis: 'declared-candidate',
      steps: storySteps,
    });
    for (let index = 0; index + 1 < nodeIdsForSteps.length; index += 1) {
      edges.push({
        id: `edge.sequence.${trajectory.id}.${index + 1}`,
        from: nodeIdsForSteps[index],
        to: nodeIdsForSteps[index + 1],
        kind: 'sequence',
      });
    }
  }

  // 角色节点与决策节点（全部来自真实声明）。
  for (const role of arrayOf(model.roles)) {
    if (!isPlainObject(role) || typeof role.id !== 'string') continue;
    pushNode({
      id: `node.actor.${role.id}`,
      label: truncateText(role.name ?? role.id),
      kind: 'actor',
      refs: [refObject('role', role.id)],
    });
  }
  for (const hole of holes) {
    pushNode({
      id: `node.decision.${hole.id}`,
      label: truncateText(hole.title ?? hole.question ?? hole.id),
      kind: 'decision',
      refs: [refObject('hole', hole.id)],
    });
  }
  // 结构化条件边：只有 space.observers 明确声明的 conditional 才产生（不臆造循环/分支）。
  const storiesByTrajectory = new Map(stories.map(story => [story.scenarioRef, story]));
  for (const conditional of conditionalObservers) {
    const story = storiesByTrajectory.get(conditional.trajectoryId) ?? null;
    const hole = holes.find(entry => entry.id === conditional.holeId) ?? null;
    if (!story || !hole || !story.steps.length) continue;
    const from = `node.decision.${hole.id}`;
    const to = `node.${story.steps[0].id}`;
    if (!nodeIds.has(from) || !nodeIds.has(to)) continue;
    edges.push({
      id: `edge.condition.${hole.id}.${conditional.trajectoryId}`,
      from,
      to,
      kind: 'condition',
    });
  }
  return {stories, graph: {nodes, edges}};
}

// ---------------------------------------------------------------------------
// working：permissions（role × recordRule + 角色显式 ACL 事实）。
// ---------------------------------------------------------------------------
const ACL_EXECUTION_NOTE = 'Record scope is a declaration-only projection. No Odoo ir.access records were created or modified, and no Odoo user was logged in.';

function permissionReceipt(reviewContext, name) {
  const context = isPlainObject(reviewContext) ? reviewContext : {};
  const candidates = [
    context[`${name}ReceiptId`],
    isPlainObject(context.receipts) ? context.receipts[name] : null,
    isPlainObject(context.permissionReceipts) ? context.permissionReceipts[name] : null,
    context[name],
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate) return candidate;
    if (isPlainObject(candidate) && stringOrNull(candidate.receiptId)) return candidate.receiptId;
  }
  return null;
}

function aclFactForRule(rule, aclProjection, roleBinding) {
  const aclRules = arrayOf(aclProjection?.rules);
  const match = aclRules.find(entry => entry.roleId === rule.roleId && entry.entityId === rule.entityId
    && arrayOf(entry.operations).join(',') === arrayOf(rule.operations).join(',')
    && entry.scope?.kind === rule.scope?.kind && (entry.scope?.fieldId ?? null) === (rule.scope?.fieldId ?? null)) ?? null;
  const odooGroups = arrayOf(roleBinding?.odooGroups);
  if (!match) {
    return {
      kind: 'record-rule',
      status: 'NOT_PROJECTED',
      execution: 'NOT EXECUTED',
      odooGroups,
      reasonCode: aclProjection ? 'ACL_MAPPING_MISSING' : 'ACL_PROJECTION_UNAVAILABLE',
      verifiedAgainst: null,
      message: ACL_EXECUTION_NOTE,
    };
  }
  return {
    kind: 'record-rule',
    status: match.status ?? 'NOT_EXECUTED',
    execution: match.execution ?? 'NOT EXECUTED',
    odooModel: match.odooModel ?? null,
    odooField: match.odooField ?? null,
    group: match.group ?? null,
    odooGroups,
    liveXmlid: match.candidate?.liveXmlid ?? null,
    liveDomain: match.candidate?.liveDomain ?? null,
    generatedDomain: match.candidate?.domain ?? null,
    reasonCode: match.reasonCode ?? null,
    verifiedAgainst: aclProjection?.verification ?? null,
    message: match.message ?? ACL_EXECUTION_NOTE,
  };
}

function roleAclFact(roleBinding) {
  const odooGroups = arrayOf(roleBinding?.odooGroups);
  const userType = stringOrNull(roleBinding?.userType);
  const privilege = stringOrNull(roleBinding?.privilege);
  return {
    kind: 'role-groups',
    status: odooGroups.length || userType || privilege ? 'DECLARED_ONLY' : 'NOT_DECLARED',
    execution: 'NOT EXECUTED',
    odooGroups,
    userType,
    privilege,
    verifiedAgainst: null,
    message: 'The role declares only Odoo groups and user types. No ir.access records or menu/report bindings were generated or executed.',
  };
}

function buildQueryPermissions({candidate, reviewContext, knownSources, unknownSink}) {
  const roles = new Map(arrayOf(candidate.model.roles).map(role => [role.id, role.name ?? role.id]));
  const receipts = reviewContext?.queryReceipts;
  return arrayOf(candidate.queryModule?.queries).map(query => {
    const queryReceipt = isPlainObject(receipts) && Object.hasOwn(receipts, query.id) ? receipts[query.id] : null;
    const roleIds = arrayOf(query.allowedRoles);
    const interpretationReview = permissionReceipt(queryReceipt, 'interpretationReview');
    const policyDecision = permissionReceipt(queryReceipt, 'policyDecision');
    const accessAuthorization = permissionReceipt(queryReceipt, 'accessAuthorization');
    return {
      id: `permission.${query.id}`,
      roleRef: roleIds.length === 1 ? roleIds[0] : null,
      roleName: roleIds.length ? roleIds.map(id => roles.get(id) ?? id).join(', ') : 'Public access',
      entityRef: query.id,
      operations: ['query'],
      scopeKind: 'query-visibility',
      fieldId: query.source?.op === 'field' ? query.source.id : null,
      odooGroups: [],
      aclFact: {kind: 'query-policy', status: 'DECLARED_ONLY', execution: 'NOT EXECUTED',
        message: 'The receipt applies to the DSL query. No Odoo execution was performed.'},
      sourceRefs: sourceRefsFor(query.sourceRefs, knownSources, unknownSink),
      interpretationReview: {status: interpretationReview ? 'reviewed' : 'pending', receiptId: interpretationReview},
      policyDecision: {status: policyDecision ? 'adopted' : 'pending', receiptId: policyDecision},
      accessAuthorization: {status: accessAuthorization ? 'authorized' : 'pending', receiptId: accessAuthorization},
    };
  });
}

function buildPermissions({space, candidate, reviewContext, knownSources, diagnostics, unknownSink}) {
  const model = candidate.model;
  const roles = arrayOf(model.roles).filter(role => isPlainObject(role) && typeof role.id === 'string');
  if (!roles.length) {
    diagnostics.push(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.NO_ROLES,
      'The candidate model declares no roles, so no permission entries were produced. Roles are not inferred from actions.',
      {kind: 'candidate', id: candidate.id ?? null}));
    return [];
  }
  const ruleInfo = recordRulesFromCandidate(candidate);
  if (!ruleInfo.ok) {
    diagnostics.push(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.PERMISSION_RULE_INVALID,
      `The candidate record-scope rules are invalid (${arrayOf(ruleInfo.diagnostics).map(item => item.message).join('; ') || 'no reason provided'}). No record-scope permission entries were produced.`,
      {kind: 'candidate', id: candidate.id ?? null}));
  }
  const rules = ruleInfo.ok ? arrayOf(ruleInfo.rules) : [];
  let aclProjection = null;
  try {
    aclProjection = projectOdooRecordRules({space, candidate});
  } catch {
    aclProjection = null;
  }
  const bindings = new Map(arrayOf(candidate.roleBindings).filter(binding => isPlainObject(binding) && typeof binding.id === 'string')
    .map(binding => [binding.id, binding]));
  const receipts = {
    interpretationReview: permissionReceipt(reviewContext, 'interpretationReview'),
    policyDecision: permissionReceipt(reviewContext, 'policyDecision'),
    accessAuthorization: permissionReceipt(reviewContext, 'accessAuthorization'),
  };
  const permissions = [];
  for (const role of roles) {
    const binding = bindings.get(role.id) ?? null;
    const roleSourceRefs = sourceRefsFor(role.sourceRefs, knownSources, unknownSink);
    const roleRules = rules.filter(rule => rule.roleId === role.id);
    // 没有记录范围规则、也没有显式 Odoo 组/用户类型的角色没有任何可陈述的 ACL 事实。
    const hasAclBinding = arrayOf(binding?.odooGroups).length > 0
      || Boolean(stringOrNull(binding?.userType)) || Boolean(stringOrNull(binding?.privilege));
    if (!roleRules.length && !hasAclBinding) continue;
    const entries = roleRules.length
      ? roleRules.map(rule => ({rule, aclFact: aclFactForRule(rule, aclProjection, binding)}))
      : [{rule: null, aclFact: roleAclFact(binding)}];
    for (const {rule, aclFact} of entries) {
      const isRecordRule = Boolean(rule);
      const odooGroups = arrayOf(binding?.odooGroups);
      const operations = isRecordRule ? [...arrayOf(rule.operations)] : [];
      const scopeKind = isRecordRule ? (stringOrNull(rule.scope?.kind) ?? 'all') : null;
      const fieldId = isRecordRule ? stringOrNull(rule.scope?.fieldId) : null;
      const entityRef = isRecordRule ? stringOrNull(rule.entityId) : null;
      const idParts = [
        'permission',
        slug(role.id, 'role'),
        entityRef ? slug(entityRef, 'entity') : 'acl',
        scopeKind ?? 'groups',
        isRecordRule ? operations.join('-') || 'none' : slug(odooGroups.join('+') || 'undeclared', 'groups'),
      ];
      permissions.push({
        id: idParts.join('.'),
        roleRef: role.id,
        roleName: role.name ?? role.id,
        entityRef,
        operations,
        scopeKind,
        fieldId,
        odooGroups: [...odooGroups],
        aclFact,
        sourceRefs: uniqueRefs(roleSourceRefs),
        interpretationReview: {
          status: receipts.interpretationReview ? 'reviewed' : 'pending',
          receiptId: receipts.interpretationReview,
        },
        policyDecision: {
          status: isRecordRule ? (receipts.policyDecision ? 'adopted' : 'pending') : 'not-applicable',
          receiptId: isRecordRule ? receipts.policyDecision : null,
        },
        accessAuthorization: {
          status: odooGroups.length ? (receipts.accessAuthorization ? 'authorized' : 'pending') : 'not-applicable',
          receiptId: odooGroups.length ? receipts.accessAuthorization : null,
        },
      });
    }
  }
  if (isPlainObject(reviewContext?.queryReceipts) && candidate.queryModule) {
    permissions.push(...buildQueryPermissions({candidate, reviewContext, knownSources, unknownSink}));
  }
  return permissions;
}

// ---------------------------------------------------------------------------
// working：scope / unresolved / summary / basis。
// ---------------------------------------------------------------------------
const SCOPE_BOUNDARY = String.raw`(?:(?:the|this|current)\s+)?(?:(?:pilot|project|release)\s+)?scope`;
const SCOPE_EXCLUSION_LABEL = new RegExp(String.raw`^(?:(?:out[ -]of|outside)\s+${SCOPE_BOUNDARY}|excluded|not\s+included)\s*:\s*[^.!?]+\.?$`, 'iu');
const SCOPE_EXCLUSION_PREDICATE = new RegExp(String.raw`^[^.!?]+?\s+(?:is|are|remain|remains)\s+(?:(?:out[ -]of|outside)\s+${SCOPE_BOUNDARY}|(?:explicitly\s+)?excluded\s+from\s+${SCOPE_BOUNDARY})\.?$`, 'iu');
const SCOPE_EXCLUSION_DECLARATION = /^(?:this|the)\s+(?:pilot|project|release)\s+(?:excludes|does\s+not\s+include)\s+[^.!?]+\.?$/iu;

function declaresScopeExclusion(text) {
  if (/^(?:不含|不包括|不包含|不做|不涉及)/u.test(text)) return true;
  // Recognize whole explicit clauses, not questions, conditional rules or a
  // suffix in a mixed paragraph. Classification never rewrites the declaration.
  if (/\b(?:if|whether)\b|^(?:confirm|clarify|determine|ask|check)\b/iu.test(text)) return false;
  if (SCOPE_EXCLUSION_LABEL.test(text)) return true;
  if (/^(?:no(?:thing|body)?|none|neither|not)\b|\b(?:rule|label|message|statement|sentence|text)\s+(?:says?|states?|reads?|records?|describes?)\b/iu.test(text)) return false;
  return SCOPE_EXCLUSION_PREDICATE.test(text) || SCOPE_EXCLUSION_DECLARATION.test(text);
}

function describeScopeFromDeclaration(space, knownSources, unknownSink) {
  const description = typeof space?.scope?.description === 'string' ? space.scope.description : EMPTY_INPUT;
  const scopeSourceRefs = sourceRefsFor(space?.scope?.sourceIds, knownSources, unknownSink);
  const included = [];
  const excluded = [];
  const parts = description.split(/[。；;\n]/u).map(part => part.trim()).filter(Boolean);
  if (parts.length) {
    let includedIndex = 0;
    let excludedIndex = 0;
    for (const part of parts) {
      if (declaresScopeExclusion(part)) {
        excludedIndex += 1;
        excluded.push({id: `scope.excluded.${excludedIndex}`, text: part, sourceRefs: uniqueRefs(scopeSourceRefs), provisional: false, contested: false, objectRefs: []});
        continue;
      }
      includedIndex += 1;
      included.push({id: `scope.included.${includedIndex}`, text: part, sourceRefs: uniqueRefs(scopeSourceRefs), provisional: false, contested: false, objectRefs: []});
    }
    return {included, excluded};
  }
  for (const [index, capability] of arrayOf(space?.base?.capabilities).entries()) {
    if (!isPlainObject(capability) || typeof capability.id !== 'string') continue;
    included.push({
      id: `scope.included.capability.${index + 1}`,
      text: capability.id,
      sourceRefs: sourceRefsFor(capability.basis, knownSources, unknownSink),
      provisional: false,
      contested: false,
      objectRefs: [{kind: 'capability', id: capability.id}],
    });
  }
  return {included, excluded};
}

function describeUnresolvedHoles(holes, knownSources, unknownSink) {
  return holes.map(hole => ({
    id: hole.id,
    question: stringOrNull(hole.question) ?? stringOrNull(hole.title) ?? hole.id,
    affects: [...arrayOf(hole.affects)].filter(value => typeof value === 'string'),
    status: 'open',
    sourceRefs: sourceRefsFor(hole.basis, knownSources, unknownSink),
  }));
}

function describeProvisionalScope(space, holes) {
  const provisional = [];
  for (const hole of holes) {
    if (!stringOrNull(hole.provisionalAlternativeId)) continue;
    provisional.push({
      id: `scope.provisional.${slug(hole.id, 'hole')}`,
      text: truncateText(hole.title ?? hole.question ?? hole.id, 80),
      sourceRefs: [],
      provisional: true,
      contested: hole.status === 'conflicted',
      objectRefs: [{kind: 'hole', id: hole.id}],
    });
  }
  const proposedValues = isPlainObject(space?.proposedAssignment?.values) ? space.proposedAssignment.values : null;
  if (proposedValues && Object.keys(proposedValues).length) {
    provisional.push({
      id: 'scope.provisional.proposed-assignment',
      text: 'This working version is being tried with the proposed assignment.',
      sourceRefs: [],
      provisional: true,
      contested: false,
      objectRefs: [{kind: 'space', id: stringOrNull(space?.id)}],
    });
  }
  return provisional;
}

function workingIdentityOf({space, workbench, dslView}) {
  let spaceHash = null;
  try {
    spaceHash = stringOrNull(spaceIdentity(space).spaceHash);
  } catch {
    spaceHash = null;
  }
  const hash = spaceHash
    ?? stringOrNull(dslView?.working?.hash)
    ?? stringOrNull(workbench?.workingDraft?.hash)
    ?? null;
  const revision = integerOrNull(space?.revision)
    ?? integerOrNull(dslView?.working?.revision)
    ?? integerOrNull(workbench?.space?.revision)
    ?? null;
  return {revision, hash};
}

function reviewContextBasisOf(reviewContext) {
  const context = isPlainObject(reviewContext) ? reviewContext : {};
  return {
    contractHash: stringOrNull(context.contractHash),
    permissionHistoryHash: stringOrNull(context.permissionHistoryHash),
    sourceReviewHash: stringOrNull(context.sourceReviewHash),
    scenarioBindingHash: stringOrNull(context.scenarioBindingHash),
  };
}

/**
 * working basis 的 sourceBundleHash：优先使用调用方显式传入的 sourceBundle 或
 * reviewContext.sourceBundle/sourceBundleHash；都没有则 null（不伪造来源包身份）。
 */
function workingSourceBundleHash(sourceBundle, reviewContext, projectId) {
  if (sourceBundle !== null && sourceBundle !== undefined) return sourceAddress(sourceBundle, {projectId});
  const context = isPlainObject(reviewContext) ? reviewContext : {};
  const declared = stringOrNull(context.sourceBundleHash);
  if (declared) return declared;
  if (context.sourceBundle !== null && context.sourceBundle !== undefined) return sourceAddress(context.sourceBundle, {projectId});
  return null;
}

function workingSummaryText(working, stories) {
  const version = Number.isInteger(working.revision) ? `Working revision r${working.revision}` : 'The current working version';
  const hashPart = working.hash ? ` (${working.hash.slice(0, 12)})` : '';
  if (!stories.length) return `${version}${hashPart} declares no business scenario yet; only the roles and access facts of the model are shown.`;
  const titles = stories.map(story => story.title).slice(0, 4);
  const more = stories.length > titles.length ? ' and more' : '';
  return `${version}${hashPart} declares ${stories.length} business ${stories.length === 1 ? 'scenario' : 'scenarios'}: ${titles.join(', ')}${more}.`;
}

/** Deterministic one-line description of a declared value type; never invents members. */
function describeValueType(valueType, enums) {
  if (!isPlainObject(valueType)) return null;
  const kind = stringOrNull(valueType.kind);
  if (kind === 'entityRef') return `reference to ${stringOrNull(valueType.entityId) || 'an entity'}`;
  if (kind === 'enum') {
    const members = arrayOf(enums.get(valueType.enumId)).filter(member => typeof member === 'string');
    return members.length ? `one of: ${members.join(', ')}` : 'enum (no declared members)';
  }
  if (kind === 'list') return `list of ${describeValueType(valueType.elementType, enums) || 'values'}`;
  if (kind === 'record') {
    const fields = arrayOf(valueType.fields).filter(isPlainObject).filter(field => stringOrNull(field.id))
      .map(field => `${field.id}: ${describeValueType(field.valueType, enums) || 'value'}`);
    return fields.length ? `record(${fields.join('; ')})` : 'record';
  }
  return kind;
}

/** Declared entities and their field contracts, only from the materialized candidate model. */
function buildDataProjection({model, knownSources, unknownSink}) {
  const entities = [];
  const enums = new Map(arrayOf(model?.terms).filter(isPlainObject).map(term => [term.id, term.members]));
  const references = [];
  const entityIds = new Set();
  for (const entity of arrayOf(model?.entities)) {
    if (!isPlainObject(entity) || typeof entity.id !== 'string') continue;
    entityIds.add(entity.id);
    const fields = arrayOf(entity.fields).filter(isPlainObject).filter(field => typeof field.id === 'string').map(field => {
      const valueType = stringOrNull(field.valueType?.kind);
      if (valueType === 'entityRef') {
        const target = stringOrNull(field.valueType?.entityId);
        if (target) references.push({fromEntityId: entity.id, fieldId: field.id, toEntityId: target});
      }
      return {
        id: field.id,
        label: field.name ?? field.id,
        valueType: describeValueType(field.valueType, enums),
        nullable: field.nullable === true,
        nonEmpty: field.nonEmpty === true,
        sourceRefs: sourceRefsFor(field.sourceRefs, knownSources, unknownSink),
      };
    });
    entities.push({
      id: entity.id,
      label: entity.name ?? entity.id,
      fields,
      sourceRefs: sourceRefsFor(entity.sourceRefs, knownSources, unknownSink),
    });
  }
  return {entities, references: references.filter(reference => entityIds.has(reference.toEntityId))};
}

/** Declared invariants and refusal rules, described by their exact canonical text. */
function buildRules({model, knownSources, unknownSink}) {
  const rules = [];
  const entityLabels = new Map(arrayOf(model?.entities).filter(isPlainObject)
    .map(entity => [entity.id, entity.name ?? entity.id]));
  for (const constraint of arrayOf(model?.constraints)) {
    if (!isPlainObject(constraint) || typeof constraint.id !== 'string') continue;
    const text = typeof constraint.text === 'string' ? constraint.text.trim() : '';
    if (!text) continue;
    const entityId = stringOrNull(constraint.entityId);
    rules.push({
      id: constraint.id,
      kind: 'invariant',
      text,
      entityId,
      entityLabel: entityId ? entityLabels.get(entityId) ?? entityId : null,
      origin: 'user-stated',
      executable: isPlainObject(constraint.condition),
      sourceRefs: sourceRefsFor(constraint.sourceRefs, knownSources, unknownSink),
      objectRefs: [refObject('constraint', constraint.id)],
    });
  }
  for (const action of arrayOf(model?.actions)) {
    if (!isPlainObject(action) || typeof action.id !== 'string') continue;
    for (const notice of arrayOf(action.notices)) {
      if (!isPlainObject(notice) || notice.status !== 'denied') continue;
      const message = isPlainObject(notice.message) && notice.message.op === 'literal' ? notice.message.value : null;
      if (typeof message !== 'string' || !message) continue;
      const id = `notice.${action.id}.${rules.length}`;
      rules.push({
        id,
        kind: 'refusal',
        text: message,
        entityId: stringOrNull(action.entityId),
        entityLabel: entityLabels.get(action.entityId) ?? stringOrNull(action.entityId),
        actionId: action.id,
        actionLabel: typeof action.name === 'string' && action.name.trim() ? action.name.trim() : action.id,
        origin: 'user-stated',
        executable: isPlainObject(notice.condition),
        sourceRefs: sourceRefsFor(action.sourceRefs, knownSources, unknownSink),
        objectRefs: [refObject('action', action.id)],
      });
    }
  }
  return rules;
}

// ---------------------------------------------------------------------------
// working 主入口。
// ---------------------------------------------------------------------------
/**
 * 从真实编译候选 + 空间声明投影「工作版业务理解」。
 * @param {{projectId?: string, space: object, candidate: object, workbench?: object|null,
 *   dslView?: object|null, reviewContext?: object|null, sourceBundle?: object|null}} input
 */
export function projectBusinessUnderstanding({projectId = null, space = null, candidate = null,
  workbench = null, dslView = null, reviewContext = null, sourceBundle = null} = {}) {
  if (!isPlainObject(space)) throw new TypeError('projectBusinessUnderstanding requires a requirement space object');
  if (!isPlainObject(candidate) || !isPlainObject(candidate.model)) {
    throw new TypeError('projectBusinessUnderstanding requires a materialized candidate with a model');
  }
  const diagnostics = [];
  const unknownSink = sourceId => diagnostics.push(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.SOURCE_REF_UNKNOWN,
    `Source "${sourceId}" is not in the space source table; this sourceRef was omitted.`, {kind: 'source', id: sourceId}));
  const knownSources = sourceTable(space);
  const model = candidate.model;
  const working = workingIdentityOf({space, workbench, dslView});
  if (stringOrNull(dslView?.working?.hash) && stringOrNull(dslView?.working?.hash) !== working.hash) {
    diagnostics.push(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.DSL_VIEW_STALE,
      'The DSL view working hash does not match the current space. Business understanding uses the space as its authority.', {kind: 'space', id: stringOrNull(space.id)}));
  }

  const holes = unresolvedHolesOf(space);
  const storiesBuilt = buildStories({space, candidate, knownSources, holes, diagnostics, unknownSink});
  const stories = storiesBuilt.stories;
  if (!stories.length) {
    diagnostics.push(makeDiagnostic(UNDERSTANDING_DIAGNOSTIC_CODES.NO_TRAJECTORIES,
      'The space declares no scenario trajectories, so no executable business stories were produced. Scenarios are not inferred from other model structures.',
      {kind: 'space', id: stringOrNull(space.id)}));
  }

  const scopeDeclared = describeScopeFromDeclaration(space, knownSources, unknownSink);
  const scope = {
    included: scopeDeclared.included,
    excluded: scopeDeclared.excluded,
    provisional: describeProvisionalScope(space, holes),
  };

  const actors = arrayOf(model.roles).filter(role => isPlainObject(role) && typeof role.id === 'string').map(role => ({
    id: role.id,
    label: role.name ?? role.id,
    kind: 'role',
    sourceRefs: sourceRefsFor(role.sourceRefs, knownSources, unknownSink),
    evidence: 'declared-candidate',
  }));

  const permissions = buildPermissions({space, candidate, reviewContext, knownSources, diagnostics, unknownSink});
  const unresolved = describeUnresolvedHoles(holes, knownSources, unknownSink);
  const decisions = arrayOf(space.holes).flatMap(hole => {
    const decision = currentDecision(space,hole);
    if (!decision || !['confirm','replace'].includes(decision.op) || !['ai-decided','user-stated'].includes(decision.origin)) return [];
    return [{id:decision.id,holeId:hole.id,title:hole.title || hole.id,value:decision.value,origin:decision.origin,
      rationale:decision.note,status:'adopted',sourceRefs:sourceRefsFor(arrayOf(decision.basisSourceIds),knownSources,unknownSink)}];
  });

  const summarySourceRefs = [];
  for (const source of arrayOf(model.sources)) {
    const id = isPlainObject(source) ? stringOrNull(source.id) : null;
    if (id && knownSources.has(id)) pushRef(summarySourceRefs, {kind: 'source', id});
  }
  const summaryObjectRefs = [];
  pushRef(summaryObjectRefs, refObject('space', stringOrNull(space.id)));
  pushRef(summaryObjectRefs, refObject('candidate', stringOrNull(candidate.id)));
  for (const story of stories) pushRef(summaryObjectRefs, refObject('trajectory', story.scenarioRef));

  const specificationHash = stringOrNull(candidate.specIdentity?.specHash) ?? stringOrNull(candidate.specHash);
  return {
    schema: BUSINESS_UNDERSTANDING_SCHEMA,
    maturity: 'working',
    basis: {
      projectId: stringOrNull(projectId),
      working: {revision: working.revision, hash: working.hash},
      candidateId: stringOrNull(candidate.id),
      specificationHash,
      sourceBundleHash: workingSourceBundleHash(sourceBundle, reviewContext, projectId),
      reviewContext: reviewContextBasisOf(reviewContext),
      projectionVersion: UNDERSTANDING_PROJECTION_VERSION,
    },
    summary: {
      text: workingSummaryText(working, stories),
      sourceRefs: uniqueRefs(summarySourceRefs),
      objectRefs: uniqueRefs(summaryObjectRefs),
    },
    scope,
    actors,
    goals: arrayOf(model.goals).filter(goal => isPlainObject(goal) && typeof goal.id === 'string').map(goal => ({
      id: goal.id,
      label: typeof goal.text === 'string' && goal.text.trim() ? goal.text.trim() : goal.id,
      sourceRefs: sourceRefsFor(goal.sourceRefs, knownSources, unknownSink),
      objectRefs: [refObject('goal', goal.id)],
    })),
    rules: buildRules({model, knownSources, unknownSink}),
    data: buildDataProjection({model, knownSources, unknownSink}),
    stories,
    graph: storiesBuilt.graph,
    permissions,
    unresolved,
    ...(decisions.length ? {decisions} : {}),
    diagnostics: dedupeDiagnostics(diagnostics),
  };
}

// ---------------------------------------------------------------------------
// basis 严格比较：整个 basis 对象逐字段（含缺失键）比较，对称、无隐式归一化。
// ---------------------------------------------------------------------------
function basisValueEqual(left, right) {
  if (left === right) return true;
  if (typeof left === 'number' && typeof right === 'number') return Object.is(left, right);
  if (left === null || right === null || left === undefined || right === undefined) return false;
  if (typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left)) {
    return left.length === right.length && left.every((item, index) => basisValueEqual(item, right[index]));
  }
  const leftKeys = Object.keys(left).sort(compareUnits);
  const rightKeys = Object.keys(right).sort(compareUnits);
  if (leftKeys.length !== rightKeys.length) return false;
  for (let index = 0; index < leftKeys.length; index += 1) {
    if (leftKeys[index] !== rightKeys[index]) return false;
  }
  return leftKeys.every(key => basisValueEqual(left[key], right[key]));
}

/**
 * 两个 understanding basis 是否指向同一理解对象。
 * 严格比较整个 basis：projectId、maturity 对应字段、working revision+hash、candidateId、
 * specificationHash、sourceBundleHash、reviewContext 的每个哈希、projectionVersion；
 * 缺失键与显式 null 视为不同，比较对称。
 */
export function understandingBasisMatches(left, right) {
  if (isPlainObject(left) !== isPlainObject(right)) return false;
  if (!isPlainObject(left)) return left === right;
  return basisValueEqual(left, right);
}
