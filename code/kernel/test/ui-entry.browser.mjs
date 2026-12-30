import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import test from 'node:test';
import { generateUi } from '../gen/pipeline.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { validateUi } from '../ui-check.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const cases = new URL('../../../proposal/evidence/2026-12-23-intent-ui/studio/', import.meta.url);
function archived(name, request) {
  const base = new URL(`${name}/requests/${request}/`, cases);
  return {
    contract: JSON.parse(readFileSync(new URL('snapshot/contract.json', base), 'utf8')),
    html: readFileSync(new URL('generation/ui/index.html', base), 'utf8'),
  };
}

const options = { checkCreate: true };
const disabled = (command, actor) => error => {
  assert.equal(error.code, 'UI_ENTRY_DISABLED');
  assert.equal(error.diagnostic.code, error.code);
  assert.equal(error.diagnostic.command, command);
  assert.equal(error.diagnostic.actor, actor);
  return true;
};
const byCommand = (observed, command) => observed.entries.find(item => item.command === command);

test('the unchanged lab page has a blocked first action for an actual registrar identity', async () => {
  const { contract, html } = archived('lab', 'dc724071-1afe-46ef-8255-6f29aa9f531b');
  assert.equal((await validateUi(contract, html)).entries, undefined);
  await assert.rejects(validateUi(contract, html, options), disabled('registerInstrument', 'registrar-1'));
});

test('other archived domains have an actionable first form for the authorized role', async t => {
  for (const [name, request, command, actor] of [
    ['practice', '29346148-5f38-4ba5-bbc9-4a3e5de720f1', 'addPiece', 'user-1'],
    ['shipment', 'cca7f8a6-3a45-4e05-82be-c083abea5a3d', 'createOrder', 'order_taker-1'],
    ['expense', '97b82c3a-bf2c-469c-b4ff-b006c5e6f815', 'submitClaim', 'colleague-1'],
  ]) await t.test(name, async () => {
    const { contract, html } = archived(name, request);
    const observation = await validateUi(contract, html, options);
    assert.deepEqual(byCommand(observation, command), { command, actor, status: 'actionable' });
    assert.deepEqual(observation.commands, []);
  });
});

function entryPage(forms, script = '') {
  return `<!doctype html><html><head></head><body>
    <input aria-label="Filter another view">
    ${forms}
    <div id="records"></div>
    <script>
      (async () => {
        const caps = await aisep.caps();
        const { rows } = await aisep.query('own');
        for (const row of rows) {
          const item = document.createElement('p');
          item.dataset.aisepEntity = 'item';
          item.dataset.aisepId = row._id;
          document.getElementById('records').append(item);
        }
        ${script}
      })();
    </script>
  </body></html>`;
}

function numberForm(id, { controls = '', button = 'disabled', type = 'button' } = {}) {
  return `<form data-aisep-command="${id}">
    <label>Quantity<input type="number" name="qty" data-aisep-input="qty"></label>
    ${controls}
    <button type="${type}" ${button}>Save</button>
  </form>`;
}

function boundedContract() {
  const contract = example();
  Object.assign(contract.commands[0].input[0], { min: 4, max: 7 });
  return contract;
}

test('the check resolves two first actions with the same field and button labels by their own markers', async () => {
  const contract = boundedContract();
  contract.commands.push({ ...contract.commands[0], id: 'record' });
  const html = entryPage(numberForm('create', { button: '' }) + numberForm('record'), `
    if (!rows.length && caps.commands.some(op => op.id === 'record')) {
      const form = document.querySelector('[data-aisep-command="record"]');
      const input = form.querySelector('input');
      input.addEventListener('input', () => {
        if (input.valueAsNumber < 4 || input.valueAsNumber > 7) form.hidden = true;
      });
    } else {
      document.querySelector('[data-aisep-command="record"]').hidden = true;
    }
  `);
  await assert.rejects(validateUi(contract, html, options), disabled('record', 'member-1'));
});

