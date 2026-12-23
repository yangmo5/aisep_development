import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { verifyExpectations, verificationSummary } from '../gen/expectation.mjs';
import { tempFile } from './database.mjs';

const owner = ['eq', ['row', '_createdBy'], ['actor.id']];

function contract({ where = owner, source = '我做这项工作，记录的访问范围没有说明。', state = false } = {}) {
  const fields = state
    ? [{ id: 'state', type: 'text', required: true }]
    : [{ id: 'value', type: 'integer', required: true }];
  const field = fields[0].id;
  return {
    version: 'rdl-k/1',
    roles: ['maker'],
    entities: [{ id: 'record', fields }],
    commands: [{
      id: 'create', roles: ['maker'], sources: ['s1'],
      input: fields, guard: true,
      effects: [{ op: 'insert', entity: 'record', set: { [field]: ['input', field] } }],
      modifies: [`record.${field}`], ensures: [],
    }],
    queries: [{
      id: 'list', sources: ['s1'], roles: ['maker'], entity: 'record', where,
      fields: ['_id', field], order: [{ field: '_id', direction: 'asc' }],
    }],
    invariants: [], scenarios: [], gaps: [], sources: [{ id: 's1', text: source }],
  };
}

function plan({ value = 7, expectedRows, state = false } = {}) {
  const field = state ? 'state' : 'value';
  const inserted = state ? 'closed' : value;
  const row = { _id: 1, [field]: inserted };
  return {
    actors: { m1: { roles: ['maker'] }, m2: { roles: ['maker'] } },
    scenarios: [
      {
        id: 'peerRead', sources: ['s1'], actor: 'm1',
        steps: [
          { command: 'create', input: { [field]: inserted }, expect: { id: 1 } },
          { actor: 'm2', query: 'list', expect: { rows: expectedRows ?? [row] } },
        ],
      },
      {
        id: 'empty', sources: ['s1'], actor: 'm1',
        steps: [{ query: 'list', expect: { rows: [] } }],
      },
    ],
  };
}

function run(t, initial, output, source = initial.sources[0].text, first = plan()) {
  const dir = dirname(tempFile(t));
  const calls = [];
  const revisions = [];
  return verifyExpectations({
    dir, candidate: { contract: initial }, sources: [{ text: source }],
    ask: async (stage, prompt, input, retry) => {
      calls.push({ stage, prompt, input, retry });
      assert.equal(stage, 'expectation');
      assert.equal(retry, 0);
      return JSON.stringify(first);
    },
    revise: async issue => {
      revisions.push(issue);
      return { contract: output };
    },
  }).then(result => ({ result, calls, revisions, dir }));
}

function runWithSources(t, initial, output, sources, first = plan()) {
  const dir = dirname(tempFile(t));
  const calls = [];
  const revisions = [];
  return verifyExpectations({
    dir, candidate: { contract: initial }, sources,
    ask: async (stage, prompt, input, retry) => {
      calls.push({ stage, prompt, input, retry });
      assert.equal(stage, 'expectation');
      assert.equal(retry, 0);
      return JSON.stringify(first);
    },
    revise: async issue => {
      revisions.push(issue);
      return { contract: output };
    },
  }).then(result => ({ result, calls, revisions, dir }));
}

function multiSourceContract({ where = owner, entries, querySources = ['s1'] } = {}) {
  const initial = contract({ where, source: entries[0].text });
  initial.sources = entries.map(({ id, text }) => ({ id, text }));
  initial.commands[0].sources = [entries[0].id];
  initial.queries[0].sources = querySources;
  return initial;
}

function twoEntityContract({ where = owner } = {}) {
  const initial = contract({ where, source: '我做记录，访问范围还没有说明。' });
  initial.entities.push({ id: 'other', fields: [{ id: 'value', type: 'integer', required: true }] });
  return initial;
}

