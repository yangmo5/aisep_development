import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { prototypeHtml } from '../client/page.mjs';

const client = readFileSync(new URL('../client/aisep-client.js', import.meta.url), 'utf8');
const { chromium } = createRequire(import.meta.url)('playwright');

test('selection uses secure randomness on loopback and ordinary HTTP, and rejects stale picks without writing',
  { timeout: 30000 }, async t => {
    const body = `<!doctype html><html><body>
      <article data-aisep-entity="item" data-aisep-id="1"><button id="first" type="button">First</button></article>
      <article data-aisep-entity="item" data-aisep-id="2"><button id="second" type="button">Second</button></article>
      <script>window.writes=0; for (const button of document.querySelectorAll('button'))
        button.addEventListener('click', () => { window.writes++; fetch('/write', {method:'POST'}); });</script>
    </body></html>`;
    const frameHtml = prototypeHtml(body, `<script>${client}</script>`);
    const host = `<iframe id="frame" sandbox="allow-scripts" src="/frame"></iframe><script>
      window.picks=[];window.checks=[];addEventListener('message', e=>{
        if(e.data?.type==='aisep:picked') picks.push(e.data);
        if(e.data?.type==='aisep:pick-check-result') checks.push(e.data);
      });</script>`;
    let writes = 0;
    const server = createServer((req, res) => {
      if (req.method !== 'GET') writes++;
      res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8' });
      res.end(req.url === '/frame' ? frameHtml : host);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const port = server.address().port;
    const executablePath = process.env.CHROME_PATH ||
      (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
    const browser = await chromium.launch({ channel:'chrome', headless:true, executablePath,
      args:['--no-proxy-server', '--host-resolver-rules=MAP selection.test 127.0.0.1'] });
    t.after(() => browser.close());
    for (const [hostname, secure] of [['selection.test', false], ['127.0.0.1', true]]) {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://${hostname}:${port}/`);
      const frame = page.frameLocator('#frame');
      await frame.locator('#first').waitFor();
      const capabilities = await frame.locator('body').evaluate(() => ({
        secure:isSecureContext, uuid:typeof crypto.randomUUID, random:typeof crypto.getRandomValues,
      }));
      assert.equal(capabilities.secure, secure);
      assert.equal(capabilities.uuid, secure ? 'function' : 'undefined');
      assert.equal(capabilities.random, 'function');
      const pick = async (selector, count) => {
        await page.evaluate(() => document.querySelector('#frame').contentWindow.postMessage({type:'aisep:pick',active:true}, '*'));
        await frame.locator('article[tabindex="0"]').first().waitFor();
        await frame.locator(selector).click();
        await page.waitForFunction(count => picks.length === count, count, { timeout:2000 });
        return page.evaluate(() => picks.at(-1));
      };
      let seq = 0;
      const valid = async token => {
        const expected = ++seq;
        await page.evaluate(({ token, seq }) => document.querySelector('#frame').contentWindow.postMessage({type:'aisep:pick-check', token, seq}, '*'), { token, seq:expected });
        await page.waitForFunction(seq => checks.some(item => item.seq === seq), expected);
        return page.evaluate(seq => checks.find(item => item.seq === seq).valid, expected);
      };
      const first = await pick('#first', 1);
      assert.equal(first.entity, 'item');
      assert.equal(first.id, 1);
      assert.equal(first.uiElement.cssPath, '#first');
      assert.match(first.uiElement.pickToken, secure
        ? /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
        : /^[0-9a-f]{32}$/iu);
      assert.equal(await valid(first.uiElement.pickToken), true);
      assert.equal(await valid('wrong'), false);
      const second = await pick('#second', 2);
      assert.equal(second.id, 2);
      assert.notEqual(second.uiElement.pickToken, first.uiElement.pickToken);
      assert.equal(await valid(first.uiElement.pickToken), false);
      assert.equal(await valid(second.uiElement.pickToken), true);
      await frame.locator('body').evaluate(() => {
        const duplicate = document.createElement('button'); duplicate.id = 'second'; document.body.append(duplicate);
      });
      assert.equal(await valid(second.uiElement.pickToken), false);
      await frame.locator('body').evaluate(() => document.querySelectorAll('#second')[1].remove());
      assert.equal(await valid(second.uiElement.pickToken), true);
      await frame.locator('#second').evaluate(element => { element.style.display = 'none'; });
      assert.equal(await valid(second.uiElement.pickToken), false);
      await frame.locator('#second').evaluate(element => { element.style.display = ''; });
      assert.equal(await valid(second.uiElement.pickToken), true);
      if (secure) {
        await frame.locator('body').evaluate(() => {
          Object.defineProperty(crypto, 'randomUUID', { value:() => { throw new Error('unavailable'); }, configurable:true });
        });
        const fallback = await pick('#first', 3);
        assert.match(fallback.uiElement.pickToken, /^[0-9a-f]{32}$/u);
        assert.equal(await valid(fallback.uiElement.pickToken), true);
        assert.equal(await valid(second.uiElement.pickToken), false);
        await frame.locator('body').evaluate(() => {
          Object.defineProperty(crypto, 'randomUUID', { value:undefined, configurable:true });
          Object.defineProperty(crypto, 'getRandomValues', { value:undefined, configurable:true });
        });
        const failed = await pick('#first', 4);
        assert.equal(failed.error, 'RANDOM_UNAVAILABLE');
        assert.equal(failed.uiElement, undefined);
        assert.equal(await valid(fallback.uiElement.pickToken), false);
        await frame.locator('body').evaluate(() => { delete crypto.randomUUID; delete crypto.getRandomValues; });
        const recovered = await pick('#first', 5);
        assert.equal(await valid(recovered.uiElement.pickToken), true);
      }
      await frame.locator('#second').evaluate(element => element.remove());
      assert.equal(await valid(second.uiElement.pickToken), false);
      assert.equal(await frame.locator('body').evaluate(() => window.writes), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
    assert.equal(writes, 0);
  });
