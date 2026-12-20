// Deterministic V2 acceptance gates: namespace-tolerant DSL assertions plus a
// zero-LLM in-memory compile-and-execute proof of the new and preserved behavior.
import {buildCandidates} from '../../../agent-v1/server/requirements/space/materialize.mjs';
import {runTrajectory} from '../../../agent-v1/server/requirements/space/projectors.mjs';
import {chooseWorkingCandidate} from '../../../agent-v1/server/requirements/space/hci/projection.mjs';

const text = value => JSON.stringify(value ?? null);
const tokens = value => String(value ?? '').toLowerCase().replace(/^(?:action|query)\./u, '')
  .split(/[^a-z0-9]+/u).filter(Boolean);

/**
 * Token-equivalence lookup so an equivalent model-authored ID still matches. New
 * objects must carry the candidate namespace prefix, so the wanted token sequence
 * is matched as the exact suffix of the actual one.
 */
export function semantic(collection, wanted) {
  const list = collection ?? [];
  const exact = list.find(item => item.id === wanted);
  if (exact) return exact;
  const needed = tokens(wanted);
  return list.find(item => {
    const actual = tokens(item.id);
    if (actual.length < needed.length) return false;
    return needed.every((token, index) => actual[actual.length - needed.length + index] === token);
  }) ?? null;
}

export function topicFieldOf(model) {
  const entity = semantic(model.entities, 'entity.topic');
  if (!entity) return null;
  const field = (entity.fields ?? []).find(item => /topic/iu.test(item.id) && /rows|records/iu.test(item.id))
    ?? (entity.fields ?? [])[0] ?? null;
  if (!field) return null;
  const record = (field.valueType?.elementType ?? field.valueType);
  return {entity, field, record, columns: (record?.fields ?? []).map(column => column.id)};
}

export function replyFieldOf(model) {
  const entity = semantic(model.entities, 'entity.reply');
  if (!entity) return null;
  const field = (entity.fields ?? []).find(item => /reply/iu.test(item.id)) ?? (entity.fields ?? [])[0] ?? null;
  return field ? {entity, field, columns: (field.valueType?.elementType?.fields ?? []).map(column => column.id)} : null;
}

export function inputId(action, leaf) {
  const field = (action?.inputFields ?? []).find(item => String(item.id).split('.').pop().toLowerCase() === leaf.toLowerCase()
    || String(item.id).toLowerCase().endsWith(leaf.toLowerCase()));
  return field?.id ?? null;
}

function inputMap(action, values) {
  const out = {};
  for (const [leaf, value] of Object.entries(values)) {
    const id = inputId(action, leaf);
    if (id) out[id] = value;
  }
  return out;
}

export function storageOf(profile) {
  const database = profile?.contract?.database ?? null;
  if (!database) return null;
  return {engine: database.engine, file: database.file, schemaSql: database.schemaSql,
    migrations: (database.migrations ?? []).map(migration => ({id: migration.id, path: migration.path, sql: migration.sql}))};
}

/** The four DSL gates with namespace tolerance and equivalence guards. */
export function checkV2Gates(model, profile) {
  const results = [];
  const topic = topicFieldOf(model);
  const reply = replyFieldOf(model);
  const create = semantic(model.actions, 'action.topic.create');
  const lock = semantic(model.actions, 'action.topic.lock') ?? semantic(model.actions, 'action.lock.topic');
  const post = semantic(model.actions, 'action.reply.post');
  const list = semantic(model.queries, 'query.topic.list');
  const lockColumn = topic?.columns?.find(column => column === 'locked') ?? null;
  const createEffects = text(create?.effects);
  results.push({id: 'D2-01', ok: Boolean(lockColumn && /bool/u.test(text(topic.record.fields.find(column => column.id === lockColumn)?.valueType))
    && /locked/u.test(createEffects) && /false/u.test(createEffects)),
  detail: {field: topic?.field?.id ?? null, columns: topic?.columns ?? [], create: create?.id ?? null}});

  const lockRoles = (lock?.allowedRoles ?? []).filter(Boolean);
  const lockGuard = text(lock?.guard), lockEffects = text(lock?.effects);
  results.push({id: 'D2-02', ok: Boolean(lock && lockRoles.length === 1 && /moderator/u.test(lockRoles[0])
    && /locked/u.test(lockGuard) && /false/u.test(lockGuard) && /locked/u.test(lockEffects) && /true/u.test(lockEffects)),
  detail: {lock: lock?.id ?? null, roles: lockRoles}});

  const postGuard = text(post?.guard), postEffects = text(post?.effects);
  results.push({id: 'D2-03', ok: Boolean(post && /locked/u.test(postGuard)
    && /locked/u.test(text(post?.notices))),
  detail: {post: post?.id ?? null, replies: reply?.field?.id ?? null}});

  const projection = text(list?.projection ?? list?.resultType ?? {});
  results.push({id: 'D2-04', ok: Boolean(list && /locked/u.test(projection) && Boolean(profile)),
    detail: {query: list?.id ?? null, profile: Boolean(profile), effects: postEffects.length}});
  return results;
}

