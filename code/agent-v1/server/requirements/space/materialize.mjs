// space/materialize.mjs — 候选实例化（CONTRACT §5）。
//
// 共享基底（space.base.model）+ 每个洞恰好一个选择 → `aisep-requirements-model/2`
// 类型化模型 + `aisep-rdl-query-module/1` 查询模块，然后用既有引擎校验：
//   validateRequirementModel → compileQueryModule → compileRequirementSpecification。
// 本模块不实现第二套类型系统：所有静态合法性都来自 server/requirements 的现有模块。
//
// 三态（§5.4）：预算内完整枚举则 sat/unsat；超出 maxCandidates / maxMaterializations
// 或存在无法枚举的洞（open/conflicted）则 unknown，且绝不返回半截候选域。
import {
  canonicalHash,
  computeQueryModuleHash,
  computeImplementationManifest,
} from '../identity.mjs';
import {validateRequirementModel} from '../model.mjs';
import {compileQueryModule} from '../query-module.mjs';
import {compileRequirementSpecification} from '../specification.mjs';
import {MODEL_SOURCE_KIND_MAP, HOLE_STATUSES, spaceIdentity} from './schema.mjs';

export const CANDIDATES_SCHEMA = 'aisep-rdl-space-candidates/1';
export const CANDIDATE_SCHEMA = 'aisep-rdl-candidate/1';
export const SPECIFICATION_SCHEMA = 'aisep-rdl-specification/1';
export const PROVENANCE_SCHEMA = 'aisep-rdl-provenance/1';
export const MODEL_SCHEMA = 'aisep-requirements-model/2';
export const QUERY_MODULE_SCHEMA = 'aisep-rdl-query-module/1';
export const CANDIDATE_BUDGET_DEFAULT = 4096;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const arrayOf = value => (Array.isArray(value) ? value : []);
const clone = value => structuredClone(value);
const writeJson = value => JSON.stringify(value);
const fail = (code, message, extra = {}) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  Object.assign(error, extra);
  return error;
};
const slotError = (message, extra = {}) => fail('SPACE_SLOT_ERROR', message, extra);
const sameValue = (left, right) => Object.is(left, right);

// ---------------------------------------------------------------------------
// 洞的枚举计划（§5.4）：状态决定固定值 / 枚举 / 排除；activeWhen 决定条件洞是否激活。
// ---------------------------------------------------------------------------
export function legalHoleValues(hole) {
  if (hole.kind === 'fragment') return arrayOf(hole.alternatives).map(alternative => alternative.id);
  return arrayOf(hole.domain).map(entry => entry.value);
}

export function holeValueLabel(hole, value) {
  if (hole.kind === 'fragment') {
    const alternative = arrayOf(hole.alternatives).find(entry => entry.id === value);
    return alternative?.label ?? String(value);
  }
  const entry = arrayOf(hole.domain).find(candidate => sameValue(candidate.value, value) || writeJson(candidate.value) === writeJson(value));
  return entry?.label ?? String(value);
}

export function isHoleActive(hole, assignment) {
  if (!isPlainObject(hole.activeWhen)) return true;
  return Object.hasOwn(assignment, hole.activeWhen.holeId) && sameValue(assignment[hole.activeWhen.holeId], hole.activeWhen.equals);
}

/**
 * Describe how each hole takes part in candidate construction, in declaration order.
 * mode: 'choice'（undecided/deferred 且激活→枚举）| 'fixed'（resolved）|
 *       'excluded'（out_of_scope）| 'blocked'（open/conflicted：无法枚举，候选域不完整）。
 */
export function enumerateHolePlan(space) {
  const holes = arrayOf(space.holes);
  const indexById = new Map(holes.map((hole, index) => [hole.id, index]));
  const plan = [];
  holes.forEach((hole, index) => {
    if (hole.status === 'out_of_scope') { plan.push({hole, index, mode: 'excluded'}); return; }
    if (hole.status === 'resolved') {
      const resolution = isPlainObject(hole.resolution) ? hole.resolution : null;
      if (!resolution || !Object.hasOwn(resolution, 'value')) {
        throw fail('SPACE_RESOLUTION_INVALID', `Resolved hole ${hole.id} has no resolution value`, {holeId: hole.id});
      }
      const values = legalHoleValues(hole);
      if (!values.some(value => writeJson(value) === writeJson(resolution.value))) {
        throw fail('SPACE_RESOLUTION_INVALID', `Resolution of ${hole.id} is outside its declared domain`, {holeId: hole.id, value: resolution.value});
      }
      plan.push({hole, index, mode: 'fixed', value: clone(resolution.value)});
      return;
    }
    if (!['undecided', 'deferred'].includes(hole.status)) { plan.push({hole, index, mode: 'blocked'}); return; }
    if (isPlainObject(hole.activeWhen)) {
      const referent = indexById.get(hole.activeWhen.holeId);
      if (referent === undefined) throw fail('SPACE_ACTIVEWHEN_INVALID', `Hole ${hole.id} activeWhen references unknown hole ${hole.activeWhen.holeId}`);
    }
    plan.push({hole, index, mode: 'choice', values: legalHoleValues(hole)});
  });
  return plan;
}

function countAssignments(plan, index, assignment, limit) {
  if (index >= plan.length) return 1;
  const step = plan[index];
  if (step.mode === 'excluded' || step.mode === 'blocked' || !isHoleActive(step.hole, assignment)) {
    return countAssignments(plan, index + 1, assignment, limit);
  }
  if (step.mode === 'fixed') {
    assignment[step.hole.id] = step.value;
    const total = countAssignments(plan, index + 1, assignment, limit);
    delete assignment[step.hole.id];
    return total;
  }
  let total = 0;
  for (const value of step.values) {
    assignment[step.hole.id] = value;
    total += countAssignments(plan, index + 1, assignment, limit);
    delete assignment[step.hole.id];
    if (total > limit) return total;
  }
  return total;
}

