// ui/space/dsl-format.js — RDL 语义视图的纯函数层：无 DOM、无副作用、可在 Node 测试。
//
// 负责三件事，三者都只依赖 server 的 /requirement-space/dsl 视图：
//   1. 把 model 对象整理成「图节点 / 检查器对象 / 关系边」；
//   2. 分层布局（纯计算，输入对象高度，输出坐标与 SVG 路径）；
//   3. 把类型化 AST 打印成可读的 RDL 源码块（含表达式与值类型）。
// 浏览器渲染（dsl-view.js）与测试共用这里的输出，避免两套语义。

export const DSL_KIND_LABELS = Object.freeze({
  specification: 'Specification', goal: 'Goal', role: 'Role', term: 'Term', entity: 'Entity', field: 'Field',
  action: 'Command', inputField: 'Input', query: 'Query', constraint: 'Rule', quality: 'Quality',
  acceptance: 'Acceptance', scenario: 'Scenario', source: 'Source', clause: 'Clause', obligation: 'Obligation',
  hole: 'Open question', decision: 'Decision', capability: 'Capability', knowledge: 'Knowledge',
});

// Graph lane order follows the compilation chain: requirements → vocabulary → state → behavior → rules → acceptance.
// 来源独立成道，默认关闭（每个对象都引用来源，全开会压住语义）。
export const DSL_LAYERS = Object.freeze([
  {id: 'partial', label: 'Requirements', hint: 'Capabilities / questions / decisions', kinds: ['goal', 'capability', 'hole', 'decision']},
  {id: 'vocabulary', label: 'Vocabulary and roles', hint: 'Who can do what', kinds: ['role', 'term']},
  {id: 'state', label: 'State', hint: 'Stored facts', kinds: ['entity']},
  {id: 'behavior', label: 'Behavior', hint: 'Commands and read-only queries', kinds: ['action', 'query']},
  {id: 'rules', label: 'Rules and quality', hint: 'Invariants and measurements', kinds: ['constraint', 'quality']},
  {id: 'acceptance', label: 'Acceptance and scenarios', hint: 'Executable observations', kinds: ['scenario', 'acceptance']},
  {id: 'sources', label: 'Source', hint: 'Original sources and evidence', kinds: ['source']},
]);

const LAYER_BY_KIND = new Map();
for (const layer of DSL_LAYERS) for (const kind of layer.kinds) LAYER_BY_KIND.set(kind, layer.id);

export const DSL_EDGE_LABELS = Object.freeze({
  operates: 'Operates on', authorizes: 'Authorizes', reads: 'Reads', writes: 'Writes', constrains: 'Constraint',
  calls: 'Calls', covers: 'Covers', cites: 'Basis', targets: 'Targets', resolves: 'Resolves', typeUses: 'Type reference',
});

export const DSL_KIND_TONES = Object.freeze({
  goal: 'muted', role: 'info', term: 'info', entity: 'state', action: 'accent', query: 'accent',
  constraint: 'warn', quality: 'warn', acceptance: 'ok', scenario: 'ok', source: 'muted',
  capability: 'info', hole: 'warn', decision: 'ok',
});

const arrayOf = value => (Array.isArray(value) ? value : []);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = value => (typeof value === 'string' ? value : '');

export function kindLabel(kind) {
  return Object.hasOwn(DSL_KIND_LABELS, kind) ? DSL_KIND_LABELS[kind] : textOf(kind) || 'Object';
}

export function layerOf(kind) {
  return LAYER_BY_KIND.get(kind) ?? 'partial';
}

export function shortHash(hash) {
  return typeof hash === 'string' && hash ? hash.slice(0, 8) : '';
}

export function clip(text, length = 48) {
  const value = textOf(text).replace(/\s+/g, ' ').trim();
  return value.length > length ? value.slice(0, length - 1) + '…' : value;
}

/** 对象展示名：name → title → label → 文本前 60 字 → id。 */
export function objectLabel(object, kind = '') {
  if (!isObject(object)) return '';
  for (const key of ['name', 'title', 'label']) {
    if (typeof object[key] === 'string' && object[key].trim()) return object[key].trim();
  }
  if (typeof object.text === 'string' && object.text.trim()) return clip(object.text, kind === 'acceptance' ? 46 : 60);
  if (isObject(object.target) && typeof object.target.metric === 'string') return object.target.metric;
  return typeof object.id === 'string' ? object.id : '';
}

/** 值类型的可读文本：bool / text / integer<item> / list<record{...}>。 */
export function printValueType(type, depth = 0) {
  if (!isObject(type)) return 'unknown';
  if (depth > 6) return '…';
  switch (type.kind) {
    case 'bool': return 'bool';
    case 'text': return 'text';
    case 'integer': return type.unit && type.unit !== '1' ? 'integer<' + type.unit + '>' : 'integer';
    case 'enum': return 'enum<' + (textOf(type.enumId) || '?') + '>';
    case 'entityRef': return 'entityRef<' + (textOf(type.entityId) || '?') + '>';
    case 'list': return 'list<' + printValueType(type.elementType, depth + 1) + '>';
    case 'record': {
      const fields = arrayOf(type.fields).map(field => {
        const id = textOf(field && field.id) || '?';
        return id + ':' + printValueType(field && field.valueType, depth + 1) + (field && field.nullable ? '?' : '');
      });
      return 'record{' + fields.join(', ') + '}';
    }
    default: return textOf(type.kind) || 'unknown';
  }
}

