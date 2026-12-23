import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { tempFile } from './database.mjs';
import { example, alice, bob } from './example.mjs';

function candidate() {
  const spec = example();
  spec.scenarios = [
    {
      id: 'add',
      sources: ['request'],
      steps: [{ actor: alice, command: 'create', input: { qty: 4 }, expect: { status: 'ok', id: 1 } }],
    },
  ];
  return spec;
}
const html = '<html><body>private page</body></html>';
const checks = {
  scenarios: [
    {
      id: 'privateScenario',
      sources: ['s1'],
      steps: [
        { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
        { actor: bob, query: 'own', expect: { status: 'ok', rows: [] } },
      ],
    },
  ],
};
function trial(t, replies) {
  const dir = dirname(tempFile(t));
  const open = () =>
    createKernelTrial(dir, {
      inspect: async () => ({ controls: [] }),
      modelClient: {
        async chat() {
          assert.ok(replies.length, 'the summary must not request a model call');
          const value = replies.shift();
          if (value instanceof Error) throw value;
          return {
            content: typeof value === 'string' ? value : JSON.stringify(value),
            usage: { total_tokens: 10 },
          };
        },
      },
    });
  return open;
}

test('stage evidence preserves the pre-correction count, actual changed operation and checked page without raw payloads', async (t) => {
  const broken = candidate(),
    fixed = candidate(),
    later = candidate();
  broken.queries[0].where = true;
  later.sources.push({ id: 'next', text: '最多九件。' });
  later.commands[0].guard = ['lte', ['input', 'qty'], 9];
  const replies = [broken, checks, fixed, 'invalid HTML', html, later, checks];
  const open = trial(t, replies);
  let app = open();
  t.after(() => app.close());
  const first = await app.submit({ requestId: 'first', text: broken.sources[0].text });
  assert.equal(first.result.verification.passed, 1);
  assert.deepEqual(app.view().kernel.current.startEvidence,{unreachable:[],emptyWrites:1,seeded:0});
  assert.deepEqual(first.result.stageSummary, {
    uiAttempts: 2,
    alignment: {
      passed: 0,
      total: 1,
      disputed: [{ group: 'queries', id: 'own', role: 'member', expected: { rows: 0 }, actual: { rows: 1 } }],
      changed: [{ group: 'queries', id: 'own' }],
    },
  });
  app.close();
  app = open();
  assert.deepEqual(app.turns()[0].result.stageSummary, first.result.stageSummary);
  const preview = await app.submit({ requestId: 'second', text: later.sources[1].text });
  app.action({ method: 'discard', session: app.view().kernel.session });
  assert.deepEqual(preview.result.stageSummary, { uiAttempts: 0 });
  assert.equal(replies.length, 0);
});

test('a rejected correction is not presented as an applied change', async (t) => {
  const broken = candidate();
  broken.queries[0].where = true;
  const open = trial(t, [broken, checks, {}, html]),
    app = open();
  t.after(() => app.close());
  const turn = await app.submit({ requestId: 'first', text: broken.sources[0].text });
  assert.ok(turn.result.verification.revisionError);
  assert.deepEqual(turn.result.stageSummary, {
    uiAttempts: 1,
    alignment: {
      passed: 0,
      total: 1,
      disputed: [{ group: 'queries', id: 'own', role: 'member', expected: { rows: 0 }, actual: { rows: 1 } }],
    },
  });
});


test('explicit UI recovery preserves the independent checks and changes made before interruption', async (t) => {
  const broken = candidate();
  broken.queries[0].where = true;
  const open = trial(t, [broken, checks, candidate(), new Error('offline'), html]);
  const text = broken.sources[0].text;
  let app = open();
  await assert.rejects(app.submit({ requestId: 'first', text }), { code: 'VIEW_INTERRUPTED' });
  app.close();
  app = open();
  t.after(() => app.close());
  const recovered = await app.submit({ requestId: 'next', text });
  assert.equal(recovered.result.stageSummary.alignment?.passed, 0);
  assert.deepEqual(recovered.result.stageSummary.alignment.changed, [{ group: 'queries', id: 'own' }]);
  assert.equal(recovered.result.verification.passed, 1);
  assert.equal(recovered.result.trialWork.calls, 1);
});