test('a disabled UI for an unauthorized identity does not override the authorized page', async () => {
  const contract = boundedContract();
  contract.queries[0].roles = ['member', 'viewer'];
  const html = entryPage(numberForm('create'), `
    const permitted = caps.commands.some(op => op.id === 'create') && !rows.length;
    document.querySelector('button').disabled = !permitted;
  `);
  const result = await validateUi(contract, html, options);
  assert.deepEqual(result.entries, [{ command: 'create', actor: 'member-1', status: 'actionable' }]);
});

test('a kernel rejection is an observation even when capabilities list the command and inputs are valid', async () => {
  const contract = boundedContract();
  contract.commands[0].ensures = [false];
  const result = await validateUi(contract, entryPage(numberForm('create')), options);
  assert.equal(byCommand(result, 'create').reason, 'kernel-rejected');
});

test('a first action requiring an existing record is an observation', async () => {
  const contract = boundedContract();
  contract.commands[0].guard = ['exists', 'item', true];
  const result = await validateUi(contract, entryPage(numberForm('create')), options);
  assert.equal(byCommand(result, 'create').reason, 'unavailable');
});

test('native constraints must accept the test input before a disabled button can cause a correction', async () => {
  const contract = boundedContract();
  Object.assign(contract.commands[0].input[0], { min: 5, max: 5 });
  // The only legal contract value is 5, while the visible form requires at least two characters.
  const html = entryPage(`<form data-aisep-command="create">
    <input name="qty" inputmode="numeric" pattern="[0-9]{2,}" required>
    <button type="button" disabled>Save</button>
  </form>`);
  const result = await validateUi(contract, html, options);
  assert.equal(byCommand(result, 'create').reason, 'invalid-input');
});

test('a form with another unsatisfied native constraint is left for observation', async () => {
  const html = entryPage(numberForm('create', {
    controls: '<input name="confirmation" required hidden>',
    type: 'submit',
  }));
  const result = await validateUi(boundedContract(), html, options);
  assert.equal(byCommand(result, 'create').reason, 'invalid-input');
});

test('duplicated forms or fields and unmarked unrelated controls are observations', async t => {
  for (const [name, forms] of [
    ['two visible forms for the same action', numberForm('create') + numberForm('create', { button: '' })],
    ['two visible inputs for the same field', numberForm('create', { controls: '<input type="number" name="qty">' })],
    ['an unmarked disabled button with no demonstrated command binding', '<section><input type="number" name="qty"><button type="button" disabled>Clear</button></section>'],
  ]) await t.test(name, async () => {
    const result = await validateUi(boundedContract(), entryPage(forms), options);
    assert.equal(byCommand(result, 'create').reason, 'ambiguous-binding');
  });
});

test('an unmarked submit on the same native form makes the marked disabled button inconclusive', async () => {
  const html = entryPage(`<form>
    <input type="number" name="qty" data-aisep-input="qty">
    <button type="button" data-aisep-command="create" disabled>Save</button>
    <button type="submit">Submit form</button>
  </form>`);
  const result = await validateUi(boundedContract(), html, options);
  assert.equal(byCommand(result, 'create').reason, 'ambiguous-binding');
});

test('an alternate script-driven button beside a marked disabled control keeps the entry inconclusive', async () => {
  const html = entryPage(`<form>
    <input type="number" name="qty" data-aisep-input="qty">
    <button type="button" data-aisep-command="create" disabled>Save later</button>
    <button type="button" id="quick">Save now</button>
  </form>`, `
    document.getElementById('quick').onclick = () => aisep.command('create', { qty: Number(document.querySelector('[name=qty]').value) });
  `);
  const result = await validateUi(boundedContract(), html, options);
  assert.equal(byCommand(result, 'create').reason, 'ambiguous-binding');
});

test('a sample rejected by the visible field validation cannot trigger an entry correction', async () => {
  const html = entryPage(numberForm('create'), `
    const field = document.querySelector('[name=qty]');
    field.addEventListener('input', () => {
      const valid = field.valueAsNumber === 6;
      field.setAttribute('aria-invalid', String(!valid));
      document.querySelector('button').disabled = !valid;
    });
  `);
  const result = await validateUi(boundedContract(), html, options);
  assert.equal(byCommand(result, 'create').reason, 'invalid-input');
});

