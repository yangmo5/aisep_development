import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../../../../../code/kernel/parse-unique.mjs';
import { validateContract } from '../../../../../code/kernel/runtime/contract.mjs';
import { replay } from '../../../../../code/kernel/runtime/replay.mjs';
import { openKernel } from '../../../../../code/kernel/runtime/runtime.mjs';

const archive = new URL('../../studio/poll-slots-reanswer/requests/e871cbfa-af47-4379-8db9-8ea45947c960/', import.meta.url);
const meter = new URL('model/8473e0e8-f97e-4b4e-abdc-1b3ee7101e15/', archive);
const read = (base, path) => readFileSync(new URL(path, base), 'utf8');
const json = (base, path) => JSON.parse(read(base, path));
const sha = value => createHash('sha256').update(value).digest('hex');
const raw = read(meter, 'raw/02.txt');
const { contract: original, extern } = parseUnique(raw);
assert.equal(extern, undefined);
const archived = json(archive, 'generation/contract-failure-2.json');
assert.equal(json(archive, 'result.json').failure.code, 'CONTRACT_INVALID');
assert.equal(json(archive, 'generation/contract-failure-1.json').failure.code, 'OUTPUT_TRUNCATED');
const now = json(archive, 'intent.json').createdAt;
const historicalCalls = read(meter, 'usage.jsonl').trim().split(/\r?\n/u).map(JSON.parse);
assert.deepEqual(historicalCalls.map(call => call.finish), ['length', 'stop']);

const slotActions = original.commands.filter(op => op.target?.entity === 'Slot').map(op => op.id);
assert.deepEqual(slotActions, ['removeSlot', 'joinSlot', 'leaveSlot']);
const publicView = original.queries.find(query => query.id === 'viewSlots');
const [parentField] = publicView.input;
const scopedKey = 'explicitSelectedPollId';
const scopedRead = 'resolveSelectedSlot';
const ownRead = 'readOwnSelectedSlotIds';
const actionTargetsSlot = command => slotActions.includes(command);

function chosenParent(scenario) {
  const ids = new Set(scenario.steps.filter(step => step.query === publicView.id).map(step => step.input.pollId));
  assert.equal(ids.size, 1, scenario.id);
  return [...ids][0];
}

const commandArgumentsOnly = structuredClone(original);
for (const command of commandArgumentsOnly.commands.filter(op => actionTargetsSlot(op.id))) {
  assert.deepEqual(command.input.map(field => field.id), ['slotId']);
  command.input.push(structuredClone(parentField));
}
const changedInputPaths = [];
for (const [i, scenario] of commandArgumentsOnly.scenarios.entries()) {
  const selected = chosenParent(scenario);
  for (const [j, step] of scenario.steps.entries()) {
    if (!actionTargetsSlot(step.command)) continue;
    assert.equal(Object.hasOwn(step.input, 'pollId'), false);
    step.input.pollId = selected;
    changedInputPaths.push({ path: 'scenarios[' + i + '].steps[' + j + '].input.pollId', selected });
  }
}

function bindParentExpression(term) {
  if (!Array.isArray(term)) return term;
  if (isDeepStrictEqual(term, ['input', parentField.id])) return ['actor.attr', scopedKey];
  return term.map(bindParentExpression);
}

const scoped = structuredClone(original);
const strictTargetRead = {
  id: scopedRead, sources: publicView.sources, roles: publicView.roles, entity: publicView.entity,
  input: [{ id: 'slotId', type: 'ref(Slot)', required: true }],
  where: ['and', ['eq', ['row', '_id'], ['input', 'slotId']], bindParentExpression(publicView.where)],
  fields: ['_id'],
};
scoped.queries.push(strictTargetRead);