const COMPARE_SYMBOLS = Object.freeze({eq: '==', ne: '!=', lt: '<', lte: '<=', gt: '>', gte: '>='});
const ARITH_SYMBOLS = Object.freeze({add: '+', subtract: '-', multiply: '*'});

function printLiteralValue(expr) {
  if (!isObject(expr) || expr.op !== 'literal') return 'null';
  const value = expr.value;
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    const unit = expr.valueType && expr.valueType.kind === 'integer' && expr.valueType.unit && expr.valueType.unit !== '1'
      ? '<' + expr.valueType.unit + '>' : '';
    return String(value) + unit;
  }
  try { return JSON.stringify(value); } catch { return String(value); }
}

/** 类型化表达式 → 单行可读文本。表达式规模受 server 端 schema 限制（深度 ≤ 32）。 */
export function printExpression(expr, depth = 0) {
  if (!isObject(expr) || typeof expr.op !== 'string') return '?';
  if (depth > 24) return '…';
  const list = items => arrayOf(items).map(item => printExpression(item, depth + 1)).join(', ');
  switch (expr.op) {
    case 'literal': return printLiteralValue(expr);
    case 'field': return textOf(expr.id) || '?';
    case 'variable': return '$' + (textOf(expr.name) || '?');
    case 'hasRole': return 'hasRole(' + (textOf(expr.roleId) || '?') + ')';
    case 'required': return 'required(' + printExpression(expr.arg, depth + 1) + ')';
    case 'not': return 'not(' + printExpression(expr.arg, depth + 1) + ')';
    case 'all':
    case 'any': return expr.op + '(' + list(expr.args) + ')';
    case 'compare': return '(' + printExpression(expr.left, depth + 1) + ' ' + (COMPARE_SYMBOLS[expr.operator] || textOf(expr.operator)) + ' ' + printExpression(expr.right, depth + 1) + ')';
    case 'in': return '(' + printExpression(expr.arg, depth + 1) + ' in {' + list(expr.options) + '})';
    case 'arithmetic': return '(' + printExpression(expr.left, depth + 1) + ' ' + (ARITH_SYMBOLS[expr.operator] || textOf(expr.operator)) + ' ' + printExpression(expr.right, depth + 1) + ')';
    case 'if': return 'if(' + printExpression(expr.condition, depth + 1) + ', ' + printExpression(expr.then, depth + 1) + ', ' + printExpression(expr.else, depth + 1) + ')';
    case 'list': return '[' + list(expr.items) + ']';
    case 'record': {
      const fields = isObject(expr.fields)
        ? Object.entries(expr.fields).map(([key, value]) => key + ': ' + printExpression(value, depth + 1)) : [];
      return 'record{' + fields.join(', ') + '}';
    }
    case 'get': return printExpression(expr.record, depth + 1) + '.' + (textOf(expr.fieldId) || '?');
    case 'map': return 'map(' + printExpression(expr.collection, depth + 1) + ' as ' + (textOf(expr.as) || '?') + ' => ' + printExpression(expr.value, depth + 1) + ')';
    case 'filter': return 'filter(' + printExpression(expr.collection, depth + 1) + ' as ' + (textOf(expr.as) || '?') + ' => ' + printExpression(expr.predicate, depth + 1) + ')';
    case 'every': return 'every(' + printExpression(expr.collection, depth + 1) + ' as ' + (textOf(expr.as) || '?') + ' => ' + printExpression(expr.predicate, depth + 1) + ')';
    case 'some': return 'some(' + printExpression(expr.collection, depth + 1) + ' as ' + (textOf(expr.as) || '?') + ' => ' + printExpression(expr.predicate, depth + 1) + ')';
    case 'concat': return '(' + printExpression(expr.left, depth + 1) + ' ++ ' + printExpression(expr.right, depth + 1) + ')';
    case 'count':
    case 'sum':
    case 'only': return expr.op + '(' + printExpression(expr.collection, depth + 1) + ')';
    case 'text': return 'text(' + list(expr.parts) + ')';
    default: return expr.op + '(…)';
  }
}