test('a form whose button enables after input settles is actionable', async () => {
  const html = entryPage(numberForm('create'), `
    const button = document.querySelector('button');
    document.querySelector('[name=qty]').addEventListener('input', () => {
      setTimeout(() => { button.disabled = false; }, 600);
    });
  `);
  const result = await validateUi(boundedContract(), html, options);
  assert.equal(byCommand(result, 'create').status, 'actionable');
});

test('a field that changes type during entry is left for observation', async () => {
  const html = entryPage(numberForm('create'), `
    document.querySelector('[name=qty]').addEventListener('focus', event => {
      event.target.type = 'file';
    });
  `);
  const result = await validateUi(boundedContract(), html, options);
  assert.equal(byCommand(result, 'create').status, 'observed');
});

test('the entry diagnostic fits the existing single UI correction using offline replies', async t => {
  const contract = boundedContract();
  const bad = entryPage(numberForm('create'));
  const good = entryPage(numberForm('create', { button: '' }));
  const calls = [];
  const result = await generateUi({
    contract, dir: dirname(tempFile(t)),
    inspect: (spec, html, opts) => validateUi(spec, html, { ...opts, ...options }),
    ask: async (stage, _prompt, data, retry) => {
      assert.equal(stage, 'ui');
      calls.push({ data, retry });
      return retry ? good : bad;
    },
  });
  assert.equal(result.attempts, 2);
  assert.equal(result.html, good);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].data.previousOutput, bad);
  assert.equal(calls[1].data.failure.code, 'UI_ENTRY_DISABLED');
  assert.equal(calls[1].data.failure.command, 'create');
});

function scoringArchive() {
  return archived('points-r5-live', '28772d21-5002-42e1-93c4-8e5c8b9ab832');
}

function stallFirstScore(html, buttons) {
  for (const [button, available] of buttons) {
    const check = `${button}.disabled=busy||!${available}||locked;`;
    assert.ok(html.includes(check), check);
    html = html.replace(check, `${button}.disabled=(ready&&!row)||busy||!${available}||locked;`);
  }
  return html;
}

test('points-r5 cannot record a first point when both visible zero-input entries stay disabled', async () => {
  const { contract, html } = scoringArchive();
  const stalled = stallFirstScore(html, [['btnL', 'okL'], ['btnR', 'okR']]);
  for (const [id, command, scores] of [
    ['scorer-1', 'scoreLeftStart', [1, 0]],
    ['scorer-2', 'scoreRightStart', [0, 1]],
  ]) {
    const actor = { id, roles: ['scorer'] };
    using fresh = openKernel(contract);
    assert.deepEqual(fresh.query('currentGame', actor), { status: 'ok', rows: [] });
    assert.equal(fresh.command(command, actor, {}).status, 'ok');
    const [row] = fresh.query('currentGame', actor).rows;
    assert.deepEqual([row.scoreLeft, row.scoreRight], scores);
  }
  const unchecked = await validateUi(contract, stalled);
  assert.deepEqual(unchecked.commands, []);
  await assert.rejects(validateUi(contract, stalled, options), disabled('scoreLeftStart', 'scorer-1'));
});

test('the unmodified points-r5 has two first score entries and needs no correction', async () => {
  const { contract, html } = scoringArchive();
  const observation = await validateUi(contract, html, options);
  assert.equal(byCommand(observation, 'scoreLeftStart').status, 'actionable');
  assert.equal(byCommand(observation, 'scoreRightStart').status, 'actionable');
  assert.deepEqual(observation.commands, []);
});

test('one usable first score keeps the other side disabled as an observation', async () => {
  const { contract, html } = scoringArchive();
  const stalled = stallFirstScore(html, [['btnL', 'okL']]);
  const observation = await validateUi(contract, stalled, options);
  assert.equal(byCommand(observation, 'scoreRightStart').status, 'actionable');
  assert.equal(byCommand(observation, 'scoreLeftStart').status, 'observed');
});

