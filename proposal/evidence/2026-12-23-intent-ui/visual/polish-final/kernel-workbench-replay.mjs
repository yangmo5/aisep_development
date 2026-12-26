import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const evidence = dirname(fileURLToPath(import.meta.url));
const repo = resolve(evidence, '../../../../..');
const output = join(evidence, 'kernel');
const client = join(repo, 'code/studio-prototype/dist/client');
const archive = resolve(evidence, '../live-second-tmsabS/food');
const scoreArchive = resolve(evidence, '../live-second-tmsabS/score');
const requireCode = createRequire(join(repo, 'code/package.json'));
const { chromium } = requireCode('playwright');
const { createApp } = await import(new URL('../../../../../code/agent-v1/server/index.mjs', import.meta.url));
const { openKernel } = await import(new URL('../../../../../code/kernel/runtime/runtime.mjs', import.meta.url));
const { startTrial } = await import(new URL('../../../../../code/kernel/gen/change.mjs', import.meta.url));

const title = '社区共享冰箱';
const contract = JSON.parse(await readFile(join(archive, 'contract.json'), 'utf8'));
const html = await readFile(join(archive, 'C/ui/index.html'), 'utf8');
const scoreContract = JSON.parse(await readFile(join(scoreArchive, 'contract.json'), 'utf8'));
const scoreHtml = await readFile(join(scoreArchive, 'C/ui/index.html'), 'utf8');
const labels = {
  roles: { volunteer: '志愿者', resident: '居民' },
  entities: { Food: '食品' },
  commands: { registerFood: '登记食品', claimFood: '认领食品' },
  queries: { listFoods: '食品列表' },
  fields: { 'Food.name': '食品名称', 'Food.claimed': '认领状态' },
};
const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.woff2', 'font/woff2'],
  ['.png', 'image/png'],
]);
const files = new Map();
for (const name of ['index.html', ...await readdir(join(client, 'assets')).then(names => names.map(name => `assets/${name}`))]) {
  files.set(`/${name}`, await readFile(join(client, name)));
}

async function openIsolatedWorkspace() {
  const parent = await realpath(tmpdir());
  const dataRoot = await mkdtemp(join(parent, 'aisep-visual-replay-'));
  const cleanup = async () => {
    assert.match(relative(parent, await realpath(dataRoot)), /^aisep-visual-replay-[a-z0-9]+$/i);
    await rm(dataRoot, { recursive: true });
  };
  const calls = [];
  const misses = [];
  const errors = [];
  let modelCalls = 0;
  const app = createApp({
    dataRoot,
    engine: 'v2',
    loadEnv: false,
    localWorkspaceConfig: false,
    newTrialBackend: 'kernel',
    modelClient: { async chat() { modelCalls++; throw new Error('Unexpected model call'); } },
  });
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    if (pathname.startsWith('/api/')) {
      if (req.method === 'POST' && pathname.endsWith('/kernel')) {
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => calls.push(JSON.parse(Buffer.concat(chunks)).method));
      } else if (req.method === 'POST') calls.push(pathname);
      Promise.resolve(app.handle(req, res)).catch(error => {
        errors.push(error.message);
        if (res.headersSent) res.destroy(error);
        else res.writeHead(error.status || 500).end();
      });
      return;
    }
    const assetPath = pathname === '/' ? '/index.html' : pathname;
    if (files.has(assetPath)) {
      res.writeHead(200, { 'content-type': types.get(extname(assetPath)) || 'application/octet-stream' });
      res.end(files.get(assetPath));
      return;
    }
    misses.push(pathname);
    res.writeHead(404).end();
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  assert.notEqual(port, 4385);
  const base = `http://127.0.0.1:${port}`;
  return {
    base, store: app.store, calls, misses, errors,
    get modelCalls() { return modelCalls; },
    async close() {
      await app.close();
      await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
      await cleanup();
    },
  };
}