function* generateAssignments(plan, index, assignment) {
  if (index >= plan.length) { yield {...assignment}; return; }
  const step = plan[index];
  if (step.mode === 'excluded' || step.mode === 'blocked' || !isHoleActive(step.hole, assignment)) {
    yield* generateAssignments(plan, index + 1, assignment);
    return;
  }
  if (step.mode === 'fixed') {
    assignment[step.hole.id] = step.value;
    yield* generateAssignments(plan, index + 1, assignment);
    delete assignment[step.hole.id];
    return;
  }
  for (const value of step.values) {
    assignment[step.hole.id] = value;
    yield* generateAssignments(plan, index + 1, assignment);
    delete assignment[step.hole.id];
  }
}

/** 以洞声明顺序稳定排序后的赋值对象（只含参与候选的洞）。 */
export function orderedAssignment(space, assignment) {
  const ordered = {};
  for (const hole of arrayOf(space.holes)) {
    if (Object.hasOwn(assignment, hole.id)) ordered[hole.id] = clone(assignment[hole.id]);
  }
  return ordered;
}

export function assignmentKey(space, assignment) {
  return arrayOf(space.holes)
    .filter(hole => Object.hasOwn(assignment, hole.id))
    .map(hole => `${hole.id}=${String(assignment[hole.id])}`)
    .join('|');
}

/** Resolve the explicitly proposed work version, applying effective decisions first. */
export function resolveProposedAssignment(space) {
  if (!space?.proposedAssignment) return null;
  const values = space.proposedAssignment.values;
  const assignment = {};
  for (const step of enumerateHolePlan(space)) {
    const {hole} = step;
    if (step.mode === 'excluded' || !isHoleActive(hole, assignment)) continue;
    if (step.mode === 'blocked' || step.mode === 'choice' && !Object.hasOwn(values, hole.id)) return null;
    assignment[hole.id] = clone(step.mode === 'fixed' ? step.value : values[hole.id]);
  }
  return orderedAssignment(space, assignment);
}

/** 探测用：补全部分赋值；未给值的洞取已决值或域首值（§11.3 probe）。 */
export function completeAssignment(space, partial = {}) {
  if (!isPlainObject(partial)) throw fail('SPACE_ASSIGNMENT_INVALID', 'A probe assignment must be an object');
  const plan = enumerateHolePlan(space);
  const provided = partial;
  for (const [holeId, value] of Object.entries(provided)) {
    const hole = arrayOf(space.holes).find(entry => entry.id === holeId);
    if (!hole) throw fail('SPACE_ASSIGNMENT_INVALID', `Unknown hole ${holeId} in assignment`, {holeId});
    if (!legalHoleValues(hole).some(candidate => writeJson(candidate) === writeJson(value))) {
      throw fail('SPACE_ASSIGNMENT_INVALID', `Value ${String(value)} is outside the domain of ${holeId}`, {holeId, value});
    }
  }
  const assignment = {};
  for (const step of plan) {
    const hole = step.hole;
    if (step.mode === 'excluded' || step.mode === 'blocked') continue;
    const hasProvided = Object.hasOwn(provided, hole.id);
    if (step.mode === 'fixed') { assignment[hole.id] = hasProvided ? clone(provided[hole.id]) : clone(step.value); continue; }
    if (!isHoleActive(hole, assignment)) continue;
    assignment[hole.id] = hasProvided ? clone(provided[hole.id]) : clone(step.values[0]);
  }
  return orderedAssignment(space, assignment);
}

// ---------------------------------------------------------------------------
// slot 宏（§5.2）：只替换表达式位置，绝不进入最终模型。
// ---------------------------------------------------------------------------
const EXPRESSION_CHILDREN = Object.freeze({
  all: ['args'],
  any: ['args'],
  compare: ['left', 'right'],
  arithmetic: ['left', 'right'],
  concat: ['left', 'right'],
  in: ['arg', 'options'],
  if: ['condition', 'then', 'else'],
  required: ['arg'],
  not: ['arg'],
  nonBlank: ['arg'],
  textLength: ['arg'], isDate: ['arg'], calendarDay: ['arg'],
  text: ['parts'],
  textMatch: ['text', 'pattern'],
  list: ['items'],
  record: ['fields'],
  get: ['record'],
  map: ['collection', 'value'],
  filter: ['collection', 'predicate'],
  every: ['collection', 'predicate'],
  some: ['collection', 'predicate'],
  count: ['collection'],
  sum: ['collection'],
  only: ['collection'],
  literal: [],
  field: [],
  variable: [],
  hasRole: [],
  actorId: [],
});