function probeSpace(space, probes) {
  const clone = structuredClone(space);
  for (const probe of probes) {
    const index = clone.trajectories.findIndex(item => item.id === probe.id);
    if (index >= 0) clone.trajectories[index] = probe; else clone.trajectories.push(probe);
  }
  return clone;
}

function runProbes(space, probes) {
  const clone = probeSpace(space, probes);
  const domain = buildCandidates(clone, {maxCandidates: 4096});
  const working = chooseWorkingCandidate(domain, clone);
  if (!working) return {error: 'CANDIDATE_UNSAT', checks: []};
  const checks = [];
  for (const probe of probes) {
    let run = null;
    try { run = runTrajectory(clone, working, probe.id); }
    catch (error) { checks.push({id: probe.id, ok: false, code: 'EXECUTION_EXCEPTION', message: String(error?.message ?? error)}); continue; }
    for (const check of run.expectations?.checks ?? []) {
      checks.push({id: `${probe.id}/${check.stepId}`, ok: check.passed === true, expected: check.expected,
        actualStatus: check.actualStatus, matchedState: check.matchedState, matchedRow: check.matchedRow,
        unchanged: check.unchanged});
    }
    for (const step of run.steps ?? []) if (step.status === 'blocked' || step.error) {
      checks.push({id: `${probe.id}/${step.id}`, ok: false, code: step.error?.code ?? 'BLOCKED',
        message: step.error?.message ?? 'The step was blocked.', reasonCodes: step.reasonCodes,
        diagnostics: (step.diagnostics ?? []).slice(0, 2).map(item => item.code)});
    }
    if (run.error) checks.push({id: `${probe.id}/engine`, ok: false, code: run.error.code, message: run.error.message});
  }
  return {checks};
}

/**
 * Compile the V2 Space once and execute fixed probes in memory. Every probe is a
 * normal declared trajectory, so the same native engine that guards evolution and
 * delivery evaluates the behavior; no language model and no generated app run here.
 */
