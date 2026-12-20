// space/hci/dsl-change.mjs — 工作草稿之间的 RDL 语义变化（只读、确定性、无模型调用）。
//
// 参考 Papilot 的细粒度评审交互：变化不是整篇重写，而是「按对象聚合的变更单元」。
// 每个单元保留 kind / id / status / changedPaths / 前后对象 / 来源依据，
// 浏览器据此在图谱、RDL 源码与变更面板中定位同一批对象。
import {buildCandidates} from '../materialize.mjs';
import {listSpaceSnapshots, readSpaceSnapshot} from '../space-store.mjs';
import {candidateSpecification} from '../projectors.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {workingIdentity} from './governance.mjs';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const arrayOf = value => (Array.isArray(value) ? value : []);
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const CHANGE_KIND_ORDER = Object.freeze([
  'source', 'goal', 'role', 'term', 'entity', 'field', 'action', 'inputField',
  'query', 'constraint', 'quality', 'acceptance', 'scenario', 'capability', 'hole', 'decision',
]);

const stableValue = value => (Array.isArray(value)
  ? value.map(stableValue)
  : isPlainObject(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]))
    : value);
const stableText = value => JSON.stringify(stableValue(value));

function shortText(value, length = 60) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return text.length > length ? text.slice(0, length - 1) + '…' : text;
}

function labelOf(object, kind) {
  if (!isPlainObject(object)) return '';
  for (const key of ['name', 'title', 'label']) if (typeof object[key] === 'string' && object[key].trim()) return object[key].trim();
  if (typeof object.text === 'string' && object.text.trim()) return shortText(object.text, kind === 'acceptance' ? 46 : 60);
  if (isPlainObject(object.target) && typeof object.target.metric === 'string') return object.target.metric;
  return typeof object.id === 'string' ? object.id : '';
}

/**
 * 把视图展开成 kind:id → 对象 的扁平表，用于跨工作版本比较。
 * 实体字段、命令/查询输入字段独立成项；父对象比较时隐去这些子项。
 */
export function flattenDslView(view) {
  const model = isPlainObject(view?.model) ? view.model : {};
  const entries = new Map();
  const order = [];
  const add = (kind, object, parentId = null) => {
    if (!isPlainObject(object) || typeof object.id !== 'string' || !object.id) return;
    const key = kind + ':' + object.id;
    if (entries.has(key)) return;
    const refs = object.sourceRefs ?? object.basis ?? object.basisSourceIds;
    entries.set(key, {
      key,
      kind,
      id: object.id,
      label: labelOf(object, kind),
      parentId,
      sourceRefs: arrayOf(refs).filter(item => typeof item === 'string'),
      object,
    });
    order.push(key);
  };
  for (const goal of arrayOf(model.goals)) add('goal', goal);
  for (const role of arrayOf(model.roles)) add('role', role);
  for (const term of arrayOf(model.terms)) add('term', term);
  for (const entity of arrayOf(model.entities)) {
    add('entity', entity);
    for (const field of arrayOf(entity?.fields)) add('field', field, entity.id);
  }
  for (const action of arrayOf(model.actions)) {
    add('action', action);
    for (const field of arrayOf(action?.inputFields)) add('inputField', field, action.id);
  }
  for (const query of arrayOf(model.queries)) {
    add('query', query);
    for (const field of arrayOf(query?.inputFields)) add('inputField', field, query.id);
  }
  for (const constraint of arrayOf(model.constraints)) add('constraint', constraint);
  for (const quality of arrayOf(model.qualities)) add('quality', quality);
  for (const acceptance of arrayOf(model.acceptance)) add('acceptance', acceptance);
  for (const scenario of arrayOf(view?.scenarios)) add('scenario', scenario);
  for (const source of arrayOf(view?.sources)) add('source', source);
  for (const capability of arrayOf(view?.partial?.capabilities)) add('capability', capability);
  for (const hole of arrayOf(view?.partial?.holes)) add('hole', hole);
  for (const decision of arrayOf(view?.partial?.decisions)) add('decision', decision);
  for (const [kind, objects] of Object.entries(view?.reviewObjects ?? {})) {
    for (const object of arrayOf(objects)) add(kind, object);
  }
  for (const entry of entries.values()) {
    if (entry.kind === 'capability') {
      const target = entry.object.targetId
        ? entries.get('entity:' + entry.object.targetId) ?? entries.get('action:' + entry.object.targetId) ?? null
        : null;
      entry.label = (target ? target.label : (entry.object.targetId || '业务能力')) + ' · ' + (entry.object.kind || 'capability');
    } else if (entry.kind === 'decision') {
      entry.label = '决定 · ' + shortText(entry.object.value || entry.id, 24);
    }
  }
  return {entries, order};
}

function comparable(entry) {
  const object = clone(entry.object);
  if (entry.kind === 'entity') delete object.fields;
  if (entry.kind === 'action' || entry.kind === 'query') delete object.inputFields;
  return object;
}

/** 递归收集发生变化的 JSON 指针（限制深度与数量，供检查器显示落点）。 */
export function collectChangedPaths(before, after, path = '', out = [], depth = 0) {
  if (out.length >= 32 || stableText(before) === stableText(after)) return out;
  if (depth > 16) {
    if (path) out.push(path);
    return out;
  }
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      const next = path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
      if (!Object.hasOwn(before, key) || !Object.hasOwn(after, key)) out.push(next);
      else collectChangedPaths(before[key], after[key], next, out, depth + 1);
    }
    return out;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const length = Math.max(before.length, after.length);
    for (let index = 0; index < length; index += 1) {
      const next = path + '/' + index;
      if (index >= before.length || index >= after.length) out.push(next);
      else collectChangedPaths(before[index], after[index], next, out, depth + 1);
    }
    return out;
  }
  if (path && stableText(before) !== stableText(after)) out.push(path);
  return out;
}

