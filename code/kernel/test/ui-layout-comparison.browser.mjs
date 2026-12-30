import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startTrial } from '../gen/change.mjs';
import { generateUi } from '../gen/pipeline.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const evidenceDir = process.env.AISEP_LAYOUT_EVIDENCE;
const evidence = [];
after(() => {
  if (evidenceDir) {
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(join(evidenceDir, 'chrome-comparisons.json'), JSON.stringify(evidence, null, 2) + '\n');
  }
});

const button = '<button type="button">Save</button>';
const field = '<input name="qty" data-aisep-input="qty" aria-label="Quantity">';
const baselineCss = 'form { display: flex; align-items: center; gap: 16px; }';
function page({ css = '', action = button, marker = 'data-aisep-command="create"', params = '{}' } = {}) {
  return `<!doctype html><html><head><style>${baselineCss}${css}</style></head><body>
    <form ${marker}>${field}${action}</form><div id="sample"></div>
    <script>
      (async () => {
        const { rows } = await aisep.query('own', ${params});
        if (!rows.length) return;
        const sample = document.getElementById('sample');
        sample.dataset.aisepEntity = 'item';
        sample.dataset.aisepId = rows[0]._id;
        sample.textContent = 'synthetic-row-content-only';
      })();
    </script></body></html>`;
}

async function draw(t, html, { previous = { contract: example(), html: page() }, contract = example(),
  request = 'Change only the page styling', label = t.name } = {}) {
  const dir = dirname(tempFile(t));
  let replies = 0;
  const view = await generateUi({ contract, previous, dir, uiRequested: true, request,
    ask(stage) {
      assert.equal(stage, 'ui');
      replies++;
      return html;
    } });
  assert.equal(replies, 1);
  assert.equal(view.attempts, 1);
  const { display } = JSON.parse(readFileSync(join(dir, 'ui-check.json'), 'utf8'));
  evidence.push({ case: label, comparison: display.comparison ?? null });
  return { ...view, comparison: display.comparison };
}

const findings = comparison => comparison.viewports.flatMap(viewport => viewport.findings);

function countProbes(t) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const launch = chromium.launch;
  let pages = 0, layoutPages = 0, provenancePages = 0, otherPages = 0;
  const probe = t.mock.method(chromium, 'launch', async options => {
    const browser = await launch.call(chromium, options);
    const newPage = browser.newPage.bind(browser);
    browser.newPage = async (...args) => {
      pages++;
      const page = await newPage(...args);
      const goto = page.goto.bind(page);
      page.goto = (url, ...rest) => {
        if (url === 'https://preview.invalid/') layoutPages++;
        else if (/^https:\/\/free-ui-[01]\.invalid\/$/u.test(String(url))) provenancePages++;
        else otherPages++;
        return goto(url, ...rest);
      };
      return page;
    };
    return browser;
  });
  return () => ({ launches: probe.mock.callCount(), pages, layoutPages, provenancePages, otherPages });
}

test('Chrome reports a bound action moving off the first screen only at the affected size', async t => {
  const probes = countProbes(t);
  const { comparison, visualReview } = await draw(t, page({ css: `
    @media (max-width: 500px) { form { align-items: flex-start } form button { margin-top: 810px } }
  ` }));
  const moved = comparison.viewports.find(viewport => viewport.width === 480);
  assert.deepEqual(moved.findings, [
    { code: 'action-below-fold', command: 'create' },
    { code: 'input-action-separated', command: 'create', input: 'qty' },
  ]);
  assert.ok(comparison.viewports.filter(viewport => viewport !== moved).every(viewport =>
    viewport.findings.some(finding => finding.code === 'input-action-same-row')));
  assert.match(visualReview.limitations.join('\n'), /480×720.*create.*首屏/u);
  assert.doesNotMatch(JSON.stringify({ comparison, visualReview }), /synthetic-row-content-only|_createdBy|回归|通过/u);
  assert.deepEqual(probes(), { launches: 2, pages: 4, layoutPages: 2, provenancePages: 2, otherPages: 0 });
});

