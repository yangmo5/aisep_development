import { readFileSync } from 'node:fs';

export const readFixture = (name, base = import.meta.url) => readFileSync(new URL(name, base), 'utf8');
export const organizer = { id: 'organizer-1', roles: ['organizer'] };
export const memberA = { id: 'member-1', roles: ['member'], attrs: { displayName: '林宁' } };
export const memberB = { id: 'member-2', roles: ['member'], attrs: { displayName: '林宁' } };
export const manager = { id: 'manager-1', roles: ['manager'] };
export const workerA = { id: 'worker-1', roles: ['worker'] };
export const workerB = { id: 'worker-2', roles: ['worker'] };
export const reviewerA = { id: 'reviewer-1', roles: ['reviewer'] };
export const reviewerB = { id: 'reviewer-2', roles: ['reviewer'] };

const field = (id, type, required = true) => ({ id, type, required });
const input = id => ['input', id];
const row = (id, outer = false) => outer ? ['row', id, 1] : ['row', id];
const eq = (left, right) => ['eq', left, right];
const nonempty = id => ['gt', ['len', input(id)], 0];
const ref = (id, entity) => field(id, `ref(${entity})`);
const kind = value => eq(row('kind'), value);
const actorId = ['actor.id'];
const success = id => ({ status: 'ok', id });
const rows = (...values) => ({ status: 'ok', rows: values });
const denial = (command, code) => ({ status: 'denied', code, ruleId: command });
const write = (actor, command, input, result) => ({ actor, command, input,
  expect: Number.isInteger(result) ? success(result) : denial(command, result) });
const read = (actor, query, input, expected, id) => ({ actor, query, input, expect: rows(...expected), ...(id && { id }) });

function insert(id, roles, fields, entity, set, { guard = true, target, sources = ['orig'] } = {}) {
  return { id, sources, roles, input: fields, ...(target && { target }), guard,
    effects: [{ op: 'insert', entity, set }], modifies: Object.keys(set).map(key => `${entity}.${key}`), ensures: [] };
}

function query(id, roles, entity, where, fields, options) {
  return { id, sources: ['orig'], roles, entity, where, fields, ...options };
}

function contract(roles, entities, commands, queries, sources, scenarios) {
  return { version: 'rdl-k/1', roles, entities, commands, queries, invariants: [], sources, scenarios, gaps: [] };
}

export function archivedPair() {
  // Synthetic D contract from contract-time/filtered-action/existing-protocol/d-contract.json.
  // Keep all 31 steps and derive B by removing the original correction.
  const fixed = JSON.parse(readFixture('fixtures/action-availability/poll-contract.json'));
  const before = structuredClone(fixed);
  before.queries.splice(-2);
  for (const op of before.commands.filter(op => ['removeSlot', 'joinSlot', 'leaveSlot'].includes(op.id))) op.guard = op.guard[2];
  return { before, fixed };
}

const pollSources = archivedPair().fixed.sources;
const pollRoles = ['organizer', 'member'];
const pollId = () => ref('pollId', 'Poll');
const entryId = () => ref('entryId', 'Entry');
const inPoll = eq(row('poll'), input('pollId'));
const choice = (actor, pollId, ids, result) => write(actor, 'saveChoices', { pollId, selected: JSON.stringify(ids) }, result);
const mine = (actor, pollId, ids) => read(actor, 'readMyChoices', { pollId }, ids ? [{ selected: JSON.stringify(ids) }] : []);
const aggregate = (actor, pollId, counts, leading) => read(actor, 'readTotals', { pollId }, [{ result: JSON.stringify({ counts, leading }) }]);
const add = (pollId, label) => write(organizer, 'addOption', { pollId, label }, pollId);
const option = (_id, poll, label) => ({ _id, poll, label });

function pollSetup() {
  return [write(organizer, 'createPoll', { title: '周五讨论' }, 1), write(organizer, 'createPoll', { title: '周六讨论' }, 2),
    add(1, '09:00'), add(1, '11:00'), add(2, '09:00'), add(2, '11:00'), add(1, '临时候选'),
    read(organizer, 'viewOptions', { pollId: 1 }, [option(5, 1, '临时候选')], 5),
    write(organizer, 'removeOption', { pollId: 1, entryId: 5 }, 5)];
}

