import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseUnique } from '../../../../../../code/kernel/parse-unique.mjs';
import { validateContract } from '../../../../../../code/kernel/runtime/contract.mjs';
import { replay } from '../../../../../../code/kernel/runtime/replay.mjs';
import { openKernel } from '../../../../../../code/kernel/runtime/runtime.mjs';

const read = url => readFileSync(url, 'utf8');
const local = path => new URL(path, import.meta.url);
const previousRaw = read(local('../result.json'));
const previous = JSON.parse(previousRaw);
const archivedRaw = local('../../../studio/poll-slots-reanswer/requests/e871cbfa-af47-4379-8db9-8ea45947c960/model/8473e0e8-f97e-4b4e-abdc-1b3ee7101e15/raw/02.txt');
const raw = read(archivedRaw);
const hash = source => createHash('sha256').update(source).digest('hex');
assert.equal(hash(raw), previous.archived.raw02Sha256);
const { contract: original, extern } = parseUnique(raw);
assert.equal(extern, undefined);
const now = previous.now;
const viewId = 'viewSlots';
const targetId = 'resolveReadableSlotId';
const ownId = 'readMySlotIds';
const actions = ['removeSlot', 'joinSlot', 'leaveSlot'];
const lookup = (contract, id) => contract.queries.find(query => query.id === id);
const summaryView = lookup(original, viewId);
const [parentInput] = summaryView.input;
const filter = ['eq', ['row', 'poll'], ['input', 'pollId']];
const parentMatches = ['eq', ['row', '_id'], ['row', 'poll', 1]];
const inReadableParent = acl => ['exists', 'Poll', ['and', parentMatches, acl]];
assert.deepEqual(summaryView.where, filter);
assert.equal(lookup(original, 'listPolls').where, true);

const B = structuredClone(original);
for (const command of B.commands.filter(command => actions.includes(command.id))) {
  command.input.push(structuredClone(parentInput));
}
const changedInputs = [];
for (const [i, scenario] of B.scenarios.entries()) {
  const parents = new Set(scenario.steps.filter(step => step.query === viewId).map(step => step.input.pollId));
  assert.equal(parents.size, 1);
  const [selected] = parents;
  for (const [j, step] of scenario.steps.entries()) {
    if (!actions.includes(step.command)) continue;
    step.input.pollId = selected;
    changedInputs.push({ path: `scenarios[${i}].steps[${j}].input.pollId`, selected });
  }
}
assert.deepEqual(changedInputs, previous.changes.B.changedInputPaths);

function activity(entity) {
  return ['count', entity, ['and', ['eq', ['row', 'member'], ['actor.id']],
    ['eq', ['row', 'poll'], ['row', 'poll', 1]], ['eq', ['row', 'slot'], ['row', '_id', 1]]]];
}

function variantD(baseline, permission) {
  const spec = structuredClone(baseline);
  const view = lookup(spec, viewId);
  const resolver = {
    id: targetId, sources: view.sources, roles: view.roles, entity: view.entity,
    input: [{ id: 'slotId', type: 'ref(Slot)', required: true }], fields: ['_id'],
    where: ['and', ['eq', ['row', '_id'], ['input', 'slotId']], permission],
  };
  const readOwn = {
    id: ownId, sources: ['identity', 'resubmit'], roles: ['member'], entity: view.entity,
    input: structuredClone(view.input), fields: ['_id'],
    where: ['and', structuredClone(view.where), ['gt', activity('Choice'), activity('Cancel')]],
  };
  spec.queries.push(resolver, readOwn);
  for (const command of spec.commands.filter(command => actions.includes(command.id))) {
    command.guard = ['and', structuredClone(filter), command.guard];
  }
  assert.deepEqual(spec.queries.slice(0, -2), baseline.queries);
  assert.deepEqual(spec.scenarios, baseline.scenarios);
  const restored = spec.commands.map(command => actions.includes(command.id)
    ? { ...command, guard: command.guard[2] } : command);
  assert.deepEqual(restored, baseline.commands);
  return spec;
}

const D = variantD(B, inReadableParent(true));
const D_restrictedBase = structuredClone(B);
// This is a separate authorization fixture. Its two parents are set up below.
D_restrictedBase.scenarios = [];
const membership = ['or', ['actor.hasRole', 'organizer'], ['eq', ['row', 'reader'], ['actor.id']]];
const restrictedVisibility = inReadableParent(membership);
D_restrictedBase.entities.find(entity => entity.id === 'Poll').fields.push({ id: 'reader', type: 'actor' });
const createPoll = D_restrictedBase.commands.find(command => command.id === 'createPoll');
createPoll.input.push({ id: 'reader', type: 'actor' });
createPoll.effects[0].set.reader = ['input', 'reader'];
createPoll.modifies.push('Poll.reader');
lookup(D_restrictedBase, 'listPolls').where = membership;
lookup(D_restrictedBase, viewId).where = ['and', filter, restrictedVisibility];
const D_restricted = variantD(D_restrictedBase, restrictedVisibility);

