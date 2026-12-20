import {canonicalHash} from '../../requirements/identity.mjs';
import {buildHciDslView} from '../../requirements/space/hci/dsl-view.mjs';
import {diffDslViews, flattenDslView} from '../../requirements/space/hci/dsl-change.mjs';
import {workingIdentity} from '../../requirements/space/hci/governance.mjs';
import {buildRequirementDependencyIndex, reverseDependencyClosure} from '../../requirements/dependency-index.mjs';
import {compileSalesDemo} from './release.mjs';
import {IDS, SOURCE} from './model.mjs';

const pointer = part => String(part).replaceAll('~', '~0').replaceAll('/', '~1');
const reviewKinds = {fragment: '片段声明', selection: '暂定选择', obligation: '来源义务', knowledge: '知识贡献', observer: '观察契约', binding: '呈现绑定'};
const projectSource = unit => unit.key === `source:${unit.id}`;
const priority = unit => ({selection: 0, action: 1, inputField: 2, query: 3, field: 4, scenario: 5, decision: 6}[unit.kind] ?? 10);

export function snapshot(space, scenarios) {
  if (!space) return null;
  const {specification, specIdentity, valid, diagnostics} = compileSalesDemo(space, null, scenarios);
  return {working: workingIdentity(space), snapshotHash: canonicalHash(space), specification: valid ? specification : null,
    specIdentity, diagnostics, space};
}

function publicationView(frame) {
  if (!frame) return {};
  const {space, working, specification} = frame;
  const view = specification ? buildHciDslView({space, specification, working}) :
    {working, model: space.base.model, sources: space.sources, partial: {holes: space.holes, decisions: space.decisions, capabilities: space.base.capabilities}};
  if (specification) view.scenarios = specification.scenarios;
  view.reviewObjects = {
    fragment: space.fragments,
    selection: Object.entries(space.proposedAssignment.values).map(([id, value]) => ({id, name: space.holes.find(hole => hole.id === id)?.title,
      value, basis: space.proposedAssignment.basis[id]?.sourceRefs ?? []})),
    obligation: space.sourceLedger.obligations,
    observer: space.observers,
    knowledge: space.base.knowledgeModuleInstances,
    binding: specification?.presentationBindings ?? [],
  };
  return view;
}

function locations(frame) {
  const map = new Map();
  if (!frame) return map;
  const add = (kind, object, document, path) => map.set(`${kind}:${object.id}`, {document, path, hash: document === 'specification' ? frame.specIdentity.specHash : frame.snapshotHash});
  const list = (kind, value = [], document, path) => value.forEach((object, index) => add(kind, object, document, `${path}/${index}`));
  const doc = frame.specification ? 'specification' : 'space';
  const model = frame.specification?.model ?? frame.space.base.model;
  const base = doc === 'space' ? '/base/model' : '/model';
  const basic = {goals: 'goal', roles: 'role', terms: 'term', constraints: 'constraint', qualities: 'quality', acceptance: 'acceptance'};
  for (const [collection, kind] of Object.entries(basic)) list(kind, model[collection], doc, `${base}/${collection}`);
  list('entity', model.entities, doc, `${base}/entities`);
  model.entities.forEach((entity, index) => list('field', entity.fields, doc, `${base}/entities/${index}/fields`));
  list('action', model.actions, doc, `${base}/actions`);
  model.actions.forEach((action, index) => list('inputField', action.inputFields, doc, `${base}/actions/${index}/inputFields`));
  const queries = frame.specification?.queryModule?.queries ?? model.queries ?? [];
  const queryPath = frame.specification ? '/queryModule/queries' : `${base}/queries`;
  list('query', queries, doc, queryPath);
  queries.forEach((query, index) => list('inputField', query.inputFields, doc, `${queryPath}/${index}/inputFields`));
  list('scenario', frame.specification?.scenarios, 'specification', '/scenarios');
  list('binding', frame.specification?.presentationBindings, 'specification', '/presentationBindings');
  list('source', frame.space.sources, 'space', '/sources');
  list('hole', frame.space.holes, 'space', '/holes');
  list('decision', frame.space.decisions, 'space', '/decisions');
  list('capability', frame.space.base.capabilities, 'space', '/base/capabilities');
  list('fragment', frame.space.fragments, 'space', '/fragments');
  list('observer', frame.space.observers, 'space', '/observers');
  list('knowledge', frame.space.base.knowledgeModuleInstances, 'space', '/base/knowledgeModuleInstances');
  list('obligation', frame.space.sourceLedger.obligations, 'space', '/sourceLedger/obligations');
  for (const id of Object.keys(frame.space.proposedAssignment.values)) add('selection', {id}, 'space', `/proposedAssignment/values/${pointer(id)}`);
  return map;
}