function zeroContract() {
  const contract = example();
  contract.entities[0].fields[0].default = 0;
  contract.commands[0].input = [];
  contract.commands[0].effects[0].set.qty = 1;
  return contract;
}

function zeroPage(controls, script) {
  return entryPage(controls, script).replace('<input aria-label="Filter another view">', '');
}

const zeroButton = '<section><button id="start" type="button" data-aisep-command="create" disabled>Start</button></section>';
const zeroHandler = "document.getElementById('start').onclick = () => aisep.command('create', {});";

test('an allowed reset that only writes the empty-state defaults needs no correction', async () => {
  const contract = zeroContract();
  contract.commands[0].id = 'reset';
  contract.commands[0].effects[0].set.qty = 0;
  const actor = { id: 'member-1', roles: ['member'] };
  using empty = openKernel(contract);
  assert.deepEqual(empty.query('own', actor).rows, []);
  assert.equal(empty.command('reset', actor, {}).status, 'ok');
  assert.equal(empty.query('own', actor).rows[0].qty, 0);

  const observation = await validateUi(contract, zeroPage(
    zeroButton.replace('="create"', '="reset"').replace('>Start<', '>Reset<'),
    zeroHandler.replace("'create'", "'reset'"),
  ), options);
  assert.equal(byCommand(observation, 'reset').reason, 'no-first-result');
});

test('clearing an empty queue can write a visible receipt without being a first business action', async () => {
  const contract = zeroContract();
  const [receipt] = contract.commands;
  receipt.id = 'clearQueue';
  receipt.guard = ['eq', ['count', 'pending', true], 0];
  contract.commands = [receipt];
  contract.entities.push({ id: 'pending', fields: [{ id: 'active', type: 'boolean', default: true }] });
  contract.queries.push({ ...contract.queries[0], id: 'queue', entity: 'pending', fields: ['_id', 'active'] });
  const actor = { id: 'member-1', roles: ['member'] };
  using empty = openKernel(contract);
  assert.deepEqual(empty.query('queue', actor).rows, []);
  assert.equal(empty.command('clearQueue', actor, {}).status, 'ok');
  assert.equal(empty.query('own', actor).rows[0].qty, 1);
  assert.deepEqual(empty.query('queue', actor).rows, []);

  const html = zeroPage(zeroButton.replace('="create"', '="clearQueue"').replace('>Start<', '>Clear queue<'),
    `${zeroHandler.replace("'create'", "'clearQueue'")} await aisep.query('queue', {});`);
  const observation = await validateUi(contract, html, options);
  assert.equal(byCommand(observation, 'clearQueue').reason, 'no-first-result');
});

test('a separate usable entry, disclosure, or required choice makes a disabled zero-input button inconclusive', async t => {
  for (const [name, controls, script] of [
    ['separate quick entry', '<section><button id="other" type="button">Quick start</button></section>',
      "document.getElementById('other').onclick = () => aisep.command('create', {});"],
    ['disclosure', '<details><summary>More options</summary><button id="other" type="button">Quick start</button></details>',
      "document.getElementById('other').onclick = () => aisep.command('create', {});"],
    ['choice', '<label>Mode<select id="mode"><option value="">Choose</option><option>Standard</option></select></label>',
      "document.getElementById('mode').onchange = () => { document.getElementById('start').disabled = false; };"],
  ]) await t.test(name, async () => {
    const html = zeroPage(zeroButton + controls, zeroHandler + script);
    const observation = await validateUi(zeroContract(), html, options);
    assert.equal(byCommand(observation, 'create').reason, 'other-entry-unproven');
  });
});

test('a script-driven clickable tile elsewhere makes the grey zero-input button inconclusive', async () => {
  const html = zeroPage(`${zeroButton}<section><div id="tile">Quick start</div></section>`, `${zeroHandler}
    document.getElementById('tile').addEventListener('click', () => aisep.command('create', {}));
  `);
  const observation = await validateUi(zeroContract(), html, options);
  assert.equal(byCommand(observation, 'create').reason, 'other-entry-unproven');
});

