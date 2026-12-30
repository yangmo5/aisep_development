// Interactive, synthetic, one-project Studio run. It never submits automatically
// on restart; commands and resulting browser/network evidence are recorded.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { build } from '../../../../code/studio-prototype/node_modules/esbuild/lib/main.js';
import { chromium } from '../../../../code/node_modules/playwright/index.mjs';
import { readStudioConfig } from '../../../../code/studio-config.mjs';
import { resolveModelConfig } from '../../../../code/server/model.mjs';
import { createApp } from '../../../../code/server/index.mjs';
import { configureTrialBackend } from '../../../../code/server/core/trial-backend-storage.mjs';

if (!process.argv.includes('--live')) throw new Error('Explicit --live is required.');
const root = import.meta.dirname, sample = join(root, 'studio');
const dataRoot = join(root, 'isolated-data', 'studio'), profile = join(root, 'isolated-data', 'home');
const text = /^## 用户首轮原话\s*\n\s*\n(.+)$/mu.exec(readFileSync(join(root, 'frozen-case.md'), 'utf8'))?.[1];
if (!text || !existsSync(join(root, 'first-high', 'result.json'))) throw new Error('Frozen case and first sample required.');
const { options } = readStudioConfig({ frontend:'react', overrides:{ dataDir:dataRoot, port:0 } });
const config = resolveModelConfig(options.env);
let official = false;
try { official = /^(?:api\.)?deepseek\.com$/iu.test(new URL(config.baseUrl).hostname); } catch { /* no live route */ }
if (!config.apiKey || !official || !/^deepseek-/iu.test(config.model)) {
  console.log('SKIPPED: no configured direct DeepSeek client; no request sent.');
  process.exit(0);
}
mkdirSync(sample, { recursive:true });
for (const dir of [dataRoot, profile, join(profile, 'Local'), join(profile, 'Roaming')]) mkdirSync(dir, { recursive:true });
const originalFetch = globalThis.fetch;
let wire = readdirSync(sample).filter(name => /^wire-\d+\.json$/u.test(name)).length;
globalThis.fetch = async (url, init) => {
  let n;
  if (typeof init?.body === 'string' && init?.headers?.Authorization) {
    const { model, messages, reasoning_effort, thinking, response_format, max_tokens, temperature, seed } = JSON.parse(init.body);
    n = String(++wire).padStart(2, '0');
    writeFileSync(join(sample, `wire-${n}.json`), JSON.stringify({ model, messages, reasoning_effort, thinking,
      response_format, max_tokens, temperature, seed }, null, 2) + '\n', { flag:'wx' });
    console.log(`MODEL_CALL ${n} effort=${reasoning_effort ?? thinking?.type ?? 'default'}`);
  }
  const response = await originalFetch(url, init);
  if (n) {
    try {
      const value = await response.clone().json();
      writeFileSync(join(sample, `wire-${n}-response.json`), JSON.stringify({ status:response.status, id:value.id,
        usage:value.usage, finish:value.choices?.[0]?.finish_reason }, null, 2) + '\n', { flag:'wx' });
    } catch { /* preserve unknown usage instead of guessing */ }
  }
  return response;
};
const app = createApp({ ...options, dataRoot, port:0, orchestration:true,
  env:{ ...options.env, AISEP_TITLE_MODE:'local', USERPROFILE:profile, LOCALAPPDATA:join(profile,'Local'), APPDATA:join(profile,'Roaming') } });