test('archived optional-field revision keeps the amount and submit action together', async t => {
  const archive = new URL('../../../proposal/evidence/2026-12-23-workspace/visual/candidates/', import.meta.url);
  const snapshot = name => ({
    html: readFileSync(new URL(`${name}/ui/index.html`, archive), 'utf8'),
    contract: JSON.parse(readFileSync(new URL(`${name}/contract.json`, archive), 'utf8')),
  });
  const previous = snapshot('expense-layout-model');
  const candidate = snapshot('expense-note-model');
  const { comparison } = await draw(t, candidate.html, { previous, contract: candidate.contract });
  assert.equal(comparison.viewports.length, 3);
  for (const viewport of comparison.viewports) {
    assert.ok(viewport.findings.some(finding => finding.code === 'input-action-same-row' &&
      finding.command === 'submitClaim' && finding.input === 'amount'));
    assert.ok(viewport.findings.every(finding => finding.code === 'input-action-same-row'));
  }
});

test('an explicitly requested new layout reports the separation without blocking generation', async t => {
  const { comparison, visualReview } = await draw(t, page({ css: 'form { flex-direction: column; align-items: start; gap: 50px }' }),
    { request: 'Move the Save button to its own row, spaced well below the quantity.' });
  assert.deepEqual(findings(comparison), Array(3).fill({ code: 'input-action-separated', command: 'create', input: 'qty' }));
  assert.match(visualReview.limitations.join('\n'), /create.*qty.*分开/u);
  assert.doesNotMatch(JSON.stringify(visualReview), /回归|通过/u);
});

test('Chrome does not match same-name controls without a unique stable binding', async t => {
  for (const html of [
    page({ marker: '', css: 'form button { margin-top: 850px }' }),
    page({ action: button + button, css: 'form button:last-child { margin-top: 850px }' }),
    page({ action: button.replace('>Save', ' data-aisep-command="change">Save'), css: 'form button { margin-top: 850px }' }),
  ]) {
    const { comparison, visualReview } = await draw(t, html);
    assert.deepEqual(findings(comparison), []);
    assert.match(visualReview.limitations.join('\n'), /改稿对照.*可比证据/u);
  }
});

test('incompatible identities, read arguments and missing old snapshots leave scoped limitations', async t => {
  const differentRoles = example();
  differentRoles.roles.push('other');
  const differentRows = example();
  differentRows.entities.unshift({ id: 'other', fields: [{ id: 'tag', type: 'text', required: false }] });
  const moved = page({ css: 'form button { margin-top: 850px }' });
  for (const [label, html, options] of [
    ['different roles', moved, { contract: differentRoles }],
    ['different read arguments', page({ params: "{ filter: 'do-not-publish-read-arguments' }" }), {}],
    ['different synthetic record keys', moved, { contract: differentRows }],
    ['missing prior HTML', page(), { previous: { contract: example() } }],
    ['unready prior HTML', page(), { previous: { contract: example(), html: '<html><body>Unavailable snapshot</body></html>' } }],
  ]) {
    const { comparison, visualReview } = await draw(t, html, { ...options, label });
    assert.deepEqual(findings(comparison), []);
    assert.match(visualReview.limitations.join('\n'), /改稿对照.*可比证据/u);
    assert.doesNotMatch(JSON.stringify({ comparison, visualReview }), /do-not-publish-read-arguments|Unavailable snapshot/u);
  }
});

test('identical HTML and a first draft use only the candidate inspection page', async t => {
  const probes = countProbes(t);
  const identical = await draw(t, page());
  const first = await draw(t, page(), { previous: null });
  assert.equal(identical.comparison, undefined);
  assert.equal(first.comparison, undefined);
  assert.deepEqual(probes(), { launches: 4, pages: 6, layoutPages: 2, provenancePages: 4, otherPages: 0 });
});