function activeCount(entity) {
  return ['count', entity, ['and',
    ['eq', ['row', 'member'], ['actor.id']],
    ['eq', ['row', 'poll'], ['row', 'poll', 1]],
    ['eq', ['row', 'slot'], ['row', '_id', 1]],
  ]];
}
const scopedAndReadable = structuredClone(scoped);
const privateView = {
  id: ownRead, sources: ['identity', 'resubmit'], roles: ['member'], entity: 'Slot', fields: ['_id'],
  input: [structuredClone(parentField)],
  where: ['and', structuredClone(publicView.where),
    ['eq', ['input', parentField.id], ['actor.attr', scopedKey]],
    ['gt', activeCount('Choice'), activeCount('Cancel')]],
};
scopedAndReadable.queries.push(privateView);
assert.deepEqual({ ...scoped, queries: scoped.queries.slice(0, -1) }, original);
assert.deepEqual({ ...scopedAndReadable, queries: scopedAndReadable.queries.slice(0, -1) }, scoped);
assert.deepEqual(commandArgumentsOnly.queries, original.queries);
for (const contract of [original, commandArgumentsOnly, scoped, scopedAndReadable]) validateContract(contract);

// The caller supplies the selected parent. Like a trusted host this helper
// re-authorizes it for this identity before binding the experiment's context.
function selectParent(kernel, identity, selected) {
  assert.equal(Object.hasOwn(identity.attrs ?? {}, scopedKey), false);
  const read = kernel.query('listPolls', identity, {}, { id: selected });
  if (read.status !== 'ok' || !read.rows.some(row => row._id === selected)) return { read };
  return { read, actor: { ...identity, attrs: { ...identity.attrs, [scopedKey]: selected } } };
}

function replayWithSelection(contract) {
  const selections = [];
  const scenarios = contract.scenarios.map(scenario => {
    using kernel = openKernel(contract, { now, scenarioId: scenario.id });
    const selected = chosenParent(scenario);
    const steps = scenario.steps.map(({ actor, command, query, input, id, expect }, index) => {
      const before = command && expect.status !== 'ok' ? kernel.stateDigest() : undefined;
      let operator = actor;
      if (actionTargetsSlot(command)) {
        const selection = selectParent(kernel, actor, selected);
        assert.ok(selection.actor);
        operator = selection.actor;
        selections.push({ scenario: scenario.id, step: index + 1, actor: actor.id, selected, authorized: selection.read });
      }
      const actual = command ? kernel.command(command, operator, input) : kernel.query(query, operator, input, { id });
      const unchanged = before === undefined ? undefined : kernel.stateDigest() === before;
      return { expected: expect, actual, passed: isDeepStrictEqual(actual, expect) && unchanged !== false,
        ...(unchanged === undefined ? {} : { unchanged }) };
    });
    return { id: scenario.id, steps, passed: steps.every(step => step.passed) };
  });
  return { passed: scenarios.every(scenario => scenario.passed), scenarios, selections };
}

const reports = {
  A: replay(original, original.scenarios, { now }),
  B: replay(commandArgumentsOnly, commandArgumentsOnly.scenarios, { now }),
  C_withoutSelection: replay(scoped, scoped.scenarios, { now }),
  C: replayWithSelection(scoped),
  C_withOwnRead: replayWithSelection(scopedAndReadable),
};
assert.deepEqual(reports.C, reports.C_withOwnRead);
assert.equal(reports.A.passed, false);
assert.equal(reports.C_withoutSelection.passed, false);
assert.equal(reports.B.passed, true);
assert.equal(reports.C.passed, true);
for (const [i, scenario] of reports.A.scenarios.entries()) {
  const first = scenario.steps.findIndex(step => !step.passed);
  const expected = archived.failure.conflicts[i];
  assert.equal(expected.path, 'scenarios[' + i + '].steps[' + first + ']');
  assert.equal(scenario.steps[first].actual.code, 'TARGET');
  assert.deepEqual(scenario.steps[first].actual, i === 0 ? archived.failure.actual : expected.actual);
}

