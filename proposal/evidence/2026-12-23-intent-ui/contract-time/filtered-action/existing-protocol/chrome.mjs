import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createKernelHttp } from '../../../../../../code/kernel/http.mjs';

function probePage() {
  const parent = document.querySelector('select');
  const list = document.querySelector('main');
  let revision = 0;
  async function render() {
    const mine = ++revision;
    list.removeAttribute('data-parent');
    list.replaceChildren();
    const pollId = Number(parent.value);
    const caps = await aisep.caps();
    const summary = await aisep.query('viewSlots', { pollId });
    const canReadOwn = caps.queries.some(query => query.id === 'readMySlotIds');
    const own = canReadOwn ? await aisep.query('readMySlotIds', { pollId }) : null;
    if (mine !== revision) return;
    const checked = own ? new Set(own.rows.map(row => row._id)) : null;
    const capability = id => new Set(caps.commands.find(command => command.id === id).ids);
    const join = capability('joinSlot');
    const leave = capability('leaveSlot');
    const buttons = summary.rows.map(row => {
      const button = document.createElement('button');
      const command = join.has(row._id) ? 'joinSlot' : leave.has(row._id) ? 'leaveSlot' : undefined;
      button.dataset.id = row._id;
      button.dataset.selected = checked ? String(checked.has(row._id)) : 'unknown';
      button.dataset.action = command ?? '';
      button.disabled = !command;
      button.textContent = row.label + ' · ' + row.count;
      if (command) button.addEventListener('click', async () => {
        await aisep.command(command, { slotId: button.dataset.id, pollId: String(pollId) });
        await render();
      });
      return button;
    });
    list.replaceChildren(...buttons);
    list.dataset.parent = pollId;
  }
  aisep.query('listPolls').then(({ rows }) => {
    for (const row of rows) parent.add(new Option(row.title, row._id));
    parent.addEventListener('change', render);
    parent.dataset.ready = 'yes';
  });
}