function sameIdPlan() {
  return {
    actors: {
      m1: { roles: ['maker'] },
      m2: { roles: ['maker'] },
      m3: { roles: ['maker'] },
    },
    scenarios: [{
      id: 'sameIdAcrossEntities', sources: ['s1'],
      initial: {
        other: [{ _id: 1, _createdBy: 'm1', value: 11 }],
        record: [{ _id: 1, _createdBy: 'm2', value: 22 }],
      },
      steps: [
        { actor: 'm2', query: 'list', expect: { rows: [{ _id: 1, value: 22 }] } },
        { actor: 'm3', query: 'list', expect: { rows: [{ _id: 1, value: 22 }] } },
        { actor: 'm1', query: 'list', expect: { rows: [] } },
      ],
    }],
  };
}

function controlRowPlan() {
  return {
    actors: {
      m1: { roles: ['maker'] },
      m2: { roles: ['maker'] },
    },
    scenarios: [{
      id: 'controlRow', sources: ['s1'],
      initial: {
        record: [
          { _id: 1, _createdBy: 'm1', value: 11 },
          { _id: 2, _createdBy: 'm2', value: 22 },
        ],
      },
      steps: [
        { actor: 'm1', query: 'list', expect: { rows: [{ _id: 1, value: 11 }] } },
        { actor: 'm1', query: 'list', expect: { rows: [] } },
      ],
    }],
  };
}

function actualIdPlan() {
  const value = plan();
  value.scenarios[0].steps[0].expect.id = 9;
  return value;
}

function mixedRowPlan() {
  return {
    actors: { m1: { roles: ['maker'] }, m2: { roles: ['maker'] } },
    scenarios: [{
      id: 'mixedRows', sources: ['s1'], actor: 'm1',
      initial: {
        record: [
          { _id: 1, _createdBy: 'm1', value: 11 },
          { _id: 2, _createdBy: 'm2', value: 22 },
        ],
      },
      steps: [
        { actor: 'm2', query: 'list', id: 2, expect: { rows: [{ _id: 2, value: 22 }] } },
        { actor: 'm1', query: 'list', expect: { rows: [{ _id: 2, value: 22 }] } },
        { actor: 'm1', query: 'list', expect: { rows: [] } },
      ],
    }],
  };
}

test('an archived frame-style peer read cannot widen an unproven creator filter', async t => {
  const initial = contract();
  const widened = contract({ where: true });
  const { result, revisions, dir, calls } = await run(t, initial, widened);

  assert.equal(revisions.length, 1);
  assert.match(calls[0].prompt, /访问范围.*原话.*实际回答/u);
  assert.match(calls[0].prompt, /未选项/u);
  assert.match(calls[0].prompt, /未确定/u);
  assert.deepEqual(result.contract, initial);
  assert.equal(result.verification.aligned, false);
  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.equal(result.verification.accessScope.status, 'unproven');
  assert.equal(result.verification.accessScope.query, 'list');
  assert.deepEqual(result.verification.disagreements[0].expected.rows, [{ _id: 1, value: 7 }]);
  assert.deepEqual(result.verification.disagreements[0].actual.rows, []);
  assert.equal(JSON.parse(readFileSync(`${dir}/comparison-rejected.json`, 'utf8')).aligned, true);
  assert.equal(verificationSummary(result.verification).revisionError, 'ACCESS_SCOPE_UNPROVEN');
});

test('an explicit shared boundary permits widening a mistaken creator filter', async t => {
  const source = '同一组的人都可以读取同一条记录。';
  const initial = contract({ source });
  const widened = contract({ source, where: true });
  const { result } = await run(t, initial, widened, source);

  assert.equal(result.verification.aligned, true);
  assert.deepEqual(result.contract, widened);
  assert.equal(result.verification.revisionError, undefined);
});

test('contract source ids resolve against the active black-box source namespace', async t => {
  const source = '同组成员都可以读取同一份记录。';
  const initial = contract({ source });
  initial.sources = [{ id: 'request', text: source }];
  initial.commands[0].sources = ['request'];
  initial.queries[0].sources = ['request'];
  const widened = structuredClone(initial);
  widened.queries[0].where = true;
  const { result } = await runWithSources(t, initial, widened, [{ text: source }]);

  assert.equal(result.verification.aligned, true);
  assert.deepEqual(result.contract, widened);
});