const tmp = fileURLToPath(new URL('../../../../../tmp/', import.meta.url));
using scratch = mkdtempDisposableSync(join(tmp, 'filtered-action-'));
const org = { id: 'probe-org', roles: ['organizer'] };
const alice = { id: 'probe-a', roles: ['member'], attrs: { name: '小林' } };
const bob = { id: 'probe-b', roles: ['member'], attrs: { name: '小林' } };
const outside = { id: 'probe-outside', roles: [] };
const commandIds = kernelCaps => Object.fromEntries(slotActions.flatMap(action => {
  const capability = kernelCaps.commands.find(entry => entry.id === action);
  return capability ? [[action, { ids: capability.ids, availability: capability.availability }]] : [];
}));
const ids = result => {
  assert.equal(result.status, 'ok');
  return result.rows.map(row => row._id).sort((a, b) => a - b);
};
function stored(filename) {
  using db = new DatabaseSync(filename, { readOnly: true });
  return Object.fromEntries(['Poll', 'Slot', 'Choice', 'Cancel'].map(entity =>
    [entity, db.prepare('SELECT * FROM "' + entity + '" ORDER BY _id').all()]));
}

const ok = id => ({ status: 'ok', id });
const denied = (code, ruleId) => ({ status: 'denied', code, ruleId });
function seed(kernel, polls) {
  for (const poll of polls) {
    assert.deepEqual(kernel.command('createPoll', org, { title: '父对象 ' + poll }), ok(poll));
    for (const label of ['同名时段', '备选时段']) {
      assert.deepEqual(kernel.command('addSlot', org, { pollId: poll, label }), ok(poll));
    }
  }
}

