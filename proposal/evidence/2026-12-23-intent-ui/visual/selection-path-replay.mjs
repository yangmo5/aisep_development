import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const visualDir = dirname(fileURLToPath(import.meta.url));
const repo = resolve(visualDir, '../../../..');
const evidenceDir = join(visualDir, 'selection-path-replay');
const tmpDir = join(repo, 'tmp');
const requireCode = createRequire(join(repo, 'code', 'package.json'));
const requireStudio = createRequire(join(repo, 'code', 'studio-prototype', 'package.json'));
const { chromium } = requireCode('playwright');
const { build } = requireStudio('esbuild');

const { createApp } = await import(pathToFileURL(join(repo, 'code/agent-v1/server/index.mjs')).href);
const { openKernel } = await import(pathToFileURL(join(repo, 'code/kernel/runtime/runtime.mjs')).href);
const { startTrial } = await import(pathToFileURL(join(repo, 'code/kernel/gen/change.mjs')).href);

const sourceHtmlPath = join(
  visualDir,
  'live-second-tmsabS/food/C/ui/index.html',
);
const contractPath = join(visualDir, 'live-second-tmsabS/food/contract.json');
const studioDir = join(repo, 'code/studio-prototype');
const projectTitle = '离线冰箱选择路径';

const labels = {
  roles: { volunteer: '志愿者', resident: '居民' },
  entities: { Food: '食品' },
  commands: { registerFood: '登记食品', claimFood: '认领' },
  queries: { listFoods: '食品列表' },
  fields: { 'Food.name': '食品名称', 'Food.claimed': '认领状态' },
};

function contentType(path) {
  return {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  }[extname(path)] ?? 'application/octet-stream';
}

function respond(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  let value;
  try { value = await response.json(); } catch { value = null; }
  return { status: response.status, value };
}

async function waitForDetached(locator, timeout = 7000) {
  await locator.waitFor({ state: 'detached', timeout });
}

function outputFilesMap(outputFiles) {
  const assets = new Map();
  for (const file of outputFiles) {
    const name = basename(file.path);
    assets.set(`/assets/${name}`, {
      body: Buffer.from(file.contents),
      type: contentType(name),
    });
  }
  return assets;
}

await mkdir(evidenceDir, { recursive: true });
await mkdir(tmpDir, { recursive: true });

const html = await readFile(sourceHtmlPath, 'utf8');
const contract = JSON.parse(await readFile(contractPath, 'utf8'));
const { outputFiles } = await build({
  absWorkingDir: studioDir,
  entryPoints: ['src/main.jsx'],
  bundle: true,
  outdir: 'assets',
  platform: 'browser',
  write: false,
  minify: true,
  loader: { '.woff2': 'dataurl' },
});
const assets = outputFilesMap(outputFiles);
const mainJs = [...assets.keys()].find((key) => key.endsWith('/main.js'));
const mainCss = [...assets.keys()].find((key) => key.endsWith('/main.css'));
assert.ok(mainJs, 'React workbench bundle must contain main.js');
assert.ok(mainCss, 'React workbench bundle must contain main.css');
const indexHtml = (await readFile(join(studioDir, 'index.html'), 'utf8'))
  .replace('</head>', `<link rel="stylesheet" href="${mainCss}"></head>`)
  .replace('/src/main.jsx', mainJs);

const dataRoot = await mkdtemp(join(tmpDir, 'selection-path-react-'));
let browser;
let server;
let app;
let modelCalls = 0;
const kernelRequests = [];
const browserRequests = [];
const pageErrors = [];