function resolveNode(node, slots, path, depth, chain, maxDepth) {
  if (Array.isArray(node)) return node.map((item, index) => resolveNode(item, slots, `${path}/${index}`, depth, chain, maxDepth));
  if (!isPlainObject(node)) return node;
  if (node.op === 'slot') {
    const name = node.name;
    if (typeof name !== 'string' || !name.length) throw slotError('A slot reference requires a non-empty name', {path});
    if (chain.includes(name)) throw slotError(`Slot cycle detected: ${[...chain, name].join(' -> ')}`, {path, slot: name, cycle: [...chain, name]});
    if (!Object.hasOwn(slots, name)) throw slotError(`Unresolved slot ${name}`, {path, slot: name});
    if (depth + 1 > maxDepth) throw slotError(`Slot expansion exceeds maxDepth ${maxDepth}`, {path, slot: name, maxDepth});
    return resolveNode(clone(slots[name]), slots, `${path}/slot:${name}`, depth + 1, [...chain, name], maxDepth);
  }
  const children = EXPRESSION_CHILDREN[node.op];
  if (children) {
    const out = {...node};
    for (const key of children) {
      if (!Object.hasOwn(node, key)) continue;
      const value = node[key];
      if (key === 'fields' && node.op === 'record' && isPlainObject(value)) {
        out.fields = Object.fromEntries(Object.entries(value).map(([fieldId, expression]) => [fieldId, resolveNode(expression, slots, `${path}/fields/${fieldId}`, depth, chain, maxDepth)]));
      } else if (Array.isArray(value)) {
        out[key] = value.map((item, index) => resolveNode(item, slots, `${path}/${key}/${index}`, depth, chain, maxDepth));
      } else {
        out[key] = resolveNode(value, slots, `${path}/${key}`, depth, chain, maxDepth);
      }
    }
    return out;
  }
  // 未来版本操作符：保守遍历表达式对象，跳过分类型字段（valueType/elementType）。
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'valueType' || key === 'elementType' || key === 'op') { out[key] = value; continue; }
    if (isPlainObject(value) && typeof value.op === 'string') out[key] = resolveNode(value, slots, `${path}/${key}`, depth, chain, maxDepth);
    else if (Array.isArray(value)) out[key] = value.map((item, index) => (isPlainObject(item) && typeof item.op === 'string'
      ? resolveNode(item, slots, `${path}/${key}/${index}`, depth, chain, maxDepth) : item));
    else out[key] = value;
  }
  return out;
}

/** 递归解析表达式里的 `{op:'slot',name}`；未解析/循环/过深抛 SPACE_SLOT_ERROR。 */
export function resolveSlots(expr, slots, {path = '', maxDepth = 16, visited = []} = {}) {
  if (!isPlainObject(slots)) throw slotError('Slot table must be a plain object', {path});
  if (!Array.isArray(visited)) throw slotError('visited must be an array of slot names', {path});
  const result = resolveNode(expr, slots, path, 0, visited, maxDepth);
  return result;
}

function findSlotReference(value, path = '') {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findSlotReference(value[index], `${path}/${index}`);
      if (found) return found;
    }
    return null;
  }
  if (!isPlainObject(value)) return null;
  if (value.op === 'slot') return `${path} (slot ${String(value.name)})`;
  for (const [key, item] of Object.entries(value)) {
    const found = findSlotReference(item, `${path}/${key}`);
    if (found) return found;
  }
  return null;
}

// ---------------------------------------------------------------------------
// overlay 选择与合并（§5.1/§5.2/§5.3/§5.4）
// ---------------------------------------------------------------------------
function fragmentIndex(space) {
  return new Map(arrayOf(space.fragments).map(fragment => [fragment.id, fragment]));
}

function selectedOverlays(space, assignment) {
  const fragments = fragmentIndex(space);
  const overlays = [];
  const applicability = {};
  for (const hole of arrayOf(space.holes)) {
    if (!Object.hasOwn(assignment, hole.id)) continue;
    const value = assignment[hole.id];
    if (hole.kind === 'fragment') {
      const alternative = arrayOf(hole.alternatives).find(entry => entry.id === value);
      if (!alternative) throw fail('SPACE_ASSIGNMENT_INVALID', `Hole ${hole.id} has no alternative ${String(value)}`, {holeId: hole.id});
      const fragment = fragments.get(alternative.fragmentId);
      if (!fragment) throw fail('SPACE_ASSIGNMENT_INVALID', `Unknown fragment ${alternative.fragmentId}`);
      overlays.push({holeId: hole.id, alternativeId: String(value), fragment});
    } else if (hole.kind === 'value') {
      const entry = arrayOf(hole.domain).find(candidate => writeJson(candidate.value) === writeJson(value));
      if (!entry) throw fail('SPACE_ASSIGNMENT_INVALID', `Hole ${hole.id} has no domain value ${String(value)}`, {holeId: hole.id});
      if (entry.fragmentId) {
        const fragment = fragments.get(entry.fragmentId);
        if (!fragment) throw fail('SPACE_ASSIGNMENT_INVALID', `Unknown domain fragment ${entry.fragmentId}`);
        overlays.push({holeId: hole.id, alternativeId: String(value), fragment});
      }
    } else {
      applicability[hole.id] = value === true;
    }
  }
  return {overlays, applicability};
}

const sourceKey = (holeId, alternativeId) => `${holeId}/${alternativeId}`;

function overlayConflict(message, extra) {
  return fail('OVERLAY_CONFLICT', message, extra);
}

function createOwnership() {
  const owners = new Map();
  return {
    own(key, source, message) {
      const previous = owners.get(key);
      if (previous && previous !== source) throw overlayConflict(message, {key, sources: [previous, source]});
      if (!previous) owners.set(key, source);
    },
    sourceOf(key) { return owners.get(key) ?? null; },
  };
}