test('a disabled zero-input button covered by an overlay is insufficient for a correction', async () => {
  const overlay = '<div style="position:fixed;inset:0;z-index:500;background:#fff">Loading</div>';
  const result = await validateUi(zeroContract(), zeroPage(zeroButton + overlay, zeroHandler), options);
  assert.equal(byCommand(result, 'create').reason, 'interaction-unproven');
});

test('a zero-input command can be rejected by the kernel after capabilities are ready', async () => {
  const contract = zeroContract();
  contract.commands[0].ensures = [false];
  const result = await validateUi(contract, zeroPage(zeroButton, zeroHandler), options);
  assert.equal(byCommand(result, 'create').reason, 'kernel-rejected');
});

test('a zero-input command requiring data before it can run stays unavailable', async () => {
  const contract = zeroContract();
  contract.commands[0].guard = ['exists', 'item', true];
  const result = await validateUi(contract, zeroPage(zeroButton, zeroHandler), options);
  assert.equal(byCommand(result, 'create').reason, 'unavailable');
});

test('a zero-input command disabled only for an unentitled identity needs no correction', async () => {
  const contract = zeroContract();
  contract.queries[0].roles = ['member', 'viewer'];
  const html = zeroPage(zeroButton, `${zeroHandler}
    document.getElementById('start').disabled = !caps.commands.some(op => op.id === 'create');
  `);
  const result = await validateUi(contract, html, options);
  assert.deepEqual(result.entries, [{ command: 'create', actor: 'member-1', status: 'actionable' }]);
});

test('another role can start its own record while the member still has no usable first entry', async () => {
  const contract = zeroContract();
  contract.queries[0].roles = ['member', 'viewer'];
  contract.commands.push({ ...structuredClone(contract.commands[0]), id: 'startReview', roles: ['viewer'] });
  const html = zeroPage(`${zeroButton}
    <section><button id="review" type="button" data-aisep-command="startReview">Start review</button></section>`, `${zeroHandler}
    const review = document.getElementById('review');
    review.onclick = () => aisep.command('startReview', {});
    review.hidden = !caps.commands.some(op => op.id === 'startReview');
    document.getElementById('start').hidden = !caps.commands.some(op => op.id === 'create');
  `);
  await assert.rejects(validateUi(contract, html, options), disabled('create', 'member-1'));
});

test('a zero-input button that enables after initialization remains actionable', async () => {
  const html = zeroPage(zeroButton, `${zeroHandler}
    setTimeout(() => { document.getElementById('start').disabled = false; }, 650);
  `);
  const result = await validateUi(zeroContract(), html, options);
  assert.equal(byCommand(result, 'create').status, 'actionable');
});

test('score entry uses the existing single correction only when neither first point is possible', async t => {
  const { contract, html } = scoringArchive();
  const left = ['btnL', 'okL'], right = ['btnR', 'okR'];
  for (const [label, buttons, attempts] of [
    ['both entries blocked', [left, right], 2],
    ['right entry works', [left], 1],
  ]) await t.test(label, async sub => {
    const stalled = stallFirstScore(html, buttons);
    const corrections = [];
    const result = await generateUi({
      contract, dir: dirname(tempFile(sub)),
      inspect: (spec, page, opts) => validateUi(spec, page, { ...opts, ...options }),
      ask: async (stage, _prompt, data, retry) => {
        assert.equal(stage, 'ui');
        if (!retry) return stalled;
        corrections.push(data.failure);
        return html;
      },
    });
    assert.equal(result.attempts, attempts);
    assert.equal(corrections.length, attempts - 1);
    if (attempts === 2) {
      assert.equal(corrections[0].code, 'UI_ENTRY_DISABLED');
      assert.equal(corrections[0].command, 'scoreLeftStart');
      assert.equal(result.html, html);
    } else {
      assert.equal(result.html, stalled);
    }
  });
});
