// space/hci/dsl-view.mjs — 「RDL 语义视图」的确定性只读投影（不调用模型）。
//
// 设计依据（paper/dsl-design-2026-11-16/DESIGN.md）：
//   Specification ::= Identity Sources Vocabulary Roles State Commands Queries
//                     Invariants Qualities Acceptance Presentation
// 工作草稿分两层：需求层（来源 / 条款 / 义务 / 洞 / 决定 / 业务能力）和
// 类型化 RDL 核心（roles / entities / actions / queries / constraints / qualities /
// acceptance / scenarios）。本视图把两层一起交给浏览器：界面用同一份对象身份做
// 图谱、RDL 源码和检查器，避免前端各自推断语义。
//
// 约定：只读；不写 space、不写缓存、不改变工作版本身份。返回的对象全部来自
// working candidate 与空间记录，漂移由 working.hash 固定。
import {buildRequirementDependencyIndex} from '../../dependency-index.mjs';
import {canonicalHash} from '../../identity.mjs';
import {buildCandidates} from '../materialize.mjs';
import {listSpaceSnapshots, readSpaceRecord, readSpaceSnapshot} from '../space-store.mjs';
import {candidateSpecification} from '../projectors.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {readReviewedSpecification} from './release-workbench.mjs';
import {workingIdentity} from './governance.mjs';
import {buildHciChange, changeEvents, previousWorkingView} from './dsl-change.mjs';

export const HCI_DSL_VIEW_SCHEMA = 'aisep-hci-dsl-view/1';
export const HCI_DSL_HEAD_SCHEMA = 'aisep-hci-dsl-head/1';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const arrayOf = value => (Array.isArray(value) ? value : []);
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
/** v4：把 space.base.model.roles/entities 的扩展字段合并进工作视图（旧空间无扩展字段时视图逐字节不变）。 */
function mergeRoleExtensions(space, roles) {
  const baseRoles = new Map(arrayOf(space?.base?.model?.roles).filter(role => isPlainObject(role) && typeof role.id === 'string').map(role => [role.id, role]));
  return arrayOf(roles).map(role => {
    if (!isPlainObject(role)) return role;
    const base = baseRoles.get(role.id);
    if (!base) return role;
    const extended = {...role};
    for (const key of ['odooGroups', 'userType', 'privilege', 'recordRules']) if (Object.hasOwn(base, key)) extended[key] = clone(base[key]);
    return extended;
  });
}
function mergeEntityExtensions(space, entities) {
  const baseEntities = new Map(arrayOf(space?.base?.model?.entities).filter(entity => isPlainObject(entity) && typeof entity.id === 'string').map(entity => [entity.id, entity]));
  return arrayOf(entities).map(entity => {
    if (!isPlainObject(entity)) return entity;
    const base = baseEntities.get(entity.id);
    return base && typeof base.odooModel === 'string' ? {...entity, odooModel: base.odooModel} : entity;
  });
}

/** 合并 model.queries 与 queryModule.queries，按 id 去重（保持首次出现顺序）。 */
export function modelQueries(model, queryModule) {
  const seen = new Set();
  const result = [];
  for (const query of [...arrayOf(queryModule?.queries), ...arrayOf(model?.queries)]) {
    if (!isPlainObject(query) || typeof query.id !== 'string' || !query.id || seen.has(query.id)) continue;
    seen.add(query.id);
    result.push(query);
  }
  return result;
}