/** 表达式树：检查器用嵌套结构展示，每个节点保留 op、说明与可直接点击的引用。 */
export function expressionTree(expr, depth = 0) {
  if (!isObject(expr) || typeof expr.op !== 'string') return {op: '?', label: '?', value: null, children: [], refs: []};
  if (depth > 24) return {op: '…', label: '…', value: null, children: [], refs: []};
  const leaf = (value, refs = []) => ({op: expr.op, label: expr.op, value, children: [], refs});
  const wrap = (label, children, refs = []) => ({op: expr.op, label, value: null, children, refs});
  const child = item => expressionTree(item, depth + 1);
  switch (expr.op) {
    case 'literal': return leaf(printLiteralValue(expr));
    case 'field': return leaf(textOf(expr.id), [{kind: 'field', id: textOf(expr.id)}]);
    case 'variable': return leaf('$' + textOf(expr.name));
    case 'hasRole': return leaf(textOf(expr.roleId), [{kind: 'role', id: textOf(expr.roleId)}]);
    case 'required':
    case 'not': return wrap(expr.op, [child(expr.arg)]);
    case 'all':
    case 'any': return wrap(expr.op, arrayOf(expr.args).map(child));
    case 'compare': return wrap('compare ' + (COMPARE_SYMBOLS[expr.operator] || textOf(expr.operator)), [child(expr.left), child(expr.right)]);
    case 'in': return wrap('in', [child(expr.arg)].concat(arrayOf(expr.options).map(child)));
    case 'arithmetic': return wrap('arithmetic ' + (ARITH_SYMBOLS[expr.operator] || textOf(expr.operator)), [child(expr.left), child(expr.right)]);
    case 'if': return wrap('if', [child(expr.condition), child(expr.then), child(expr.else)]);
    case 'list': return wrap('list', arrayOf(expr.items).map(child));
    case 'record': return wrap('record', isObject(expr.fields) ? Object.entries(expr.fields).map(([key, value]) => Object.assign({}, child(value), {key})) : []);
    case 'get': return wrap('get ' + textOf(expr.fieldId), [child(expr.record)]);
    case 'map': return wrap('map as ' + textOf(expr.as), [child(expr.collection), child(expr.value)]);
    case 'filter':
    case 'every':
    case 'some': return wrap(expr.op + ' as ' + textOf(expr.as), [child(expr.collection), child(expr.predicate)]);
    case 'concat': return wrap('concat ++', [child(expr.left), child(expr.right)]);
    case 'count':
    case 'sum':
    case 'only': return wrap(expr.op, [child(expr.collection)]);
    case 'text': return wrap('text', arrayOf(expr.parts).map(child));
    default: return wrap(textOf(expr.op) || '?', []);
  }
}

/** 收集表达式里引用的字段 / 角色（用于派生边与检查器统计）。 */
export function expressionRefs(expr, acc = {fields: [], roles: []}, depth = 0) {
  if (!isObject(expr) || typeof expr.op !== 'string' || depth > 32) return acc;
  if (expr.op === 'field' && typeof expr.id === 'string' && !acc.fields.includes(expr.id)) acc.fields.push(expr.id);
  if (expr.op === 'hasRole' && typeof expr.roleId === 'string' && !acc.roles.includes(expr.roleId)) acc.roles.push(expr.roleId);
  if (expr.op === 'literal') return acc;
  const walk = value => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (isObject(value) && typeof value.op === 'string') expressionRefs(value, acc, depth + 1);
    else if (isObject(value)) Object.values(value).forEach(walk);
  };
  for (const [key, value] of Object.entries(expr)) if (key !== 'op') walk(value);
  return acc;
}

/** 收集值类型里的 enum / entityRef 引用（类型使用边）。 */
export function valueTypeRefs(type, acc = {terms: [], entities: []}, depth = 0) {
  if (!isObject(type) || depth > 8) return acc;
  if (type.kind === 'enum' && typeof type.enumId === 'string' && !acc.terms.includes(type.enumId)) acc.terms.push(type.enumId);
  if (type.kind === 'entityRef' && typeof type.entityId === 'string' && !acc.entities.includes(type.entityId)) acc.entities.push(type.entityId);
  if (type.kind === 'list') valueTypeRefs(type.elementType, acc, depth + 1);
  if (type.kind === 'record') for (const field of arrayOf(type.fields)) valueTypeRefs(field && field.valueType, acc, depth + 1);
  return acc;
}

/**
 * 视图 → 全部对象（含字段）。字段挂在实体下，不单独出现在图里，但可被选中检查。
 * 返回 {objects: Map, order: string[], fieldsByEntity: Map}。
 */
export function collectObjects(view) {
  const model = isObject(view && view.model) ? view.model : {};
  const objects = new Map();
  const order = [];
  const add = (kind, object, parentId = null) => {
    if (!isObject(object) || typeof object.id !== 'string' || !object.id || objects.has(object.id)) return;
    objects.set(object.id, {id: object.id, kind, label: objectLabel(object, kind), object, parentId});
    order.push(object.id);
  };
  for (const goal of arrayOf(model.goals)) add('goal', goal);
  for (const role of arrayOf(model.roles)) add('role', role);
  for (const term of arrayOf(model.terms)) add('term', term);
  for (const entity of arrayOf(model.entities)) {
    add('entity', entity);
    for (const field of arrayOf(entity && entity.fields)) add('field', field, entity.id);
  }
  for (const action of arrayOf(model.actions)) {
    add('action', action);
    for (const field of arrayOf(action && action.inputFields)) add('inputField', field, action.id);
  }
  for (const query of arrayOf(model.queries)) {
    add('query', query);
    for (const field of arrayOf(query && query.inputFields)) add('inputField', field, query.id);
  }
  for (const constraint of arrayOf(model.constraints)) add('constraint', constraint);
  for (const quality of arrayOf(model.qualities)) add('quality', quality);
  for (const acceptance of arrayOf(model.acceptance)) add('acceptance', acceptance);
  for (const scenario of arrayOf(view && view.scenarios)) add('scenario', scenario);
  for (const source of arrayOf(view && view.sources)) add('source', source);
  for (const capability of arrayOf(view && view.partial && view.partial.capabilities)) add('capability', capability);
  for (const hole of arrayOf(view && view.partial && view.partial.holes)) add('hole', hole);
  for (const decision of arrayOf(view && view.partial && view.partial.decisions)) add('decision', decision);
  // 能力与决定的展示名依赖已收集的对象：能力指向实体，决定引用候选值与洞。
  for (const entry of objects.values()) {
    if (entry.kind === 'capability') {
      const target = entry.object.targetId ? objects.get(entry.object.targetId) : null;
      const targetLabel = target ? target.label : (entry.object.targetId || '');
      entry.label = (targetLabel || 'Capability') + ' · ' + (entry.object.kind || 'capability');
    } else if (entry.kind === 'decision') {
      entry.label = 'Decision · ' + clip(entry.object.value || entry.id, 24);
    }
  }
  const fieldsByEntity = new Map();
  for (const entry of objects.values()) {
    if (entry.kind !== 'field' || !entry.parentId) continue;
    if (!fieldsByEntity.has(entry.parentId)) fieldsByEntity.set(entry.parentId, []);
    fieldsByEntity.get(entry.parentId).push(entry);
  }
  return {objects, order, fieldsByEntity};
}