try {
  app = createApp({
    dataRoot,
    engine: 'v2',
    loadEnv: false,
    newTrialBackend: 'kernel',
    modelClient: {
      async chat() {
        modelCalls++;
        return {
          content: JSON.stringify({ feedback: 'offline stub', reply: '离线合成回复' }),
          usage: { total_tokens: 1 },
        };
      },
    },
  });

  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname.endsWith('/kernel') && req.method === 'POST') {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
          try { kernelRequests.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch {}
        });
      }
      Promise.resolve(app.handle(req, res)).catch((error) => {
        if (!res.headersSent) respond(res, error.status || 500, JSON.stringify({ error: error.code || 'LOCAL_ERROR' }));
        else res.destroy(error);
      });
      return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      respond(res, 200, indexHtml, 'text/html; charset=utf-8');
      return;
    }
    const asset = assets.get(url.pathname);
    if (asset) {
      respond(res, 200, asset.body, asset.type);
      return;
    }
    if (url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    respond(res, 404, JSON.stringify({ error: 'NOT_FOUND' }));
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const base = `http://127.0.0.1:${server.address().port}`;

  const projectResponse = await postJson(`${base}/api/projects`, { title: projectTitle });
  assert.equal(projectResponse.status, 200);
  const projectId = projectResponse.value.project.id;
  const projectDir = app.store.projectDir(projectId);
  const kernelDir = join(projectDir, 'kernel');
  await mkdir(kernelDir, { recursive: true });
  const filename = join(kernelDir, 'working.sqlite');
  {
    using db = openKernel(contract, { filename });
    for (const name of ['同名食品', '同名食品']) {
      const created = db.command(
        'registerFood',
        { id: 'volunteer-1', roles: ['volunteer'] },
        { name },
      );
      assert.equal(created.status, 'ok');
    }
  }
  startTrial(filename, { contract, html, labels });

  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() === 'POST' && url.pathname.includes('/requirement-space/')) {
      let body;
      try { body = request.postDataJSON(); } catch { body = undefined; }
      browserRequests.push({ path: url.pathname, body });
    }
  });
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('.projects button').filter({ hasText: projectTitle }).first().waitFor();

  const frame = page.frameLocator('iframe[data-kernel-frame]');
  await frame.locator('[data-aisep-entity="Food"][data-aisep-id="1"]').waitFor();
  const identity = page.locator('[data-testid="kernel-actor"]');
  assert.equal(await identity.inputValue(), 'volunteer-1');
  await page.locator('.k-people > button').click();
  await page.locator('.k-people .dropdown button').filter({ hasText: '居民' }).first().click();
  await frame.locator('[data-aisep-entity="Food"][data-aisep-id="2"] .claim-btn').waitFor();
  assert.equal(await identity.inputValue(), 'resident-1');

  const row1 = frame.locator('[data-aisep-entity="Food"][data-aisep-id="1"]');
  const row2 = frame.locator('[data-aisep-entity="Food"][data-aisep-id="2"]');
  const button1 = row1.locator('.claim-btn');
  const button2 = row2.locator('.claim-btn');
  assert.equal(await button1.innerText(), '认领');
  assert.equal(await button2.innerText(), '认领');
  assert.equal(await button2.getAttribute('data-aisep-command'), null);
  assert.equal(await row1.locator('[data-aisep-field="name"]').innerText(), '同名食品');
  assert.equal(await row2.locator('[data-aisep-field="name"]').innerText(), '同名食品');

  await page.getByTestId('kernel-select').click();
  await button2.click();
  const reference = page.locator('.reference');
  await reference.waitFor();
  const selectedQuote = await reference.locator('span').innerText();
  assert.match(selectedQuote, /#2.*同名食品/u);
  const selectionRequests = kernelRequests.filter((request) => request.method === 'select');
  const selectionCommands = kernelRequests.filter((request) => request.method === 'command');
  assert.deepEqual(selectionRequests.at(-1)?.entity, 'Food');
  assert.equal(selectionRequests.at(-1)?.id, 2);
  assert.equal(selectionCommands.length, 0);
  assert.equal(await row2.locator('[data-aisep-field="claimed"]').innerText(), '未被认领');
  assert.equal(await button2.isEnabled(), true);
  await page.screenshot({ path: join(evidenceDir, '01-selected-same-name-row-2.png'), fullPage: false });

  const session = await page.locator('iframe[data-kernel-frame]').getAttribute('data-kernel-frame');
  const externalClaim = await postJson(`${base}/api/projects/${projectId}/requirement-space/kernel`, {
    method: 'command',
    session,
    actor: 'resident-2',
    id: 'claimFood',
    input: { id: 2 },
    requestId: 'offline-interleave-claim-2',
  });
  assert.equal(externalClaim.status, 200);
  assert.equal(externalClaim.value.status, 'ok');
  assert.equal(externalClaim.value.id, 2);

  const input = page.locator('textarea[aria-label="对话"]');
  const draft = '请说明这份食品的状态';
  await input.fill(draft);
  await input.press('Enter');
  await page.locator('.k-error').filter({ hasText: '引用已变动' }).waitFor();
  await waitForDetached(reference);
  assert.equal(await input.inputValue(), draft);
  const staleConversation = browserRequests.findLast(
    (request) => request.path.endsWith('/conversation') && request.body?.reference?.id === 2,
  );
  assert.equal(staleConversation?.body?.reference?.entity, 'Food');
  assert.equal(modelCalls, 0);
  await page.screenshot({ path: join(evidenceDir, '02-stale-reference-requires-reselection.png'), fullPage: false });

  await page.getByTestId('kernel-select').click();
  await button1.click();
  await reference.waitFor();
  const reselectedQuote = await reference.locator('span').innerText();
  assert.match(reselectedQuote, /#1.*同名食品/u);
  const afterReselect = kernelRequests.filter((request) => request.method === 'select');
  assert.equal(afterReselect.at(-1)?.id, 1);
  assert.equal(
    browserRequests.filter(
      (request) => request.path.endsWith('/kernel') && request.body?.method === 'command',
    ).length,
    0,
  );
  await page.screenshot({ path: join(evidenceDir, '03-reselected-same-name-row-1.png'), fullPage: false });

  const result = {
    mode: 'offline-react-workbench',
    actualModelCalls: modelCalls,
    source: {
      html: 'live-second-tmsabS/food/C/ui/index.html',
      contract: 'live-second-tmsabS/food/contract.json',
      marker: 'Food row has data-aisep-entity/data-aisep-id; claim button has no data-aisep-command',
    },
    checks: {
      sameNameRows: [1, 2],
      clickedRow: { entity: 'Food', id: 2, quote: selectedQuote },
      selectionDidNotInvokeCommand: browserRequests.filter(
        (request) => request.path.endsWith('/kernel') && request.body?.method === 'command',
      ).length === 0,
      selectedRowStillUnclaimedBeforeInterleave: true,
      externalInvalidation: { actor: 'resident-2', entity: 'Food', id: 2, status: 'ok' },
      staleReference: { error: 'STALE_REFERENCE', draftKept: true, referenceCleared: true },
      reselectedRow: { entity: 'Food', id: 1, quote: reselectedQuote },
      pageErrors,
      requestMethods: kernelRequests.map((request) => request.method ?? 'conversation'),
      browserPosts: browserRequests.map((request) => request.path.split('/').at(-1)),
    },
    limitations: [
      '外部认领是隔离合成库中的并发写入，用来制造绑定失效，没有调用真实服务或模型。',
      '页面原契约只提供食品名称和认领状态，同名卡片在业务文本上仍缺少可读区分。',
      '本轮用鼠标点选复验，现有定向浏览器测试另有键盘选择覆盖。',
    ],
  };
  await writeFile(join(evidenceDir, 'selection-path-evidence.json'), JSON.stringify(result, null, 2) + '\n');
  await context.close();
} finally {
  await browser?.close();
  await app?.close();
  if (server?.listening) await new Promise((resolveClose) => server.close(resolveClose));
}