export function verifyV2InMemory(space) {
  const model = space.base?.model ?? {};
  const topic = topicFieldOf(model), reply = replyFieldOf(model);
  const create = semantic(model.actions, 'action.topic.create');
  const lock = semantic(model.actions, 'action.topic.lock') ?? semantic(model.actions, 'action.lock.topic');
  const post = semantic(model.actions, 'action.reply.post');
  const hide = semantic(model.actions, 'action.reply.hide');
  const list = semantic(model.queries, 'query.topic.list');
  const visible = semantic(model.queries, 'query.reply.visible') ?? semantic(model.queries, 'query.reply.list');
  const missing = [['entity.topic', topic], ['action.topic.create', create], ['action.topic.lock', lock],
    ['action.reply.post', post], ['query.topic.list', list]].filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) return {ok: false, checks: [{id: 'contract', ok: false, code: 'MISSING_OPERATION', missing}]};
  const initial = {values: {[topic.field.id]: [], ...(reply ? {[reply.field.id]: []} : {})}};
  const attempts = [{id: 'attempt-1', status: 'allowed'}];
  void attempts;
  const probes = [{
    id: 'gate.probe.v2', name: 'V2 topic locking probe', description: 'Deterministic in-memory V2 acceptance probe.',
    initial,
    steps: [
      {id: 'p.create.t1', label: 'Create t-1', kind: 'action', actionId: create.id, actorRoles: ['role.member'],
        input: inputMap(create, {topicId: 't-1', title: 'First topic', body: 'Body one', authorName: 'Alice'}),
        expect: {status: 'allowed'}},
      {id: 'p.list.t1', label: 'List topics', kind: 'query', queryId: list.id, actorRoles: ['role.member'], input: {},
        expect: {status: 'allowed', includesRow: {topicId: 't-1', locked: false}}},
      {id: 'p.member.lock', label: 'Member lock denied', kind: 'action', actionId: lock.id, actorRoles: ['role.member'],
        input: inputMap(lock, {topicId: 't-1'}), expect: {status: 'denied', worldUnchanged: true}},
      {id: 'p.unknown.lock', label: 'Unknown topic lock denied', kind: 'action', actionId: lock.id,
        actorRoles: ['role.moderator'], input: inputMap(lock, {topicId: 't-9'}), expect: {status: 'denied'}},
      {id: 'p.moderator.lock', label: 'Moderator lock allowed', kind: 'action', actionId: lock.id,
        actorRoles: ['role.moderator'], input: inputMap(lock, {topicId: 't-1'}), expect: {status: 'allowed'}},
      {id: 'p.repeat.lock', label: 'Repeat lock denied', kind: 'action', actionId: lock.id,
        actorRoles: ['role.moderator'], input: inputMap(lock, {topicId: 't-1'}), expect: {status: 'denied', worldUnchanged: true}},
      {id: 'p.member.reply.locked', label: 'Member reply to locked topic denied', kind: 'action', actionId: post.id,
        actorRoles: ['role.member'], input: inputMap(post, {replyId: 'r-9', topicId: 't-1', body: 'Blocked', authorName: 'Alice'}),
        expect: {status: 'denied', worldUnchanged: true}},
      {id: 'p.moderator.reply.locked', label: 'Moderator reply to locked topic denied', kind: 'action', actionId: post.id,
        actorRoles: ['role.moderator'], input: inputMap(post, {replyId: 'r-10', topicId: 't-1', body: 'Blocked too', authorName: 'Mona'}),
        expect: {status: 'denied', worldUnchanged: true}},
      {id: 'p.list.locked', label: 'List shows the locked flag', kind: 'query', queryId: list.id,
        actorRoles: ['role.member'], input: {}, expect: {status: 'allowed', includesRow: {topicId: 't-1', locked: true}}},
    ],
  }];
  if (hide && visible) probes.push({
    id: 'gate.probe.v1', name: 'V1 behavior probe', description: 'Deterministic in-memory V1 regression probe.',
    initial,
    steps: [
      {id: 'q.create', label: 'Create a topic', kind: 'action', actionId: create.id, actorRoles: ['role.member'],
        input: inputMap(create, {topicId: 't-1', title: 'Kept topic', body: 'Body', authorName: 'Alice'}), expect: {status: 'allowed'}},
      {id: 'q.reply', label: 'Post a reply', kind: 'action', actionId: post.id, actorRoles: ['role.member'],
        input: inputMap(post, {replyId: 'r-1', topicId: 't-1', body: 'Visible reply', authorName: 'Alice'}),
        expect: {status: 'allowed'}},
      {id: 'q.visible.before', label: 'Visible replies', kind: 'query', queryId: visible.id, actorRoles: ['role.member'],
        input: inputMap(visible, {topicId: 't-1'}), expect: {status: 'allowed', includesRow: {replyId: 'r-1'}}},
      {id: 'q.member.hide', label: 'Member hide denied', kind: 'action', actionId: hide.id, actorRoles: ['role.member'],
        input: inputMap(hide, {replyId: 'r-1'}), expect: {status: 'denied', worldUnchanged: true}},
      {id: 'q.moderator.hide', label: 'Moderator hide allowed', kind: 'action', actionId: hide.id, actorRoles: ['role.moderator'],
        input: inputMap(hide, {replyId: 'r-1'}), expect: {status: 'allowed'}},
    ],
  });
  const run = runProbes(space, probes);
  if (run.error) return {ok: false, checks: [{id: 'compile', ok: false, code: run.error}]};
  return {ok: run.checks.every(check => check.ok), checks: run.checks};
}