/** 合并 base.model 与选中 overlay 的模型集合（§5.1）。 */
export function mergeCandidateModel(space, overlays) {
  const base = space.base.model ?? {};
  const model = {
    goals: clone(arrayOf(base.goals)),
    terms: clone(arrayOf(base.terms)),
    roles: clone(arrayOf(base.roles)),
    entities: clone(arrayOf(base.entities)),
    actions: clone(arrayOf(base.actions)),
    constraints: clone(arrayOf(base.constraints)),
    qualities: clone(arrayOf(base.qualities)),
    questions: clone(arrayOf(base.questions)),
    acceptance: clone(arrayOf(base.acceptance)),
    scenarios: clone(arrayOf(base.scenarios)),
  };
  const ownership = createOwnership();
  for (const overlay of overlays) {
    const source = sourceKey(overlay.holeId, overlay.alternativeId);
    const overlayModel = overlay.fragment.model ?? {};
    const unknown = Object.keys(overlayModel).filter(key => !['entities', 'roles', 'actions', 'constraints', 'goals', 'terms', 'queries'].includes(key));
    if (unknown.length) throw fail('OVERLAY_UNKNOWN_TARGET', `Fragment ${overlay.fragment.id} has unsupported overlay keys ${unknown.join(', ')}`, {fragmentId: overlay.fragment.id});
    // entities：新实体追加；已有实体只合并 fields。
    for (const entityOverlay of arrayOf(overlayModel.entities)) {
      const entity = model.entities.find(entry => entry.id === entityOverlay.id);
      if (!entity) {
        ownership.own(`entity:${entityOverlay.id}`, source, `Two holes introduce entity ${entityOverlay.id}`);
        model.entities.push({id: entityOverlay.id, name: entityOverlay.name, sourceRefs: clone(arrayOf(entityOverlay.sourceRefs)), fields: clone(arrayOf(entityOverlay.fields))});
        continue;
      }
      if (Object.hasOwn(entityOverlay, 'name') || Object.hasOwn(entityOverlay, 'sourceRefs')) {
        throw overlayConflict(`Fragment ${overlay.fragment.id} may only merge fields of existing entity ${entityOverlay.id}`, {fragmentId: overlay.fragment.id, entityId: entityOverlay.id});
      }
      for (const fieldOverlay of arrayOf(entityOverlay.fields)) {
        const key = `entity:${entityOverlay.id}:field:${fieldOverlay.id}`;
        ownership.own(key, source, `Two holes override field ${fieldOverlay.id} of ${entityOverlay.id}`);
        const index = entity.fields.findIndex(field => field.id === fieldOverlay.id);
        if (index >= 0) entity.fields[index] = clone(fieldOverlay);
        else entity.fields.push(clone(fieldOverlay));
      }
    }
    // roles：按 id 追加/覆盖。
    for (const roleOverlay of arrayOf(overlayModel.roles)) {
      ownership.own(`role:${roleOverlay.id}`, source, `Two holes override role ${roleOverlay.id}`);
      const index = model.roles.findIndex(role => role.id === roleOverlay.id);
      if (index >= 0) model.roles[index] = clone(roleOverlay);
      else model.roles.push(clone(roleOverlay));
    }
    // actions：已有 action 做字段级合并；P0-2 允许 overlay 新增完整 action。
    for (const actionOverlay of arrayOf(overlayModel.actions)) {
      const action = model.actions.find(entry => entry.id === actionOverlay.id);
      if (!action) {
        // P0-2（P0-CONTRACT §3.1）：新 action 必须是完整 v2 声明，直接加入候选模型。
        ownership.own(`action:${actionOverlay.id}`, source, `Two holes introduce action ${actionOverlay.id}`);
        const entity = model.entities.find(entry => entry.id === actionOverlay.entityId);
        if (!entity) throw fail('OVERLAY_UNKNOWN_TARGET', `Fragment ${overlay.fragment.id} introduces action ${actionOverlay.id} with unknown entity ${String(actionOverlay.entityId)}`, {fragmentId: overlay.fragment.id, actionId: actionOverlay.id});
        const effects = arrayOf(actionOverlay.effects);
        if (!effects.length) throw fail('OVERLAY_UNKNOWN_TARGET', `Fragment ${overlay.fragment.id} introduces action ${actionOverlay.id} without effects`, {fragmentId: overlay.fragment.id, actionId: actionOverlay.id});
        model.actions.push({
          id: actionOverlay.id,
          name: typeof actionOverlay.name === 'string' && actionOverlay.name.length ? actionOverlay.name : actionOverlay.id.split('.').at(-1),
          entityId: actionOverlay.entityId,
          sourceRefs: clone(arrayOf(actionOverlay.sourceRefs)),
          inputFields: clone(arrayOf(actionOverlay.inputFields)),
          allowedRoles: clone(arrayOf(actionOverlay.allowedRoles)),
          guard: actionOverlay.guard ?? null,
          effects: clone(effects),
          ...(arrayOf(actionOverlay.notices).length ? {notices: clone(actionOverlay.notices)} : {}),
        });
        continue;
      }
      for (const key of ['name', 'entityId', 'sourceRefs']) {
        if (Object.hasOwn(actionOverlay, key)) throw overlayConflict(`Fragment ${overlay.fragment.id} must not modify action ${key}`, {fragmentId: overlay.fragment.id, actionId: actionOverlay.id, key});
      }
      for (const fieldOverlay of arrayOf(actionOverlay.inputFields)) {
        ownership.own(`action:${actionOverlay.id}:input:${fieldOverlay.id}`, source, `Two holes override input field ${fieldOverlay.id}`);
        const index = action.inputFields.findIndex(field => field.id === fieldOverlay.id);
        if (index >= 0) {
          if (writeJson(action.inputFields[index]) !== writeJson(fieldOverlay)) throw overlayConflict(`Input field ${fieldOverlay.id} of ${actionOverlay.id} is redeclared with different content`);
        } else action.inputFields.push(clone(fieldOverlay));
      }
      if (arrayOf(actionOverlay.allowedRoles).length) {
        const roles = new Set([...arrayOf(action.allowedRoles), ...arrayOf(actionOverlay.allowedRoles)]);
        action.allowedRoles = [...roles].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      }
      if (actionOverlay.guard !== undefined && actionOverlay.guard !== null) {
        ownership.own(`action:${actionOverlay.id}:guard`, source, `Two holes override guard of ${actionOverlay.id}`);
        if (actionOverlay.guardMode === 'replace' || !action.guard) action.guard = clone(actionOverlay.guard);
        else {
          const args = action.guard.op === 'all' ? [...action.guard.args] : [action.guard];
          args.push(clone(actionOverlay.guard));
          const seen = new Set();
          const distinct = args.filter(item => { const text = writeJson(item); if (seen.has(text)) return false; seen.add(text); return true; });
          action.guard = distinct.length === 1 ? distinct[0] : {op: 'all', args: distinct};
        }
      }
      for (const effectOverlay of arrayOf(actionOverlay.effects)) {
        ownership.own(`action:${actionOverlay.id}:effect:${effectOverlay.fieldId}`, source, `Two holes override effect ${effectOverlay.fieldId} of ${actionOverlay.id}`);
        const index = action.effects.findIndex(effect => effect.fieldId === effectOverlay.fieldId);
        if (index >= 0) action.effects[index] = clone(effectOverlay);
        else action.effects.push(clone(effectOverlay));
      }
      if (arrayOf(actionOverlay.notices).length) action.notices = [...arrayOf(action.notices), ...clone(arrayOf(actionOverlay.notices))];
    }
    // constraints / goals / terms：按 id 追加。
    for (const collection of ['constraints', 'goals', 'terms']) {
      for (const entryOverlay of arrayOf(overlayModel[collection])) {
        const key = `${collection === 'constraints' ? 'constraint' : collection === 'goals' ? 'goal' : 'term'}:${entryOverlay.id}`;
        ownership.own(key, source, `Two holes append ${collection} entry ${entryOverlay.id}`);
        if (model[collection].some(entry => entry.id === entryOverlay.id)) throw overlayConflict(`Duplicate ${collection} entry ${entryOverlay.id}`, {entryId: entryOverlay.id});
        model[collection].push(clone(entryOverlay));
      }
    }
  }
  // v4：Role 扩展字段与 entity.odooModel 是空间级元数据；v2 要求模型对象保持闭合，
  // 因此候选模型只保留干净的 v2 形状，扩展信息经由候选对象的 roleBindings 供投影使用。
  const roleBindings = [];
  for (const role of model.roles) {
    const binding = {};
    for (const key of ['odooGroups', 'userType', 'privilege', 'recordRules']) if (Object.hasOwn(role, key)) binding[key] = clone(role[key]);
    if (Object.keys(binding).length) roleBindings.push({id: role.id, ...binding});
    for (const key of ['odooGroups', 'userType', 'privilege', 'recordRules']) if (Object.hasOwn(role, key)) delete role[key];
  }
  for (const entity of model.entities) if (Object.hasOwn(entity, 'odooModel')) delete entity.odooModel;
  return {model, ownership, roleBindings};
}

