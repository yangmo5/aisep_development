import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { trialFormAgent } from '../../shared/studio/kernel-drafts.js';

test('the Studio query bridge displays only returned actor fields and leaves query and command data intact', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
  catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') return t.skip('Playwright not on NODE_PATH.');
    throw error;
  }
  const executablePath = process.env.CHROME_PATH ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ headless:true, executablePath });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const row = { _id:1, author:'member-1', _createdBy:'member-1', body:'member-1' };
  const origin = 'https://aisep-trial.invalid';
  const app = `<main></main><script type="module">
    import { mountKernelTrial } from '/code/shared/studio/kernel-trial.js';
    import { trialPeople } from '/code/studio-prototype/src/trial-people.mjs';
    const actors = ['member-1', 'member-2'].map(id => ({id, roles:['member']}));
    const contract = { roles:['member'], commands:[{ id:'write' }],
      entities:[{ id:'Entry', fields:[{ id:'author', type:'actor' }, { id:'body', type:'text' }] }],
      queries:[{ id:'list', entity:'Entry', fields:Object.keys(${JSON.stringify(row)}) }] };
    const kernel = { session:'test', actors, current:{ number:1, contract } };
    window.commands = [];
    window.mount = enable => {
      window.host?.destroy();
      window.host = mountKernelTrial({ root:document.querySelector('main'), kernel, base:'/trial', tr:zh => zh,
        project:'test', onReference() {}, ...(enable && { actorNames:new Map(trialPeople(kernel, true).map(p => [p.id, p.name])) }),
        api:async (_url, {body}) => body.method === 'command' ? (commands.push(body), { status:'ok', input:body.input })
          : body.input.denied ? { status:'error', code:'ROLE' }
          : { status:'ok', rows:body.input.empty ? [] : [${JSON.stringify(row)}] } });
    };
    window.mount(true);
  </script>`;
  const prototype = `<script>(${trialFormAgent})([])</script><article data-aisep-entity="Entry" data-aisep-id="1">
    <span id="author" data-aisep-field="author">member-1</span>
    <span id="body" data-aisep-field="body">member-1</span>
    <span id="wrong-value" data-aisep-field="author"> member-1</span>
    <span id="non-leaf" data-aisep-field="author"><b>member-1</b></span>
    <form><span id="form-label" data-aisep-field="author">member-1</span><input value="member-1"></form>
  </article>
  <article id="other" data-aisep-entity="Entry" data-aisep-id="2"><span data-aisep-field="author">member-1</span></article>
  <button id="write" type="button">Write</button>
  <script src="/code/kernel/client/aisep-client.js"></script>
  <script>window.replies = []; window.addEventListener('message', ({data}) => {
    if (data?.type === 'aisep:response') replies.push(data);
  }); document.querySelector('#write').addEventListener('click', async () => {
    window.writeResult = await aisep.command('write', { author:'member-1' });
  });</script>`;
  await page.route(`${origin}/**`, route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType:'text/html', body:app });
    if (pathname === '/trial/kernel-frame') return route.fulfill({ contentType:'text/html', body:prototype });
    if (pathname.startsWith('/code/')) {
      const file = new URL(`../../..${pathname}`, import.meta.url);
      return route.fulfill({ contentType:'application/javascript', body:readFileSync(file, 'utf8') });
    }
    return route.abort();
  });
  await page.goto(origin);
  const getFrame = async () => (await page.locator('iframe').elementHandle()).contentFrame();
  const frame = await getFrame();
  await frame.waitForFunction(() => window.aisep && window.replies);
  await page.getByTestId('kernel-frame-loading').waitFor({ state:'detached' });
  assert.deepEqual(await frame.evaluate(() => aisep.query('list')), { status:'ok', rows:[row] });
  const [reply] = await frame.evaluate(() => replies);
  assert.deepEqual(reply.actorAliases, { entity:'Entry', entries:['author', '_createdBy'].map(field => ({
    id:1, field, value:'member-1', name:'林夏',
  })) });
  assert.equal(await frame.locator('#author').textContent(), '林夏');
  for (const id of ['body', 'non-leaf', 'form-label', 'other']) assert.equal(await frame.locator(`#${id}`).textContent(), 'member-1');
  assert.equal(await frame.locator('#wrong-value').textContent(), ' member-1');
  assert.equal(await frame.locator('input').inputValue(), 'member-1');
  await frame.evaluate(() => document.querySelector('article').insertAdjacentHTML('beforeend',
    '<span id="creator" data-aisep-field="_createdBy">member-1</span>'));
  await frame.waitForFunction(() => document.querySelector('#creator').textContent === '林夏');
  assert.equal(await frame.evaluate(async () => {
    try { await aisep.command('write', { author:'member-1' }); } catch (error) { return error.code; }
  }), 'UI_INTERACTION_REQUIRED');
  assert.equal(await page.evaluate(() => window.commands.length), 0);
  await frame.locator('#write').click();
  await frame.waitForFunction(() => window.writeResult);
  assert.deepEqual(await frame.evaluate(() => window.writeResult), { status:'ok', input:{ author:'member-1' } });
  assert.equal(await page.evaluate(() => window.commands.length), 1);
  assert.equal(await frame.evaluate(async () => {
    try { await aisep.query('list', { denied:true }); } catch (error) { return error.code; }
  }), 'ROLE');
  assert.equal(await frame.evaluate(() => replies.slice(1).some(reply => Object.hasOwn(reply, 'actorAliases'))), false);
  await frame.evaluate(() => { document.querySelector('article').dataset.aisepId = '3'; });
  await frame.waitForFunction(() => document.querySelector('#author').textContent === 'member-1');
  await frame.evaluate(() => { document.querySelector('article').dataset.aisepId = '1'; });
  await frame.waitForFunction(() => document.querySelector('#author').textContent === '林夏');
  await frame.evaluate(() => aisep.query('list', { empty:true }));
  assert.equal(await frame.locator('#author').textContent(), 'member-1');

  await page.evaluate(() => window.mount(false));
  const legacy = await getFrame();
  await legacy.waitForFunction(() => window.aisep && window.replies);
  assert.deepEqual(await legacy.evaluate(() => aisep.query('list')), { status:'ok', rows:[row] });
  assert.equal(await legacy.evaluate(() => Object.hasOwn(replies[0], 'actorAliases')), false);
  assert.equal(await legacy.locator('#author').textContent(), 'member-1');
});