function exercise(contract, variant, { withSelection = false, withOwnRead = false } = {}) {
  const filename = join(scratch.path, variant + '.sqlite');
  const acceptsWrite = variant !== 'A';
  const probes = [];
  function bind(kernel, identity, selected) {
    if (!withSelection) return identity;
    const scope = selectParent(kernel, identity, selected);
    assert.ok(scope.actor);
    return scope.actor;
  }
  function invoke(kernel, name, identity, selected, slotId, result) {
    const operator = bind(kernel, identity, selected);
    const input = { slotId, ...(variant === 'B' && { pollId: selected }) };
    const before = stored(filename);
    const actual = kernel.command(name, operator, input);
    assert.deepEqual(actual, result, variant + ' ' + name + ' ' + identity.id);
    const unchanged = isDeepStrictEqual(before, stored(filename));
    assert.equal(unchanged, result.status !== 'ok');
    probes.push({ name, actor: identity.id, selected, input, actual, unchanged });
  }
  const accepted = (id, action) => acceptsWrite ? ok(id) : denied('TARGET', action);
  function surface(kernel, identity, selected) {
    const operator = bind(kernel, identity, selected);
    const view = kernel.query(publicView.id, identity, { pollId: selected });
    const rowIds = ids(view);
    return { view, caps: commandIds(kernel.caps(operator)),
      capsOnReadIds: commandIds(kernel.caps(operator, { ids: rowIds })),
      ...(withOwnRead && identity.roles.includes('member') && {
        own: kernel.query(ownRead, operator, { pollId: selected }),
      }) };
  }
  function comparison(kernel) {
    return { aliceP1: surface(kernel, alice, 1), bobP1: surface(kernel, bob, 1),
      aliceP2: surface(kernel, alice, 2), bobP2: surface(kernel, bob, 2),
      orgP1: surface(kernel, org, 1), orgP2: surface(kernel, org, 2) };
  }
  let initial, afterFirst, afterBothSelected, beforeRestart, beforeStore, scopeChecks;
  {
    using kernel = openKernel(contract, { filename, now });
    seed(kernel, [1, 2]);
    initial = comparison(kernel);
    for (const surface of [initial.aliceP1, initial.orgP1]) {
      const action = surface === initial.aliceP1 ? 'joinSlot' : 'removeSlot';
      assert.deepEqual(surface.caps[action].ids, withSelection ? [1, 2] : []);
      assert.deepEqual(surface.capsOnReadIds[action].ids, withSelection ? [1, 2] : []);
    }
    assert.equal(initial.aliceP1.caps.removeSlot, undefined);
    assert.equal(initial.orgP1.caps.joinSlot, undefined);
    invoke(kernel, 'removeSlot', alice, 1, 1, denied('ROLE', 'removeSlot'));
    invoke(kernel, 'joinSlot', org, 1, 1, denied('ROLE', 'joinSlot'));
    invoke(kernel, 'joinSlot', alice, 1, 1, accepted(1, 'joinSlot'));
    invoke(kernel, 'joinSlot', bob, 1, 2, accepted(2, 'joinSlot'));
    afterFirst = comparison(kernel);
    assert.deepEqual(afterFirst.aliceP1.view, afterFirst.bobP1.view);
    assert.deepEqual(afterFirst.orgP1.caps.removeSlot.ids, []);
    assert.deepEqual(afterFirst.orgP2.caps.removeSlot.ids, withSelection ? [3, 4] : []);
    invoke(kernel, 'leaveSlot', bob, 1, 1, denied(acceptsWrite ? 'GUARD' : 'TARGET', 'leaveSlot'));
    invoke(kernel, 'joinSlot', alice, 1, 4, denied('TARGET', 'joinSlot'));
    invoke(kernel, 'removeSlot', org, 1, 4, denied('TARGET', 'removeSlot'));
    invoke(kernel, 'removeSlot', org, 1, 1, denied(acceptsWrite ? 'GUARD' : 'TARGET', 'removeSlot'));
    invoke(kernel, 'joinSlot', alice, 1, 2, accepted(2, 'joinSlot'));
    afterBothSelected = surface(kernel, alice, 1);
    invoke(kernel, 'joinSlot', alice, 1, 2, denied(acceptsWrite ? 'GUARD' : 'TARGET', 'joinSlot'));
    invoke(kernel, 'leaveSlot', alice, 1, 2, accepted(2, 'leaveSlot'));
    invoke(kernel, 'joinSlot', alice, 2, 3, accepted(3, 'joinSlot'));
    beforeRestart = comparison(kernel);
    beforeStore = stored(filename);
    assert.deepEqual(beforeStore.Choice.map(row => [row.member, row.poll, row.slot]),
      acceptsWrite ? [[alice.id, 1, 1], [bob.id, 1, 2], [alice.id, 1, 2], [alice.id, 2, 3]] : []);
    assert.deepEqual(beforeStore.Cancel.map(row => [row.member, row.poll, row.slot]),
      acceptsWrite ? [[alice.id, 1, 2]] : []);
    assert.deepEqual(beforeStore.Slot.map(row => row.count), acceptsWrite ? [1, 1, 1, 0] : [0, 0, 0, 0]);
    if (withSelection) {
      const parentOne = bind(kernel, alice, 1);
      const singleKey = kernel.query(scopedRead, parentOne, { slotId: 1 });
      const otherParent = kernel.query(scopedRead, parentOne, { slotId: 3 });
      const noKey = kernel.query(scopedRead, parentOne, {});
      const outsideSelection = selectParent(kernel, outside, 1);
      const missingSelection = selectParent(kernel, alice, 999);
      const ordinary = commandIds(kernel.caps(alice));
      const otherIdCaps = commandIds(kernel.caps(parentOne, { ids: [3] }));
      const beforeUnbound = stored(filename);
      const unboundCommand = kernel.command('joinSlot', alice, { slotId: 4 });
      const submitOtherParent = kernel.command('joinSlot', parentOne, { slotId: 4, pollId: 2 });
      assert.deepEqual(singleKey, { status: 'ok', rows: [{ _id: 1 }] });
      assert.deepEqual(otherParent, { status: 'ok', rows: [] });
      assert.equal(noKey.code, 'TYPE');
      assert.equal(outsideSelection.read.code, 'ROLE');
      assert.equal(outsideSelection.actor, undefined);
      assert.deepEqual(missingSelection.read.rows, []);
      assert.equal(missingSelection.actor, undefined);
      assert.deepEqual(ordinary.joinSlot.ids, []);
      assert.deepEqual(otherIdCaps.joinSlot.ids, []);
      assert.deepEqual(unboundCommand, { status: 'error', code: 'EXPRESSION', ruleId: 'joinSlot' });
      assert.deepEqual(submitOtherParent, { status: 'invalid', code: 'TYPE', ruleId: 'joinSlot' });
      assert.deepEqual(stored(filename), beforeUnbound);
      scopeChecks = { singleKey, otherParent, noKey, outsideSelection, missingSelection, ordinary,
        otherIdCaps, unboundCommand, submitOtherParent, unchanged: true };
      if (withOwnRead) {
        const otherParentOwn = kernel.query(ownRead, parentOne, { pollId: 2 });
        const otherIdentityParameter = kernel.query(ownRead, parentOne, { pollId: 1, member: bob.id });
        const organizerOwn = kernel.query(ownRead, bind(kernel, org, 1), { pollId: 1 });
        assert.deepEqual(ids(otherParentOwn), []);
        assert.equal(otherIdentityParameter.code, 'TYPE');
        assert.equal(organizerOwn.code, 'ROLE');
        Object.assign(scopeChecks, { otherParentOwn, otherIdentityParameter, organizerOwn });
      }
    }
  }
  let restored, ordinaryAfterRestart;
  {
    using kernel = openKernel(contract, { filename, now });
    ordinaryAfterRestart = commandIds(kernel.caps(structuredClone(alice)));
    assert.deepEqual(ordinaryAfterRestart.joinSlot.ids, []);
    restored = comparison(kernel);
    assert.deepEqual(restored, beforeRestart);
    assert.deepEqual(stored(filename), beforeStore);
  }
  if (withSelection) {
    assert.deepEqual(restored.aliceP1.caps.leaveSlot.ids, [1]);
    assert.deepEqual(restored.bobP1.caps.leaveSlot.ids, [2]);
    assert.deepEqual(restored.aliceP2.caps.leaveSlot.ids, [3]);
    assert.deepEqual(restored.bobP2.caps.leaveSlot.ids, []);
  }
  if (withOwnRead) {
    assert.deepEqual(ids(afterBothSelected.own), [1, 2]);
    assert.deepEqual(['aliceP1', 'bobP1', 'aliceP2', 'bobP2'].map(key => ids(restored[key].own)), [[1], [2], [3], []]);
  }
  return { initial, afterFirst, afterBothSelected, probes, beforeStore, beforeRestart,
    reopened: { ordinaryAfterRestart, restored, identical: true }, ...(scopeChecks && { scopeChecks }) };
}