/** 合并 slot 表（base.slots → 每个选中 overlay 的 slots）。跨洞同名冲突报 OVERLAY_CONFLICT。 */
export function mergeSlots(space, overlays) {
  const slots = {};
  const ownership = createOwnership();
  for (const [name, expression] of Object.entries(space.base.slots ?? {})) slots[name] = clone(expression);
  for (const overlay of overlays) {
    const source = sourceKey(overlay.holeId, overlay.alternativeId);
    for (const [name, expression] of Object.entries(overlay.fragment.slots ?? {})) {
      ownership.own(`slot:${name}`, source, `Two holes define slot ${name}`);
      slots[name] = clone(expression);
    }
  }
  return slots;
}

/** 合并默认值（base.defaults ∪ 选中 overlay 的 defaults），并保留冲突来源。 */
export function mergeDefaults(space, overlays) {
  const defaults = {};
  const ownership = createOwnership();
  for (const [fieldId, value] of Object.entries(space.base.defaults ?? {})) defaults[fieldId] = clone(value);
  for (const overlay of overlays) {
    const source = sourceKey(overlay.holeId, overlay.alternativeId);
    for (const [fieldId, value] of Object.entries(overlay.fragment.defaults ?? {})) {
      ownership.own(`default:${fieldId}`, source, `Two holes set default ${fieldId}`);
      if (Object.hasOwn(defaults, fieldId) && writeJson(defaults[fieldId]) !== writeJson(value)) {
        throw overlayConflict(`Two holes set conflicting defaults for ${fieldId}`, {fieldId, sources: [ownership.sourceOf(`default:${fieldId}`)]});
      }
      defaults[fieldId] = clone(value);
    }
  }
  return defaults;
}

function mergeCapabilityLists(space, overlays) {
  const byId = new Map();
  const add = (capability, from) => {
    if (!isPlainObject(capability) || typeof capability.id !== 'string') return;
    const previous = byId.get(capability.id);
    if (!previous) { byId.set(capability.id, {...clone(capability), from}); return; }
    const previousContent = Object.fromEntries(Object.entries(previous).filter(([key]) => key !== 'from'));
    if (canonicalHash(previousContent) !== canonicalHash(capability)) {
      throw overlayConflict(`Capability ${capability.id} is declared with different content`, {capabilityId: capability.id, sources: [previous.from, from]});
    }
  };
  for (const capability of arrayOf(space.base.capabilities)) add(capability, 'base');
  for (const overlay of overlays) for (const capability of arrayOf(overlay.fragment.capabilities)) add(capability, sourceKey(overlay.holeId, overlay.alternativeId));
  return [...byId.values()];
}