function makeChangeUnit(entry, status, paths, beforeObject) {
  return {
    key: entry.key,
    kind: entry.kind,
    id: entry.id,
    label: entry.label,
    parentId: entry.parentId,
    status,
    paths: [...new Set(paths)].slice(0, 32),
    sourceRefs: [...entry.sourceRefs],
    before: beforeObject ?? null,
    after: status === 'removed' ? null : clone(entry.object),
  };
}

/** 比较两个 DSL 视图，返回按对象聚合的语义变化单元。 */
export function diffDslViews(beforeView, afterView) {
  const before = flattenDslView(beforeView);
  const after = flattenDslView(afterView);
  const units = [];
  const keys = new Set([...before.entries.keys(), ...after.entries.keys()]);
  for (const key of keys) {
    const left = before.entries.get(key) ?? null;
    const right = after.entries.get(key) ?? null;
    if (left && !right) units.push(makeChangeUnit(left, 'removed', ['/'], clone(left.object)));
    else if (!left && right) units.push(makeChangeUnit(right, 'added', ['/'], null));
    else if (left && right) {
      const paths = collectChangedPaths(comparable(left), comparable(right));
      if (paths.length) units.push(makeChangeUnit({...right, sourceRefs: [...new Set([...left.sourceRefs, ...right.sourceRefs])]}, 'modified', paths, clone(left.object)));
    }
  }
  const kindIndex = new Map(CHANGE_KIND_ORDER.map((kind, index) => [kind, index]));
  units.sort((left, right) => {
    const byKind = (kindIndex.get(left.kind) ?? 99) - (kindIndex.get(right.kind) ?? 99);
    if (byKind) return byKind;
    const byLabel = String(left.label).localeCompare(String(right.label), 'zh-CN');
    return byLabel || String(left.id).localeCompare(String(right.id));
  });
  const summary = {added: 0, modified: 0, removed: 0, total: units.length, kinds: {}};
  for (const unit of units) {
    summary[unit.status] += 1;
    if (!summary.kinds[unit.kind]) summary.kinds[unit.kind] = {added: 0, modified: 0, removed: 0};
    summary.kinds[unit.kind][unit.status] += 1;
  }
  return {units, summary};
}

function workingOf(view) {
  return {
    revision: Number.isSafeInteger(view?.working?.revision) ? view.working.revision : null,
    hash: typeof view?.working?.hash === 'string' ? view.working.hash : null,
    updatedAt: typeof view?.working?.updatedAt === 'string' ? view.working.updatedAt : null,
  };
}

/** 组装 API 的 change 字段；没有上一工作版本时明确不可比较。 */
export function buildHciChange({before, after, events = []} = {}) {
  if (!isPlainObject(before) || !isPlainObject(after)) {
    return {available: false, reason: 'FIRST_WORKING_VERSION'};
  }
  const {units, summary} = diffDslViews(before, after);
  return {
    available: true,
    from: workingOf(before),
    to: workingOf(after),
    summary,
    units,
    events: arrayOf(events).filter(isPlainObject).slice(-12).map(event => ({
      kind: typeof event.kind === 'string' ? event.kind : '',
      atRevision: Number.isSafeInteger(event.atRevision) ? event.atRevision : null,
      recordedAt: typeof event.recordedAt === 'string' ? event.recordedAt : null,
      note: typeof event.note === 'string' ? shortText(event.note, 180)
        : typeof event.reason === 'string' ? shortText(event.reason, 180) : null,
    })),
  };
}

/**
 * 向前找最近的、工作哈希不同的空间快照，重建当时的类型化视图。
 * 只读快照；跳过没有候选或损坏的历史，最多回溯 24 个快照。
 */
export function previousWorkingView(projectDir, currentView) {
  const currentRevision = currentView?.working?.revision;
  const currentHash = currentView?.working?.hash;
  if (!Number.isSafeInteger(currentRevision)) return null;
  const revisions = listSpaceSnapshots(projectDir)
    .filter(revision => Number.isSafeInteger(revision) && revision < currentRevision)
    .sort((left, right) => right - left)
    .slice(0, 24);
  for (const revision of revisions) {
    let space;
    try {
      space = readSpaceSnapshot(projectDir, revision)?.space;
    } catch {
      continue;
    }
    if (!isPlainObject(space)) continue;
    const working = workingIdentity(space);
    if (!working.hash || working.hash === currentHash) continue;
    let candidate;
    try {
      candidate = chooseWorkingCandidate(buildCandidates(space), space);
    } catch {
      continue;
    }
    if (!candidate || !isPlainObject(candidate.model)) continue;
    let specification;
    try {
      specification = candidate.specification ?? candidateSpecification(candidate).specification;
    } catch {
      continue;
    }
    if (!isPlainObject(specification) || !isPlainObject(specification.model)) continue;
    try {
      // 延迟导入避免 dsl-view ↔ dsl-change 的静态循环：视图构建仍是唯一入口。
      return {space, specification, working, revision};
    } catch {
      continue;
    }
  }
  return null;
}

/** 空间事件 → 变更触发信息（界面显示「为什么变了」）。 */
export function changeEvents(space, fromRevision) {
  return arrayOf(space?.events)
    .filter(isPlainObject)
    .filter(event => !Number.isSafeInteger(event.atRevision) || event.atRevision >= fromRevision)
    .slice(-12);
}