test('an explicit personal boundary permits narrowing a mistaken shared filter', async t => {
  const source = '每个人只能查看自己创建的记录。';
  const initial = contract({ source, where: true });
  const narrowed = contract({ source, where: owner });
  const { result } = await run(t, initial, narrowed, source, plan({ expectedRows: [] }));

  assert.equal(result.verification.aligned, true);
  assert.deepEqual(result.contract, narrowed);
  assert.equal(result.verification.revisionError, undefined);

  const rejected = await run(t, narrowed, initial, source);
  const final = verificationSummary(rejected.result.verification);
  assert.deepEqual(rejected.result.contract, narrowed);
  assert.equal(final.revisionError, 'ACCESS_SCOPE_CONFLICT');
  assert.equal(final.accessScope.status, 'conflict');
});

test('adding only the creator condition can narrow a query without inferring a read promise from the source', async t => {
  const source = 'Record measurements. Only change your own entry.';
  const filter = ['lt', ['row', 'value'], 10];
  const initial = contract({ source, where: filter });
  const narrowed = contract({ source, where: ['and', filter, owner] });
  const first = plan({ expectedRows: [] });
  first.scenarios[0].steps.splice(1, 0,
    { query: 'list', id: 1, expect: { rows: [{ _id: 1, value: 7 }] } });
  first.scenarios[0].steps.push({ actor: 'm2', query: 'list', id: 1, expect: { rows: [] } });
  const { result } = await run(t, initial, narrowed, source, first);

  assert.deepEqual(result.contract, narrowed);
  assert.equal(result.verification.aligned, true);
});

test('restoring creator readback preserves the predicate for every other reader', async t => {
  const filter = ['lte', ['row', 'value'], 3];
  const initial = contract({ where: filter });
  const restored = structuredClone(initial);
  restored.queries[0].where = ['or', filter, owner];
  const widened = structuredClone(restored);
  widened.queries[0].where.push(['eq', ['row', 'value'], 9]);
  const first = plan({ expectedRows: [] });
  first.scenarios[0].steps.splice(1, 0,
    { query: 'list', id: 1, expect: { rows: [{ _id: 1, value: 7 }] } });

  const allowed = await run(t, initial, restored, initial.sources[0].text, first);
  assert.deepEqual(allowed.result.contract, restored);
  assert.equal(allowed.result.verification.aligned, true);

  const rejected = await run(t, initial, widened, initial.sources[0].text, first);
  assert.deepEqual(rejected.result.contract, initial);
  assert.equal(rejected.result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
});

test('a non-identity filter change is not treated as an access-scope revision', async t => {
  const source = '记录按状态筛选。';
  const initial = contract({ source, state: true, where: ['eq', ['row', 'state'], 'open'] });
  const widened = contract({ source, state: true, where: true });
  const { result } = await run(t, initial, widened, source, plan({ state: true }));

  assert.equal(result.verification.aligned, true);
  assert.deepEqual(result.contract, widened);
});

test('an unselected option cannot authorize a peer read', async t => {
  const initial = contract();
  const widened = contract({ where: true });
  const source = '我做这项工作。';
  const dir = dirname(tempFile(t));
  const result = await verifyExpectations({
    dir, candidate: { contract: initial },
    sources: [{ text: source, options: ['同组的人都可以读取', '只能查看自己'] }],
    ask: async () => JSON.stringify(plan()),
    revise: async () => ({ contract: widened }),
  });

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
});

test('sharing words for a device cannot authorize reading another record', async t => {
  const source = '我们共用一台电脑，设备可以共享。';
  const initial = contract({ source });
  const widened = contract({ source, where: true });
  const { result } = await run(t, initial, widened, source);

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
});

test('a shared device sentence and a separate personal object do not authorize either object by keywords', async t => {
  const source = '同组成员都可以读取设备记录。每个人只能查看自己的工作记录。';
  const initial = contract({ source });
  const widened = contract({ source, where: true });
  const { result } = await run(t, initial, widened, source);

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
});

test('a colliding source id with different text cannot provide boundary evidence', async t => {
  const initial = contract({ source: '我做个人记录，访问范围还没有说明。' });
  const widened = contract({ source: initial.sources[0].text, where: true });
  const { result } = await runWithSources(t, initial, widened, [
    { id: 's1', text: '同组成员都可以读取同一条记录。' },
  ]);

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
  assert.deepEqual(result.verification.accessScope.activeSourceIds, []);
  assert.equal(result.verification.accessScope.sourceRangeComplete, false);
});

test('an unrelated shared source cannot authorize the active query', async t => {
  const sources = [
    { id: 's1', text: '我做个人记录，具体访问范围还没有说明。' },
    { id: 's2', text: '同组成员都可以读取同一份值班记录。' },
  ];
  const initial = multiSourceContract({ entries: sources, querySources: ['s1'] });
  const widened = multiSourceContract({ entries: sources, querySources: ['s1'], where: true });
  const { result } = await runWithSources(t, initial, widened, sources);

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
  assert.deepEqual(result.verification.accessScope.activeSourceIds, ['s1']);
});

test('a revision cannot switch query provenance to a different shared source', async t => {
  const sources = [
    { id: 's1', text: '我做个人记录，具体访问范围还没有说明。' },
    { id: 's2', text: '同组成员都可以读取同一份值班记录。' },
  ];
  const initial = multiSourceContract({ entries: sources, querySources: ['s1'] });
  const widened = multiSourceContract({ entries: sources, querySources: ['s2'], where: true });
  const first = plan();
  for (const scenario of first.scenarios) scenario.sources = ['s1', 's2'];
  const { result } = await runWithSources(t, initial, widened, sources, first);

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.equal(result.verification.accessScope.sourceRefsChanged, true);
  assert.deepEqual(result.verification.accessScope.activeSourceIds, ['s1']);
  assert.deepEqual(result.contract, initial);
});

test('a shared sentence with an exception cannot authorize a wider query', async t => {
  const source = '所有成员都可以查看记录，但未经本人同意不得查看。';
  const initial = contract({ source });
  const widened = contract({ source, where: true });
  const { result } = await run(t, initial, widened, source);

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
});

test('a separate exception or an explicit negation prevents a blanket shared read', async t => {
  for (const source of [
    '同组成员都可以读取同一条记录。未经该条记录的登记人同意，其他人不得查看。',
    '并非所有成员都可以读取同一条记录。',
  ]) {
    const initial = contract({ source });
    const widened = contract({ source, where: true });
    const { result } = await run(t, initial, widened, source);
    assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN', source);
    assert.deepEqual(result.contract, initial);
  }
});

test('an active source can permit a different object without permitting the query being revised', async t => {
  const initial = twoEntityContract();
  const source = '同组成员都可以读取同一条设备记录。另记每次用量。';
  initial.sources[0].text = source;
  const widened = structuredClone(initial);
  widened.queries[0].where = true;
  const { result } = await runWithSources(t, initial, widened, [{ text: source }], sameIdPlan());

  assert.deepEqual(result.contract, initial);
  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.verification.accessScope.creators, [{ id: 1, creator: { id: 'm2', roles: ['maker'] } }]);
});