function pollChecks() {
  return [...pollSetup(),
    read(memberA, 'viewOptions', { pollId: 1 }, [option(1, 1, '09:00'), option(2, 1, '11:00')]),
    mine(memberA, 1), choice(memberA, 1, [1, 2], 1), choice(memberB, 1, [2], 1),
    aggregate(memberB, 1, { 1: 1, 2: 2 }, [2]), mine(memberA, 1, [1, 2]), mine(memberB, 1, [2]),
    choice(memberA, 2, [4], 2), mine(memberA, 2, [4]), mine(memberB, 2),
    choice(memberA, 1, [1], 1), aggregate(memberA, 1, { 1: 1, 2: 1 }, [1, 2]), mine(memberA, 1, [1]),
    read(memberB, 'readTotals', { pollId: 1 }, [], 6),
    choice(memberA, 1, [2, 4], 'ENSURES'), mine(memberA, 1, [1]),
    aggregate(memberB, 1, { 1: 1, 2: 1 }, [1, 2]), aggregate(memberB, 2, { 3: 0, 4: 1 }, [4]),
    choice(memberA, 1, [1, 1], 'ENSURES'), mine(memberA, 1, [1]),
    write(organizer, 'removeOption', { pollId: 1, entryId: 4 }, 'GUARD'),
    write(organizer, 'removeOption', { pollId: 1, entryId: 1 }, 'GUARD'),
    write(organizer, 'addOption', { pollId: 1, label: '不可追加' }, 'GUARD'),
    choice(memberA, 1, [], 1), mine(memberA, 1, []), mine(memberB, 1, [2]),
    aggregate(memberB, 1, { 1: 0, 2: 1 }, [2]), mine(memberA, 2, [4])];
}

// One append carries both the exact private set and the new public aggregate.
// Both previous projections are available to this actor on the same snapshot.
const saveChoiceRevision = `export default function ({ input, queries }) {
  const revision = { op: 'insert', entity: 'Entry', set: {
    poll: input.pollId, kind: 'ballot', label: null, selected: null, result: null,
  } };
  let values;
  try { values = JSON.parse(input.selected); }
  catch { return revision; }
  const options = queries.viewOptions;
  if (!Array.isArray(values) || !options) return revision;
  const allowed = new Set(options.map(option => option._id));
  const chosen = new Set(values);
  if (values.length !== chosen.size || values.some(id => !allowed.has(id))) return revision;

  const previous = queries.readMyChoices?.[0];
  if (!values.length && !previous) return revision;
  const old = new Set(previous ? JSON.parse(previous.selected) : []);
  const prior = JSON.parse(queries.readTotals[0]?.result ?? '{}').counts ?? {};
  const counts = Object.fromEntries(options.map(({ _id }) => [
    _id, (prior[_id] ?? 0) + Number(chosen.has(_id)) - Number(old.has(_id)),
  ]));
  let highest = 0;
  for (const votes of Object.values(counts)) highest = Math.max(highest, votes);
  const leading = highest ? options.filter(({ _id }) => counts[_id] === highest).map(({ _id }) => _id) : [];
  revision.set.selected = JSON.stringify([...chosen].sort((a, b) => a - b));
  revision.set.result = JSON.stringify({ counts, leading });
  return revision;
}`;

