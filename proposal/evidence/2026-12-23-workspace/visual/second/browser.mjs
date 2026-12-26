import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { createKernelHttp } from '../../../../../code/kernel/http.mjs';
import { exportApplication } from '../../../../../code/kernel/export/index.mjs';
import { archived, loadSnapshot, local, repo, root, save, sha } from '../cases.mjs';
import { control, identities, journeys, seen } from '../browser-cases.mjs';
import { expenseJourney } from './expense-browser.mjs';

const here = import.meta.dirname;
const [run, id, source, size] = process.argv.slice(2);
assert.match(run, /^[a-z0-9-]+$/u);
assert.ok(['expense','practice','score'].includes(id));
assert.ok(['archive','previous','experiment'].includes(source));
const width = Number(size);
const height = { 480:712, 760:800, 1440:900 }[width];
assert.ok(height);
const embed = width !== 1440;
const previous = id === 'expense' ? join(root, 'runs/revision/expense-layout/snapshot') : join(root, 'runs/first/score/snapshot');
const experiment = id === 'expense' ? join(here, 'recovery/model-paper-release/snapshot')
  : id === 'practice' ? join(here, 'recovery/practice-fence/snapshot') : join(here, 'runs/score/snapshot');
assert.ok(source !== 'previous' || id !== 'practice');
const item = source === 'archive' ? archived(id) : loadSnapshot(source === 'previous' ? previous : experiment);
const out = join(here, 'browser', run, id, source);
mkdirSync(out, { recursive:true });
const dir = join(out, `${embed ? 'embed' : 'standalone'}-${width}`);
mkdirSync(dir);

const temp = realpathSync(tmpdir());
const scratch = mkdtempSync(join(temp, 'aisep-first-view-'));
const db = join(scratch, 'browser.sqlite');
const actors = identities[id];
const password = 'isolated-candidate-check';
const { chromium } = createRequire(join(repo, 'code/package.json'))('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const stats = { id, source, mode:embed ? 'embed' : 'standalone', width, height, html:{ path:local(item.uiFile), sha256:sha(item.html) },
  modelCalls:0, views:[], screens:[], csp:[], pageErrors:[], externalRequests:[], directDenials:[] };
let server, browser, url;

