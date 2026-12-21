import { exampleExpectations } from './expectation-simulation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createApp } from '../../agent-v1/server/index.mjs';
import { tempFile } from './database.mjs';

// A small independent view for exercising the sandbox bridge, including capture before a row action.
const sample = `<html><head></head><body><section data-aisep-command="post"><input name="body"><button id="save">发布</button></section>
<section data-aisep-command="filter"><input name="body" id="filter"></section>
<input type="password" id="password"><input type="text" autocomplete="one-time-code" id="otp"><ul></ul><script>
const field=document.querySelector('input');
async function render(){
 const {rows}=await aisep.query('feed');
 const list=document.querySelector('ul');list.replaceChildren();
 for (const r of rows){const li=document.createElement('li'); li.dataset.aisepId=r._id;li.dataset.aisepEntity='message';
 const button=document.createElement('button');button.textContent=r.body;
 button.onclick=()=>aisep.command('post',{body:'不应执行'});li.append(button);list.append(li);}
}
document.querySelector('#save').onclick=async()=>{await aisep.command('post',{body:field.value});field.value='';};
aisep.onChange(render);render();</script></body></html>`;

// A restored draft arrives through a cross-frame message after the field is mounted.
async function restored(field, expected) {
  const deadline=performance.now()+5000;
  while (performance.now()<deadline) {
    if (await field.inputValue()===expected) return;
    await field.evaluate(el=>new Promise(resolve=>el.ownerDocument.defaultView.requestAnimationFrame(()=>resolve())));
  }
  assert.equal(await field.inputValue(),expected);
}