test('text attached to an offered choice is not authorization even when phrased as a complete statement', async t => {
  const source = '同组成员都可以读取同一条记录。';
  const initial = contract({ source });
  const widened = contract({ source, where: true });
  const { result } = await runWithSources(t, initial, widened, [{ text: source, options: ['共享', '仅本人'] }]);

  assert.deepEqual(result.contract, initial);
  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
});

test('a shared read cannot remove a separate limit on which rows may be read', async t => {
  const source = '同组成员都可以读取同一条记录。';
  const businessFilter = ['lt', ['row', 'value'], 10];
  const initial = contract({ source, where: ['and', owner, businessFilter] });
  const unsafe = contract({ source, where: true });
  const safe = contract({ source, where: businessFilter });

  const rejected = await run(t, initial, unsafe, source);
  assert.deepEqual(rejected.result.contract, initial);
  assert.equal(rejected.result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');

  const allowed = await run(t, initial, safe, source);
  assert.deepEqual(allowed.result.contract, safe);
  assert.equal(allowed.result.verification.aligned, true);
});

test('a verified peer read cannot authorize a later change to the same query outside that role', async t => {
  const source = '同组成员都可以读取同一条记录。';
  const initial = contract({ source });
  initial.roles.push('observer');
  const widened = structuredClone(initial);
  widened.queries[0].where = true;
  const first = plan();
  first.actors.outsider = { roles: ['observer'] };
  first.scenarios.splice(1, 0, {
    id: 'outsideCreator', sources: ['s1'],
    initial: { record: [{ _id: 1, _createdBy: 'outsider', value: 12 }] },
    steps: [{ actor: 'm2', query: 'list', id: 1, expect: { rows: [{ _id: 1, value: 12 }] } }],
  });
  const { result } = await run(t, initial, widened, source, first);

  assert.deepEqual(result.contract, initial);
  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.equal(result.verification.accessScope.scenario, 'outsideCreator');
  assert.deepEqual(result.verification.accessScope.creators, [{ id: 1, creator: { id: 'outsider', roles: ['observer'] } }]);
});

test('roles shared by the reader and creator do not count outside the actual query role', async t => {
  const source = '同组成员都可以读取同一条记录。';
  const initial = contract({ source });
  initial.roles.push('observer');
  const widened = structuredClone(initial);
  widened.queries[0].where = true;
  const first = plan();
  first.actors.m2.roles.push('observer');
  first.actors.outsider = { roles: ['observer'] };
  first.scenarios[0].initial = { record: [{ _id: 3, _createdBy: 'outsider', value: 9 }] };
  first.scenarios[0].steps = [{ actor: 'm2', query: 'list', id: 3, expect: { rows: [{ _id: 3, value: 9 }] } }];

  const { result } = await run(t, initial, widened, source, first);

  assert.deepEqual(result.contract, initial);
  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.verification.accessScope.changedRowIds, [3]);
});

