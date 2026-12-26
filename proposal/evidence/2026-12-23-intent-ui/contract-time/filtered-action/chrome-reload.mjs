import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { openKernel } from '../../../../../code/kernel/runtime/runtime.mjs';

const origin = 'http://filtered-action.invalid';
const take = (caps, id) => caps.commands.find(command => command.id === id).ids;

function probePage() {
  const board = document.querySelector('main');
  const parent = Number(location.pathname.split('/').at(-1));
  async function render() {
    const caps = await aisep.caps();
    const list = await aisep.query('viewSlots', { pollId: parent });
    const leave = caps.commands.find(command => command.id === 'leaveSlot').ids;
    const join = caps.commands.find(command => command.id === 'joinSlot').ids;
    const queries = caps.queries.map(query => query.id);
    const personal = queries.includes('readOwnSelectedSlotIds');
    const readback = personal ? await aisep.query('readOwnSelectedSlotIds', { pollId: parent }) : null;
    const mine = personal ? readback.rows.map(row => row._id)
      : queries.includes('resolveSelectedSlot') ? leave : undefined;
    const controls = list.rows.map(row => {
      const record = document.createElement('button');
      const command = join.includes(row._id) ? 'joinSlot' : leave.includes(row._id) ? 'leaveSlot' : undefined;
      record.dataset.id = row._id;
      record.dataset.count = row.count;
      record.dataset.selected = mine ? String(mine.includes(row._id)) : 'unknown';
      record.disabled = !command;
      record.textContent = row.label;
      if (command) record.onclick = async () => {
        const result = await aisep.command(command, { slotId: row._id });
        if (result.status !== 'ok') throw new Error(result.code);
        await render();
      };
      return record;
    });
    board.replaceChildren(...controls);
    board.dataset.readSource = personal ? 'own-query' : mine ? 'cancel-capability' : 'unknown';
  }
  render();
}

export async function checkBrowser({ scratchPath, variants, now, alice, bob, selectParent }) {
  const localRequire = createRequire(new URL('../../../../../code/package.json', import.meta.url));
  const { chromium } = localRequire('playwright');
  const context = await chromium.launchPersistentContext(join(scratchPath, 'chrome-profile'), {
    headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    serviceWorkers: 'block', acceptDownloads: false,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
  });
  try {
    await context.setOffline(true);
    const client = readFileSync(new URL('../../../../../code/kernel/client/aisep-client.js', import.meta.url), 'utf8');
    const html = '<!doctype html><html lang="zh"><title>离线刷新探针</title><main></main>' +
      '<script src="/aisep-client.js"></script><script src="/probe.js"></script></html>';
    const checked = [];
    for (const { name, contract, scoped: bound, personal } of variants) {
      const requests = [];
      const filename = join(scratchPath, name + '.sqlite');
      async function openPage(identity, parent) {
        const page = await context.newPage();
        await page.route('**/*', async route => {
          const request = route.request();
          const { origin: host, pathname, searchParams } = new URL(request.url());
          if (host !== origin) return route.abort();
          if (/^\/selected\/\d+$/.test(pathname)) {
            return route.fulfill({ contentType: 'text/html', body: html,
              headers: { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'" } });
          }
          if (pathname === '/aisep-client.js') return route.fulfill({ contentType: 'application/javascript', body: client });
          if (pathname === '/probe.js') return route.fulfill({ contentType: 'application/javascript', body: '(' + probePage.toString() + ')();' });
          using kernel = openKernel(contract, { filename, now });
          const selected = Number(new URL(request.frame().url()).pathname.split('/').at(-1));
          const actor = bound ? selectParent(kernel, identity, selected).actor : identity;
          assert.ok(actor);
          if (pathname === '/api/caps') {
            const caps = kernel.caps(actor);
            requests.push({ actor: identity.id, selected, pathname, join: take(caps, 'joinSlot'), leave: take(caps, 'leaveSlot') });
            return route.fulfill({ json: caps });
          }
          const id = pathname.split('/').at(-1);
          if (pathname.startsWith('/api/q/')) {
            const input = { pollId: Number(searchParams.get('pollId')) };
            const result = kernel.query(id, actor, input);
            requests.push({ actor: identity.id, selected, id, input, result });
            return route.fulfill({ json: result });
          }
          if (pathname.startsWith('/api/cmd/') && request.method() === 'POST') {
            const input = request.postDataJSON();
            const result = kernel.command(id, actor, input);
            requests.push({ actor: identity.id, selected, id, input, result });
            return route.fulfill({ json: result });
          }
          return route.abort();
        });
        await page.goto(origin + '/selected/' + parent);
        return page;
      }
      async function state(page) {
        await page.locator('main[data-read-source] > button').first().waitFor();
        return page.locator('main').evaluate(main => ({ source: main.dataset.readSource,
          rows: Array.from(main.querySelectorAll('button'), button => ({ id: Number(button.dataset.id),
            count: Number(button.dataset.count), selected: button.dataset.selected, disabled: button.disabled }))
            .sort((a, b) => a.id - b.id) }));
      }
      const alicePage = await openPage(alice, 1);
      const beforeReload = await state(alicePage);
      await alicePage.reload();
      const afterReload = await state(alicePage);
      assert.deepEqual(afterReload, beforeReload);
      const bobPage = await openPage(bob, 1);
      const bobAfter = await state(bobPage);
      const aliceOther = await openPage(alice, 2);
      const aliceOtherBefore = await state(aliceOther);
      let aliceOtherReloaded;
      if (bound) {
        assert.equal(afterReload.source, personal ? 'own-query' : 'cancel-capability');
        assert.deepEqual(afterReload.rows.map(row => row.selected), ['true', 'false']);
        assert.deepEqual(bobAfter.rows.map(row => row.selected), ['false', 'true']);
        assert.deepEqual(aliceOtherBefore.rows.map(row => row.selected), ['true', 'false']);
        await aliceOther.locator('[data-id="4"]').click();
        await aliceOther.locator('[data-id="4"][data-selected="true"]').waitFor();
        await aliceOther.reload();
        aliceOtherReloaded = await state(aliceOther);
        assert.deepEqual(aliceOtherReloaded.rows, [
          { id: 3, count: 1, selected: 'true', disabled: false },
          { id: 4, count: 1, selected: 'true', disabled: false },
        ]);
        await alicePage.reload();
        assert.deepEqual(await state(alicePage), afterReload);
        await bobPage.reload();
        assert.deepEqual(await state(bobPage), bobAfter);
      } else {
        for (const sight of [afterReload, bobAfter, aliceOtherBefore]) {
          assert.equal(sight.source, 'unknown');
          assert.ok(sight.rows.every(row => row.selected === 'unknown' && row.disabled));
        }
      }
      const writes = requests.filter(record => record.id === 'joinSlot' || record.id === 'leaveSlot');
      assert.deepEqual(writes, bound ? [{ actor: alice.id, selected: 2, id: 'joinSlot',
        input: { slotId: 4 }, result: { status: 'ok', id: 4 } }] : []);
      checked.push({ name, beforeReload, afterReload, bobAfter, aliceOtherBefore, aliceOtherReloaded, requests });
      await Promise.all([alicePage.close(), bobPage.close(), aliceOther.close()]);
    }
    writeFileSync(new URL('chrome-reload.json', import.meta.url), JSON.stringify({
      browser: context.browser()?.version(), mode: 'Chrome offline, intercepted origin, lab probe, real SQLite', checked,
    }, null, 2) + '\n');
  } finally {
    await context.close();
  }
}