async function prepare() {
  if (embed) {
    server = createKernelHttp({ ...item, filename:db, actors });
    await server.listen();
    url = server.url();
  } else {
    const verification = item.verification ?? archived(id).verification;
    const release = exportApplication({ ...item, verification, number:1 }, join(scratch, 'release'));
    const load = name => import(pathToFileURL(join(release.directory, 'app', name)).href);
    const { start } = await load('server.mjs');
    const { addAccount } = await load('accounts.mjs');
    server = await start({ port:0, file:db });
    for (const actor of actors) await addAccount(db, actor.id, password, actor);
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
  if (embed) {
    const value = server.sessionCookie(actor).split('=')[1];
    await context.addCookies([{ name:'aisep_session', value, url, httpOnly:true, sameSite:'Strict' }]);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const view = { id:actor.id, stats, page, dom:embed ? page.frameLocator('iframe') : page, events:[], url };
  stats.views.push({ actor:actor.id, events:view.events });
  page.on('console', line => {
    if (/content security policy|violates .*style|refused to apply/iu.test(line.text())) {
      stats.csp.push(line.text().replace(/'sha256-[^']+'/gu, "'sha256-…'"));
    }
  });
  page.on('pageerror', error => stats.pageErrors.push(error.message));
  page.on('response', response => {
    const [, kind, name] = /^\/api\/(q|cmd)\/([^/]+)$/u.exec(new URL(response.url()).pathname) ?? [];
    if (!kind) return;
    const event = { kind, id:name, index:view.events.length, status:response.status(),
      ...(kind === 'cmd' && { input:response.request().postDataJSON() }) };
    view.events.push(event);
    response.json().then(body => { event.response = body; }, () => { event.unreadable = true; });
  });
  await page.goto(url);
  if (!embed) {
    await page.getByLabel('账号').fill(actor.id);
    await page.getByLabel('密码').fill(password);
    await page.getByRole('button', { name:'登录', exact:true }).click();
  }
  assert.ok(await seen(view, 0, event => event.kind === 'q' && event.status === 200), `${actor.id}: initial query missing`);
  return view;
}

async function look(view, name) {
  const image = `${name}.png`;
  const layout = await view.dom.locator('body').evaluate(async body => {
    await document.fonts.ready;
    const visible = node => node.checkVisibility({ opacityProperty:true, visibilityProperty:true });
    const controls = [...body.querySelectorAll('input,select,textarea,button')].filter(visible).map(node => {
      const box = node.getBoundingClientRect();
      return { name:node.getAttribute('aria-label') || node.innerText || node.labels?.[0]?.innerText,
        x:box.x, y:box.y, width:box.width, height:box.height, enabled:!node.disabled };
    });
    return { width:innerWidth, scrollWidth:document.documentElement.scrollWidth, text:body.innerText.slice(0, 1800), controls };
  });
  await view.page.screenshot({ path:join(dir, image), animations:'disabled' });
  stats.screens.push({ name, image, actor:view.id, ...layout });
  assert.ok(layout.scrollWidth <= layout.width, `Horizontal overflow at ${name}`);
}

function rows(entity) {
  assert.match(entity, /^[A-Za-z]\w*$/u);
  using sqlite = new DatabaseSync(db, { readOnly:true });
  return sqlite.prepare(`SELECT * FROM "${entity}" ORDER BY _id`).all();
}

async function probeOriginalPractice() {
  const view = await open(0);
  await look(view, '01-empty');
  // Use the visible fields once to diagnose the failure beyond missing input markers.
  const name = view.dom.locator('input[name="name"]');
  const minutes = view.dom.locator('input[name="targetMinutes"]');
  const button = control(view.dom, 'addPiece').first();
  const markerValues = await Promise.all([name.getAttribute('data-aisep-input'), minutes.getAttribute('data-aisep-input')]);
  await name.fill('The Swan');
  await minutes.fill('15');
  const mark = view.events.length;
  await button.click();
  const write = await seen(view, mark, event => event.kind === 'cmd' && event.id === 'addPiece');
  stats.firstEntry = { inputMarkers:markerValues, buttonType:await button.getAttribute('type'),
    wrote:Boolean(write), persisted:rows('piece').length, draft:[await name.inputValue(), await minutes.inputValue()] };
  await look(view, '02-first-entry-attempt');
  assert.ok(write, 'Valid input and click did not reach addPiece in the sandbox');
  assert.deepEqual(markerValues, ['name', 'targetMinutes'], 'Editable controls still need their bound input identifiers');
}

try {
  await prepare();
  browser = await chromium.launch({ executablePath, headless:true });
  stats.browser = browser.version();
  if (id === 'practice' && source === 'experiment') await probeOriginalPractice();
  else {
    const journey = id === 'expense' && source === 'experiment' ? expenseJourney : journeys[id];
    await journey({ open, look, rows, stats });
  }
  assert.deepEqual([...stats.csp, ...stats.pageErrors, ...stats.externalRequests], []);
  stats.result = 'completed';
} catch (error) {
  stats.result = 'failed';
  stats.error = error.message.replaceAll(scratch, '<scratch>');
} finally {
  await browser?.close();
  await server?.close();
  assert.match(relative(temp, realpathSync(scratch)), /^aisep-first-view-[a-z0-9]+$/iu);
  rmSync(scratch, { recursive:true });
  save(join(dir, 'result.json'), stats);
}
console.log(JSON.stringify({ id, source, width, result:stats.result, screens:stats.screens.length, error:stats.error }));
if (stats.result !== 'completed') process.exitCode = 1;
