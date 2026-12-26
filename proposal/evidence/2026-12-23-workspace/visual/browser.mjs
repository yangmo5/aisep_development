import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { createKernelHttp } from '../../../../code/kernel/http.mjs';
import { exportApplication } from '../../../../code/kernel/export/index.mjs';
import { archived, json, loadSnapshot, root, repo, save, sha } from './cases.mjs';
import { identities, journeys, seen } from './browser-cases.mjs';

const [reportId, source, caseId, mode, widthArg] = process.argv.slice(2);
for (const token of [reportId, source, caseId]) assert.match(token, /^[a-z0-9-]+$/u);
assert.ok(['embed','standalone'].includes(mode));
const candidate = source === 'candidates'
  ? json(join(root, 'candidates', 'index.json')).find(item => item.name === caseId)
  : undefined;
if (source === 'candidates') assert.ok(candidate, 'Unknown candidate');
const id = candidate?.project ?? (caseId.startsWith('expense-') ? 'expense' : caseId === 'booking-redraw' ? 'booking' : caseId);
const width = Number(widthArg);
const height = { 480:712, 760:800, 1440:900 }[width];
assert.ok(height);
const dir = join(root, 'browser', reportId, caseId, `${mode}-${width}`);
mkdirSync(join(root, 'browser', reportId, caseId), { recursive:true });
mkdirSync(dir);
const snapshotDir = candidate ? join(root, candidate.path) : join(root, 'runs', source, caseId, 'snapshot');
if (source !== 'archive' && !existsSync(snapshotDir)) {
  save(join(dir, 'result.json'), { id, source, mode, width, result:'NO_COMPLETE_HTML' });
  process.exit(1);
}

const item = source === 'archive' ? archived(id) : loadSnapshot(snapshotDir);
if (candidate) assert.equal(sha(item.html), candidate.html);
const actors = identities[id];
const scratchParent = realpathSync(tmpdir());
const scratch = mkdtempSync(join(scratchParent, 'aisep-visual-'));
const filename = join(scratch, 'run.sqlite');
const { chromium } = createRequire(join(repo, 'code/package.json'))('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const stats = { id:caseId, source, mode, width, height, html:sha(item.html), modelCalls:0, result:'incomplete',
  views:[], screens:[], csp:[], pageErrors:[], externalRequests:[], directDenials:[] };
const loginPassword = 'isolated-browser-trial';
let browser;
let server;
let url;

async function prepare() {
  if (mode === 'embed') {
    server = createKernelHttp({ ...item, filename, actors });
    await server.listen();
    url = server.url();
  } else {
    const dir = join(scratch, 'release');
    const verification = item.verification?.scenarios ? item.verification
      : caseId === id ? archived(id).verification : undefined;
    const release = exportApplication({ ...item, verification, number:1 }, dir);
    const local = file => import(pathToFileURL(join(release.directory, 'app', file)).href);
    const { start } = await local('server.mjs');
    const { addAccount } = await local('accounts.mjs');
    server = await start({ port:0, file:filename });
    for (const actor of actors) await addAccount(filename, actor.id, loginPassword, actor);
    url = server.url;
  }
}