/**
 * 从视图派生语义关系（去重后按 from/to/kind 聚合）。
 * 每个对象只贡献它在 DSL 里显式声明的引用；不做文本相似度猜测。
 */
export function deriveEdges(view, {includeSources = false} = {}) {
  const collected = collectObjects(view);
  const {objects} = collected;
  const raw = [];
  const push = (from, to, kind, detail = null) => {
    if (!from || !to || from === to) return;
    raw.push({from, to, kind, detail});
  };
  const targetOf = id => {
    const entry = objects.get(id);
    if (!entry) return null;
    if (entry.kind !== 'field') return entry.id;
    return entry.parentId && objects.has(entry.parentId) ? entry.parentId : null;
  };
  const fieldsOf = expr => expressionRefs(expr).fields;
  const linkFields = (ownerId, fieldIds, kind) => {
    for (const fieldId of fieldIds) {
      const target = targetOf(fieldId);
      if (target) push(ownerId, target, kind, fieldId);
    }
  };

  const model = isObject(view && view.model) ? view.model : {};
  for (const goal of arrayOf(model.goals)) {
    if (includeSources) for (const sourceId of arrayOf(goal.sourceRefs)) push(goal.id, sourceId, 'cites');
  }
  for (const role of arrayOf(model.roles)) {
    if (includeSources) for (const sourceId of arrayOf(role.sourceRefs)) push(role.id, sourceId, 'cites');
  }
  for (const entity of arrayOf(model.entities)) {
    if (includeSources) for (const sourceId of arrayOf(entity.sourceRefs)) push(entity.id, sourceId, 'cites');
    for (const field of arrayOf(entity.fields)) {
      if (includeSources) for (const sourceId of arrayOf(field.sourceRefs)) push(entity.id, sourceId, 'cites');
      const refs = valueTypeRefs(field && field.valueType);
      for (const entityId of refs.entities) push(entity.id, entityId, 'typeUses', field.id);
      for (const termId of refs.terms) push(entity.id, termId, 'typeUses', field.id);
    }
  }
  for (const action of arrayOf(model.actions)) {
    if (typeof action.entityId === 'string') push(action.id, action.entityId, 'operates');
    for (const roleId of arrayOf(action.allowedRoles)) push(action.id, roleId, 'authorizes');
    if (isObject(action.guard)) linkFields(action.id, fieldsOf(action.guard), 'reads');
    for (const effect of arrayOf(action.effects)) {
      if (typeof effect.fieldId === 'string') {
        const target = targetOf(effect.fieldId);
        if (target) push(action.id, target, 'writes', effect.fieldId);
      }
      if (isObject(effect.value)) linkFields(action.id, fieldsOf(effect.value), 'reads');
    }
    for (const notice of arrayOf(action.notices)) {
      if (isObject(notice && notice.condition)) linkFields(action.id, fieldsOf(notice.condition), 'reads');
    }
    if (includeSources) for (const sourceId of arrayOf(action.sourceRefs)) push(action.id, sourceId, 'cites');
  }
  for (const query of arrayOf(model.queries)) {
    for (const roleId of arrayOf(query.allowedRoles)) push(query.id, roleId, 'authorizes');
    for (const key of ['source', 'visibility', 'predicate', 'projection', 'orderBy']) {
      if (isObject(query[key])) linkFields(query.id, fieldsOf(query[key]), 'reads');
    }
    if (includeSources) for (const sourceId of arrayOf(query.sourceRefs)) push(query.id, sourceId, 'cites');
  }
  for (const constraint of arrayOf(model.constraints)) {
    if (typeof constraint.entityId === 'string') push(constraint.id, constraint.entityId, 'constrains');
    if (isObject(constraint.condition)) linkFields(constraint.id, fieldsOf(constraint.condition), 'reads');
    if (includeSources) for (const sourceId of arrayOf(constraint.sourceRefs)) push(constraint.id, sourceId, 'cites');
  }
  for (const quality of arrayOf(model.qualities)) {
    if (includeSources) for (const sourceId of arrayOf(quality.sourceRefs)) push(quality.id, sourceId, 'cites');
  }
  for (const acceptance of arrayOf(model.acceptance)) {
    for (const scenarioId of arrayOf(acceptance.scenarioIds)) push(acceptance.id, scenarioId, 'covers');
    if (includeSources) for (const sourceId of arrayOf(acceptance.sourceRefs)) push(acceptance.id, sourceId, 'cites');
  }
  for (const scenario of arrayOf(view && view.scenarios)) {
    for (const step of arrayOf(scenario.steps)) {
      if (typeof step.actionId === 'string') push(scenario.id, step.actionId, 'calls', step.id);
      if (typeof step.queryId === 'string') push(scenario.id, step.queryId, 'calls', step.id);
    }
  }
  for (const capability of arrayOf(view && view.partial && view.partial.capabilities)) {
    if (typeof capability.targetId === 'string') push(capability.id, capability.targetId, 'targets');
    if (includeSources) for (const sourceId of arrayOf(capability.basis)) push(capability.id, sourceId, 'cites');
  }
  for (const hole of arrayOf(view && view.partial && view.partial.holes)) {
    if (includeSources) for (const sourceId of arrayOf(hole.basis)) push(hole.id, sourceId, 'cites');
  }
  for (const decision of arrayOf(view && view.partial && view.partial.decisions)) {
    if (typeof decision.holeId === 'string') push(decision.id, decision.holeId, 'resolves');
    if (includeSources) for (const sourceId of arrayOf(decision.basisSourceIds)) push(decision.id, sourceId, 'cites');
  }

  const visible = new Set();
  for (const entry of objects.values()) if (entry.kind !== 'field' && entry.kind !== 'inputField') visible.add(entry.id);
  const aggregated = new Map();
  for (const edge of raw) {
    if (!visible.has(edge.from) || !visible.has(edge.to)) continue;
    const key = edge.from + '|' + edge.to + '|' + edge.kind;
    if (!aggregated.has(key)) aggregated.set(key, {from: edge.from, to: edge.to, kind: edge.kind, count: 0, details: []});
    const relation = aggregated.get(key);
    relation.count += 1;
    if (edge.detail && !relation.details.includes(edge.detail)) relation.details.push(edge.detail);
  }
  return [...aggregated.values()];
}