export function pollFixture({ lookup = true } = {}) {
  const canEdit = parent => ['not', ['exists', 'Entry', ['and', kind('ballot'), eq(row('poll'), row(parent, true))]]];
  const incomplete = ['exists', 'Entry', ['and', kind('ballot'), ['or', eq(row('selected'), null), eq(row('result'), null)]]];
  const removeOption = { id: 'removeOption', sources: ['freeze'], roles: ['organizer'], input: [entryId(), pollId()],
    target: { entity: 'Entry', by: 'entryId' }, guard: ['and', kind('option'), inPoll, canEdit('poll')],
    effects: [{ op: 'delete', entity: 'Entry' }], modifies: ['Entry.poll', 'Entry.kind', 'Entry.label', 'Entry.selected', 'Entry.result'], ensures: [] };
  const saveChoices = { id: 'saveChoices', sources: ['orig', 'identity', 'resubmit', 'freeze'], roles: ['member'],
    input: [pollId(), field('selected', 'text')], target: { entity: 'Poll', by: 'pollId' }, guard: true,
    modifies: ['Entry.poll', 'Entry.kind', 'Entry.label', 'Entry.selected', 'Entry.result'],
    ensures: [['not', incomplete]],
    impl: { extern: 'choiceRevision' } };
  // The detail route filters before limit, so a limit alone would still expose
  // an old aggregate. Define currentness as part of both read predicates.
  const latest = (...scope) => ['not', ['exists', 'Entry', ['and', kind('ballot'), eq(row('poll'), row('poll', true)),
    ['gt', row('_id'), row('_id', true)], ...scope]]];
  const queries = [
    query('listPolls', pollRoles, 'Poll', true, ['_id', 'title']),
    query('viewOptions', pollRoles, 'Entry', ['and', kind('option'), inPoll], ['_id', 'poll', 'label'], { input: [pollId()] }),
    query('readMyChoices', ['member'], 'Entry', ['and', kind('ballot'), inPoll, eq(row('_createdBy'), actorId), latest(eq(row('_createdBy'), actorId))],
      ['selected'], { input: [pollId()], sources: ['identity', 'resubmit'] }),
    query('readTotals', pollRoles, 'Entry', ['and', kind('ballot'), inPoll, latest()], ['result'], { input: [pollId()] }),
  ];
  if (lookup) queries.push(query('resolveOption', pollRoles, 'Entry', ['and', kind('option'), eq(row('_id'), input('entryId')),
    ['exists', 'Poll', eq(row('_id'), row('poll', true))]], ['_id'], { input: [entryId()] }));
  const entities = [
    { id: 'Poll', fields: [field('title', 'text')] },
    { id: 'Entry', fields: [ref('poll', 'Poll'), { ...field('kind', 'enum'), values: ['option', 'ballot'] },
      field('label', 'text', false), field('selected', 'text', false), field('result', 'text', false)] },
  ];
  const commands = [
    insert('createPoll', ['organizer'], [field('title', 'text')], 'Poll', { title: input('title') }, { guard: nonempty('title'), sources: ['freeze'] }),
    insert('addOption', ['organizer'], [pollId(), field('label', 'text')], 'Entry',
      { poll: row('_id'), kind: 'option', label: input('label'), selected: null, result: null },
      { target: { entity: 'Poll', by: 'pollId' }, guard: ['and', nonempty('label'), canEdit('_id')], sources: ['orig', 'freeze'] }),
    removeOption, saveChoices,
  ];
  const scenarios = [{ id: 'usableFromEmpty', sources: ['orig', 'freeze'], steps: pollSetup() }];
  return { contract: contract(pollRoles, entities, commands, queries, pollSources, scenarios),
    extern: { choiceRevision: saveChoiceRevision },
    expectation: { scenarios: [{ id: 'privateSetAndPublicCounts', sources: ['s1', 's3', 's5', 's7'], steps: pollChecks() }] } };
}

export const stockText = '库房要给几批样品逐格盘点。主管创建批次时指定盘点员和复核人，再加货格。盘点员只看和操作分给自己的批次，在所选批次给单个货格标为已盘点，可以附备注。已盘点的格子仍显示，不能重复盘点。复核人能看批次和货格，但只有该批指定的复核人能读备注；另一个同角色复核人看不到那条备注。用账户编号指定人，名字可以一样。';
const batchId = () => ref('batchId', 'Batch');
const binId = () => ref('binId', 'Bin');
const stockRoles = ['manager', 'worker', 'reviewer'];
const canReadBatch = ['or', ['actor.hasRole', 'manager'], ['actor.hasRole', 'reviewer'], eq(row('worker'), actorId)];
const canReadBin = ['exists', 'Batch', ['and', eq(row('_id'), row('batch', true)), canReadBatch]];
const addBin = (batchId, label) => write(manager, 'addBin', { batchId, label }, batchId);
const binRow = (_id, batch, label, done = false) => ({ _id, batch, label, done });
const mark = (actor, batchId, binId, note, result) => write(actor, 'countBin', { batchId, binId, note }, result);

function warehouseSetup() {
  return [write(manager, 'createBatch', { title: '甲批', worker: workerA.id, reviewer: reviewerA.id }, 1),
    write(manager, 'createBatch', { title: '乙批', worker: workerA.id, reviewer: reviewerB.id }, 2),
    write(manager, 'createBatch', { title: '丙批', worker: workerB.id, reviewer: reviewerB.id }, 3),
    addBin(1, 'A-01'), addBin(1, 'A-02'), addBin(2, 'A-01'), addBin(3, 'A-01')];
}

