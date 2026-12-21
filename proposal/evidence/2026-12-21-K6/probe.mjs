// Reproduce the Studio handoff using the unmodified K5 contracts. No provider, Studio project or saved database is opened.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { needsUi, previewChange, startTrial, version } from '../../../code/kernel/gen/change.mjs';
import { rowHashes } from '../../../code/kernel/row-hashes.mjs';
import { openKernel } from '../../../code/kernel/runtime/runtime.mjs';

const read = name => JSON.parse(readFileSync(new URL(`../2026-12-21-K5/live/${name}`, import.meta.url), 'utf8'));
const stages = [0, 1, 2, 3].map(i => {
  const contract = read(`L${i}/contract.json`);
  const { roles, actions } = read(`L${i}/bindings.json`);
  const actors = Object.fromEntries(Object.entries(roles).map(([id, role]) => [id, { id, roles: role ? [role] : [] }]));
  return { contract, actors, actions };
});
const now = '2026-12-21T00:00:00.000Z';
using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-k6-probe-'));
const dir = scratch.path;
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
function create(name, level) {
  const filename = join(dir, `${name}.sqlite`);
  using kernel = openKernel(stages[level].contract, { filename, now });
  startTrial(filename, stages[level]);
  return filename;
}
function act(filename, level, who, name, value) {
  const { contract, actors, actions } = stages[level];
  using kernel = openKernel(contract, { filename, now });
  const { id, input } = actions[name];
  const result = kernel.command(id, actors[who], { [input]: value });
  assert.equal(result.status, 'ok');
  return result.id;
}
function transition(filename, level) {
  const old = stages[level], next = stages[level + 1];
  const before = hash(filename), data = rowHashes(filename), base = version(filename).number;
  const result = { from: `L${level}`, to: `L${level + 1}`, base,
    rows: Object.values(data).flat().length, needsUi: needsUi(old, next) };
  try {
    using draft = previewChange({ filename, candidate: next, actors: old.actors, nextActors: next.actors, now });
    assert.equal(hash(filename), before);
    result.layoutChanged = draft.layoutChanged;
    result.clearedRows = draft.clearedRows;
    if (draft.layoutChanged) {
      assert.equal(draft.clearedRows, result.rows);
      assert.deepEqual(rowHashes(draft.filename), Object.fromEntries(Object.keys(data).map(name => [name, []])));
      assert.deepEqual(draft.impact, []);
      assert.deepEqual(draft.visibility, []);
    }
    result.adopted = draft.adopt(`to-L${level + 1}`).number;
    assert.equal(result.adopted, base + 1);
  } catch (error) {
    if (error.message !== 'Migration required') throw error;
    result.previewError = error.message;
    result.fileUnchanged = hash(filename) === before;
    assert.ok(result.fileUnchanged);
  }
  result.current = version(filename).number;
  assert.equal(result.current, result.adopted ?? base);
  if (result.layoutChanged) assert.equal(Object.values(rowHashes(filename)).flat().length, 0);
  else assert.deepEqual(rowHashes(filename), data);
  return result;
}
const continuous = create('continuous', 0);
act(continuous, 0, 'a', '发布', '大家好');
const first = transition(continuous, 0);
const mine = act(continuous, 1, 'a', '发布', '明天见');
act(continuous, 1, 'a', '删除', mine);
const retained = transition(continuous, 1);
const empty = create('empty', 1);
act(empty, 1, 'a', '删除', act(empty, 1, 'a', '发布', '明天见'));
const noRows = transition(empty, 1);
const control = create('same-layout', 2);
act(control, 2, 't', '发布', '临时停课');
const last = transition(control, 2);
assert.equal(readdirSync(dir).length, 3);
console.log(JSON.stringify({ mode: 'archived-contracts', modelCalls: 0, input: '2026-12-21-K5/live',
  continuous: [first, retained], afterDeletingOnlyRow: noRows, sameLayoutControl: last }, null, 2));