/** 图卡片高度：纯估算，保证同一数据每次布局一致。 */
export function nodeCardHeight(entry) {
  if (!entry) return 56;
  const object = entry.object || {};
  switch (entry.kind) {
    case 'entity': {
      const fields = arrayOf(object.fields);
      return 66 + Math.min(fields.length, 5) * 18 + (fields.length > 5 ? 16 : 0);
    }
    case 'action': return 104;
    case 'query': return 100;
    case 'constraint': return 104;
    case 'quality': return 108;
    case 'scenario': return 104;
    case 'acceptance': return 104;
    case 'goal': return 92;
    case 'capability':
    case 'hole':
    case 'decision': return 84;
    case 'term': return 66;
    case 'role': return 70;
    default: return 70;
  }
}

/** 分层布局：按 DSL_LAYERS 顺序放泳道，返回坐标与画布尺寸（纯函数）。 */
export function layoutLayeredGraph(nodes, {cardWidth = 190, laneGap = 76, rowGap = 14, padding = 26, laneTitle = 40} = {}) {
  const laneMap = new Map(DSL_LAYERS.map(layer => [layer.id, {id: layer.id, label: layer.label, hint: layer.hint, items: []}]));
  for (const node of nodes) {
    const lane = laneMap.get(layerOf(node.kind));
    if (lane) lane.items.push(node);
  }
  const laneOrder = DSL_LAYERS.map(layer => laneMap.get(layer.id)).filter(lane => lane.items.length);
  const kindOrder = new Map();
  let cursor = 0;
  for (const layer of DSL_LAYERS) for (const kind of layer.kinds) kindOrder.set(kind, cursor++);
  for (const lane of laneOrder) {
    lane.items.sort((left, right) => {
      const byKind = (kindOrder.get(left.kind) ?? 99) - (kindOrder.get(right.kind) ?? 99);
      if (byKind) return byKind;
      const byLabel = String(left.label).localeCompare(String(right.label), 'zh-CN');
      return byLabel || String(left.id).localeCompare(String(right.id));
    });
  }
  const positions = new Map();
  let x = padding;
  let maxBottom = 0;
  const lanes = [];
  for (const lane of laneOrder) {
    let y = padding + laneTitle;
    for (const node of lane.items) {
      const height = node.height ?? nodeCardHeight(node);
      positions.set(node.id, {x, y, w: cardWidth, h: height});
      y += height + rowGap;
    }
    maxBottom = Math.max(maxBottom, y - rowGap);
    lanes.push({id: lane.id, label: lane.label, hint: lane.hint, x, width: cardWidth, count: lane.items.length, bottom: y - rowGap});
    x += cardWidth + laneGap;
  }
  const width = Math.max(x - laneGap + padding, cardWidth + padding * 2);
  const height = Math.max(maxBottom + padding, padding * 2 + laneTitle + 80);
  return {lanes, positions, width, height, cardWidth};
}

function edgeAnchor(from, to) {
  if (to.x > from.x) return {sx: from.x + from.w, sy: from.y + Math.min(26, from.h / 2), ex: to.x, ey: to.y + Math.min(26, to.h / 2), dir: 1};
  if (to.x < from.x) return {sx: from.x, sy: from.y + Math.min(26, from.h / 2), ex: to.x + to.w, ey: to.y + Math.min(26, to.h / 2), dir: -1};
  return {sx: from.x + from.w, sy: from.y + from.h - 12, ex: to.x + to.w, ey: to.y + 12, dir: 0};
}

