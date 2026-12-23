import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { materialize } from '../gen/pipeline.mjs';
import { validateUi } from '../ui-check.mjs';
import { organizer, pollFixture } from './action-availability-fixtures.mjs';
import { tempFile } from './database.mjs';

function fixture(t) {
  const { contract, extern } = pollFixture();
  const seed = _id => ({ _id, _rev: 1, _createdBy: organizer.id, _createdAt: '2026-01-01T00:00:00Z' });
  const initial = {
    Poll: [1, 2, 3].map(id => ({ ...seed(id), title: 'Same group label' })),
    Entry: [[11, 1], [12, 2], [13, 3], [22, 2]].map(([_id, poll]) =>
      ({ ...seed(_id), poll, kind: 'option', label: 'Same item label', selected: null, result: null })),
  };
  contract.scenarios.push({ id: 'typedParentSwitch', sources: contract.scenarios[0].sources, initial, steps: [
    { actor: organizer, query: 'viewOptions', input: { pollId: 2 }, expect: { status: 'ok', rows: [12, 22].map(_id =>
      ({ _id, poll: 2, label: 'Same item label' })) } },
    { actor: organizer, command: 'removeOption', input: { pollId: 2, entryId: 12 }, expect: { status: 'ok', id: 12 } },
    { actor: organizer, command: 'removeOption', input: { pollId: 2, entryId: 13 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'removeOption' } },
  ] });
  const externDir = materialize(join(dirname(tempFile(t)), 'app'), contract, extern);
  return { contract, externDir };
}

function view({ pollId = 'parent._id', entryId = 'chosen._id', after = 'await show()' } = {}) {
  return `<!doctype html><html lang="en"><head><title>Options</title></head><body>
    <label>Activity <select id="parent"></select></label><main id="children"></main>
    <script>
      const picker = document.querySelector('#parent');
      const panel = document.querySelector('#children');
      let caps, polls, entries;
      async function show() {
        const parent = aisep.recordFromDom(polls, picker.value);
        ({ rows: entries } = await aisep.query('viewOptions', { pollId: parent._id }));
        const cmd = caps.commands.find(c => c.id === 'removeOption');
        const allowed = aisep.actionRows(cmd, entries, { field: 'poll', id: parent._id });
        panel.replaceChildren();
        for (const entry of entries) {
          const item = document.createElement('article');
          item.dataset.aisepEntity = 'Entry';
          item.dataset.aisepId = entry._id;
          item.textContent = entry.label;
          if (allowed.includes(entry)) {
            const button = document.createElement('button');
            button.dataset.aisepCommand = 'removeOption';
            button.textContent = 'Remove';
            button.onclick = async () => {
              const parent = aisep.recordFromDom(polls, picker.value);
              const current = aisep.actionRows(cmd, entries, { field: 'poll', id: parent._id });
              const chosen = aisep.recordFromDom(current, item.dataset.aisepId);
              if (!chosen) return;
              try { await aisep.command('removeOption', { pollId: ${pollId}, entryId: ${entryId} }); }
              catch { return; }
              caps = await aisep.caps();
              ${after};
            };
            item.append(button);
          }
          panel.append(item);
        }
      }
      picker.onchange = show;
      (async () => {
        caps = await aisep.caps();
        ({ rows: polls } = await aisep.query('listPolls'));
        picker.replaceChildren(...polls.map(row => new Option(row.title, row._id)));
        await show();
      })();
    </script></body></html>`;
}

test('a different domain retains its authorized choice and the checker detects wrong parent, wrong child and missing readback',
  { timeout: 35000 }, async t => {
    const { contract, externDir } = fixture(t);
    const opts = { externDir };
    const expected = { entryId: 12, pollId: 2 };
    const observed = await validateUi(contract, view(), opts);
    assert.deepEqual(observed.targets?.[0]?.input, expected);
    assert.equal(observed.targets[0].readback, true);
    const fromEmpty = await validateUi({ ...contract, scenarios: [contract.scenarios[0]] }, view(), opts);
    assert.deepEqual(fromEmpty.targets?.[0]?.input, { entryId: 3, pollId: 2 });
    assert.ok(fromEmpty.targets[0].afterSteps > 0);
    const diagnostics = [];
    for (const [options, wrong] of [[{ pollId: 'polls[0]._id' }, { entryId: 12, pollId: 1 }],
      [{ entryId: '13' }, { entryId: 13, pollId: 2 }]]) {
      await assert.rejects(validateUi(contract, view(options), opts), error => {
        assert.equal(error.code, 'UI_TARGET_INPUT');
        assert.deepEqual(error.diagnostic.expected, expected);
        assert.deepEqual(error.diagnostic.actual, wrong);
        diagnostics.push(error.diagnostic);
        return true;
      });
    }
    for (const after of ['item.remove()', "await aisep.query('viewOptions', { pollId: parent._id, _id: 22 }); item.remove()"]) {
      await assert.rejects(validateUi(contract, view({ after }), opts), error => {
        assert.equal(error.code, 'UI_TARGET_READBACK');
        diagnostics.push(error.diagnostic);
        return true;
      });
    }
    if (process.env.AISEP_IDENTITY_EVIDENCE === '1') {
      const out = new URL('../../../proposal/evidence/2026-12-23-workspace/identity/poll-ui-check.json', import.meta.url);
      writeFileSync(out, JSON.stringify({ modelCalls: 0, mode: 'isolated seeded UI checker with real Chrome and kernel',
        target: observed.targets[0], fromEmpty: fromEmpty.targets[0], diagnostics }, null, 2) + '\n');
    }
  });