function mergePolicyFactLists(space, overlays, applicability) {
  const byName = new Map();
  const add = (fact, from) => {
    if (!isPlainObject(fact) || typeof fact.name !== 'string') return;
    const previous = byName.get(fact.name);
    if (!previous) { byName.set(fact.name, {...clone(fact), from}); return; }
    if (previous.value !== fact.value) throw overlayConflict(`Policy fact ${fact.name} has conflicting values`, {name: fact.name, sources: [previous.from, from]});
  };
  for (const fact of arrayOf(space.base.policyFacts)) add(fact, 'base');
  for (const overlay of overlays) for (const fact of arrayOf(overlay.fragment.policyFacts)) add(fact, sourceKey(overlay.holeId, overlay.alternativeId));
  for (const hole of arrayOf(space.holes)) {
    if (hole.kind !== 'applicability' || !Object.hasOwn(applicability, hole.id)) continue;
    const branch = hole.facts?.[applicability[hole.id] ? 'true' : 'false'];
    for (const fact of arrayOf(branch?.policyFacts)) add(fact, `${hole.id}/${String(applicability[hole.id])}`);
  }
  return [...byName.values()];
}

function applicabilityCapabilities(space, applicability) {
  const list = [];
  for (const hole of arrayOf(space.holes)) {
    if (hole.kind !== 'applicability' || !Object.hasOwn(applicability, hole.id)) continue;
    const branch = hole.facts?.[applicability[hole.id] ? 'true' : 'false'];
    for (const capability of arrayOf(branch?.capabilities)) list.push(capability);
  }
  return list;
}

/** 候选事实（能力 / 政策事实 / 适用性）——义务闭包的输入；不进入候选模型。 */
export function collectCandidateFacts(space, assignment) {
  const selection = selectedOverlays(space, assignment);
  const capabilities = mergeCapabilityLists(space, selection.overlays);
  const extra = applicabilityCapabilities(space, selection.applicability);
  const byId = new Map(capabilities.map(capability => [capability.id, capability]));
  for (const capability of extra) if (!byId.has(capability.id)) byId.set(capability.id, clone(capability));
  const policyFacts = {};
  for (const fact of mergePolicyFactLists(space, selection.overlays, selection.applicability)) policyFacts[fact.name] = fact.value;
  return {
    capabilities: [...byId.values()],
    capabilityIds: [...byId.keys()].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
    policyFacts,
    applicability: {...selection.applicability},
  };
}

// ---------------------------------------------------------------------------
// 查询模块（§5.3）
// ---------------------------------------------------------------------------
function mergeQueryDeclarations(space, overlays, slots) {
  const queries = clone(arrayOf(space.base.model?.queries));
  const ownership = createOwnership();
  for (const overlay of overlays) {
    const source = sourceKey(overlay.holeId, overlay.alternativeId);
    for (const queryOverlay of arrayOf(overlay.fragment.model?.queries)) {
      ownership.own(`query:${queryOverlay.id}`, source, `Two holes override query ${queryOverlay.id}`);
      const index = queries.findIndex(query => query.id === queryOverlay.id);
      if (index < 0) { queries.push(clone(queryOverlay)); continue; }
      queries[index] = {...queries[index], ...clone(queryOverlay)};
    }
  }
  for (const query of queries) {
    for (const key of ['source', 'visibility', 'predicate', 'projection']) {
      if (Object.hasOwn(query, key)) query[key] = resolveSlots(query[key], slots, {path: `/queries/${query.id}/${key}`});
    }
  }
  return queries;
}

// ---------------------------------------------------------------------------
// 候选构造
// ---------------------------------------------------------------------------
function candidateTitle(space, assignment) {
  const parts = [];
  for (const hole of arrayOf(space.holes)) {
    if (!Object.hasOwn(assignment, hole.id)) continue;
    parts.push(holeValueLabel(hole, assignment[hole.id]));
  }
  return parts.length ? `${space.title}／${parts.join('／')}` : space.title;
}

function shortCandidateKey(universeHash, key) {
  return canonicalHash({schema: CANDIDATE_SCHEMA, universeHash, key}).slice(0, 12);
}

/** 把合并后的模型表达式树里的 slot 全部解析；出现残留即 SPACE_SLOT_ERROR。 */
function resolveModelSlots(model, slots) {
  const path = '/model';
  for (const [actionIndex, action] of model.actions.entries()) {
    if (action.guard) action.guard = resolveSlots(action.guard, slots, {path: `${path}/actions/${actionIndex}/guard`});
    for (const [effectIndex, effect] of action.effects.entries()) {
      effect.value = resolveSlots(effect.value, slots, {path: `${path}/actions/${actionIndex}/effects/${effectIndex}`});
    }
    for (const [noticeIndex, notice] of arrayOf(action.notices).entries()) {
      if (notice.condition) notice.condition = resolveSlots(notice.condition, slots, {path: `${path}/actions/${actionIndex}/notices/${noticeIndex}/condition`});
      notice.message = resolveSlots(notice.message, slots, {path: `${path}/actions/${actionIndex}/notices/${noticeIndex}/message`});
    }
  }
  for (const [constraintIndex, constraint] of model.constraints.entries()) {
    if (constraint.condition) constraint.condition = resolveSlots(constraint.condition, slots, {path: `${path}/constraints/${constraintIndex}`});
  }
  const remaining = findSlotReference(model);
  if (remaining) throw slotError(`A slot expression survived materialization at ${remaining}`);
  return model;
}