test('isolated Studio shows the latest preview comparison in its developer measurement disclosure', { timeout: 45000 }, async t => {
  const studio = new URL('../../studio-prototype/', import.meta.url);
  const { build } = createRequire(new URL('package.json', studio))('esbuild');
  const { outputFiles } = await build({ absWorkingDir: fileURLToPath(studio), entryPoints: ['src/main.jsx'],
    bundle: true, platform: 'browser', write: false, outdir: 'assets', loader: { '.woff2': 'dataurl' } });
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]));
  const document = readFileSync(new URL('index.html', studio), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js');
  const { createApp } = await import('../../server/index.mjs');
  const dataRoot = dirname(tempFile(t));
  const contract = example();
  const adopted = page({ css: 'form { flex-direction: column; align-items: start; gap: 50px }' });
  const drafts = [page(), page({ css: 'form { align-items: flex-start } form button { margin-top: 950px }' })];
  const inputs = [];
  const app = createApp({ dataRoot, engine: 'v2', newTrialBackend: 'kernel', loadEnv: false, localWorkspaceConfig: false,
    enableTitleGeneration: false, modelClient: { async chat(messages) {
      const input = JSON.parse(messages.at(-1).content);
      inputs.push(input);
      const result = input.previousHtml ? drafts.shift() : { feedback: 'appearance' };
      assert.ok(result, 'unexpected fixed response request');
      return { content: typeof result === 'string' ? result : JSON.stringify(result),
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    } } });
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (path.startsWith('/api/')) {
      Promise.resolve(app.handle(req, res)).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    } else if (path === '/') res.writeHead(200, { 'content-type': 'text/html' }).end(document);
    else if (assets.has(path)) {
      res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path));
    } else res.writeHead(404).end();
  });
  let browser;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const created = await fetch(origin + '/api/projects', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '布局对照试验' }),
    });
    assert.equal(created.status, 200);
    const { project } = await created.json();
    const kernelDir = join(app.store.projectDir(project.id), 'kernel');
    mkdirSync(kernelDir, { recursive: true });
    const file = join(kernelDir, 'working.sqlite');
    openKernel(contract, { filename: file }).close();
    startTrial(file, { contract, html: adopted });

    const { chromium } = createRequire(import.meta.url)('playwright');
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const view = await context.newPage();
    view.setDefaultTimeout(12000);
    await view.goto(`${origin}/?project=${project.id}`);
    const frame = view.frameLocator('iframe[data-kernel-frame]');
    await frame.getByRole('button', { name: 'Save', exact: true }).waitFor();
    async function send(text) {
      const response = view.waitForResponse(result =>
        new URL(result.url()).pathname.endsWith('/conversation') && result.request().method() === 'POST');
      await view.getByRole('textbox', { name: '对话' }).fill(text);
      await view.getByRole('button', { name: '发送', exact: true }).click();
      const completed = await response;
      const { error, turn } = await completed.json();
      assert.equal(completed.status(), 200, error);
      assert.equal(turn.status, 'note');
      return turn.result;
    }
    await send('把保存按钮放在数量右边。');
    await view.getByRole('button', { name: '采用', exact: true }).waitFor();
    const result = await send('把保存按钮移到首屏下方。');
    assert.deepEqual(inputs.filter(input => input.previousHtml).map(input => input.previousHtml), [adopted, page()]);
    assert.equal(inputs.length, 4);
    assert.match(result.visualReview.limitations.join('\n'), /create.*按钮由首屏内移到首屏下方/u);

    await view.getByTestId('open-profile-settings').click();
    const settings = view.getByRole('dialog');
    await settings.locator('[data-role-choice="developer"]').click();
    await settings.locator('.sm-close').click();
    await view.getByRole('tab', { name: '规格', exact: true }).click();
    await view.getByRole('button', { name: /^查看本轮理解/u }).click();
    await view.getByRole('region', { name:'需求理解', exact:true }).getByRole('button', { name:'变更对照', exact:true }).click();
    const comparison = view.getByRole('region', { name:'变更对照', exact:true });
    const versions = comparison.getByRole('combobox', { name:'查看的版本' });
    await versions.selectOption({ label:'V1 · 页面预览' });
    const title = comparison.getByText('同版页面观测', { exact: true });
    const disclosure = title.locator('xpath=ancestor::details[1]');
    const fact = disclosure.getByText(/改稿对照 · .*create.*按钮由首屏内移到首屏下方/u);
    await title.waitFor();
    assert.equal(await fact.isVisible(), false);
    await title.click();
    await fact.waitFor();
    assert.equal(inputs.length, 4, 'viewing evidence does not request generation');
    evidence.push({ case: t.name, developerFact: await fact.innerText(), fixedResponses: inputs.length, modelCalls: 0 });
    if (evidenceDir) {
      mkdirSync(evidenceDir, { recursive: true });
      await disclosure.screenshot({ path: join(evidenceDir, 'developer-layout-comparison.png'), animations: 'disabled' });
    }
  } finally {
    await browser?.close();
    await app.close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
});