/** 边的三次贝塞尔路径；同一对端点 + 类型的分叉在调用方先行错开。 */
export function routeEdge(edge, positions, offset = 0) {
  const from = positions.get(edge.from);
  const to = positions.get(edge.to);
  if (!from || !to) return null;
  const anchor = edgeAnchor(from, to);
  if (anchor.dir === 0) {
    const bulge = Math.max(from.w, to.w) * 0.5 + 30 + Math.abs(offset);
    return {d: 'M ' + anchor.sx + ' ' + anchor.sy + ' C ' + (anchor.sx + bulge) + ' ' + (anchor.sy + offset) + ', ' + (anchor.ex + bulge) + ' ' + (anchor.ey + offset) + ', ' + (anchor.ex + 3) + ' ' + anchor.ey,
      labelX: anchor.sx + bulge * 0.75, labelY: (anchor.sy + anchor.ey) / 2 + offset};
  }
  const bend = (anchor.sx + anchor.ex) / 2;
  const sy = anchor.sy + offset;
  const ey = anchor.ey - offset;
  return {d: 'M ' + anchor.sx + ' ' + sy + ' C ' + bend + ' ' + sy + ', ' + bend + ' ' + ey + ', ' + (anchor.ex - anchor.dir * 3) + ' ' + ey,
    labelX: bend, labelY: (sy + ey) / 2};
}

/** 汇总统计（检查器与顶部计数共用）。 */
export function summarizeView(view) {
  const counts = isObject(view && view.counts) ? view.counts : {};
  return [['roles', 'Role'], ['entities', 'Entity'], ['actions', 'Command'], ['queries', 'Query'],
    ['constraints', 'Rule'], ['qualities', 'Quality'], ['scenarios', 'Scenario'], ['acceptance', 'Acceptance']]
    .map(([key, label]) => ({key, label, value: Number(counts[key]) || 0}));
}

/* ------------------------------------------------------------------ */
/* RDL 源码打印                                                        */
/* ------------------------------------------------------------------ */

const token = (cls, text) => ({cls, text: String(text)});
const quote = (value, limit = 0) => {
  // 源码块是单行引用：折叠空白，完整原文留在检查器与来源对象里。
  const text = textOf(value).replace(/\s+/g, ' ').trim();
  const clipped = limit > 0 && text.length > limit ? text.slice(0, limit - 1) + '…' : text;
  return JSON.stringify(clipped);
};
const refText = object => {
  const refs = arrayOf(object && object.sourceRefs).filter(item => typeof item === 'string');
  return refs.length ? token('meta', '  ← ' + refs.join(', ')) : null;
};

function fieldLines(keyword, fieldObject, indent) {
  const typeText = printValueType(fieldObject && fieldObject.valueType);
  const flags = [fieldObject.nullable ? 'nullable' : '', fieldObject.nonEmpty ? 'nonEmpty' : ''].filter(Boolean);
  const tokens = [token('kw', keyword), token('id', textOf(fieldObject.id)), token('op', ' : '), token('type', typeText)];
  if (flags.length) tokens.push(token('meta', ' [' + flags.join(', ') + ']'));
  const ref = refText(fieldObject);
  if (ref) tokens.push(ref);
  return [{indent, tokens}];
}