let browser, context;
try {
  const identityFile = join(sample, 'project.json');
  let project;
  if (existsSync(identityFile)) project = JSON.parse(readFileSync(identityFile, 'utf8'));
  else {
    project = app.store.createProject({ title:'合成设备预约', titleSource:'user' });
    configureTrialBackend(app.store.projectDir(project.id), 'kernel');
    writeFileSync(identityFile, JSON.stringify({ id:project.id }, null, 2) + '\n', { flag:'wx' });
  }
  await app.listen({ port:0 });
  const studio = resolve(root, '../../../../code/studio-prototype');
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true, platform:'browser',
    outdir:'assets', write:false, minify:true, loader:{ '.woff2':'dataurl' } });
  const assets = new Map(outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType:item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body:Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType:'text/html; charset=utf-8', body:readFileSync(join(studio,'index.html'),'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') });
  browser = await chromium.launch({ channel:'chrome', headless:true, args:['--disable-background-networking','--disable-sync'] });
  context = await browser.newContext({ locale:'zh-CN', viewport:{ width:1440, height:900 }, serviceWorkers:'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== app.baseUrl) return route.abort();
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status:204 });
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  let httpSequence = readdirSync(sample).filter(name => /^http-\d+\.json$/u.test(name)).length;
  const saveHttp = value => writeFileSync(join(sample, `http-${String(++httpSequence).padStart(3, '0')}.json`),
    JSON.stringify(value, null, 2) + '\n', { flag:'wx' });
  page.on('request', request => {
    if (request.method() === 'POST' && /\/requirement-space\/(?:conversation|kernel)$/u.test(new URL(request.url()).pathname)) {
      saveHttp({ event:'request', at:new Date().toISOString(),
        path:new URL(request.url()).pathname.split('/').at(-1), body:request.postDataJSON() });
    }
  });
  page.on('response', async response => {
    const request = response.request();
    if (request.method() === 'POST' && /\/requirement-space\/(?:conversation|kernel)$/u.test(new URL(response.url()).pathname)) {
      try { saveHttp({ event:'response', at:new Date().toISOString(),
        path:new URL(response.url()).pathname.split('/').at(-1), request:request.postDataJSON(),
        status:response.status(), body:await response.json() }); } catch { /* an interrupted response remains unknown */ }
    }
  });
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  const editor = page.getByRole('textbox', { name:'对话', exact:true });
  await editor.waitFor();
  console.log(`READY Chrome=${browser.version()} project=${project.id} port=${app.port}`);
  const frame = () => page.frameLocator('iframe[data-kernel-frame]');
  const shot = async name => {
    if (!/^[a-z0-9-]+$/u.test(name)) throw new Error('invalid screenshot name');
    await page.screenshot({ path:join(sample, name + '.png') });
  };
  const state = async () => {
    const base = `${app.baseUrl}/api/projects/${project.id}/requirement-space`;
    const conversation = await (await originalFetch(base + '/conversation')).json();
    const workbench = await (await originalFetch(base + '/workbench')).json();
    writeFileSync(join(sample, 'conversation.json'), JSON.stringify(conversation, null, 2) + '\n');
    writeFileSync(join(sample, 'workbench.json'), JSON.stringify(workbench, null, 2) + '\n');
    const turn = conversation.turns?.at(-1);
    console.log('TURN ' + JSON.stringify({ status:turn?.status, requestId:turn?.requestId,
      questions:(turn?.result?.intake ?? turn?.result?.clarification)?.questions,
      message:turn?.result?.message, error:turn?.result?.unimplemented?.code,
      current:workbench.kernel?.current?.number, preview:workbench.kernel?.preview?.number }));
  };
  const waitSettled = async () => {
    await page.waitForFunction(() => Boolean(document.querySelector('.k-questions,.k-error,iframe[data-kernel-frame]')) &&
      !document.querySelector('[data-testid="kernel-cancel-wait"]'), null, { timeout:300000 });
    await state();
  };
  const submitAndWait = async button => {
    const response = page.waitForResponse(item => item.request().method() === 'POST' &&
      new URL(item.url()).pathname.endsWith('/requirement-space/conversation'), { timeout:360000 });
    await button.click();
    await response;
    await page.waitForTimeout(100);
    await waitSettled();
  };
  const lines = createInterface({ input:process.stdin, crlfDelay:Infinity });
  for await (const line of lines) {
    try {
      const cmd = JSON.parse(line);
      if (cmd.do === 'start') {
        const marker = join(sample, 'first-submitted');
        if (existsSync(marker)) throw new Error('first submission already attempted');
        await editor.fill(text);
        await shot('01-input');
        writeFileSync(marker, new Date().toISOString() + '\n', { flag:'wx' });
        await submitAndWait(page.getByRole('button', { name:'发送', exact:true }));
        await shot('02-first-result');
      } else if (cmd.do === 'answer') {
        if (!Array.isArray(cmd.answers) || cmd.answers.some(a => typeof a !== 'string' || !a.trim())) throw new Error('answers required');
        for (let i=0; i<cmd.answers.length; i++) {
          const card = page.locator('.k-questions');
          await card.getByRole('button', { name:'自己填写', exact:true }).click();
          await card.getByRole('textbox', { name:'自定义回答', exact:true }).fill(cmd.answers[i]);
          if (i < cmd.answers.length - 1) await card.getByRole('button', { name:'下一题', exact:true }).click();
        }
        await shot('03-real-answers');
        await submitAndWait(page.locator('.k-questions').getByRole('button', { name:'提交回答', exact:true }));
        await shot('04-answer-result');
      } else if (cmd.do === 'state') await state();
      else if (cmd.do === 'snapshot') {
        await state();
        const data = await frame().locator('body').evaluate(body => {
          const doc = body.ownerDocument;
          return { text:doc.body?.innerText, controls:[...doc.querySelectorAll('input,select,textarea,button')].map(el => ({
            tag:el.tagName, type:el.type, name:el.name, text:el.innerText, value:el.value,
            label:el.labels?.[0]?.innerText, disabled:el.disabled,
            options:el.tagName === 'SELECT' ? [...el.options].map(option => ({ value:option.value, text:option.text })) : undefined,
          })) };
        });
        writeFileSync(join(sample, 'frame-snapshot.json'), JSON.stringify(data, null, 2) + '\n');
        console.log('FRAME ' + JSON.stringify(data));
      } else if (cmd.do === 'actor') {
        const values = await page.getByTestId('kernel-actor').locator('option').evaluateAll(items => items.map(item => item.value));
        const index = values.indexOf(cmd.value);
        if (index < 0) throw new Error('identity not available');
        await page.locator('.k-people > button').click();
        await page.locator('.k-people .dropdown button').nth(index).click();
        await page.waitForFunction(value => document.querySelector('[data-testid="kernel-actor"]')?.value === value, cmd.value);
      }
      else if (cmd.do === 'fill') await frame().locator(cmd.selector).fill(cmd.value);
      else if (cmd.do === 'select') await frame().locator(cmd.selector).selectOption(cmd.value);
      else if (cmd.do === 'click') await frame().locator(cmd.selector).click();
      else if (cmd.do === 'waitText') await frame().getByText(cmd.text, { exact:cmd.exact === true }).first().waitFor();
      else if (cmd.do === 'shot') await shot(cmd.name);
      else if (cmd.do === 'quit') { lines.close(); process.stdin.destroy(); break; }
      else throw new Error('unknown command');
      console.log('COMMAND_DONE ' + cmd.do);
    } catch (error) {
      console.log('COMMAND_FAILED ' + (error?.code ?? error?.message?.split('\n')[0] ?? 'UNKNOWN'));
    }
  }
} finally {
  globalThis.fetch = originalFetch;
  await context?.close(); await browser?.close(); await app.close();
}