export function warehouseFixture() {
  const entities = [
    { id: 'Batch', fields: [field('title', 'text'), field('worker', 'actor'), field('reviewer', 'actor')] },
    { id: 'Bin', fields: [ref('batch', 'Batch'), field('label', 'text'), field('done', 'boolean'), field('reviewer', 'actor'), field('note', 'text', false)] },
  ];
  const commands = [
    insert('createBatch', ['manager'], [field('title', 'text'), field('worker', 'actor'), field('reviewer', 'actor')], 'Batch',
      { title: input('title'), worker: input('worker'), reviewer: input('reviewer') }, { guard: nonempty('title') }),
    insert('addBin', ['manager'], [batchId(), field('label', 'text')], 'Bin',
      { batch: row('_id'), label: input('label'), done: false, reviewer: row('reviewer'), note: null },
      { target: { entity: 'Batch', by: 'batchId' }, guard: nonempty('label') }),
    { id: 'countBin', sources: ['orig'], roles: ['worker'], input: [binId(), batchId(), field('note', 'text', false)],
      target: { entity: 'Bin', by: 'binId' }, guard: ['and', eq(row('batch'), input('batchId')), ['not', row('done')],
        ['exists', 'Batch', ['and', eq(row('_id'), row('batch', true)), eq(row('worker'), actorId)]]],
      effects: [{ op: 'update', entity: 'Bin', set: { done: true, note: input('note') } }],
      modifies: ['Bin.done', 'Bin.note'], ensures: [row('done')] },
  ];
  const queries = [
    query('listBatches', stockRoles, 'Batch', canReadBatch, ['_id', 'title']),
    query('viewBins', stockRoles, 'Bin', ['and', eq(row('batch'), input('batchId')), canReadBin],
      ['_id', 'batch', 'label', 'done'], { input: [batchId()] }),
    query('resolveBin', stockRoles, 'Bin', ['and', eq(row('_id'), input('binId')), canReadBin], ['_id'], { input: [binId()] }),
    query('readMyNotes', ['reviewer'], 'Bin', ['and', eq(row('batch'), input('batchId')), row('done'), eq(row('reviewer'), actorId),
      ['ne', row('note'), null]], ['_id', 'note'], { input: [batchId()] }),
  ];
  const started = [...warehouseSetup(), read(workerA, 'viewBins', { batchId: 1 }, [binRow(1, 1, 'A-01'), binRow(2, 1, 'A-02')]),
    mark(workerA, 1, 1, '封口朝上', 1)];
  const checks = [...started,
    read(workerA, 'viewBins', { batchId: 1 }, [binRow(1, 1, 'A-01', true), binRow(2, 1, 'A-02')]),
    mark(workerA, 1, 1, '重复修改', 'GUARD'), mark(workerA, 1, 3, '错批次', 'GUARD'),
    read(workerA, 'viewBins', { batchId: 3 }, []), read(workerA, 'resolveBin', { binId: 4 }, []),
    mark(workerA, 3, 4, '他人批次', 'TARGET'),
    read(reviewerA, 'readMyNotes', { batchId: 1 }, [{ _id: 1, note: '封口朝上' }], 1),
    read(reviewerB, 'readMyNotes', { batchId: 1 }, [], 1),
    read(reviewerB, 'viewBins', { batchId: 1 }, [binRow(1, 1, 'A-01', true)], 1),
    read(workerA, 'viewBins', { batchId: 2 }, [binRow(3, 2, 'A-01')]),
    mark(workerA, 2, 3, '标贴完好', 3),
    read(reviewerB, 'readMyNotes', { batchId: 2 }, [{ _id: 3, note: '标贴完好' }], 3),
    read(reviewerA, 'readMyNotes', { batchId: 2 }, [], 3),
    read(workerB, 'viewBins', { batchId: 3 }, [binRow(4, 3, 'A-01')])];
  const scenarios = [{ id: 'firstBatch', sources: ['orig'], steps: started }];
  return { contract: contract(stockRoles, entities, commands, queries, [{ id: 'orig', text: stockText }], scenarios),
    expectation: { scenarios: [{ id: 'verifyBatchAndRecipient', sources: ['s1'], steps: checks }] } };
}