async function open(index) {
  const actor = actors[index];
  const context = await browser.newContext({ viewport:{ width,height }, locale:'zh-CN', timezoneId:'Asia/Shanghai',
    reducedMotion:'reduce', serviceWorkers:'block', acceptDownloads:false });
  await context.route('**/*', route => {
    const destination = new URL(route.request().url());
    if (destination.origin === url) return route.continue();
    stats.externalRequests.push(destination.origin);
    return route.abort();
  });
  if (mode === 'embed') {
    const cookie = server.sessionCookie(actor).split('=')[1];
    await context.addCookies([{ name:'aisep_session', value:cookie, url, httpOnly:true, sameSite:'Strict' }]);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const view = { id:actor.id, stats, page, dom:mode === 'embed' ? page.frameLocator('iframe') : page, events:[], url };
  stats.views.push({ actor:actor.id, events:view.events });
  page.on('console', item => {
    if (/content security policy|violates .*style|refused to apply/iu.test(item.text())) {
      stats.csp.push({ actor:actor.id, text:item.text().replace(/'sha256-[^']+'/gu, "'sha256-…'") });
    }
  });
  page.on('pageerror', error => stats.pageErrors.push({ actor:actor.id, text:error.message }));
  page.on('response', response => {
    const [, kind, id] = /^\/api\/(q|cmd)\/([^/]+)$/u.exec(new URL(response.url()).pathname) ?? [];
    if (!kind) return;
    const event = { kind, id, index:view.events.length, status:response.status(),
      ...(kind === 'cmd' && { input:response.request().postDataJSON() }),
      ...(kind === 'q' && { query:Object.fromEntries(new URL(response.url()).searchParams) }) };
    view.events.push(event);
    response.json().then(body => { event.response = body; }, () => { event.unreadable = true; });
  });
  await page.goto(url);
  if (mode === 'standalone') {
    await page.getByLabel('账号').fill(actor.id);
    await page.getByLabel('密码').fill(loginPassword);
    await page.getByRole('button', { name:'登录' }).click();
  }
  assert.ok(await seen(view, 0, event => event.kind === 'q' && event.status === 200), `${actor.id}: initial query missing`);
  return view;
}

async function look(view, name) {
  const image = `${name}.png`;
  const layout = await view.dom.locator('body').evaluate(body => {
    const style = node => getComputedStyle(node);
    const visible = node => node.checkVisibility({ checkOpacity:true, checkVisibilityCSS:true });
    const measure = node => {
      const { x,y,width,height } = node.getBoundingClientRect();
      const { color,backgroundColor,fontSize,opacity } = style(node);
      return { x,y,width,height,color,backgroundColor,fontSize,opacity };
    };
    return { width:innerWidth, height:innerHeight, scrollWidth:document.documentElement.scrollWidth,
      firstHeaders:[...body.querySelectorAll('h1,h2,h3')].filter(visible).slice(0, 6).map(node => node.innerText),
      text:body.innerText.slice(0, 1800),
      controls:[...body.querySelectorAll('button,input:not([type="hidden"]),select,textarea,[role="button"]')].filter(visible)
        .map(node => ({ ...measure(node), name:node.getAttribute('aria-label') || node.innerText || node.labels?.[0]?.innerText,
          action:node.closest('[data-aisep-command]')?.dataset.aisepCommand, active:!node.disabled && node.getAttribute('aria-disabled') !== 'true',
          input:node.dataset.aisepInput, type:node.type })) };
  });
  await view.page.screenshot({ path:join(dir, image), animations:'disabled' });
  stats.screens.push({ name, image, actor:view.id, ...layout });
}

function rows(entity) {
  assert.match(entity, /^[A-Za-z]\w*$/u);
  using db = new DatabaseSync(filename, { readOnly:true });
  return db.prepare(`SELECT * FROM "${entity}" ORDER BY _id`).all();
}

try {
  await prepare();
  browser = await chromium.launch({ executablePath, headless:true });
  stats.browser = browser.version();
  await journeys[id]({ open, look, rows, stats });
  stats.result = 'completed';
} catch (error) {
  stats.result = 'failed';
  stats.error = error.message.replaceAll(scratch, '<scratch>');
} finally {
  await browser?.close();
  await server?.close();
  assert.match(relative(scratchParent, realpathSync(scratch)), /^aisep-visual-[a-z0-9]+$/iu);
  rmSync(scratch, { recursive:true });
  save(join(dir, 'result.json'), stats);
}
console.log(JSON.stringify({ caseId, mode, width, source, result:stats.result, screens:stats.screens.length, csp:stats.csp.length, error:stats.error }));
if (stats.result !== 'completed') process.exitCode = 1;