for (const spec of [B, D, D_restrictedBase, D_restricted]) validateContract(spec);
const replayB = replay(B, B.scenarios, { now });
const replayD = replay(D, D.scenarios, { now });
assert.deepEqual(replayB, previous.reports.B);
assert.deepEqual(replayD, replayB);
assert.equal(replayD.scenarios.flatMap(scenario => scenario.steps).length, 31);

const identity = (id, roles, name) => ({ id, roles, ...(name && { attrs: { name } }) });
const org = identity('probe-org', ['organizer']);
const alice = identity('probe-a', ['member'], '小林');
const bob = identity('probe-b', ['member'], '小林');
const outside = identity('probe-outside', []);
const ok = id => ({ status: 'ok', id });
const denied = (code, ruleId) => ({ status: 'denied', code, ruleId });
const invalid = (ruleId) => ({ status: 'invalid', code: 'TYPE', ruleId });
const rows = (...ids) => ({ status: 'ok', rows: ids.map(_id => ({ _id })) });

function readCapabilities(caps) {
  return Object.fromEntries(caps.commands.filter(command => actions.includes(command.id)).map(command =>
    [command.id, { ids: command.ids, availability: command.availability, formFields: command.input.map(field => field.id) }]));
}

function surface(kernel, actor, pollId, hasOwn) {
  const view = kernel.query(viewId, actor, { pollId });
  assert.equal(view.status, 'ok');
  const visible = view.rows.map(row => row._id);
  const raw = readCapabilities(kernel.caps(actor));
  const displayed = Object.fromEntries(Object.entries(raw).map(([id, cap]) =>
    [id, visible.filter(slotId => cap.ids.includes(slotId))]));
  const internalFilter = Object.fromEntries(Object.entries(readCapabilities(kernel.caps(actor, { ids: visible }))).map(
    ([id, cap]) => [id, cap.ids]));
  for (const [id, shown] of Object.entries(displayed)) {
    assert.deepEqual([...shown].sort((a, b) => a - b), internalFilter[id]);
  }
  const own = hasOwn && actor.roles.includes('member') ? kernel.query(ownId, actor, { pollId }) : undefined;
  return { visible, view, raw, displayed, internalFilter, ...(own && { own }) };
}