// For the same actor, swap two histories while keeping all public totals the same.
// Reopen both files and derive observations only from authorized runtime calls.
function compareHistories(contract, variant, { withSelection = false, withOwnRead = false } = {}) {
  return [[1, 2], [2, 1]].map((slots, history) => {
    const filename = join(scratch.path, variant + '-history-' + history + '.sqlite');
    {
      using kernel = openKernel(contract, { filename, now });
      seed(kernel, [1]);
      for (const [index, identity] of [alice, bob].entries()) {
        const actor = withSelection ? selectParent(kernel, identity, 1).actor : identity;
        const slotId = slots[index];
        const input = withSelection ? { slotId } : { slotId, pollId: 1 };
        assert.deepEqual(kernel.command('joinSlot', actor, input), ok(slotId));
      }
    }
    using kernel = openKernel(contract, { filename, now });
    const actor = withSelection ? selectParent(kernel, alice, 1).actor : alice;
    return {
      aliceActuallySelected: [slots[0]],
      availableReads: kernel.caps(actor).queries.map(query => query.id),
      parents: kernel.query('listPolls', actor),
      publicTotals: kernel.query(publicView.id, actor, { pollId: 1 }),
      commands: commandIds(kernel.caps(actor)),
      ...(withOwnRead && { own: kernel.query(ownRead, actor, { pollId: 1 }) }),
    };
  });
}