test('same numbered rows in another entity cannot supply the queried row creator', async t => {
  const initial = twoEntityContract();
  const widened = twoEntityContract({ where: true });
  const { result } = await runWithSources(t, initial, widened,
    [{ id: 's1', text: initial.sources[0].text }], sameIdPlan());

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
  assert.equal(result.verification.accessScope.entity, 'record');
  assert.deepEqual(result.verification.accessScope.changedRowIds, [1]);
  assert.equal(result.verification.accessScope.creators[0].creator.id, 'm2');
});

test('a same-list control row is excluded from creator evidence', async t => {
  const initial = contract();
  const widened = contract({ where: true });
  const { result } = await runWithSources(t, initial, widened,
    [{ id: 's1', text: initial.sources[0].text }], controlRowPlan());

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
  assert.deepEqual(result.verification.accessScope.changedRowIds, [2]);
  assert.equal(result.verification.accessScope.creators.length, 1);
  assert.equal(result.verification.accessScope.creators[0].creator.id, 'm2');
});

test('creator evidence uses the actual inserted id instead of the authored command id', async t => {
  const initial = contract();
  const widened = contract({ where: true });
  const { result } = await run(t, initial, widened, initial.sources[0].text, actualIdPlan());

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
  assert.deepEqual(result.verification.accessScope.changedRowIds, [1]);
  assert.deepEqual(result.verification.accessScope.creators, [{
    id: 1, creator: { id: 'm1', roles: ['maker'] },
  }]);
});

test('mixed added and removed rows keep only the queried entity creators', async t => {
  const initial = contract();
  const revised = contract({ where: ['eq', ['row', 'value'], 22] });
  const { result } = await run(t, initial, revised, initial.sources[0].text, mixedRowPlan());

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, initial);
  assert.deepEqual(result.verification.accessScope.changedRowIds, [1, 2]);
  assert.deepEqual(result.verification.accessScope.creators, [
    { id: 1, creator: { id: 'm1', roles: ['maker'] } },
    { id: 2, creator: { id: 'm2', roles: ['maker'] } },
  ]);
});