/**
 * Materialize one complete assignment into a candidate (§5.4 candidate record).
 * Author-level overlay errors throw (OVERLAY_CONFLICT / OVERLAY_UNKNOWN_TARGET /
 * SPACE_SLOT_ERROR); engine validation failures are recorded as invalid candidates.
 */
export function materializeCandidate(space, assignment, {implementationHash = null, universeHash = null} = {}) {
  const selection = selectedOverlays(space, assignment);
  const ordered = orderedAssignment(space, assignment);
  const key = assignmentKey(space, ordered);
  const universe = universeHash ?? spaceIdentity(space).universeHash;
  const short = shortCandidateKey(universe, key);
  const id = `cand_${short}`;

  const {model: mergedModel, roleBindings} = mergeCandidateModel(space, selection.overlays);
  const slots = mergeSlots(space, selection.overlays);
  // 查询先合并（其 slot 也要解析），再与模型一起解析。
  const queryDeclarations = mergeQueryDeclarations(space, selection.overlays, slots);
  const model = {
    schema: MODEL_SCHEMA,
    id: `${space.id}.candidate.${short}`,
    title: candidateTitle(space, ordered),
    sources: arrayOf(space.sources).filter(source => source.kind !== 'transcript_archive')
      .map(source => ({id: source.id, kind: MODEL_SOURCE_KIND_MAP[source.kind], text: source.text})),
    presentation: clone(space.presentation ?? {}),
    ...mergedModel,
  };
  resolveModelSlots(model, slots);
  // 只保留候选模型真实存在的字段（§12.5：默认值按候选字段筛选，由 candidateDefaults 提供）。
  const queryModule = queryDeclarations.length
    ? {schema: QUERY_MODULE_SCHEMA, id: `${space.id}.candidate.${short}.queries`, imports: {modelId: model.id, schema: MODEL_SCHEMA}, queries: queryDeclarations}
    : null;

  // v4 扩展信息：只在出现时进入候选对象（不是 v2 模型），旧草稿候选逐字节不变。
  const v4Extras = {
    ...(roleBindings.length ? {roleBindings: clone(roleBindings)} : {}),
    ...(arrayOf(space.base?.model?.access).length ? {accessMatrix: clone(space.base.model.access)} : {}),
  };
  const diagnostics = [];
  const modelChecked = validateRequirementModel(model);
  if (!modelChecked.valid) {
    diagnostics.push(...modelChecked.diagnostics);
    return {...v4Extras, id, assignment: ordered, key, model, queryModule, valid: false, diagnostics, modelHash: null, queryModuleHash: null, specHash: null, specification: null, specIdentity: null};
  }
  if (queryModule) {
    const queryChecked = compileQueryModule(queryModule, {model});
    if (!queryChecked.valid) diagnostics.push(...queryChecked.diagnostics);
  }
  if (diagnostics.length) {
    return {...v4Extras, id, assignment: ordered, key, model, queryModule, valid: false, diagnostics, modelHash: null, queryModuleHash: null, specHash: null, specification: null, specIdentity: null};
  }
  const specification = buildCandidateSpecification({model, queryModule});
  let compiled;
  try {
    compiled = compileRequirementSpecification(specification, implementationHash ? {implementationHash} : {});
  } catch (error) {
    diagnostics.push({code: 'SPACE_SPECIFICATION_INVALID', severity: 'error', category: 'invalid', objectId: id, path: '', sourceRefs: [], relatedIds: [], message: String(error?.message ?? error)});
    return {...v4Extras, id, assignment: ordered, key, model, queryModule, valid: false, diagnostics, modelHash: null, queryModuleHash: null, specHash: null, specification: null, specIdentity: null};
  }
  if (!compiled.valid) {
    diagnostics.push(...compiled.diagnostics);
    return {...v4Extras, id, assignment: ordered, key, model, queryModule, valid: false, diagnostics, modelHash: null, queryModuleHash: null, specHash: null, specification: null, specIdentity: null};
  }
  return {
    ...v4Extras,
    id,
    assignment: ordered,
    key,
    model,
    queryModule,
    valid: true,
    diagnostics: [],
    modelHash: canonicalHash(model),
    queryModuleHash: queryModule ? computeQueryModuleHash(queryModule) : null,
    specHash: compiled.identity?.specHash ?? null,
    // 额外字段（契约 §5.4 之外的便利）：B/C 可直接复用已编译规格，避免重复编译。
    specification,
    specIdentity: compiled.identity,
  };
}

/** §5.4 固定的 specification 容器（未编译）。 */
export function buildCandidateSpecification(candidate) {
  return {
    schema: SPECIFICATION_SCHEMA,
    model: candidate.model,
    queryModule: candidate.queryModule ?? null,
    semanticPlans: [],
    scenarios: [],
    presentationBindings: [],
    qualityMeasurements: [],
    provenance: {schema: PROVENANCE_SCHEMA, obligations: null, interpretations: [], sourceRelations: []},
  };
}

/** 候选初值：base.defaults ∪ 选中 overlay defaults，只保留候选模型真实存在的字段（§12.5）。 */
export function candidateDefaults(space, candidate) {
  const selection = selectedOverlays(space, candidate.assignment);
  const defaults = mergeDefaults(space, selection.overlays);
  const fields = new Set();
  for (const entity of arrayOf(candidate.model?.entities)) for (const field of arrayOf(entity.fields)) fields.add(field.id);
  const state = {};
  for (const [fieldId, value] of Object.entries(defaults)) {
    if (fields.has(fieldId)) state[fieldId] = clone(value);
  }
  return state;
}