export async function checkBrowser({ scratch, B, D, restricted, actors, now }) {
  const localRequire = createRequire(new URL('../../../../../../code/package.json', import.meta.url));
  const { chromium } = localRequire('playwright');
  const uiFile = join(scratch, 'probe.html');
  writeFileSync(uiFile, '<!doctype html><html lang="zh"><head><title>筛选试验</title></head>' +
    '<body><label>父对象 <select><option value="">选择</option></select></label><main></main>' +
    '<script>(' + probePage.toString() + ')();</script></body></html>');
  const context = await chromium.launchPersistentContext(join(scratch, 'chrome-profile'), {
    headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    serviceWorkers: 'block', acceptDownloads: false,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--no-proxy-server'],
  });
  let allowedOrigin;
  try {
    context.setDefaultTimeout(8000);
    await context.route('**/*', route => new URL(route.request().url()).origin === allowedOrigin
      ? route.continue() : route.abort());
    const results = {};
    for (const [name, spec] of Object.entries({ B, D, restricted })) {
      const app = createKernelHttp({ contract: spec, filename: join(scratch, name + '.sqlite'), uiFile, actors, now });
      try {
        await app.listen(0);
        const origin = allowedOrigin = app.url();
        async function openPage(identity) {
          const cookie = app.sessionCookie(identity);
          await context.clearCookies();
          await context.addCookies([{ url: origin, name: 'aisep_session', value: cookie.split('=')[1] }]);
          const page = await context.newPage();
          await page.goto(origin);
          return page;
        }
        const frame = page => page.frameLocator('iframe');
        async function select(page, pollId) {
          await frame(page).locator('select[data-ready="yes"]').selectOption(String(pollId));
        }
        function readVisible(page, pollId) {
          return frame(page).locator(`main[data-parent="${pollId}"]`).evaluate(main =>
            Array.from(main.querySelectorAll('button'), button => ({ id: Number(button.dataset.id),
              selected: button.dataset.selected, action: button.dataset.action, disabled: button.disabled }))
              .sort((a, b) => a.id - b.id));
        }
        const selected = states => states.filter(row => row.selected === 'true').map(row => row.id);
        const member = await openPage(actors.alice);
        await select(member, 1);
        const p1 = await readVisible(member, 1);
        const response = await context.request.get(origin + '/api/caps');
        assert.equal(response.status(), 200);
        const caps = await response.json();
        const rawJoinIds = caps.commands.find(command => command.id === 'joinSlot').ids;
        await member.reload();
        await select(member, 1);
        assert.deepEqual(await readVisible(member, 1), p1);
        const result = results[name] = { rawJoinIds, aliceP1: p1 };
        async function expectRejection(input, code) {
          const response = await context.request.post(origin + '/api/cmd/joinSlot', { data: input });
          assert.equal(response.status(), 403);
          const body = await response.json();
          assert.deepEqual(body, { status: 'denied', code, ruleId: 'joinSlot' });
          return { input, result: body };
        }
        if (name === 'B') {
          assert.deepEqual(rawJoinIds, []);
          assert.ok(p1.every(row => row.disabled && row.selected === 'unknown'));
        } else {
          assert.deepEqual(selected(p1), [1]);
          assert.deepEqual(rawJoinIds, name === 'D' ? [2, 3] : [2]);
          assert.deepEqual(p1.map(row => [row.id, row.action]), [[1, 'leaveSlot'], [2, 'joinSlot']]);
        }
        if (name === 'D') {
          const parentCaps = await context.request.get(origin + '/api/caps?pollId=1');
          assert.equal(parentCaps.status(), 200);
          assert.deepEqual(await parentCaps.json(), caps);
          result.queryArgumentLeavesCapsUnchanged = true;
          result.mixedParent = await expectRejection({ slotId: 3, pollId: 1 }, 'GUARD');
          await select(member, 2);
          const p2 = await readVisible(member, 2);
          assert.deepEqual(p2.map(row => [row.id, row.action]), [[3, 'joinSlot'], [4, 'leaveSlot']]);
          const [post] = await Promise.all([
            member.waitForResponse(response => new URL(response.url()).pathname === '/api/cmd/joinSlot'),
            frame(member).locator('button[data-id="3"]').click(),
          ]);
          assert.equal(post.status(), 200);
          assert.deepEqual(post.request().postDataJSON(), { slotId: 3, pollId: 2 });
          result.post = { sent: post.request().postDataJSON(), returned: await post.json() };
          await frame(member).locator('button[data-id="3"][data-selected="true"]').waitFor();
          await member.reload();
          await select(member, 2);
          result.aliceP2AfterClickAndReload = await readVisible(member, 2);
          assert.deepEqual(selected(result.aliceP2AfterClickAndReload), [3, 4]);
          await select(member, 1);
          assert.deepEqual(await readVisible(member, 1), p1);
        }
        if (name === 'restricted') {
          const parents = await frame(member).locator('select option').evaluateAll(options => options.map(option => option.value));
          assert.deepEqual(parents, ['', '1']);
          async function queryHidden(query, queryString) {
            const read = await context.request.get(origin + `/api/q/${query}?${queryString}`);
            assert.equal(read.status(), 200);
            const body = await read.json();
            assert.deepEqual(body, { status: 'ok', rows: [] });
            return body;
          }
          result.deniedParent = { parents, view: await queryHidden('viewSlots', 'pollId=2'),
            resolver: await queryHidden('resolveReadableSlotId', 'slotId=4'),
            own: await queryHidden('readMySlotIds', 'pollId=2'),
            submit: await expectRejection({ slotId: 4, pollId: 2 }, 'TARGET') };
        }
        await member.close();
        if (name !== 'B') {
          const bob = await openPage(actors.bob);
          const pollId = name === 'restricted' ? 2 : 1;
          await select(bob, pollId);
          result.bob = await readVisible(bob, pollId);
          assert.deepEqual(selected(result.bob), name === 'restricted' ? [4] : [2]);
          await bob.close();
        }
      } finally {
        await app.close();
      }
    }
    writeFileSync(new URL('chrome.json', import.meta.url), JSON.stringify({
      browser: context.browser()?.version(), mode: 'isolated Chrome on loopback and unchanged kernel HTTP/client', results,
    }, null, 2) + '\n');
    console.log('Chrome passed existing HTTP/client capabilities, click, reload and private parent reads');
  } finally {
    await context.close();
  }
}
