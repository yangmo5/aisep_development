import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { prototypeHtml } from '../client/page.mjs';

const client = readFileSync(new URL('../client/aisep-client.js', import.meta.url),'utf8');
const html = prototypeHtml(`<!doctype html><html lang="zh-CN"><head></head><body>
  <div data-aisep-command="create">
    <div><label for="qty">数量</label><input id="qty" data-aisep-input="qty" name="legacy" type="number" max="10" aria-describedby="unit"><span id="unit">份</span></div>
    <input id="title" type="text" name="qty" max="10">
    <div data-aisep-command="other"><input id="other" type="number" name="qty" max="15"></div>
  </div>
  <input id="outside" type="number" name="qty" min="2" max="8">
  <div data-aisep-command="absent"><input id="absent" type="number" name="qty" max="77"></div>
  <script>aisep.caps()</script></body></html>`, `<script>${client}</script>`);

test('the shared page client refreshes scoped integer constraints after edits and late rendering without losing values', async t => {
  let chromium;
  try { ({chromium} = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  page.setDefaultTimeout(3000);
  let requests = 0, limit = {min:1,max:4};
  const op = (id,qty) => ({id,input:[{id:'qty',type:'integer'}],bounds:{qty}});
  await page.route('**/*', route => {
    if (route.request().url().endsWith('/api/caps')) {
      requests++;
      return route.fulfill({json:{commands:[op('create',limit), op('other',{min:1,max:16})]}});
    }
    return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
  });
  await page.goto('http://localhost/');
  const qty = page.getByLabel('数量',{exact:true});
  await page.locator('#qty[max="4"]').waitFor();
  assert.equal(await qty.getAttribute('min'),'1');
  for (const [id, max] of Object.entries({title:10,other:16,outside:8,absent:77})) assert.equal(await page.locator('#'+id).getAttribute('max'),String(max));
  await qty.fill('5');
  const hint = page.locator('[data-aisep-range]:visible');
  assert.match(await hint.innerText(),/1.*4/u);
  assert.equal(await qty.evaluate(el=>el.validity.rangeOverflow),true);
  assert.equal(await qty.getAttribute('aria-describedby'),`unit ${await hint.getAttribute('id')}`);
  await page.evaluate(async()=>{ const caps=await aisep.caps();caps.commands[0].bounds.qty.max=100; });
  await page.evaluate(() => {
    const el=document.createElement('input'); el.id='later'; el.name='qty'; el.type='number'; el.max='40';
    document.querySelector('[data-aisep-command]').append(el);
  });
  await page.locator('#later[max="4"]').waitFor();
  assert.equal(await hint.count(),1);
  assert.equal(await qty.inputValue(),'5');
  await qty.fill('4');assert.equal(await hint.count(),0);
  await page.evaluate(()=>document.documentElement.lang='en');limit={max:3};
  await page.evaluate(()=>aisep.caps());
  assert.match(await hint.innerText(),/at most 3/i);
  assert.equal(await qty.getAttribute('min'),null);
  limit={};await page.evaluate(()=>aisep.caps());
  assert.equal(await qty.getAttribute('max'),null);
  assert.equal(await qty.getAttribute('aria-describedby'),'unit');
  assert.equal(await qty.inputValue(),'4');assert.equal(await hint.count(),0);
  assert.equal(await page.locator('#later').getAttribute('max'),null);
  assert.equal(requests,4);
});