function relatedFor(unit, specification, index) {
  if (!specification) return [];
  const ids = new Set([unit.id, ...(unit.parentId ? [unit.parentId] : [])]);
  for (const edge of index.edges) if (ids.has(edge.from) && edge.kind === 'writes') ids.add(edge.to);
  const {affected} = reverseDependencyClosure(index, [...ids]);
  const influenced = new Set([...ids, ...affected]);
  const related = [...specification.model.actions, ...specification.queryModule.queries].filter(operation => influenced.has(operation.id))
    .map(({id, name}) => ({id, name, kind: id.startsWith('query.') ? 'query' : 'action'}));
  for (const scenario of specification.scenarios) if (scenario.id === unit.id || scenario.steps.some(step => influenced.has(step.actionId ?? step.queryId))) {
    related.push({id: scenario.id, name: scenario.name, kind: 'scenario'});
  }
  return related;
}

export function reviewChange(before, after, round) {
  const spec = after?.specification ?? before?.specification;
  const failed = (before && !before.specification) || (after && !after.specification);
  const asDeclaration = frame => failed && frame ? {...frame, specification: null} : frame;
  const left = asDeclaration(before);
  const right = asDeclaration(after);
  const diff = diffDslViews(publicationView(left), publicationView(right));
  const from = locations(left);
  const to = locations(right);
  const index = spec ? buildRequirementDependencyIndex(spec) : null;
  const sourceById = new Map([...(before?.space.sources ?? []), ...(after?.space.sources ?? [])].map(source => [source.id, source]));
  const changedKeys = new Set(diff.units.map(unit => unit.id));
  const sources = round.sources ?? [];
  const keys = new Set((round.relatedIds ?? []));
  const units = diff.units.map(unit => {
    const references = new Set(unit.sourceRefs);
    if (projectSource(unit)) references.add(unit.id);
    const related = relatedFor(unit, spec, index).map(item => ({...item, changed: changedKeys.has(item.id)}));
    const activeSources = sources.filter(source => references.has(source.id) || (sources.length === 1 && keys.has(unit.id)));
    const evidence = [...references].map(id => sourceById.get(id)).filter(Boolean);
    return {...unit, layer: from.get(unit.key)?.document ?? to.get(unit.key)?.document, kindLabel: reviewKinds[unit.kind],
      from: from.get(unit.key) ?? null, to: to.get(unit.key) ?? null, related, evidence,
      focusIds: [...new Set([...activeSources.map(source => source.id), ...(!before ? sources.map(source => source.id) : [])])]};
  }).sort((left, right) => priority(left) - priority(right));
  return {available: true, from: before?.working ?? null, to: after?.working ?? null, summary: diff.summary, units, sources};
}

export function workspaceObjects(frame) {
  const {entries} = flattenDslView(publicationView(frame));
  const refs = locations(frame);
  return [...entries.values()].map(({key, kind, id, label, object}) => ({key, kind, id, label, object,
    kindLabel: reviewKinds[kind], location: refs.get(key)}));
}

export function objectReference(frame, reference) {
  const {entries} = flattenDslView(publicationView(frame));
  if (!reference || typeof reference.key !== 'string') return null;
  const item = entries.get(reference.key);
  if (!item) return null;
  const text = JSON.stringify(item.object, null, 2);
  const selected = typeof reference.selection === 'string' ? reference.selection.trim().slice(0, 250) : '';
  const start = selected ? text.indexOf(selected) : -1;
  return {key: item.key, id: item.id, label: item.label, spaceId: frame.working.spaceId,
    revision: frame.working.revision, snapshotHash: frame.snapshotHash, location: locations(frame).get(item.key),
    selection: selected ? {text: selected, start: start < 0 ? null : start, end: start < 0 ? null : start + selected.length} : null};
}

export const relatedByKey = {
  partial: [IDS.partialHole, IDS.ship], contact: [IDS.contactHole, IDS.ship, IDS.update, IDS.shipmentsQuery, IDS.ordersQuery, IDS.receivableQuery],
  retry: [IDS.retryHole, IDS.ship], scenarios: [], repair: [IDS.ship],
};
export function sourcesForRound(key, space) {
  return (space?.sources ?? []).filter(source => (key === 'contact' ? [SOURCE.clarify, SOURCE.contact] : [SOURCE[key]]).includes(source.id));
}
