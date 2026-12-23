import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { validateUi } from '../ui-check.mjs';
import { example } from './example.mjs';

const options = { checkCreate: true };
const archives = new URL('../../../proposal/evidence/2026-12-23-workspace/visual/second/', import.meta.url);

for (const [location, code, command, actor] of [
  ['recovery/practice-fence', 'UI_ENTRY_NATIVE_SUBMIT', 'addPiece', 'user-1'],
  ['runs/score', 'UI_ENTRY_UNBOUND', 'scoreLeftStart', 'scorer-1'],
]) test(`the archived ${location} first click identifies ${code}`, async () => {
  const archive = new URL(`${location}/snapshot/`, archives);
  const contract = JSON.parse(readFileSync(new URL('contract.json', archive), 'utf8'));
  const html = readFileSync(new URL('ui/index.html', archive), 'utf8');
  await assert.rejects(validateUi(contract, html, options), error => {
    assert.equal(error.code, code);
    assert.equal(error.diagnostic.code, code);
    assert.equal(error.diagnostic.command, command);
    assert.equal(error.diagnostic.actor, actor);
    return true;
  });
});

function page(controls, action) {
  return `<!doctype html><html><head></head><body>
    <section>${controls}</section><div id="rows"></div>
    <script>
      (async () => {
        await aisep.caps();
        const { rows } = await aisep.query('own');
        for (const row of rows) {
          const item = document.createElement('p');
          item.dataset.aisepEntity = 'item';
          item.dataset.aisepId = row._id;
          item.textContent = row.qty;
          document.getElementById('rows').append(item);
        }
        ${action}
      })();
    </script>
  </body></html>`;
}

function zeroInputContract() {
  const contract = example();
  contract.entities[0].fields[0].default = 0;
  contract.commands[0].input = [];
  contract.commands[0].effects[0].set.qty = 1;
  return contract;
}

test('a delegated first click that opens a confirmation step stays an observation', async () => {
  const html = page(`
    <button id="start" type="button" data-aisep-command="create"><span>Start</span></button>
    <dialog id="review"><button id="confirm" type="button">Confirm</button></dialog>`, `
    window.addEventListener('click', event => {
      if (event.target.closest('#start')) document.getElementById('review').showModal();
      if (event.target.closest('#confirm')) aisep.command('create', {});
    });
  `);
  const result = await validateUi(zeroInputContract(), html, options);
  assert.deepEqual(result.entries, [{ command: 'create', actor: 'member-1', status: 'observed', reason: 'screen-changed' }]);
  assert.deepEqual(result.commands, []);
});

test('the sandbox warning alone cannot rule out a slower script-driven submission', async () => {
  const html = page(`<form id="entry" data-aisep-command="create">
    <input type="number" name="qty" required>
    <button id="save" type="submit">Save</button>
  </form>`, `
    const write = () => aisep.command('create', { qty: document.querySelector('[name=qty]').valueAsNumber }).catch(() => {});
    document.getElementById('entry').onsubmit = event => { event.preventDefault(); write(); };
    document.getElementById('save').onclick = () => setTimeout(write, 1000);
  `);
  const result = await validateUi(example(), html, options);
  assert.deepEqual(result.entries, [{ command: 'create', actor: 'member-1', status: 'observed', reason: 'activation-unproven' }]);
  assert.deepEqual(result.commands, []);
});

test('a native submit button with delegated async activation can reach only the blocked write route', async t => {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const launch = chromium.launch.bind(chromium);
  const aborted = [], responses = [];
  t.mock.method(chromium, 'launch', async options => {
    const browser = await launch(options);
    const newPage = browser.newPage.bind(browser);
    t.mock.method(browser, 'newPage', async options => {
      const page = await newPage(options);
      page.on('requestfailed', request => {
        if (request.method() === 'POST') aborted.push(new URL(request.url()).pathname);
      });
      page.on('response', response => {
        if (response.request().method() === 'POST') responses.push(response.url());
      });
      return page;
    });
    return browser;
  });
  const html = page(`<form>
    <input type="number" name="qty" data-aisep-input="qty" required>
    <button id="save" type="submit" data-aisep-command="create"><span>Save</span></button>
  </form>`, `
    document.addEventListener('click', async event => {
      if (!event.target.closest('#save')) return;
      event.preventDefault();
      await new Promise(resolve => setTimeout(resolve, 75));
      const qty = document.querySelector('[name=qty]').valueAsNumber;
      await aisep.command('create', { qty }).catch(() => {});
    });
  `);
  const result = await validateUi(example(), html, options);
  assert.deepEqual(result.entries, [{ command: 'create', actor: 'member-1', status: 'actionable' }]);
  assert.deepEqual(result.commands, []);
  assert.deepEqual(aborted, ['/api/cmd/create']);
  assert.deepEqual(responses, []);
});

test('a direct property click handler remains actionable', async () => {
  const html = page('<button id="start" type="button" data-aisep-command="create">Start</button>', `
    document.getElementById('start').onclick = () => aisep.command('create', {}).catch(() => {});
  `);
  const result = await validateUi(zeroInputContract(), html, options);
  assert.deepEqual(result.entries, [{ command: 'create', actor: 'member-1', status: 'actionable' }]);
  assert.deepEqual(result.commands, []);
});

test('a marked custom button stays observed when the activation path is not classified', async () => {
  const html = page(`
    <div data-aisep-command="create">
      <input name="qty" data-aisep-input="qty" type="number" required>
      <span id="start" role="button" tabindex="0">Start</span>
    </div>`, `
    document.getElementById('start').addEventListener('click', () => aisep.command('create', {
      qty: Number(document.querySelector('[name=qty]').value),
    }).catch(() => {}));
  `);
  const result = await validateUi(example(), html, options);
  assert.deepEqual(result.entries, [{ command: 'create', actor: 'member-1', status: 'observed', reason: 'unsupported-activation' }]);
  assert.deepEqual(result.commands, []);
});