/** 单个对象 → RDL 文本块（行 = {indent, tokens}）。 */
export function rdlBlock(entry, section = layerOf(entry.kind)) {
  const object = entry.object || {};
  const id = textOf(object.id);
  const name = textOf(object.name);
  const head = (keyword, withName = true) => {
    const tokens = [token('kw', keyword + ' '), token('id', id)];
    if (withName && name) tokens.push(token('name', ' "' + name + '"'));
    return tokens;
  };
  if (entry.kind === 'field' || entry.kind === 'inputField') {
    return {objectId: id, kind: entry.kind, section, lines: fieldLines(entry.kind === 'field' ? 'field ' : 'input ', object, 0)};
  }
  if (entry.kind === 'role') return {objectId: id, kind: 'role', section, lines: [{indent: 0, tokens: head('role').concat(refText(object) ? [refText(object)] : [])}]};
  if (entry.kind === 'term') {
    return {objectId: id, kind: 'term', section, lines: [{indent: 0, tokens: head('term').concat([token('op', ' {'), token('meta', arrayOf(object.members).join(', ')), token('op', '}')])}]};
  }
  if (entry.kind === 'goal') {
    return {objectId: id, kind: 'goal', section, lines: [{indent: 0, tokens: [token('kw', 'goal '), token('id', id), token('op', ' : '), token('name', quote(object.text, 120))].concat(refText(object) ? [refText(object)] : [])}]};
  }
  if (entry.kind === 'entity') {
    const lines = [{indent: 0, tokens: head('entity').concat(refText(object) ? [refText(object)] : [])}];
    for (const field of arrayOf(object.fields)) lines.push.apply(lines, fieldLines('field ', field, 1));
    return {objectId: id, kind: 'entity', section, lines};
  }
  if (entry.kind === 'action') {
    const lines = [{indent: 0, tokens: [token('kw', 'command '), token('id', id), token('name', ' "' + name + '"'), token('op', ' on '), token('id', textOf(object.entityId))]
      .concat(refText(object) ? [refText(object)] : [])}];
    for (const field of arrayOf(object.inputFields)) lines.push.apply(lines, fieldLines('input ', field, 1));
    const roles = arrayOf(object.allowedRoles);
    if (roles.length) lines.push({indent: 1, tokens: [token('kw', 'by '), token('id', roles.join(', '))]});
    if (isObject(object.guard)) lines.push({indent: 1, tokens: [token('kw', 'guard '), token('expr', printExpression(object.guard))]});
    for (const effect of arrayOf(object.effects)) {
      lines.push({indent: 1, tokens: [token('kw', 'effect '), token('field', textOf(effect.fieldId)), token('op', ' := '), token('expr', printExpression(effect.value))]});
    }
    for (const notice of arrayOf(object.notices)) {
      const tokens = [token('kw', 'notice ' + (textOf(notice.status) || '?'))];
      if (isObject(notice.condition)) tokens.push(token('op', ' when '), token('expr', printExpression(notice.condition)));
      if (isObject(notice.message)) tokens.push(token('op', ' : '), token('name', printExpression(notice.message)));
      lines.push({indent: 1, tokens});
    }
    return {objectId: id, kind: 'action', section, lines};
  }
  if (entry.kind === 'query') {
    const lines = [{indent: 0, tokens: [token('kw', 'query '), token('id', id), token('name', ' "' + name + '"'), token('op', ' by '), token('id', arrayOf(object.allowedRoles).join(', ') || '—')]
      .concat(refText(object) ? [refText(object)] : [])}];
    for (const field of arrayOf(object.inputFields)) lines.push.apply(lines, fieldLines('input ', field, 1));
    if (isObject(object.source)) lines.push({indent: 1, tokens: [token('kw', 'from '), token('expr', printExpression(object.source)), token('op', ' as '), token('id', textOf(object.rowVariable) || 'row')]});
    if (isObject(object.visibility)) lines.push({indent: 1, tokens: [token('kw', 'visible '), token('expr', printExpression(object.visibility))]});
    if (isObject(object.predicate)) lines.push({indent: 1, tokens: [token('kw', 'where '), token('expr', printExpression(object.predicate))]});
    if (isObject(object.projection)) lines.push({indent: 1, tokens: [token('kw', 'project '), token('expr', printExpression(object.projection))]});
    if (isObject(object.orderBy)) lines.push({indent: 1, tokens: [token('kw', 'orderBy '), token('expr', printExpression(object.orderBy))]});
    if (isObject(object.window)) lines.push({indent: 1, tokens: [token('kw', 'window '), token('expr', printExpression(object.window))]});
    lines.push({indent: 1, tokens: [token('meta', 'result ' + printValueType(object.resultType))]});
    return {objectId: id, kind: 'query', section, lines};
  }
  if (entry.kind === 'constraint') {
    const tokens = [token('kw', 'constraint '), token('id', id), token('op', ' on '), token('id', textOf(object.entityId)),
      token('op', ': '), token('expr', isObject(object.condition) ? printExpression(object.condition) : 'true')];
    if (refText(object)) tokens.push(refText(object));
    return {objectId: id, kind: 'constraint', section, lines: [{indent: 0, tokens}]};
  }
  if (entry.kind === 'quality') {
    const target = isObject(object.target) ? textOf(object.target.metric) + ' ' + textOf(object.target.operator) + ' ' + object.target.value + textOf(object.target.unit) : '—';
    const lines = [{indent: 0, tokens: [token('kw', 'quality '), token('id', id), token('name', ' "' + clip(object.text, 80) + '"'), token('op', ' target '), token('type', target), token('meta', ' · ' + (textOf(object.verification && object.verification.method) || 'inspection') + (textOf(object.validationStage) ? ' · ' + textOf(object.validationStage) : ''))]}];
    if (textOf(object.condition)) lines.push({indent: 1, tokens: [token('kw', 'condition '), token('name', quote(object.condition, 140))]});
    if (isObject(object.verification) && textOf(object.verification.procedure)) lines.push({indent: 1, tokens: [token('kw', 'procedure '), token('name', quote(object.verification.procedure, 160))]});
    return {objectId: id, kind: 'quality', section, lines};
  }
  if (entry.kind === 'acceptance') {
    const tokens = [token('kw', 'acceptance '), token('id', id), token('op', ': '), token('name', quote(object.text, 200))];
    if (refText(object)) tokens.push(refText(object));
    return {objectId: id, kind: 'acceptance', section, lines: [{indent: 0, tokens}]};
  }
  if (entry.kind === 'scenario') {
    const stepCount = arrayOf(object.steps).length;
    const lines = [{indent: 0, tokens: [token('kw', 'scenario '), token('id', id), token('name', ' "' + entry.label + '"'), token('meta', ' · ' + stepCount + (stepCount === 1 ? ' step' : ' steps'))]}];
    const initial = isObject(object.initial) ? Object.entries(object.initial) : [];
    if (initial.length) lines.push({indent: 1, tokens: [token('kw', 'initial '), token('expr', initial.map(([key, value]) => key + '=' + JSON.stringify(value)).join(', '))]});
    for (const step of arrayOf(object.steps)) {
      const target = step.kind === 'query' ? textOf(step.queryId) : textOf(step.actionId);
      const tokens = [token('kw', 'step '), token('id', textOf(step.id) || '?'), token('op', step.kind === 'query' ? ' → query ' : ' → command '), token('id', target)];
      if (isObject(step.input) && Object.keys(step.input).length) tokens.push(token('expr', ' ' + JSON.stringify(step.input)));
      lines.push({indent: 1, tokens});
    }
    return {objectId: id, kind: 'scenario', section, lines};
  }
  if (entry.kind === 'source') {
    return {objectId: id, kind: 'source', section, lines: [
      {indent: 0, tokens: [token('kw', 'source '), token('id', id), token('op', ' [' + textOf(object.kind) + ']')]},
      {indent: 1, tokens: [token('name', quote(object.text, 160))]},
    ]};
  }
  if (entry.kind === 'capability') {
    return {objectId: id, kind: 'capability', section, lines: [{indent: 0, tokens: [token('kw', 'capability '), token('id', id), token('meta', ' ' + textOf(object.kind) + ' → '), token('id', textOf(object.targetId))]}]};
  }
  if (entry.kind === 'hole') {
    const lines = [{indent: 0, tokens: [token('kw', 'hole '), token('id', id), token('meta', ' [' + textOf(object.status) + '] '), token('name', quote(object.title || object.question || '', 100))]}];
    for (const alternative of arrayOf(object.alternatives)) {
      lines.push({indent: 1, tokens: [token('op', alternative.id === object.provisionalAlternativeId ? '~> ' : '   '), token('id', textOf(alternative.id)), token('name', ' "' + textOf(alternative.label) + '"')]});
    }
    const resolution = isObject(object.resolution) ? arrayOf([object.resolution.value]).find(value => typeof value === 'string') || '' : '';
    if (resolution) lines.push({indent: 1, tokens: [token('kw', 'resolution '), token('id', resolution)]});
    return {objectId: id, kind: 'hole', section, lines};
  }
  if (entry.kind === 'decision') {
    return {objectId: id, kind: 'decision', section, lines: [{indent: 0, tokens: [token('kw', 'decision '), token('id', id), token('op', ' '), token('id', textOf(object.holeId)), token('op', ' → '), token('id', textOf(object.value)), token('name', textOf(object.note) ? ' "' + clip(object.note, 80) + '"' : '')]}]};
  }
  return {objectId: id, kind: entry.kind, section, lines: [{indent: 0, tokens: [token('kw', entry.kind + ' '), token('id', id), token('name', ' ' + entry.label)]}]};
}