test('the creator of a renamed calculated entry comes from its entity and row, not the target id', async t => {
  const source = '登记对照读数，然后保存算出的差值。';
  const initial = contract({ source });
  initial.entities[0].id = 'deltaEntry';
  initial.entities.push({ id: 'instrument', fields: [{ id: 'value', type: 'integer', required: true }] });
  initial.commands[0] = {
    ...initial.commands[0], id: 'takeReading', target: { entity: 'instrument', by: 'instrumentId' },
    input: [{ id: 'instrumentId', type: 'integer', required: true }, ...initial.commands[0].input],
    effects: [{ op: 'insert', entity: 'deltaEntry', set: { value: ['sub', ['input', 'value'], ['row', 'value']] } }],
    modifies: ['deltaEntry.value'],
  };
  Object.assign(initial.queries[0], { id: 'recentDelta', entity: 'deltaEntry' });
  initial.queries.push({ ...initial.queries[0], id: 'readInstrument', entity: 'instrument', where: true });
  const widened = structuredClone(initial);
  widened.queries[0].where = true;
  const first = plan();
  first.scenarios[0].initial = {
    deltaEntry: [{ _id: 1, _createdBy: 'm2', value: -3 }],
    instrument: [{ _id: 2, _createdBy: 'm2', value: 11 }],
  };
  first.scenarios[0].steps = [
    { command: 'takeReading', input: { instrumentId: 2, value: 18 }, expect: { id: 2 } },
    { query: 'recentDelta', id: 2, expect: { rows: [{ _id: 2, value: 7 }] } },
    { actor: 'm2', query: 'recentDelta', id: 2, expect: { rows: [{ _id: 2, value: 7 }] } },
  ];
  first.scenarios[1].steps[0].query = 'recentDelta';
  const { result } = await run(t, initial, widened, source, first);

  assert.deepEqual(result.contract, initial);
  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.equal(result.verification.accessScope.query, 'recentDelta');
  assert.equal(result.verification.accessScope.entity, 'deltaEntry');
  assert.deepEqual(result.verification.accessScope.creators, [{ id: 2, creator: { id: 'm1', roles: ['maker'] } }]);
});

test('the real archived frame contract keeps its original creator filter', async t => {
  const root = new URL('../../../proposal/evidence/2026-12-23-intent-ui/studio/frame/requests/ad77edf9-acdc-4a92-b61b-ed6b609f24ed/', import.meta.url);
  const load = relative => JSON.parse(readFileSync(new URL(relative, root), 'utf8'));
  const candidate = load('generation/contract-before-alignment.json');
  const revised = load('generation/contract.json');
  const plan = JSON.parse(readFileSync(new URL('model/808accbd-2f7f-4327-a7ea-d879040792e7/raw/04.txt', root), 'utf8'));
  const dir = dirname(tempFile(t));
  const raw03 = JSON.parse(readFileSync(new URL('model/808accbd-2f7f-4327-a7ea-d879040792e7/raw/03.txt', root), 'utf8'));
  const raw06 = JSON.parse(readFileSync(new URL('model/808accbd-2f7f-4327-a7ea-d879040792e7/raw/06.txt', root), 'utf8'));
  assert.equal(raw03.extern.computeTotal, raw06.extern.computeTotal);
  const externDir = join(dir, 'extern');
  mkdirSync(externDir);
  writeFileSync(join(externDir, 'computeTotal.mjs'), raw03.extern.computeTotal);
  const result = await verifyExpectations({
    dir, candidate: { contract: candidate, externDir },
    sources: candidate.sources.map(({ text }) => ({ text })),
    ask: async () => JSON.stringify(plan),
    revise: async () => ({ contract: revised, externDir }),
  });

  assert.equal(result.verification.revisionError, 'ACCESS_SCOPE_UNPROVEN');
  assert.deepEqual(result.contract, candidate);
  assert.equal(result.verification.accessScope.entity, 'calc');
  assert.deepEqual(result.verification.accessScope.changedRowIds, [1]);
  assert.equal(result.verification.accessScope.creators[0].creator.id, 'm1');
  const prior = JSON.parse(readFileSync(join(dir, 'comparison-1.json'), 'utf8'));
  const proposed = JSON.parse(readFileSync(join(dir, 'comparison-rejected.json'), 'utf8'));
  assert.equal(prior.passedIds.length, 2);
  assert.equal(proposed.passedIds.length, 3);
  const final = verificationSummary(result.verification);
  assert.equal(final.total, 3);
  assert.equal(final.passed, 2);
  assert.deepEqual(final.disagreements, prior.disagreements);
  assert.equal(final.accessScope.disagreement.actor.id, 'm2');
  assert.equal(final.accessScope.disagreement.expected.rows[0]._id, 1);
  assert.deepEqual(final.accessScope.disagreement.actual.rows, []);
});