const lab = realpathSync(fileURLToPath(local('./')));
const scratch = mkdtempDisposableSync(join(lab, 'run-'));
assert.equal(dirname(realpathSync(scratch.path)), lab);
try {
  function seed(kernel, withMembership) {
    for (const [index, reader] of [alice, bob].entries()) {
      const pollId = index + 1;
      const input = { title: '父对象 ' + pollId, ...(withMembership && { reader: reader.id }) };
      assert.deepEqual(kernel.command('createPoll', org, input), ok(pollId));
      for (const label of ['相同选项', '另一个选项']) {
        assert.deepEqual(kernel.command('addSlot', org, { pollId, label }), ok(pollId));
      }
    }
  }

  function readLedger(filename) {
    using db = new DatabaseSync(filename, { readOnly: true });
    return Object.fromEntries(['Poll', 'Slot', 'Choice', 'Cancel'].map(entity =>
      [entity, db.prepare(`SELECT * FROM "${entity}" ORDER BY _id`).all()]));
  }

  function probe(spec, name, { restricted = false } = {}) {
    const filename = join(scratch.path, name + '.sqlite');
    const d = name !== 'B';
    const writes = [];
    const snapshots = kernel => ({ aliceP1: surface(kernel, alice, 1, d), aliceP2: surface(kernel, alice, 2, d),
      bobP1: surface(kernel, bob, 1, d), bobP2: surface(kernel, bob, 2, d),
      orgP1: surface(kernel, org, 1, d), orgP2: surface(kernel, org, 2, d) });
    function expectWrite(kernel, id, actor, input, expected, reason) {
      const before = readLedger(filename);
      const actual = kernel.command(id, actor, input);
      assert.deepEqual(actual, expected, name + ' ' + reason);
      const unchanged = JSON.stringify(readLedger(filename)) === JSON.stringify(before);
      assert.equal(unchanged, actual.status !== 'ok', reason);
      writes.push({ reason, actor: actor.id, id, input, actual, unchanged });
    }
    let initial, after, resolver, snapshot, ordinaryParentList;
    {
      using kernel = openKernel(spec, { filename, now });
      seed(kernel, restricted);
      initial = snapshots(kernel);
      ordinaryParentList = kernel.query('listPolls', alice);
      assert.deepEqual(ordinaryParentList.rows.map(row => row._id), restricted ? [1] : [1, 2]);
      assert.deepEqual(initial.aliceP1.visible, [1, 2]);
      assert.deepEqual(initial.aliceP2.visible, restricted ? [] : [3, 4]);
      assert.deepEqual(initial.aliceP1.raw.joinSlot.ids, !d ? [] : restricted ? [1, 2] : [1, 2, 3, 4]);
      assert.equal(initial.aliceP1.raw.joinSlot.availability, d ? 'needs-input' : 'unavailable');
      assert.deepEqual(initial.aliceP1.displayed.joinSlot, d ? [1, 2] : []);
      assert.deepEqual(initial.aliceP2.displayed.joinSlot, d && !restricted ? [3, 4] : []);
      assert.deepEqual(initial.orgP1.displayed.removeSlot, d ? [1, 2] : []);
      if (d) {
        resolver = { aliceOwn: kernel.query(targetId, alice, { slotId: 1 }),
          aliceOther: kernel.query(targetId, alice, { slotId: 4 }),
          bobOwn: kernel.query(targetId, bob, { slotId: 4 }),
          outsider: kernel.query(targetId, outside, { slotId: 1 }),
          missingInput: kernel.query(targetId, alice),
          unknownTarget: kernel.query(targetId, alice, { slotId: 999 }),
          hiddenParentDetail: kernel.query('listPolls', alice, {}, { id: 2 }),
          capsOutside: readCapabilities(kernel.caps(outside)),
          requestedHidden: readCapabilities(kernel.caps(alice, { ids: [4] })) };
        assert.deepEqual(resolver.aliceOwn, rows(1));
        assert.deepEqual(resolver.aliceOther, restricted ? rows() : rows(4));
        assert.deepEqual(resolver.bobOwn, rows(4));
        assert.deepEqual(resolver.hiddenParentDetail.rows.map(row => row._id), restricted ? [] : [2]);
        assert.deepEqual(resolver.outsider, denied('ROLE', targetId));
        assert.deepEqual(resolver.missingInput, invalid(targetId));
        assert.deepEqual(resolver.unknownTarget, rows());
        assert.deepEqual(resolver.capsOutside, {});
        assert.deepEqual(resolver.requestedHidden.joinSlot.ids, restricted ? [] : [4]);
      }
      expectWrite(kernel, 'joinSlot', alice, { slotId: 1, pollId: 1 }, ok(1), 'first visible choice');
      expectWrite(kernel, 'joinSlot', bob, restricted ? { slotId: 4, pollId: 2 } : { slotId: 2, pollId: 1 },
        ok(restricted ? 4 : 2), 'same name second identity');
      expectWrite(kernel, 'joinSlot', alice, { slotId: 1 }, invalid('joinSlot'), 'missing parent');
      expectWrite(kernel, 'joinSlot', alice, { slotId: 1, pollId: 1 }, denied('GUARD', 'joinSlot'), 'duplicate');
      expectWrite(kernel, 'joinSlot', alice, { slotId: 4, pollId: 1 }, denied(d && !restricted ? 'GUARD' : 'TARGET', 'joinSlot'), 'mixed parent keys');
      expectWrite(kernel, 'removeSlot', org, { slotId: 4, pollId: 1 }, denied(d ? 'GUARD' : 'TARGET', 'removeSlot'), 'mixed parent keys for organizer');
      expectWrite(kernel, 'leaveSlot', alice, { slotId: 1, pollId: 2 }, denied(d ? 'GUARD' : 'TARGET', 'leaveSlot'), 'wrong parent for existing choice');
      expectWrite(kernel, 'removeSlot', org, { slotId: 1, pollId: 1 }, denied('GUARD', 'removeSlot'), 'previously advertised before first choice, now frozen');
      expectWrite(kernel, 'leaveSlot', bob, { slotId: 1, pollId: 1 }, denied(restricted ? 'TARGET' : 'GUARD', 'leaveSlot'), 'same-name other person');
      expectWrite(kernel, 'joinSlot', alice, { slotId: 4, pollId: 2 }, restricted ? denied('TARGET', 'joinSlot') : ok(4), 'consistent pair in other parent');
      if (d) {
        assert.deepEqual(kernel.query(ownId, alice, { pollId: 1, member: bob.id }), invalid(ownId));
        assert.deepEqual(kernel.query(ownId, org, { pollId: 1 }), denied('ROLE', ownId));
      }
      after = snapshots(kernel);
      snapshot = readLedger(filename);
      const expected = restricted ? [[alice.id, 1, 1], [bob.id, 2, 4]] : [[alice.id, 1, 1], [bob.id, 1, 2], [alice.id, 2, 4]];
      assert.deepEqual(snapshot.Choice.map(row => [row.member, row.poll, row.slot]), expected);
    }
    let reopened, permissionMatrix;
    {
      using kernel = openKernel(spec, { filename, now });
      reopened = snapshots(kernel);
      assert.deepEqual(reopened, after);
      assert.deepEqual(readLedger(filename), snapshot);
      if (d) permissionMatrix = [alice, bob, org, outside].flatMap(actor => snapshot.Slot.map(slot => {
        const list = kernel.query(viewId, actor, { pollId: slot.poll });
        const direct = kernel.query(targetId, actor, { slotId: slot._id });
        assert.equal(list.status, direct.status);
        assert.equal(list.rows?.some(row => row._id === slot._id), direct.rows?.some(row => row._id === slot._id));
        return { actor: actor.id, slotId: slot._id, pollId: slot.poll,
          visibleInOriginalRead: list.rows?.some(row => row._id === slot._id) ?? false, direct };
      }));
    }
    if (d) {
      assert.deepEqual(reopened.aliceP1.own, rows(1));
      assert.deepEqual(reopened.aliceP2.own, restricted ? rows() : rows(4));
      assert.deepEqual(reopened.bobP1.own, restricted ? rows() : rows(2));
      assert.deepEqual(reopened.bobP2.own, restricted ? rows(4) : rows());
    }
    const advertisedSubmissions = [];
    for (const [actor, pages] of [[alice, [reopened.aliceP1, reopened.aliceP2]],
      [bob, [reopened.bobP1, reopened.bobP2]], [org, [reopened.orgP1, reopened.orgP2]]]) {
      for (const [index, page] of pages.entries()) {
        for (const [id, ids] of Object.entries(page.displayed)) {
          for (const slotId of ids) {
            const input = { slotId, pollId: index + 1 };
            const copy = join(scratch.path, `${name}-candidate-${advertisedSubmissions.length}.sqlite`);
            copyFileSync(filename, copy);
            using kernel = openKernel(spec, { filename: copy, now });
            const actual = kernel.command(id, actor, input);
            assert.deepEqual(actual, ok(slotId));
            advertisedSubmissions.push({ actor: actor.id, id, input, actual });
          }
        }
      }
    }
    return { ordinaryParentList, initial, resolver, writes, reopened, snapshot, permissionMatrix, advertisedSubmissions };
  }

  const probes = { B: probe(B, 'B'), D: probe(D, 'D'), restricted: probe(D_restricted, 'restricted', { restricted: true }) };
  assert.deepEqual(probes.B.snapshot, probes.D.snapshot);
  assert.equal(read(archivedRaw), raw);
  assert.equal(read(local('../result.json')), previousRaw);
  const serializedD = JSON.stringify(D);
  const contractArtifact = { file: 'd-contract.json', sha256: hash(serializedD), bytes: Buffer.byteLength(serializedD, 'utf8'),
    serialization: 'JSON.stringify(D), UTF-8 without BOM or trailing newline' };
  const result = {
    mode: 'offline isolated kernel replay and SQLite reopen', modelCalls: 0, originalSha256: hash(raw),
    previousEvidenceSha256: hash(previousRaw), now,
    variants: { D: { contractArtifact, guard: filter, queries: D.queries.slice(-2) },
      restricted: { parentPolicy: membership, view: lookup(D_restricted, viewId), queries: D_restricted.queries.slice(-2) } },
    replay: { B: replayB, D: replayD }, probes,
  };
  writeFileSync(local(contractArtifact.file), serializedD, 'utf8');
  writeFileSync(local('result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log('B 31/31, D 31/31; displayed actions submit at matched snapshot: D '
    + probes.D.advertisedSubmissions.length + ', restricted ' + probes.restricted.advertisedSubmissions.length);
  if (process.argv.includes('--browser')) {
    const { checkBrowser } = await import('./chrome.mjs');
    await checkBrowser({ scratch: scratch.path, B, D, restricted: D_restricted, actors: { org, alice, bob }, now });
  }
} finally {
  scratch.remove();
}