function invalidCandidateSummary(candidate) {
  return {id: candidate.id, assignment: candidate.assignment, key: candidate.key, diagnostics: candidate.diagnostics};
}

function emptyCounts(space, {requested = 0} = {}) {
  let undecided = 0; let resolved = 0; let excluded = 0;
  for (const hole of arrayOf(space.holes)) {
    if (hole.status === 'resolved') resolved += 1;
    else if (hole.status === 'out_of_scope') excluded += 1;
    else if (HOLE_STATUSES.includes(hole.status)) undecided += 1;
  }
  return {total: requested, valid: 0, invalid: 0, undecidedHoles: undecided, resolvedHoles: resolved, excludedHoles: excluded};
}

/**
 * Build the complete finite candidate domain (§5.4).
 * @returns {{schema,status,reason,universeHash,budget,candidates,validCandidateIds,invalidCandidates,counts}}
 */
export function buildCandidates(space, {maxCandidates = CANDIDATE_BUDGET_DEFAULT, maxMaterializations = CANDIDATE_BUDGET_DEFAULT, implementationHash: runtimeHash} = {}) {
  if (!Number.isSafeInteger(maxCandidates) || maxCandidates < 1) throw fail('SPACE_BUDGET_INVALID', 'maxCandidates must be a positive safe integer');
  if (!Number.isSafeInteger(maxMaterializations) || maxMaterializations < 1) throw fail('SPACE_BUDGET_INVALID', 'maxMaterializations must be a positive safe integer');
  const universeHash = spaceIdentity(space).universeHash;
  const plan = enumerateHolePlan(space);
  const blocked = plan.filter(step => step.mode === 'blocked');
  if (blocked.length) {
    return {
      schema: CANDIDATES_SCHEMA,
      status: 'unknown',
      reason: {code: 'HOLE_NOT_ENUMERABLE', message: 'Open or conflicted holes cannot be enumerated into a complete candidate domain', details: {holeIds: blocked.map(step => step.hole.id)}},
      universeHash,
      budget: {maxCandidates, maxMaterializations, requestedCandidates: 0},
      candidates: [],
      validCandidateIds: [],
      invalidCandidates: [],
      counts: emptyCounts(space, {requested: 0}),
    };
  }
  const requested = countAssignments(plan, 0, {}, maxCandidates + 1);
  const budget = {maxCandidates, maxMaterializations, requestedCandidates: requested};
  if (requested > maxCandidates) {
    return {
      schema: CANDIDATES_SCHEMA,
      status: 'unknown',
      reason: {code: 'CANDIDATE_BUDGET_EXCEEDED', message: `The declared candidate domain has ${requested} assignments, above maxCandidates ${maxCandidates}`, details: {requestedCandidates: requested, maxCandidates}},
      universeHash,
      budget,
      candidates: [],
      validCandidateIds: [],
      invalidCandidates: [],
      counts: emptyCounts(space, {requested}),
    };
  }
  if (requested > maxMaterializations) {
    return {
      schema: CANDIDATES_SCHEMA,
      status: 'unknown',
      reason: {code: 'MATERIALIZATION_BUDGET_EXCEEDED', message: `Materializing ${requested} candidates exceeds maxMaterializations ${maxMaterializations}`, details: {requestedCandidates: requested, maxMaterializations}},
      universeHash,
      budget,
      candidates: [],
      validCandidateIds: [],
      invalidCandidates: [],
      counts: emptyCounts(space, {requested}),
    };
  }
  const implementationHash = requested > 0 ? runtimeHash ?? computeImplementationManifest().hash : null;
  const candidates = [];
  for (const assignment of generateAssignments(plan, 0, {})) {
    candidates.push(materializeCandidate(space, assignment, {implementationHash, universeHash}));
  }
  const validCandidates = candidates.filter(candidate => candidate.valid);
  const invalidCandidates = candidates.filter(candidate => !candidate.valid);
  const counts = {
    total: candidates.length,
    valid: validCandidates.length,
    invalid: invalidCandidates.length,
    undecidedHoles: emptyCounts(space).undecidedHoles,
    resolvedHoles: emptyCounts(space).resolvedHoles,
    excludedHoles: emptyCounts(space).excludedHoles,
  };
  if (!validCandidates.length) {
    const conflictIds = new Set();
    for (const candidate of invalidCandidates) {
      for (const diagnostic of candidate.diagnostics) {
        if (typeof diagnostic?.objectId === 'string' && arrayOf(space.constraints).some(constraint => constraint.id === diagnostic.objectId)) conflictIds.add(diagnostic.objectId);
      }
    }
    return {
      schema: CANDIDATES_SCHEMA,
      status: 'unsat',
      reason: {
        code: 'NO_VALID_CANDIDATES',
        message: `No assignment materializes into a type-legal model/query specification (${candidates.length} assignments checked)`,
        diagnosticsByCandidate: invalidCandidates.map(invalidCandidateSummary),
        conflictingConstraints: [...conflictIds],
      },
      universeHash,
      budget,
      candidates,
      validCandidateIds: [],
      invalidCandidates: invalidCandidates.map(candidate => ({id: candidate.id, assignment: candidate.assignment, diagnostics: candidate.diagnostics})),
      counts,
    };
  }
  return {
    schema: CANDIDATES_SCHEMA,
    status: 'sat',
    reason: null,
    universeHash,
    budget,
    candidates,
    validCandidateIds: validCandidates.map(candidate => candidate.id),
    invalidCandidates: invalidCandidates.map(candidate => ({id: candidate.id, assignment: candidate.assignment, diagnostics: candidate.diagnostics})),
    counts,
  };
}