/** 空间轨迹（可执行场景）与模型场景合并成统一场景列表。 */
export function spaceScenarios(space, model) {
  const result = [];
  for (const trajectory of arrayOf(space?.trajectories)) {
    if (!isPlainObject(trajectory) || typeof trajectory.id !== 'string' || !trajectory.id) continue;
    result.push({
      id: trajectory.id,
      name: typeof trajectory.name === 'string' && trajectory.name ? trajectory.name : trajectory.id,
      description: typeof trajectory.description === 'string' ? trajectory.description : '',
      origin: 'space',
      initial: isPlainObject(trajectory.initial?.values) ? clone(trajectory.initial.values) : {},
      steps: arrayOf(trajectory.steps).filter(isPlainObject).map(step => ({
        id: step.id ?? null,
        label: typeof step.label === 'string' ? step.label : '',
        kind: step.kind === 'query' ? 'query' : 'command',
        actionId: typeof step.actionId === 'string' ? step.actionId : null,
        queryId: typeof step.queryId === 'string' ? step.queryId : null,
        input: isPlainObject(step.input) ? clone(step.input) : {},
        expect: isPlainObject(step.expect) ? clone(step.expect) : null,
      })),
    });
  }
  for (const scenario of arrayOf(model?.scenarios)) {
    if (!isPlainObject(scenario) || typeof scenario.id !== 'string' || !scenario.id) continue;
    if (result.some(item => item.id === scenario.id)) continue;
    result.push({
      id: scenario.id,
      name: typeof scenario.name === 'string' && scenario.name ? scenario.name : scenario.id,
      description: '',
      origin: 'model',
      initial: isPlainObject(scenario.initialState) ? clone(scenario.initialState) : {},
      steps: arrayOf(scenario.steps).filter(isPlainObject).map(step => ({
        id: step.id ?? null,
        label: '',
        kind: typeof step.queryId === 'string' ? 'query' : 'command',
        actionId: typeof step.actionId === 'string' ? step.actionId : null,
        queryId: typeof step.queryId === 'string' ? step.queryId : null,
        input: isPlainObject(step.input) ? clone(step.input) : {},
        expect: isPlainObject(step.expect) ? clone(step.expect) : null,
      })),
    });
  }
  return result;
}

function countFields(model) {
  return arrayOf(model?.entities).reduce((total, entity) => total + arrayOf(entity?.fields).length, 0);
}

function countInputFields(model, queries) {
  return arrayOf(model?.actions).reduce((total, action) => total + arrayOf(action?.inputFields).length, 0)
    + queries.reduce((total, query) => total + arrayOf(query?.inputFields).length, 0);
}

/**
 * 纯函数：把空间与已审阅规格投影成浏览器可渲染的 DSL 视图。
 * 不读取磁盘、不修改输入；server 路由与测试共用同一入口。
 */
export function buildHciDslView({space, specification, working} = {}) {
  if (!isPlainObject(space)) throw new TypeError('buildHciDslView requires a requirement space object');
  if (!isPlainObject(specification) || !isPlainObject(specification.model)) {
    throw new TypeError('buildHciDslView requires a reviewed specification with a model');
  }
  const model = specification.model;
  const queries = modelQueries(model, specification.queryModule);
  const scenarios = spaceScenarios(space, model);
  const ledger = isPlainObject(space.sourceLedger) ? space.sourceLedger : {};
  const sources = arrayOf(space.sources).filter(isPlainObject).map(source => ({
    id: source.id,
    kind: typeof source.kind === 'string' ? source.kind : 'user_stated',
    text: typeof source.text === 'string' ? source.text : '',
  }));
  const capabilities = arrayOf(space.base?.capabilities).filter(isPlainObject);
  const knowledgeInstances = arrayOf(space.base?.knowledgeModuleInstances).filter(isPlainObject);
  const holes = arrayOf(space.holes).filter(isPlainObject);
  const decisions = arrayOf(space.decisions).filter(isPlainObject);
  const clauses = arrayOf(ledger.clauses).filter(isPlainObject);
  const obligations = arrayOf(ledger.obligations).filter(isPlainObject);
  const counts = {
    sources: sources.length,
    clauses: clauses.length,
    obligations: obligations.length,
    obligationsPending: obligations.filter(item => item.status === 'pending_review').length,
    holes: holes.length,
    holesResolved: holes.filter(item => item.status === 'resolved').length,
    decisions: decisions.length,
    capabilities: capabilities.length,
    knowledgeInstances: knowledgeInstances.length,
    goals: arrayOf(model.goals).length,
    roles: arrayOf(model.roles).length,
    terms: arrayOf(model.terms).length,
    entities: arrayOf(model.entities).length,
    fields: countFields(model),
    actions: arrayOf(model.actions).length,
    inputFields: countInputFields(model, queries),
    queries: queries.length,
    constraints: arrayOf(model.constraints).length,
    qualities: arrayOf(model.qualities).length,
    acceptance: arrayOf(model.acceptance).length,
    scenarios: scenarios.length,
    scenarioSteps: scenarios.reduce((total, scenario) => total + scenario.steps.length, 0),
  };
  counts.objects = counts.goals + counts.roles + counts.terms + counts.entities + counts.actions
    + counts.queries + counts.constraints + counts.qualities + counts.acceptance + counts.scenarios;
  const view = {
    schema: HCI_DSL_VIEW_SCHEMA,
    available: true,
    working: {
      revision: Number.isSafeInteger(working?.revision) ? working.revision : (Number.isSafeInteger(space.revision) ? space.revision : null),
      hash: typeof working?.hash === 'string' ? working.hash : null,
      spaceId: typeof working?.spaceId === 'string' ? working.spaceId : (space.id ?? null),
      updatedAt: typeof working?.updatedAt === 'string' ? working.updatedAt : (space.updatedAt ?? null),
    },
    specification: {
      id: typeof model.id === 'string' ? model.id : null,
      title: typeof model.title === 'string' && model.title ? model.title : (typeof space.title === 'string' ? space.title : ''),
      schema: typeof model.schema === 'string' ? model.schema : null,
      scope: isPlainObject(space.scope) ? clone(space.scope) : null,
    },
    model: {
      goals: clone(arrayOf(model.goals)),
      terms: clone(arrayOf(model.terms)),
      roles: mergeRoleExtensions(space, clone(arrayOf(model.roles))),
      entities: mergeEntityExtensions(space, clone(arrayOf(model.entities))),
      actions: clone(arrayOf(model.actions)),
      constraints: clone(arrayOf(model.constraints)),
      qualities: clone(arrayOf(model.qualities)),
      acceptance: clone(arrayOf(model.acceptance)),
      scenarios: clone(arrayOf(model.scenarios)),
      queries: clone(queries),
      ...(arrayOf(space.base?.model?.access).length ? {access: clone(space.base.model.access)} : {}),
    },
    scenarios: clone(scenarios),
    sources: clone(sources),
    ledger: {
      clauses: clone(clauses),
      obligations: clone(obligations),
      coverage: isPlainObject(ledger.coverage) ? clone(ledger.coverage) : null,
    },
    partial: {
      holes: clone(holes),
      decisions: clone(decisions),
      capabilities: clone(capabilities),
      knowledgeModuleInstances: clone(knowledgeInstances),
    },
    presentation: isPlainObject(space.presentation) ? clone(space.presentation) : {},
    counts,
  };
  // viewHash 固定在完整内容上（不含自身），便于界面缓存与独立复核。
  view.viewHash = canonicalHash(view);
  return view;
}

