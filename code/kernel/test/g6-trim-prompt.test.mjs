import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';
import { openKernel } from '../runtime/runtime.mjs';

const roles = ['writer'];
const actor = { id: 'writer-a', roles };
const makeContract = guard => ({
  version: 'rdl-k/1', roles, sources: [{ id: 'request', text: 'Keep text records.' }],
  entities: [{ id: 'item', fields: [{ id: 'text', type: 'text', required: true }] }],
  commands: [{ id: 'add', roles, sources: ['request'], input: [{ id: 'text', type: 'text', required: true }], guard,
    effects: [{ op: 'insert', entity: 'item', set: { text: ['input', 'text'] } }], modifies: ['item.text'], ensures: [] }],
  queries: [{ id: 'list', roles, sources: ['request'], entity: 'item', input: [], where: true, fields: ['_id', 'text'] }],
  invariants: [], scenarios: [], gaps: [],
});

test('assembled independent expectation prompt contains only the supported conditional trim guidance', async t => {
  const root = tmpdir();
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'prompt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stop = new Error('CAPTURED');
  let prompt;
  await assert.rejects(verifyExpectations({ dir, candidate: { contract: makeContract(true) },
    sources: [{ text: 'Keep text records.' }], ask: async (_stage, text) => { prompt = text; throw stop; },
  }), error => error === stop);
  assert.match(prompt, /rdl-k\/1 支持 \["trim"/u);
  assert.doesNotMatch(prompt, /不含\s*trim|不支持\s*trim|严禁构造纯空格/u);
});

test('trimmed nonempty is opt-in and rejection preserves existing data and valid surrounding spaces', () => {
  const guarded = makeContract(['gt', ['len', ['trim', ['input', 'text']]], 0]);
  using strict = openKernel(guarded);
  for (const text of ['', '   ', '\u00a0\u0085\u3000']) {
    assert.equal(strict.command('add', actor, { text }).code, 'GUARD');
    assert.deepEqual(strict.query('list', actor).rows, []);
  }
  assert.equal(strict.command('add', actor, { text: '  useful  ' }).status, 'ok');
  assert.equal(strict.query('list', actor).rows[0].text, '  useful  ');
  using permissive = openKernel(makeContract(true));
  assert.equal(permissive.command('add', actor, { text: '   ' }).status, 'ok');
  assert.equal(permissive.query('list', actor).rows[0].text, '   ');
});
