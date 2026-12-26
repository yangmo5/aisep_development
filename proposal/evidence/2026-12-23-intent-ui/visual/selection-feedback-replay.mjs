import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const visualDir = dirname(fileURLToPath(import.meta.url));
const repo = resolve(visualDir, '../../../..');
const evidenceDir = join(visualDir, 'selection-feedback-replay', 'verified');
const tmpDir = join(repo, 'tmp');
const viewport = { width: 1440, height: 900 };
const requireCode = createRequire(join(repo, 'code', 'package.json'));
const requireStudio = createRequire(join(repo, 'code', 'studio-prototype', 'package.json'));
const { chromium } = requireCode('playwright');
const { build } = requireStudio('esbuild');

const { createApp } = await import(pathToFileURL(join(repo, 'code/agent-v1/server/index.mjs')).href);
const { openKernel } = await import(pathToFileURL(join(repo, 'code/kernel/runtime/runtime.mjs')).href);
const { startTrial } = await import(pathToFileURL(join(repo, 'code/kernel/gen/change.mjs')).href);

const cases = [
  {
    key: 'food',
    title: '选择反馈·同名食品',
    html: 'live-second-tmsabS/food/C/ui/index.html',
    contract: 'live-second-tmsabS/food/contract.json',
    labels: {
      roles: { volunteer: '志愿者', resident: '居民' },
      entities: { Food: '食品' },
      commands: { registerFood: '登记食品', claimFood: '认领' },
      queries: { listFoods: '食品列表' },
      fields: { 'Food.name': '食品名称', 'Food.claimed': '认领状态' },
    },
    seed(db) {
      for (const name of ['同名食品', '同名食品']) {
        const result = db.command('registerFood', { id: 'volunteer-1', roles: ['volunteer'] }, { name });
        assert.equal(result.status, 'ok');
      }
    },
  },
  {
    key: 'score',
    title: '选择反馈·深色比分',
    html: 'live-second-tmsabS/score/C/ui/index.html',
    contract: 'live-second-tmsabS/score/contract.json',
    labels: {
      roles: { user: '使用者' },
      entities: { game: '比分记录' },
      commands: { first_point: '开始记分', add_point: '加一分', reset: '清零重开' },
      queries: { read_scoreboard: '当前比分' },
      fields: {
        'game.leftScore': '左方比分',
        'game.rightScore': '右方比分',
        'game.status': '状态',
        'game.winner': '胜方',
      },
    },
    seed(db) {
      const result = db.command('first_point', { id: 'user-1', roles: ['user'] }, { side: 'left' });
      assert.equal(result.status, 'ok');
    },
  },
];