/** 轻量工作版本头：浏览器轮询它判断是否需要重新读取完整视图。 */
export function readHciDslHead(projectDir) {
  const record = readSpaceRecord(projectDir);
  if (!record) return {schema: HCI_DSL_HEAD_SCHEMA, available: false, reason: 'NO_SPACE', working: null};
  const working = workingIdentity(record.space);
  return {
    schema: HCI_DSL_HEAD_SCHEMA,
    available: true,
    working: {
      revision: Number.isSafeInteger(working.revision) ? working.revision : null,
      hash: typeof working.hash === 'string' ? working.hash : null,
      spaceId: typeof working.spaceId === 'string' ? working.spaceId : null,
      updatedAt: typeof working.updatedAt === 'string' ? working.updatedAt : null,
    },
  };
}

/** 无空间或没有可物化候选时，返回 available:false 的可渲染空视图。 */
export function emptyHciDslView(reason, working = null) {
  return {
    schema: HCI_DSL_VIEW_SCHEMA,
    available: false,
    reason,
    working: working && isPlainObject(working) ? clone(working) : null,
    counts: null,
  };
}

/** 读取某项目当前的 DSL 视图。只读；不存在的空间返回 available:false。 */
export function readHciDslView(projectDir) {
  const record = readSpaceRecord(projectDir);
  if (!record) return emptyHciDslView('NO_SPACE');
  const space = record.space;
  const working = workingIdentity(space);
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  if (!candidate || !isPlainObject(candidate.model)) return emptyHciDslView('NO_CANDIDATE', working);
  const specification = readReviewedSpecification(projectDir, working, candidate);
  // 依赖索引仅用于确认规格可派生（与「依赖」视图同源）；视图本身不携带 214 条原始边。
  buildRequirementDependencyIndex(specification);
  const view = buildHciDslView({space, specification, working});
  // 语义变化：与最近一个工作哈希不同的快照比较；只读历史，不改变当前工作版本。
  const previous = previousWorkingView(projectDir, view);
  if (!previous) {
    view.change = buildHciChange({before: null, after: view});
    return view;
  }
  try {
    const beforeView = buildHciDslView({space: previous.space, specification: previous.specification, working: previous.working});
    view.change = buildHciChange({
      before: beforeView,
      after: view,
      events: changeEvents(space, Number.isSafeInteger(previous.working?.revision) ? previous.working.revision : 0),
    });
  } catch {
    view.change = {available: false, reason: 'PREVIOUS_VIEW_FAILED'};
  }
  return view;
}