/**
 * 视图 → RDL 源码分节。返回 {title, subtitle, sections:[{id,label,blocks}]}。
 * 只做展示：不重新解析或校验模型，所有值来自 server 的确定性视图。
 */
export function rdlSource(view) {
  const collected = collectObjects(view);
  const sections = new Map(DSL_LAYERS.map(layer => [layer.id, {id: layer.id, label: layer.label, blocks: []}]));
  for (const id of collected.order) {
    const entry = collected.objects.get(id);
    if (!entry || ['field', 'inputField', 'clause', 'obligation'].includes(entry.kind)) continue;
    const section = layerOf(entry.kind);
    const target = sections.get(section);
    if (target) target.blocks.push(rdlBlock(entry, section));
  }
  const counts = isObject(view && view.counts) ? view.counts : {};
  const summary = ['roles', 'entities', 'actions', 'queries', 'constraints', 'qualities', 'scenarios', 'acceptance']
    .map(key => key + ' ' + (Number(counts[key]) || 0))
    .join(' · ');
  const header = {
    objectId: null,
    kind: 'specification',
    section: 'header',
    lines: [
      {indent: 0, tokens: [token('kw', 'specification '), token('name', '"' + (textOf(view && view.specification && view.specification.title) || 'Requirements specification') + '"'), token('meta', ' @ working revision r' + ((view && view.working && view.working.revision) ?? '?') + ' · ' + shortHash(view && view.working && view.working.hash))]},
      {indent: 1, tokens: [token('kw', 'scope '), token('name', quote(view && view.specification && view.specification.scope && view.specification.scope.description, 160))]},
      {indent: 1, tokens: [token('meta', summary)]},
    ],
  };
  const order = ['sources', 'partial', 'vocabulary', 'state', 'behavior', 'rules', 'acceptance'];
  return {
    title: textOf(view && view.specification && view.specification.title) || 'Requirements specification',
    subtitle: 'Working revision r' + ((view && view.working && view.working.revision) ?? '?') + ' · ' + shortHash(view && view.working && view.working.hash) + ' · ' + ((view && view.counts && view.counts.objects) ?? 0) + ' semantic objects',
    sections: [{id: 'header', label: 'Specification', blocks: [header]}].concat(
      order.map(id => sections.get(id)).filter(section => section.blocks.length),
    ),
  };
}

/** 顶部编译链（设计文档的「来源 → 义务 → 部分需求 → 类型化 DSL → 场景」）。 */
export function compilationChain(view) {
  const counts = isObject(view && view.counts) ? view.counts : {};
  const n = key => Number(counts[key]) || 0;
  return [
    {id: 'sources', label: 'Source', value: n('sources'), hint: 'Immutable originals'},
    {id: 'clauses', label: 'Clause', value: n('clauses'), hint: 'Clauses and review'},
    {id: 'obligations', label: 'Obligation', value: n('obligations'), hint: 'System obligations'},
    {id: 'partial', label: 'Partial requirements', value: n('holes') + n('decisions') + n('capabilities'), hint: 'Questions / decisions / capabilities'},
    {id: 'core', label: 'RDL core', value: n('objects'), hint: 'Typed semantics'},
    {id: 'scenarios', label: 'Scenario', value: n('scenarios'), hint: n('scenarioSteps') + (n('scenarioSteps') === 1 ? ' executable observation step' : ' executable observation steps')},
  ];
}