const probes = {
  A: exercise(original, 'A'),
  B: exercise(commandArgumentsOnly, 'B'),
  C: exercise(scoped, 'C', { withSelection: true }),
  C_withOwnRead: exercise(scopedAndReadable, 'C-own-read', { withSelection: true, withOwnRead: true }),
};
assert.deepEqual(probes.B.beforeStore, probes.C.beforeStore);
assert.deepEqual(probes.C.beforeStore, probes.C_withOwnRead.beforeStore);
const privacyCounterexample = {
  B: compareHistories(commandArgumentsOnly, 'B'),
  C: compareHistories(scoped, 'C', { withSelection: true }),
  C_withOwnRead: compareHistories(scopedAndReadable, 'C-own-read', { withSelection: true, withOwnRead: true }),
};
const observed = ({ aliceActuallySelected, ...readback }) => readback;
const [histOne, histTwo] = privacyCounterexample.B;
assert.notDeepEqual(histOne.aliceActuallySelected, histTwo.aliceActuallySelected);
assert.deepEqual(observed(histOne), observed(histTwo));
for (const histories of [privacyCounterexample.C, privacyCounterexample.C_withOwnRead]) {
  for (const history of histories) {
    assert.deepEqual(history.publicTotals, histOne.publicTotals);
    assert.deepEqual(history.commands.leaveSlot.ids, history.aliceActuallySelected);
    if (history.own) assert.deepEqual(ids(history.own), history.aliceActuallySelected);
  }
}
assert.equal(read(meter, 'raw/02.txt'), raw);
const summary = Object.fromEntries(Object.entries(reports).map(([key, report]) => [key, report.scenarios.map(scenario => {
  const failed = scenario.steps.findIndex(step => !step.passed);
  return { scenario: scenario.id, matched: scenario.steps.filter(step => step.passed).length, total: scenario.steps.length,
    ...(failed >= 0 && { firstFailure: { step: failed + 1, ...scenario.steps[failed] } }) };
})]));
const evidence = {
  mode: 'offline isolated runtime and temporary SQLite', modelCalls: 0, modelTokens: 0, now,
  archived: { status: 'CONTRACT_INVALID', raw02Sha256: sha(raw), usage: historicalCalls, originalFailure: archived.failure },
  changes: { B: { commands: slotActions, input: parentField, changedInputPaths }, C: strictTargetRead,
    C_withOwnRead: privateView },
  summary, reports, probes, privacyCounterexample,
};
writeFileSync(new URL('result.json', import.meta.url), JSON.stringify(evidence, null, 2) + '\n');
for (const [variant, scenarios] of Object.entries(summary)) {
  const matched = scenarios.reduce((sum, row) => sum + row.matched, 0);
  const total = scenarios.reduce((sum, row) => sum + row.total, 0);
  console.log(variant + ' ' + matched + '/' + total);
}
if (process.argv.includes('--browser')) {
  const { checkBrowser } = await import('./chrome-reload.mjs');
  await checkBrowser({ scratchPath: scratch.path, now, alice, bob, selectParent, variants: [
    { name: 'A', contract: original },
    { name: 'B', contract: commandArgumentsOnly },
    { name: 'C', contract: scoped, scoped: true },
    { name: 'C-own-read', contract: scopedAndReadable, scoped: true, personal: true },
  ] });
  console.log('Chrome offline reload passed for A, B, C, C+');
}