test('desktop Studio uses the real shell, trial bridge, keyboard selection, switching, reload and reset without model calls', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const dataRoot = dirname(tempFile(t));
  const contract = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url)));
  const mismatch = exampleExpectations(contract);
  mismatch.scenarios[0].sources=['s3'];
  mismatch.scenarios[0].steps[1].expect.rows[0].body = '分歧样本';
  const responses = [JSON.stringify({ decisions: [{ text: '谁能发？', options: ['任何人都能发，所有人立即可见。','仅成员'], reason:'公开交流' }] }), JSON.stringify(contract), JSON.stringify(mismatch), JSON.stringify(contract), sample];
  let count = 0;
  const independent=Promise.withResolvers();
  const app = createApp({ dataRoot, newTrialBackend: 'kernel', engine: 'v2', loadEnv:false,
    modelClient: { chat: async () => {
      if (count===2) await independent.promise;
      return { content: responses[count++], usage: { total_tokens: 10 } };
    } } });
  await app.listen();
  t.after(() => app.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(app.baseUrl + '/?lang=zh-CN');
    await page.getByTestId('studio-start-input').waitFor();
    assert.equal((await page.locator('.studio-brand').innerText()).trim(), 'AISEP');
    assert.equal(await page.locator('.studio-brand svg').count(), 0);
    assert.equal(await page.locator('.studio-rail').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(247, 247, 245)');
    assert.ok((await page.locator('.studio-hero').boundingBox()).x < 300);
    await page.getByTestId('studio-start-input').fill('我想做一个轻量的留言板软件。');
    await page.getByTestId('studio-start-submit').click();
    await page.getByTestId('studio-intake-card').getByRole('radio').first().check();
    assert.equal(await page.locator('.studio-clarification').evaluate(el => getComputedStyle(el).boxShadow), 'none');
    const empty = await page.locator('.kernel-empty').boundingBox();
    assert.ok(empty.y < 160);
    assert.equal(await page.locator('.studio-send').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(28, 25, 23)');
    const review = page.getByTestId('studio-review-open');
    assert.ok(await review.isDisabled());
    await page.getByTestId('studio-intake-submit').press('Enter');
    try {
      const live=page.locator('.studio-work-live');
      await live.getByText('正在根据原话设计独立检查').waitFor();
      assert.match(await live.locator('time').innerText(),/^\d{2}:\d{2}$/u);
    } finally {independent.resolve();}
    const iframe = page.frameLocator('iframe[data-kernel-frame]');
    const editor=iframe.locator('section[data-aisep-command=post] input');
    await editor.fill('未提交草稿');
    const receipt=page.locator('.studio-work-receipt').filter({hasText:'独立检查通过'});
    await receipt.locator('summary').click();
    assert.match(await receipt.innerText(),/回放或模拟.*4 次.*40 tokens/);
    assert.match(await receipt.innerText(),/修正业务规则/);
    await receipt.locator('summary').click();
    await iframe.locator('#filter').fill('保留另一组同名字段');
    await iframe.locator('#password').fill('sample-private');
    await iframe.locator('#otp').fill('sample-otp');
    await page.getByTestId('kernel-actor').selectOption('guest-2');
    await iframe.locator('section[data-aisep-command=post] input').waitFor();
    assert.equal(await iframe.locator('section[data-aisep-command=post] input').inputValue(), '');
    await page.getByTestId('kernel-actor').selectOption('guest-1');
    await iframe.locator('section[data-aisep-command=post] input').waitFor();
    await restored(editor,'未提交草稿');
    await page.reload();
    const reloadedIframe = page.frameLocator('iframe[data-kernel-frame]');
    await restored(reloadedIframe.locator('#filter'),'保留另一组同名字段');
    assert.equal(await iframe.locator('#password').inputValue(),'');
    assert.equal(await iframe.locator('#otp').inputValue(),'');
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)), /sample-private|sample-otp/);
    await reloadedIframe.locator('section[data-aisep-command=post] input').waitFor();
    await restored(editor,'未提交草稿');
    await reloadedIframe.locator('section[data-aisep-command=post] input').fill('试填一笔');
    await reloadedIframe.locator('#save').click();
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(count, 5);
    const warning = page.locator('[data-kernel-current] [data-kernel-disagreements]');
    await warning.waitFor();
    assert.match(await warning.innerText(),/规则未对齐/);
    assert.match(await warning.innerText(),/任何人都能发/);
    await warning.locator('summary').click();
    assert.match(await warning.innerText(),/分歧样本/);
    assert.match(await warning.innerText(),/第 2 步/);
    await page.getByTestId('kernel-select').click();
    await iframe.getByText('试填一笔').press('Enter');
    await page.locator('#studio-trial-reference').getByText(/试填一笔/).waitFor();
    await page.getByTestId('kernel-actor').selectOption('guest-2');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await iframe.locator('#filter').inputValue(), '');
    await page.getByTestId('kernel-actor').selectOption('guest-1');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await editor.inputValue(),'');
    assert.equal(await iframe.locator('#filter').inputValue(),'保留另一组同名字段');
    await page.getByTestId('kernel-actor').selectOption('guest-2');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await page.locator('#studio-trial-reference').textContent(), '');
    await page.reload();
    await warning.waitFor();
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await iframe.locator('li').count(), 1);
    assert.ok(await review.isEnabled(),'an adopted working version can be reviewed');
    const dialog = page.getByTestId('kernel-export-review');
    const path = app.store.projectDir(new URL(page.url()).searchParams.get('project'))+'/exports';
    await review.click();
    await dialog.locator('table').waitFor();
    assert.match(await dialog.innerText(),/V1/);
    assert.match(await dialog.innerText(),/规则未对齐/);
    assert.match(await dialog.innerText(),/[a-f0-9]{64}/);
    assert.ok(!existsSync(path));
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.ok(!existsSync(path));
    assert.equal(count,5);
    await iframe.getByText('试填一笔').waitFor();
    await review.press('Enter');
    await page.getByTestId('kernel-export-confirm').click();
    await dialog.getByText('node tests/acceptance.mjs').waitFor();
    assert.equal(readdirSync(path).length,1);
    await dialog.getByRole('button',{name:'返回原型'}).click();
    await iframe.getByText('试填一笔').waitFor();
    await page.getByTestId('kernel-reset').click();
    await page.getByTestId('kernel-confirm-reset').press('Enter');
    await iframe.locator('section[data-aisep-command=post] input').waitFor();
    await iframe.getByText('试填一笔').waitFor({ state: 'hidden' });
    await page.getByTestId('kernel-actor').selectOption('guest-1');
    await editor.waitFor();
    assert.equal(await iframe.locator('#filter').inputValue(),'');
    await page.locator('[data-kernel-current] > details > summary').first().click();
    assert.equal(count, 5);
    assert.deepEqual(errors, []);
  } catch (e) {
    t.diagnostic(JSON.stringify(errors));
    t.diagnostic((await page.locator('body').innerText()).slice(-700));
    throw e;
  }
});