function contentType(path) {
  return {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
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

function outputFilesMap(outputFiles) {
  const assets = new Map();
  for (const file of outputFiles) {
    const name = basename(file.path);
    assets.set(`/assets/${name}`, { body: Buffer.from(file.contents), type: contentType(name) });
  }
  return assets;
}

await mkdir(evidenceDir, { recursive: true });
await mkdir(tmpDir, { recursive: true });

const loaded = await Promise.all(cases.map(async item => ({
  ...item,
  htmlText: await readFile(join(visualDir, item.html), 'utf8'),
  contractValue: JSON.parse(await readFile(join(visualDir, item.contract), 'utf8')),
})));
const { outputFiles } = await build({
  absWorkingDir: join(repo, 'code/studio-prototype'),
  entryPoints: ['src/main.jsx'],
  bundle: true,
  outdir: 'assets',
  platform: 'browser',
  write: false,
  minify: true,
  loader: { '.woff2': 'dataurl' },
});
const assets = outputFilesMap(outputFiles);
const mainJs = [...assets.keys()].find(key => key.endsWith('/main.js'));
const mainCss = [...assets.keys()].find(key => key.endsWith('/main.css'));
assert.ok(mainJs && mainCss, 'React workbench bundle must contain JavaScript and CSS');
const indexHtml = (await readFile(join(repo, 'code/studio-prototype/index.html'), 'utf8'))
  .replace('</head>', `<link rel="stylesheet" href="${mainCss}"></head>`)
  .replace('/src/main.jsx', mainJs);

const dataRoot = await mkdtemp(join(tmpDir, 'selection-feedback-react-'));
const kernelRequests = [];
const pageErrors = [];
let modelCalls = 0;
let browser;
let server;
let app;

try {
  app = createApp({
    dataRoot,
    engine: 'v2',
    loadEnv: false,
    localWorkspaceConfig: false,
    newTrialBackend: 'kernel',
    modelClient: {
      async chat() {
        modelCalls++;
        throw new Error('The offline selection replay must not request a model.');
      },
    },
  });

  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname.endsWith('/kernel') && req.method === 'POST') {
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => {
          try { kernelRequests.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch {}
        });
      }
      Promise.resolve(app.handle(req, res)).catch(error => {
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
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const base = `http://127.0.0.1:${server.address().port}`;

  for (const item of loaded) {
    const project = await postJson(`${base}/api/projects`, { title: item.title });
    assert.equal(project.status, 200);
    const projectId = project.value.project.id;
    const kernelDir = join(app.store.projectDir(projectId), 'kernel');
    await mkdir(kernelDir, { recursive: true });
    const filename = join(kernelDir, 'working.sqlite');
    {
      using db = openKernel(item.contractValue, { filename });
      item.seed(db);
    }
    startTrial(filename, { contract: item.contractValue, html: item.htmlText, labels: item.labels });
    item.projectId = projectId;
  }

  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
  });
  const context = await browser.newContext({ viewport, locale: 'zh-CN' });
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await context.addInitScript(() => {
    if (window.parent === window) return;
    window.addEventListener('message', event => {
      if (event.source !== window.parent || event.data?.type !== 'aisep:pick') return;
      // Observe the real host message after its dispatch, including on author-focusable pages with no injected tab stop.
      const active = event.data.active === true;
      setTimeout(() => { window.selectionReplayPicking = active; }, 0);
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => pageErrors.push(error.message));
  const screenshots = new Map();
  const frameHost = page.locator('iframe[data-kernel-frame]');
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const highlight = frame.locator('[data-aisep-pick-highlight]');
  const pick = page.getByTestId('kernel-select');
  const reference = page.locator('.reference');
  const notice = page.locator('.kernel-notice');

  async function screenshot(name) {
    screenshots.set(name, await page.screenshot());
  }

  async function layout(...records) {
    const boxes = await Promise.all([frameHost, ...records].map(locator => locator.boundingBox()));
    assert.ok(boxes.every(Boolean), 'frame and all compared records have visible bounds');
    const [iframe, ...rows] = boxes;
    return { iframe, rows };
  }

  function selectionRequests(start) {
    return kernelRequests.slice(start).filter(({ method }) => method === 'select' || method === 'command')
      .map(({ method, entity, id }) => ({ method, ...(entity ? { entity } : {}), id }));
  }

  async function beginPick(rowWithTemporaryTabStop) {
    const start = kernelRequests.length;
    await pick.click();
    await notice.waitFor();
    const embedded = await (await frameHost.elementHandle()).contentFrame();
    await embedded.waitForFunction(() => window.selectionReplayPicking === true);
    if (rowWithTemporaryTabStop) await frame.locator(`${rowWithTemporaryTabStop}[tabindex="0"]`).waitFor();
    assert.equal(await pick.getAttribute('aria-pressed'), 'true');
    return start;
  }

  async function expectPickCleared(row, originalTabindex = null) {
    await notice.waitFor({ state: 'hidden' });
    await highlight.waitFor({ state: 'detached' });
    if (originalTabindex === null) await frame.locator(`${row}[tabindex]`).waitFor({ state: 'detached' });
    assert.equal(await frame.locator(row).getAttribute('tabindex'), originalTabindex);
    assert.equal(await pick.getAttribute('aria-pressed'), 'false');
  }

  async function expectRing(row, color) {
    await frame.locator(`${row}[data-aisep-pick-highlight]`).waitFor();
    assert.equal(await highlight.count(), 1);
    const style = await highlight.evaluate(record => {
      const { outlineColor, outlineStyle, outlineWidth, boxShadow } = getComputedStyle(record);
      return { outlineColor, outlineStyle, outlineWidth, boxShadow };
    });
    assert.equal(style.outlineColor, color);
    assert.equal(style.outlineStyle, 'solid');
    assert.equal(style.outlineWidth, '2px');
    assert.notEqual(style.boxShadow, 'none');
    return style;
  }

  async function tabTo(target) {
    for (let count = 1; count <= 24; count++) {
      await page.keyboard.press('Tab');
      if (await target.evaluate(element => document.hasFocus() && document.activeElement === element)) return count;
    }
    assert.fail('Tab did not reach the record from the selection button');
  }

  const food = loaded.find(item => item.key === 'food');
  await page.goto(`${base}/?project=${food.projectId}&lang=zh-CN`, { waitUntil: 'domcontentloaded' });
  const firstFoodRow = '[data-aisep-entity="Food"][data-aisep-id="1"]';
  const foodRow = '[data-aisep-entity="Food"][data-aisep-id="2"]';
  const foodRow1 = frame.locator(firstFoodRow);
  const foodRow2 = frame.locator(foodRow);
  const foodButton1 = foodRow1.locator('.claim-btn');
  const foodButton2 = foodRow2.locator('.claim-btn');
  const foodStatus2 = foodRow2.locator('[data-aisep-field="claimed"]');
  await foodRow1.waitFor();
  await page.locator('.k-people > button').click();
  await page.locator('.k-people .dropdown button').filter({ hasText: '居民' }).first().click();
  await foodButton2.waitFor();
  assert.equal(await page.getByTestId('kernel-actor').inputValue(), 'resident-1');
  assert.equal(await foodButton2.getAttribute('data-aisep-command'), null);
  assert.equal(await foodButton2.isEnabled(), true);
  assert.equal(await foodRow1.locator('[data-aisep-field="name"]').innerText(), '同名食品');
  assert.equal(await foodRow2.locator('[data-aisep-field="name"]').innerText(), '同名食品');
  const foodText = await frame.locator('body').innerText();
  const foodBefore = await layout(foodRow1, foodRow2);
  await screenshot('food-before.png');

  const foodMouseStart = await beginPick();
  const foodIdle = await layout(foodRow1, foodRow2);
  await screenshot('food-idle.png');
  await foodButton2.hover();
  const foodHover = await expectRing(foodRow, 'rgb(181, 90, 31)');
  assert.deepEqual(await layout(foodRow1, foodRow2), foodIdle);
  assert.equal(await frame.locator('body').innerText(), foodText);
  await screenshot('food-hover.png');
  await page.mouse.move(10, 10, { steps: 24 });
  await highlight.waitFor({ state: 'detached' });
  assert.deepEqual(selectionRequests(foodMouseStart), []);
  await foodButton2.click();
  await reference.getByText(/#2.*同名食品/u).waitFor();
  const foodQuote = await reference.locator('span').innerText();
  assert.match(foodQuote, /#2.*同名食品/u);
  await expectPickCleared(foodRow, '-1');
  assert.deepEqual(await layout(foodRow1, foodRow2), foodBefore);
  const foodPointer = selectionRequests(foodMouseStart);
  const foodSelect = { method: 'select', entity: 'Food', id: 2 };
  assert.deepEqual(foodPointer, [foodSelect]);
  assert.equal(await foodStatus2.innerText(), '未被认领');
  await screenshot('food-after.png');

  await reference.getByRole('button', { name: '取消引用' }).click();
  await reference.waitFor({ state: 'detached' });
  const foodKeyStart = await beginPick();
  const foodTabCount = await tabTo(foodButton2);
  assert.equal(await foodRow2.getAttribute('tabindex'), '-1');
  const foodFocus = await expectRing(foodRow, 'rgb(181, 90, 31)');
  assert.deepEqual(await layout(foodRow1, foodRow2), foodIdle);
  assert.equal(await frame.locator('body').innerText(), foodText);
  await screenshot('food-keyboard.png');
  await page.keyboard.press('Enter');
  await reference.getByText(/#2.*同名食品/u).waitFor();
  await expectPickCleared(foodRow, '-1');
  const foodKeyboard = selectionRequests(foodKeyStart);
  assert.deepEqual(foodKeyboard, [foodSelect]);
  assert.equal(await foodStatus2.innerText(), '未被认领');

  // A deliberate write by another identity in the isolated store invalidates the keyboard reference.
  const claim = await postJson(`${base}/api/projects/${food.projectId}/requirement-space/kernel`, {
    method: 'command', session: await frameHost.getAttribute('data-kernel-frame'), actor: 'resident-2',
    id: 'claimFood', input: { id: 2 }, requestId: 'selection-feedback-offline-interleave',
  });
  assert.equal(claim.status, 200);
  assert.equal(claim.value.status, 'ok');
  assert.equal(claim.value.id, 2);
  const draft = '请说明这份食品的状态';
  const composer = page.locator('textarea[aria-label="对话"]');
  await composer.fill(draft);
  const staleResult = page.waitForResponse(response => response.url().endsWith('/requirement-space/conversation') &&
    response.request().method() === 'POST');
  await composer.press('Enter');
  assert.equal((await (await staleResult).json()).error, 'STALE_REFERENCE');
  await page.locator('.k-error').filter({ hasText: '引用已变动' }).waitFor();
  await reference.waitFor({ state: 'detached' });
  assert.equal(await composer.inputValue(), draft);

  const reselectStart = await beginPick();
  await foodButton1.click();
  await reference.getByText(/#1.*同名食品/u).waitFor();
  await expectPickCleared(firstFoodRow, '-1');
  assert.deepEqual(selectionRequests(reselectStart), [{ method: 'select', entity: 'Food', id: 1 }]);

  const switchStart = await beginPick();
  await foodButton1.hover({ position: { x: 10, y: 10 } });
  await expectRing(firstFoodRow, 'rgb(181, 90, 31)');
  await page.locator('.k-people > button').click();
  await page.locator('.k-people .dropdown button').filter({ hasText: '志愿者' }).first().click();
  await frame.locator('#registerSection').waitFor();
  assert.equal(await page.getByTestId('kernel-actor').inputValue(), 'volunteer-1');
  await reference.waitFor({ state: 'detached' });
  await expectPickCleared(firstFoodRow, '-1');
  assert.deepEqual(selectionRequests(switchStart), []);

  const score = loaded.find(item => item.key === 'score');
  await page.goto(`${base}/?project=${score.projectId}&lang=zh-CN`, { waitUntil: 'domcontentloaded' });
  const scoreRow = '[data-aisep-entity="game"][data-aisep-id="1"]';
  const scoreRecord = frame.locator(scoreRow);
  const scoreTarget = scoreRecord.locator('#fStatus');
  const scoreButton = frame.locator('#btnL');
  const scoreValue = scoreRecord.locator('[data-aisep-field="leftScore"]');
  await scoreValue.waitFor();
  assert.equal(await scoreValue.innerText(), '1');
  const scoreText = await frame.locator('body').innerText();
  const scoreBefore = await layout(scoreRecord);
  await screenshot('score-before.png');

  const scoreMouseStart = await beginPick(scoreRow);
  const scoreIdle = await layout(scoreRecord);
  await screenshot('score-idle.png');
  await scoreTarget.hover();
  const scoreHover = await expectRing(scoreRow, 'rgb(61, 220, 151)');
  assert.deepEqual(await layout(scoreRecord), scoreIdle);
  assert.equal(await frame.locator('body').innerText(), scoreText);
  await screenshot('score-hover.png');
  await scoreButton.click();
  await highlight.waitFor({ state: 'detached' });
  assert.equal(await pick.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(selectionRequests(scoreMouseStart), []);
  await scoreTarget.click();
  await reference.waitFor();
  await expectPickCleared(scoreRow);
  const scorePointer = selectionRequests(scoreMouseStart);
  assert.deepEqual(scorePointer, [{ method: 'select', entity: 'game', id: 1 }]);
  assert.equal(await scoreValue.innerText(), '1');
  await screenshot('score-after.png');

  await reference.getByRole('button', { name: '取消引用' }).click();
  await reference.waitFor({ state: 'detached' });
  const scoreKeyStart = await beginPick(scoreRow);
  const scoreTabCount = await tabTo(scoreRecord);
  const scoreFocus = await expectRing(scoreRow, 'rgb(61, 220, 151)');
  assert.deepEqual(await layout(scoreRecord), scoreIdle);
  assert.equal(await frame.locator('body').innerText(), scoreText);
  await screenshot('score-keyboard.png');
  await page.keyboard.press('Escape');
  await expectPickCleared(scoreRow);
  const scoreCancelled = selectionRequests(scoreKeyStart);
  assert.deepEqual(scoreCancelled, []);
  assert.equal(await reference.count(), 0);
  assert.deepEqual(await layout(scoreRecord), scoreBefore);

  const normalClickStart = kernelRequests.length;
  await scoreButton.click();
  await scoreRecord.getByText('2', { exact: true }).waitFor();
  assert.equal(await scoreValue.innerText(), '2');
  const normalClick = selectionRequests(normalClickStart);
  assert.deepEqual(normalClick, [{ method: 'command', id: 'add_point' }]);

  assert.equal(modelCalls, 0);
  assert.deepEqual(pageErrors, []);

  const result = {
    mode: 'offline-react-workbench',
    chrome: browser.version(),
    viewport,
    actualModelCalls: modelCalls,
    archives: loaded.map(({ key, html, htmlText, contract }) => ({
      key, html, contract, sha256: createHash('sha256').update(htmlText).digest('hex'),
    })),
    checks: {
      food: {
        sameNameRows: [1, 2],
        quote: foodQuote,
        hovered: foodHover,
        focused: foodFocus,
        focusedControl: 'claim button in Food #2, whose card retains the authored tabindex=-1',
        tabsFromToolbar: foodTabCount,
        pointerRequests: foodPointer,
        keyboardRequests: foodKeyboard,
        ringClearedWhenPointerMovedOut: true,
        staleKeyboardReference: { code: 'STALE_REFERENCE', draftKept: true, reselectedId: 1 },
        switchIdentityClearedRingAndReference: true,
        statusAfterBothSelections: '未被认领',
        layoutBeforeMode: foodBefore,
        layoutInModeBeforeAndDuringFeedback: foodIdle,
      },
      score: {
        hovered: scoreHover,
        focused: scoreFocus,
        tabsFromToolbar: scoreTabCount,
        pointerRequests: scorePointer,
        scoreButtonOutsideRecordDidNotWriteInPickMode: true,
        keyboardEscapeRequests: scoreCancelled,
        regularRequestsAfterEscape: normalClick,
        leftScoreBeforeAndAfterRegularAction: [1, 2],
        layoutBeforeMode: scoreBefore,
        layoutInModeBeforeAndDuringFeedback: scoreIdle,
      },
      pageErrors,
    },
    screenshots: [...screenshots.keys()],
    limitations: [
      '两组页面均来自已有归档 HTML，在隔离本地 React 工作台、隔离 SQLite 和本地回环 HTTP 中回放。',
      '本轮检查了浅色同名卡片和深色单记录比分面板，未把 21 页归档都重新走选择交互。',
      '宿主既有的选择说明会在进入模式时占空间，框体和记录的布局对照以同一选择模式内的空闲、悬停和焦点为准。',
      '深色比分页的加分按钮在记录面板外，点击没有选择记录。面板内状态字段可引用，退出后加分按钮恢复正常操作。',
    ],
  };
  await Promise.all([...screenshots].map(([name, png]) => writeFile(join(evidenceDir, name), png)));
  await writeFile(join(evidenceDir, 'selection-feedback-evidence.json'), JSON.stringify(result, null, 2) + '\n');
  await context.close();
} finally {
  await browser?.close();
  await app?.close();
  if (server?.listening) await new Promise(resolveClose => server.close(resolveClose));
}
