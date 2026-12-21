import assert from 'node:assert/strict';
import {frozen} from './frozen-temporal.mjs';
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {createTempDir, removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {spaceDir} from '../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial, updatePrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createPrototypeFields} from '../agent-v1/ui/studio/prototype-fields.js';

function trial(t, space) {
  const dir = createTempDir('temporal-');
  t.after(() => removeTempDir(dir));
  mkdirSync(spaceDir(dir), {recursive: true});
  writeFileSync(path.join(spaceDir(dir), 'space.json'), JSON.stringify(space));
  const refresh = () => readPrototypeTrial(dir, {});
  const initial = refresh();
  const command = initial.commands[0];
  function submit(operation, values, denial) {
    const before = refresh();
    const input = Object.fromEntries(operation.inputs.map((field, i) => [field.id, values[i]]));
    const action = operation === command;
    const {last} = updatePrototypeTrial(dir, {}, {
      kind: action ? 'command' : 'query', [action ? 'actionId' : 'queryId']: operation.id,
      working: before.working, version: before.version, expectedRevision: before.revision,
      roleId: before.roleId, requestId: `attempt-${before.revision}`, input,
    });
    assert.equal(last.status, denial ? 'denied' : 'allowed', JSON.stringify({input, last}));
    if (denial) {
      const reloaded = refresh();
      assert.ok(last.reasonCodes.includes(denial), JSON.stringify(last));
      assert.equal(last.before, before.worldHash);
      assert.equal(last.after, last.before);
      assert.equal(reloaded.worldHash, before.worldHash);
      assert.deepEqual(reloaded.inputs[operation.id], input);
      assert.deepEqual(reloaded.working, initial.working);
    }
    return last;
  }
  return {refresh, send: (values, denial) => submit(command, values, denial),
    rows: (values = [], index = 0, denial) => submit(initial.queries[index], values, denial).rows};
}

const g = frozen('G'), h = frozen('H');
test('frozen G keeps the declared endpoint policy and rejects empty or reversed slots without a write',
  {skip: !g && 'Frozen G space is unavailable'}, t => {
    const {refresh, send, rows} = trial(t, g);
    assert.equal(refresh().flowCheck.status, 'passed');
    send([600, 660]);
    send([630, 690], 'GUARD_DENIED');
    send([600, 660], 'GUARD_DENIED');
    send([780, 840]);
    send([960, 900], 'INVALID_TIME_RANGE');
    send([990, 990], 'INVALID_TIME_RANGE');
    send([-1, 20], 'INVALID_TIME_RANGE');
    send([1430, 1441], 'INVALID_TIME_RANGE');
    send([660, 720]);
    assert.deepEqual(rows(), [{startMinute: 600, endMinute: 660}, {startMinute: 660, endMinute: 720},
      {startMinute: 780, endMinute: 840}]);
  });

test('frozen H changes one checkmark for the same calendar day and preserves other people and days',
  {skip: !h && 'Frozen H space is unavailable'}, t => {
    const {refresh, send, rows} = trial(t, h);
    assert.equal(refresh().flowCheck.status, 'passed');
    send(['甲', '2026-12-15', true]);
    send(['乙', '2026-12-15', false]);
    send(['乙', '2026-12-16', true]);
    assert.deepEqual(rows().map(row => row.checked), [true, false, true]);
    send(['甲', '2026-12-15', false]);
    send(['乙', '2026/12/16', false]);
    assert.deepEqual(rows(), [
      {person: '甲', day: '2026-12-15', checked: false},
      {person: '乙', day: '2026-12-15', checked: false},
      {person: '乙', day: '2026-12-16', checked: false},
    ]);
    assert.equal(refresh().flowCheck.status, 'passed');
  });

function synthetic({slot = false, closed = false, seed = [], unit = 'minute', key = 'serviceDate'} = {}) {
  const title = 'Equipment log';
  const source = 'field.machine.log';
  const fields = [{id: 'asset', type: 'text'}, {id: key, type: 'text'}, ...(slot
    ? [{id: 'lower', type: 'integer', unit}, {id: 'upper', type: 'integer', unit}]
    : [{id: 'ready', type: 'bool'}])];
  const record = Object.fromEntries(fields.map(f => [f.id, {input: `entry.${f.id}`}]));
  const lookup = {from: {field: source}, key: {asset: record.asset, [key]: record[key]}};
  const column = fieldId => ({get: {record: {var: 'prior'}, fieldId}});
  const op = closed ? 'lte' : 'lt';
  const guard = {not: {some: {from: {field: source}, as: 'prior', where: {and: [
    {compare: ['eq', column('asset'), record.asset]}, {compare: ['eq', column(key), record[key]]},
    {compare: [op, column('lower'), record.upper]}, {compare: [op, record.lower, column('upper')]},
  ]}}}};
  const insert = {appendRecord: record};
  const actionId = 'action.machine.save';
  const draft = {
    schema: 'aisep-rdl-space-draft/1', title, domain: 'equipment', inputText: title,
    clauses: [{text: title, kind: 'policy', targetStage: 'behavior', interpretation: title}],
    sources: [{id: 'source.user', kind: 'user_stated', text: title}], roles: [], holes: [],
    entities: [{id: 'entity.machine', name: title, fields: [
      {id: source, name: title, type: 'list', element: {fields}, default: seed},
      {id: 'field.machine.last', name: 'Last asset', type: 'text', default: 'none'},
    ]}],
    actions: [{id: actionId, name: 'Save', entityId: 'entity.machine', allowedRoles: [],
      inputFields: fields.map(f => ({...f, id: `entry.${f.id}`, name: f.id})), guard: slot ? guard : null,
      effects: [{fieldId: 'field.machine.last', expr: record.asset}, {fieldId: source, expr: slot ? insert : {
        if: [{hasKey: lookup}, {updateByKey: {...lookup, fields: {ready: record.ready}}}, insert],
      }}]}],
    queries: [{id: 'query.machine.all', name: 'All', sourceFieldId: source, allowedRoles: []},
      {id: 'query.machine.filter', name: 'Filter', sourceFieldId: source, allowedRoles: [],
        filters: [{fieldId: key, inputFieldId: 'filter.selection'}]}],
    scenarios: [{id: 'scenario.machine', name: title, steps: [{id: 'step.one', actionId,
      input: {'entry.asset': 'R', [`entry.${key}`]: '2028-02-29', ...(slot
        ? {'entry.lower': 60, 'entry.upper': 90} : {'entry.ready': true})}}]}],
  };
  const {space, diagnostics} = compileDraft(draft);
  assert.ok(space, JSON.stringify(diagnostics));
  return space;
}

test('a scoped interval uses the asset and local day before comparing endpoints, including a seeded row', t => {
  const first = {asset: 'R', serviceDate: '2028/2/29', lower: 600, upper: 660};
  const {send, rows} = trial(t, synthetic({slot: true, seed: [first]}));
  send(['R', '2028-02-29', 630, 690], 'GUARD_DENIED');
  send(['S', '2028/02/29', 630, 690]);
  send(['R', '2028-3-1', 630, 690]);
  send(['T', '2028-03-01', 910, 910], 'INVALID_TIME_RANGE');
  send(['T', '2028-03-01', 990, 915], 'INVALID_TIME_RANGE');
  send(['T', '2028-02-30', 600, 660], 'INVALID_DATE');
  assert.deepEqual(rows(['2028/3/1'], 1), [{asset: 'R', serviceDate: '2028-03-01', lower: 630, upper: 690}]);
  assert.equal(rows().length, 3);
});

test('a closed endpoint stays exclusive to that resource and a non-time quantity is not a clock', t => {
  const closed = trial(t, synthetic({slot: true, closed: true}));
  closed.send(['A', '2026-12-10', 600, 660]);
  closed.send(['A', '2026/12/10', 660, 680], 'GUARD_DENIED');
  closed.send(['B', '2026-12-10', 660, 680]);
  const volume = trial(t, synthetic({slot: true, unit: 'kg', key: 'batch'}));
  volume.send(['A', '2026/2/30', 2, 2]);
  assert.equal(volume.rows()[0].batch, '2026/2/30');
});

test('a composite key normalizes only its day, validates Gregorian dates, and keeps rejected drafts', t => {
  const {send, rows} = trial(t, synthetic());
  send(['2028/2/29', ' 2028/2/29 ', true]);
  send(['2028-02-29', '2028-02-29', true]);
  send(['2028/2/29', '2028年2月29日', false]);
  for (const invalid of ['2026-02-29', '2028/04/31', '2028-00-02', '02/03/2028', '', '2028-02-29T23:30:00Z']) {
    send(['other', invalid, true], 'INVALID_DATE');
  }
  assert.deepEqual(rows(['2028/02/29'], 1), [
    {asset: '2028/2/29', serviceDate: '2028-02-29', ready: false},
    {asset: '2028-02-29', serviceDate: '2028-02-29', ready: true},
  ]);
  assert.equal(rows(['2026/02/29'], 1, 'INVALID_DATE'), undefined);
  const tags = trial(t, synthetic({key: 'dayNote'}));
  tags.send(['B', '2026/12/15', false]);
  tags.send(['B', '2026-12-15', true]);
  assert.equal(tags.rows().length, 2);
});

test('a declared duplicate guard still rejects a second entry instead of silently changing the checkmark', t => {
  const space = synthetic();
  const [action] = space.base.model.actions;
  const write = action.effects.find(effect => effect.value.op === 'if');
  action.guard = {op: 'not', arg: write.value.condition};
  write.value = write.value.else;
  const {send, rows} = trial(t, space);
  send(['A', '2028/02/29', true]);
  send(['A', '2028-02-29', false], 'GUARD_DENIED');
  send(['B', '2028-02-29', false]);
  assert.deepEqual(rows(), [{asset: 'A', serviceDate: '2028-02-29', ready: true},
    {asset: 'B', serviceDate: '2028-02-29', ready: false}]);
});

test('a legacy key matches exactly one day and never rewrites unrelated rows or conflicting duplicates', t => {
  const seed = [{asset: 'A', serviceDate: '2028/2/29', ready: true}, {asset: 'B', serviceDate: '2028/2/29', ready: true}];
  const {send, rows} = trial(t, synthetic({seed}));
  send(['A', '2028-02-29', false]);
  assert.deepEqual(rows(), [{asset: 'A', serviceDate: '2028-02-29', ready: false}, seed[1]]);
  const duplicates = [...seed, {asset: 'A', serviceDate: '2028-02-29', ready: false}];
  const old = trial(t, synthetic({seed: duplicates}));
  old.send(['A', '2028-02-29', true], 'AMBIGUOUS_DATE_KEY');
  assert.deepEqual(old.rows(), duplicates);
});

test('clock editors translate wall time to integer minutes without changing duration or money fields', () => {
  const fields = createPrototypeFields({locale: 'zh-CN', valueText: String});
  const minute = {id: 'open.startMinute', type: 'integer', unit: 'minute'};
  assert.equal(fields.inputValue(minute, '9:05'), 545);
  assert.equal(fields.inputValue(minute, '600'), 600);
  assert.equal(fields.compactValue(minute, 545), '09:05');
  assert.throws(() => fields.inputValue({...minute, name: '开始时间'}, '09:63'), error =>
    error.fieldPath === '["open.startMinute"]' && !error.message.includes('open.startMinute') && error.message.includes('开始时间'));
  assert.throws(() => fields.inputValue({...minute, id: 'duration'}, '09:05'));
  assert.equal(fields.compactValue({...minute, unit: 'cent'}, 545), '545');
});