async function createWorkingProject(workspace, name, spec, seed) {
  const added = await fetch(`${workspace.base}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: name, titleSource: 'user' }),
  });
  assert.equal(added.status, 200);
  const { project } = await added.json();
  assert.equal(project.trialBackend, 'kernel');
  const folder = join(workspace.store.projectDir(project.id), 'kernel');
  await mkdir(folder, { recursive: true });
  const filename = join(folder, 'working.sqlite');
  {
    using kernel = openKernel(spec.contract, { filename });
    seed?.(kernel);
  }
  startTrial(filename, spec);
  return project;
}

async function ensureFocus(locator) {
  await locator.page().waitForFunction(element => element === document.activeElement, await locator.elementHandle());
}

async function tabTo(page, locator) {
  for (let count = 0; count < 80; count++) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate(node => node === document.activeElement)) return;
  }
  assert.fail(`Tab did not reach ${locator}`);
}

async function focusAppearance(locator) {
  return locator.evaluate(node => {
    const box = node.closest('textarea') ? node.closest('.composer') : node;
    const style = getComputedStyle(node);
    const containerStyle = getComputedStyle(box || node);
    return {
      focusVisible: node.matches(':focus-visible'),
      outlineWidth: style.outlineWidth,
      outlineStyle: style.outlineStyle,
      outlineColor: style.outlineColor,
      wrapperOutline: containerStyle.outline,
      wrapperOutlineStyle: containerStyle.outlineStyle,
      wrapperOutlineWidth: containerStyle.outlineWidth,
      wrapperBorder: containerStyle.borderColor,
      wrapperShadow: containerStyle.boxShadow,
    };
  });
}

function checkVisibleRing(focus, label, { area = false } = {}) {
  assert.equal(focus.focusVisible, true, label);
  assert.equal(area ? focus.wrapperOutlineStyle : focus.outlineStyle, 'solid', label);
  assert.ok(parseFloat(area ? focus.wrapperOutlineWidth : focus.outlineWidth) >= 2, label);
}

async function sideTitles(page) {
  return page.locator('.sidebar .projects .project-name').evaluateAll(nodes => nodes.map(node => ({
    name: node.textContent,
    width: node.clientWidth,
    scrollWidth: node.scrollWidth,
  })));
}

async function layout(page) {
  return page.evaluate(() => {
    const toolbar = document.querySelector('.k-toolbar');
    const right = toolbar.getBoundingClientRect().right;
    const controls = [...toolbar.querySelectorAll('button')].filter(node => node.getClientRects().length);
    return {
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      documentOverflow: document.documentElement.scrollWidth - innerWidth,
      toolbarClipped: controls.filter(node => node.getBoundingClientRect().right > right + 1)
        .map(node => node.getAttribute('aria-label') || node.textContent.trim()),
      fonts: [...document.fonts].filter(font => font.status === 'loaded').map(font => font.family),
    };
  });
}

const screenshots = new Map();
const probe = process.argv.includes('--probe');
async function capture(page, name) {
  if (!probe) screenshots.set(name, await page.screenshot({ animations: 'disabled' }));
}

async function replayProjectChoices(page, project, candidates, size) {
  const nav = page.getByRole('navigation', { name: '最近项目' });
  const showProject = id => nav.locator(`button[data-project-id="${id}"]`);
  const peek = page.locator('.project-peek');
  const [first, duplicate, different] = candidates;
  const locate = candidate => showProject(candidate.id);
  const focusShots = [];

  const displayedTitles = [];
  for (const candidate of candidates) {
    const row = locate(candidate).locator('.project-name');
    const spelling = await row.evaluate(node => {
      const tail = node.querySelector('.project-name-tail');
      return { title: node.textContent, tail: tail.textContent, tailFits: tail.scrollWidth <= tail.clientWidth };
    });
    assert.equal(spelling.title, candidate.title);
    assert.ok(spelling.tailFits);
    displayedTitles.push(spelling);
  }
  assert.notEqual(displayedTitles[0].tail, displayedTitles[2].tail);

  await locate(different).hover();
  await peek.getByText(different.title, { exact: true }).waitFor();
  assert.equal(await peek.locator('time').getAttribute('datetime'), different.updatedAt);
  assert.equal(await peek.getByText(/项目编号/).count(), 0);
  await peek.hover();
  assert.equal(await peek.isVisible(), true);
  await page.mouse.move(1, 1);
  await peek.waitFor({ state: 'hidden' });

  for (const candidate of [first, duplicate]) {
    const button = locate(candidate);
    const description = await button.getAttribute('aria-description');
    assert.ok(description.includes(candidate.id));
    await tabTo(page, button);
    await peek.getByText(candidate.title, { exact: true }).waitFor();
    assert.equal(await peek.locator('time').getAttribute('datetime'), candidate.updatedAt);
    await peek.getByText(candidate.id, { exact: false }).waitFor();
    checkVisibleRing(await focusAppearance(button), 'project row');
    if (!focusShots.length) await capture(page, `project-keyboard-details-${size}.png`);
    await page.keyboard.press('Escape');
    await peek.waitFor({ state: 'hidden' });
    await ensureFocus(button);
    focusShots.push(candidate.id);
  }

  const frame = page.frameLocator('iframe[data-kernel-frame]');
  await page.keyboard.press('Enter');
  assert.equal(await locate(duplicate).getAttribute('aria-current'), 'page');
  await frame.locator('[data-aisep-field="rightScore"]').filter({ hasText: /^1$/ }).waitFor();
  await showProject(project.id).click();
  await frame.getByText('全麦面包 · Batch 02', { exact: true }).waitFor();

  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: '搜索项目' });
  const search = dialog.getByRole('searchbox', { name: '项目名称或编号' });
  const results = dialog.getByRole('navigation', { name: '搜索结果' });
  await search.fill('我想做个乒乓球');
  assert.equal(await results.getByRole('button').count(), 3);
  for (const candidate of candidates) {
    const row = results.locator(`button[data-project-id="${candidate.id}"]`);
    assert.equal(await row.locator('.project-name').textContent(), candidate.title);
    assert.equal(await row.locator('time').getAttribute('datetime'), candidate.updatedAt);
    assert.equal(await row.locator('.project-name').evaluate(node => node.clientWidth >= node.scrollWidth), true);
  }
  assert.equal(await results.getByText(/项目编号/).count(), 2);
  await search.press('Enter');
  await ensureFocus(results.getByRole('button').first());
  assert.equal(await showProject(project.id).getAttribute('aria-current'), 'page');
  await capture(page, `project-search-same-names-${size}.png`);
  await tabTo(page, results.locator(`button[data-project-id="${duplicate.id}"]`));
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await showProject(duplicate.id).getAttribute('aria-current'), 'page');
  await frame.locator('[data-aisep-field="rightScore"]').filter({ hasText: /^1$/ }).waitFor();

  await page.keyboard.press('Control+k');
  await search.fill(first.id);
  assert.equal(await results.getByRole('button').count(), 1);
  await search.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await showProject(first.id).getAttribute('aria-current'), 'page');
  await frame.locator('[data-aisep-field="leftScore"]').filter({ hasText: /^1$/ }).waitFor();

  await showProject(project.id).click();
  return { candidates: candidates.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
    displayedTitles, keyboardDetails: focusShots, sidebarSelection: true,
    multipleHitsRequireExplicitSelection: true, distinctLiveScores: true };
}

async function replay(browser, size) {
  const viewport = size === 1440 ? { width: size, height: 900 } : { width: size, height: 800 };
  const app = await openIsolatedWorkspace();
  let context;
  const consoleErrors = [];
  const badResponses = [];
  const blocked = [];
  const browserWrites = [];
  try {
    const project = await createWorkingProject(app, title, { contract, html, labels });
    const path = `/api/projects/${project.id}/requirement-space`;
    const score = { contract: scoreContract, html: scoreHtml };
    const candidates = [];
    for (const [suffix, side] of [['双打', 'left'], ['双打', 'right'], ['单打', 'left']]) {
      const candidate = await createWorkingProject(app, `我想做个乒乓球比赛记分工具（${suffix}）`, score, kernel => {
        const result = kernel.command('first_point', { id: 'user-1', roles: ['user'] }, { side });
        assert.equal(result.status, 'ok');
      });
      candidates.push(candidate);
    }
    const readWorking = async () => (await (await fetch(`${app.base}${path}/workbench`)).json()).kernel.working;
    const original = await readWorking();
    assert.ok(original.hash);

    context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'zh-CN', reducedMotion: 'reduce' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === app.base) return route.continue();
      blocked.push(url.origin);
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => consoleErrors.push({ type: 'pageerror', message: error.message }));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const url = message.location().url;
      consoleErrors.push({ type: 'console', url: url && new URL(url).pathname, message: message.text() });
    });
    page.on('response', response => {
      if (response.status() >= 400) badResponses.push({ path: new URL(response.url()).pathname, status: response.status() });
    });
    page.on('request', request => {
      if (request.method() === 'POST') browserWrites.push(new URL(request.url()).pathname);
    });
    await page.goto(`${app.base}/?project=${project.id}`);
    await page.locator('.sidebar button[aria-current="page"]').getByText(title).waitFor();
    await page.locator('[data-kernel-current]').waitFor();
    const emptyWelcome = await page.getByText('想做个什么软件？').isVisible();
    const selected = () => page.locator('[data-testid="kernel-actor"]').inputValue();
    const frame = page.frameLocator('iframe[data-kernel-frame]');
    const register = frame.getByRole('button', { name: '登记食品' });
    const newFood = frame.getByRole('textbox', { name: '食品名称' });
    const item = frame.getByText('全麦面包 · Batch 02', { exact: true });
    const chat = page.getByRole('textbox', { name: '对话' });
    const identity = page.getByRole('button', { name: /^切换试用身份 ·/ });
    const personMenu = page.getByRole('group', { name: '切换试用身份' });
    const developer = page.getByRole('button', { name: '开发者版', exact: true });
    const user = page.getByRole('button', { name: '用户版', exact: true });
    const generation = page.getByRole('button', { name: '生成应用', exact: true });
    const draft = '试用草稿 Batch 02，请把认领结果放在食品旁。';

    await frame.getByText('还没有食品，登记第一份吧。').waitFor();
    assert.equal(await selected(), 'volunteer-1');
    await page.evaluate(() => document.fonts.ready);
    await tabTo(page, chat);
    const composerFocus = await focusAppearance(chat);
    console.log(`${size} composer keyboard focus: ${JSON.stringify(composerFocus)}`);
    if (!probe) checkVisibleRing(composerFocus, 'composer', { area: true });
    await chat.fill(draft);
    await newFood.fill('全麦面包 · Batch 02');
    await register.click();
    await item.waitFor();
    await newFood.fill('待登记 · Batch 03');
    await tabTo(page, identity);
    const identityFocus = await focusAppearance(identity);
    checkVisibleRing(identityFocus, 'identity trigger');
    await page.keyboard.press('Enter');
    await personMenu.waitFor();
    const current = personMenu.getByRole('button', { pressed: true });
    await ensureFocus(current);
    checkVisibleRing(await focusAppearance(current), 'current identity');
    await page.keyboard.press('ArrowDown');
    assert.equal(await current.evaluate(node => node === document.activeElement), false);
    assert.equal(await selected(), 'volunteer-1');
    await page.keyboard.press('Escape');
    await personMenu.waitFor({ state: 'hidden' });
    await ensureFocus(identity);
    const userLayout = await layout(page);
    await page.mouse.move(0, 0);
    await capture(page, `user-understanding-${size}.png`);

    await tabTo(page, developer);
    checkVisibleRing(await focusAppearance(developer), 'developer view');
    await page.keyboard.press('Enter');
    await page.locator('.kernel-inspector .ki-title').waitFor();
    assert.equal(await developer.getAttribute('aria-pressed'), 'true');
    assert.equal(await chat.inputValue(), draft);
    assert.equal(await page.locator('.sidebar .projects button[aria-current="page"]').getAttribute('data-project-id'), project.id);
    assert.deepEqual(await readWorking(), original);
    const developerLayout = await layout(page);
    await capture(page, `developer-kernel-${size}.png`);

    await page.locator('.k-tabs').getByRole('button', { name: '试用原型' }).click();
    await item.waitFor();
    assert.equal(await selected(), 'volunteer-1');
    assert.equal(await newFood.inputValue(), '待登记 · Batch 03');
    const devTrialLayout = await layout(page);
    await identity.click();
    await personMenu.getByRole('button', { name: /居民/ }).first().click();
    assert.match(await selected(), /^resident-/);
    const resident = await selected();
    await frame.getByRole('button', { name: '认领', exact: true }).click();
    await frame.getByText('已被认领', { exact: true }).first().waitFor();
    assert.equal(await chat.inputValue(), '');
    await user.click();
    await item.waitFor();
    assert.equal(await selected(), resident);
    await frame.getByText('已被认领', { exact: true }).first().waitFor();
    await identity.click();
    await personMenu.getByRole('button', { name: /志愿者/ }).first().click();
    await newFood.waitFor();
    assert.equal(await selected(), 'volunteer-1');
    assert.equal(await newFood.inputValue(), '待登记 · Batch 03');
    assert.equal(await chat.inputValue(), draft);

    const writesAtReview = browserWrites.length;
    await tabTo(page, generation);
    checkVisibleRing(await focusAppearance(generation), 'generate app');
    await page.keyboard.press('Enter');
    const review = page.getByRole('dialog', { name: '生成应用 · V1' });
    await review.waitFor();
    const back = review.getByRole('button', { name: '返回原型' });
    await ensureFocus(back);
    checkVisibleRing(await focusAppearance(back), 'return from review');
    await capture(page, `generation-review-${size}.png`);
    await page.keyboard.press('Escape');
    await review.waitFor({ state: 'hidden' });
    await ensureFocus(generation);
    assert.equal(browserWrites.length, writesAtReview);
    assert.equal(await newFood.inputValue(), '待登记 · Batch 03');

    const projectChoices = await replayProjectChoices(page, project, candidates, size);
    await item.waitFor();
    assert.equal(await chat.inputValue(), draft);
    assert.equal(await newFood.inputValue(), '待登记 · Batch 03');

    const locale = page.locator('.sidebar .language');
    await tabTo(page, locale);
    await page.keyboard.press('Enter');
    const english = page.locator('.sidebar .dropdown').getByRole('button', { name: 'English' });
    await english.waitFor();
    await page.keyboard.press('Tab');
    const localeFocusInside = await page.evaluate(() => !!document.activeElement.closest('.sidebar .dropdown'));
    await page.keyboard.press('Escape');
    const localeFocusAfterEscape = await locale.evaluate(node => node === document.activeElement);
    console.log(`${size} locale keyboard focus: opens=${localeFocusInside}; Escape=${localeFocusAfterEscape}`);
    if (!probe) assert.ok(localeFocusInside && localeFocusAfterEscape);
    await locale.click();
    await english.click();
    await page.locator('html:lang(en)').waitFor();
    const englishChat = page.getByRole('textbox', { name: 'Chat' });
    assert.equal(await englishChat.inputValue(), draft);
    await item.waitFor();
    assert.equal(await selected(), 'volunteer-1');
    const englishLayout = await layout(page);
    const englishTitles = await sideTitles(page);
    await page.locator('.sidebar .actions .new').click();
    await page.getByText('Your prototype will appear here', { exact: true }).waitFor();
    const sendDisabled = await page.getByRole('button', { name: 'Send', exact: true }).isDisabled();
    assert.ok(sendDisabled);
    await page.locator('.sidebar .projects button').filter({ has: page.locator('.kind-icon.music') }).click();
    const sampleIdentity = page.getByRole('button', { name: /^Switch trial identity ·/ });
    await tabTo(page, sampleIdentity);
    await page.keyboard.press('Enter');
    await page.getByRole('group', { name: 'Switch trial identity' }).getByRole('button', { pressed: true }).waitFor();
    await page.keyboard.press('Escape');
    await ensureFocus(sampleIdentity);
    await locale.click();
    await page.locator('.sidebar .dropdown').getByRole('button', { name: '简体中文' }).click();
    await page.locator('html:lang(zh-CN)').waitFor();
    const chineseTitles = await sideTitles(page);
    const clipped = [...englishTitles, ...chineseTitles]
      .filter(item => item.width < item.scrollWidth && !item.name.startsWith('我想做个乒乓球'));
    const measurements = { user: userLayout, developer: developerLayout, developerTrial: devTrialLayout, english: englishLayout };
    console.log(`${size} UI measurements: ${JSON.stringify({ clipped, emptyWelcome, measurements })}`);
    if (!probe) {
      assert.equal(emptyWelcome, false, 'Opening existing rules must not show the new workspace prompt');
      assert.deepEqual(clipped, []);
      for (const reading of Object.values(measurements)) {
        assert.deepEqual(reading.viewport, [viewport.width, viewport.height, 1]);
        assert.equal(reading.documentOverflow, 0);
        assert.deepEqual(reading.toolbarClipped, []);
        assert.ok(reading.fonts.includes('Inter Variable') && reading.fonts.includes('Noto SC UI'));
      }
    }
    assert.deepEqual(await readWorking(), original);
    assert.equal(app.modelCalls, 0);
    assert.deepEqual(app.calls.filter(method => !['/api/projects', 'query', 'command', 'caps'].includes(method)), []);
    assert.equal(app.calls.filter(method => method === 'command').length, 2);
    assert.deepEqual(app.errors, []);
    assert.deepEqual(blocked, []);
    assert.deepEqual([...new Set(app.misses.filter(path => path !== '/favicon.ico'))], []);
    assert.deepEqual(badResponses.filter(({ path }) => path !== '/favicon.ico'), []);
    assert.deepEqual(consoleErrors.filter(row => row.url !== '/favicon.ico'), []);
    return {
      viewport, measurements, composerFocus, identityFocus, englishTitles, chineseTitles,
      localeFocusInside, localeFocusAfterEscape, sendDisabled, emptyWelcome, modelCalls: app.modelCalls, projectChoices,
      onlyTrialWrites: 2, serverMisses: [...new Set(app.misses)], consoleErrors, badResponses,
      workspaceRetained: { project: true, version: true, actor: true, records: true, chatDraft: true, trialDraft: true },
    };
  } finally {
    await context?.close();
    await app.close();
  }
}

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
});
try {
  const result = { project: title, browser: `Chrome ${browser.version()}`, sizes: [] };
  for (const size of [1440, 1280]) result.sizes.push(await replay(browser, size));
  if (!probe) {
    await mkdir(output, { recursive: true });
    for (const [name, png] of screenshots) await writeFile(join(output, name), png);
    await writeFile(join(output, 'interaction-replay.json'), `${JSON.stringify(result, null, 2)}\n`);
  }
} finally {
  await browser.close();
}
