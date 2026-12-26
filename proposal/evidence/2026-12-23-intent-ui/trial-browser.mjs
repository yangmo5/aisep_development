import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const origin = 'http://127.0.0.1:4385';
const evidenceRoot = fileURLToPath(new URL('./trials/', import.meta.url));
const workspaceUrl = new URL('../../../', import.meta.url);
const staticResources = new Set(['script', 'stylesheet', 'font', 'image', 'media']);
const workingReads = new Set(['workbench', 'conversation', 'kernel-frame']);
const outcomes = new Set(['passed', 'failed', 'partial', 'blocked']);
const timeout = 10_000;

function projectBase(projectId) {
  if (!/^p_\d{8}_[a-f0-9]{6}$/u.test(projectId)) throw new Error('Expected an authorized synthetic project ID');
  return `/api/projects/${projectId}/requirement-space`;
}

function slug(value) {
  if (typeof value !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)) throw new Error('Expected a filename label');
  return value;
}

function identifier(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,79}$/iu.test(value) ? value : undefined;
}

export function classifyStudioRequest(projectId, request) {
  const base = projectBase(projectId);
  const url = new URL(request.url);
  const path = url.pathname;
  if (url.origin !== origin || url.username || url.password) return 'outside-studio';
  if (request.method === 'POST' && path === `${base}/kernel`) return 'kernel';
  if (request.method !== 'GET') return 'write-blocked';
  if (path === '/api/projects') return 'navigation';
  if (path.startsWith(`${base}/`) && workingReads.has(path.slice(base.length + 1))) return 'working-read';
  if (path.startsWith('/api/projects/')) return 'project-read-blocked';
  if (path === '/' || (staticResources.has(request.resource) && !/^\/(?:api|__build|p)(?:\/|$)/iu.test(path))) {
    return 'shell';
  }
  return 'read-blocked';
}

export function kernelMethodAllowed(method, commandAvailable = false) {
  return method === 'caps' || method === 'query' || (method === 'command' && commandAvailable === true);
}

async function waitForReply(find) {
  const deadline = Date.now() + timeout;
  do {
    const exchange = find();
    if (exchange) return exchange;
    await pause(40);
  } while (Date.now() < deadline);
  throw new TrialStop('missing-page-response');
}

class TrialStop extends Error {}

// Collect fragments from the observed output element. Keep the screenshot as the visual check.
export async function visibleTextFragments(locator) {
  await locator.waitFor({ state: 'visible' });
  return locator.evaluate(element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const fragments = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      const text = node.nodeValue.replace(/\s+/gu, ' ').trim();
      if (box.width > 0 && box.height > 0 && text) fragments.push(text);
    }
    return fragments;
  });
}

// The caller supplies one project from an explicit batch authorization. Importing this module is offline.
export async function runStudioTrial({ approvedProject, caseId, runId, syntheticActors = [], viewport = { width: 1440, height: 900 } }, exercise) {
  const { id: projectId, title } = approvedProject ?? {};
  const base = projectBase(projectId);
  if (typeof title !== 'string' || !title.trim()) throw new Error('Expected the exact authorized project title');
  const caseRoot = join(evidenceRoot, slug(caseId));
  const directory = join(caseRoot, slug(runId));
  const worktree = await realpath(workspaceUrl);
  const scratchParent = await realpath(new URL('tmp/intent-ui/', workspaceUrl));
  if (relative(worktree, scratchParent) !== join('tmp', 'intent-ui')) throw new Error('Unexpected Chrome scratch path');
  await mkdir(caseRoot, { recursive: true });
  await mkdir(directory);
  const report = {
    source: 'isolated-studio-chrome', caseId, runId, projectId, viewport,
    startedAt: new Date().toISOString(), steps: [], captures: [], blockedRequests: {}, pageErrors: 0,
  };
  const authorizedActors = new Set(syntheticActors);
  const exchanges = [];
  const pending = new WeakMap();
  let order = 0;
  let armed;
  let context;
  let scratch;
  let step = 'open-project';

  const writeBlocked = () => report.blockedRequests['write-blocked'] || report.blockedRequests['kernel-method-blocked'];

  async function refuse(route, reason) {
    const key = reason === 'outside-studio' && route.request().method() !== 'GET' ? 'write-blocked' : reason;
    report.blockedRequests[key] = (report.blockedRequests[key] ?? 0) + 1;
    await route.abort('blockedbyclient');
  }

  async function summary(exchange, summarizeRows) {
    const { method, operation, actor, startOrder, responseOrder, response } = exchange;
    const body = await response.json().catch(() => null);
    const status = ['ok', 'denied', 'error'].includes(body?.status) ? body.status : 'unknown';
    const rows = method === 'query' && status === 'ok' && Array.isArray(body.rows) ? body.rows : undefined;
    return {
      method, operation, actor, startOrder, responseOrder, http: response.status(), status,
      ...(method === 'query' && body && { envelopeFields: Object.keys(body).sort() }),
      ...(method === 'command' && status === 'ok' && Number.isSafeInteger(body.id) && { recordId: body.id }),
      ...(rows && { rowCount: rows.length, ...(summarizeRows && { observed: summarizeRows(rows) }) }),
    };
  }

  try {
    scratch = await mkdtemp(join(scratchParent, 'trial-chrome-'));
    const { chromium } = await import('../../../code/node_modules/playwright/index.mjs');
    context = await chromium.launchPersistentContext(scratch, {
      channel: 'chrome', headless: true, viewport, locale: 'zh-CN', serviceWorkers: 'block',
      acceptDownloads: false, artifactsDir: join(scratch, 'artifacts'),
    });
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', async route => {
      const request = route.request();
      const kind = classifyStudioRequest(projectId, {
        url: request.url(), method: request.method(), resource: request.resourceType(),
      });
      if (kind === 'kernel') {
        let payload;
        try { payload = request.postDataJSON(); } catch { return refuse(route, 'kernel-method-blocked'); }
        const method = payload?.method;
        const operation = identifier(payload?.id);
        const actor = authorizedActors.has(payload?.actor) ? payload.actor : undefined;
        if (authorizedActors.size && !actor) return refuse(route, 'kernel-method-blocked');
        const commandAvailable = Boolean(armed && !armed.exchange && (!armed.operation || armed.operation === operation)
          && (!armed.syntheticActor || armed.syntheticActor === actor)
          && (!armed.checkInput || (method === 'command' && armed.checkInput(payload.input) === true)));
        if (!kernelMethodAllowed(method, commandAvailable)) return refuse(route, 'kernel-method-blocked');
        const exchange = { request, method, operation, actor, startOrder: ++order };
        if (method === 'command') armed.exchange = exchange;
        exchanges.push(exchange);
        pending.set(request, exchange);
      } else if (kind !== 'navigation' && kind !== 'working-read' && kind !== 'shell') {
        return refuse(route, kind);
      }
      await route.continue();
    });

    const page = context.pages()[0] ?? await context.newPage();
    page.setDefaultTimeout(timeout);
    page.on('pageerror', () => { report.pageErrors += 1; });
    page.on('response', response => {
      const exchange = pending.get(response.request());
      if (!exchange) return;
      exchange.response = response;
      exchange.responseOrder = ++order;
    });
    const nav = page.getByRole('navigation', { name: /^(最近项目|Recent projects)$/u });
    const project = nav.getByRole('button', { name: title, exact: true });
    const stage = page.locator('main.k-stage');
    const iframe = stage.locator(`.k-frame-host iframe[src^="${base}/kernel-frame?"]:visible`);
    const frame = iframe.contentFrame();

    async function ready() {
      await project.waitFor({ state: 'visible' });
      if (await project.getAttribute('aria-current') !== 'page') throw new TrialStop('project-not-selected');
      if (await stage.locator('.k-panes.preview').isVisible()) throw new TrialStop('active-preview');
      await iframe.waitFor({ state: 'visible' });
      await stage.locator('.k-frame-host[aria-busy="false"]').waitFor({ state: 'visible' });
      if (await stage.locator('.k-panes.preview').isVisible()) throw new TrialStop('active-preview');
    }

    async function command(locate, { operation, keyboard = false, syntheticActor, checkInput } = {}) {
      await ready();
      if (writeBlocked()) throw new TrialStop('disallowed-write-attempt');
      if (armed || (operation !== undefined && !identifier(operation))) throw new TrialStop('invalid-command-binding');
      const control = locate(frame);
      await control.waitFor({ state: 'visible' });
      await control.click({ trial: true });
      if (writeBlocked()) throw new TrialStop('disallowed-write-attempt');
      if (authorizedActors.size && (!authorizedActors.has(syntheticActor) || !operation || !checkInput)) {
        throw new TrialStop('missing-command-constraint');
      }
      const ticket = { operation, syntheticActor, checkInput };
      armed = ticket;
      try {
        if (keyboard) await control.press('Enter');
        else await control.click();
        const exchange = await waitForReply(() => ticket.exchange?.response && ticket.exchange);
        return await summary(exchange);
      } finally {
        armed = undefined;
      }
    }

    async function readsSince(after, { operation, syntheticActor, requireRead = true, summarizeRows } = {}) {
      const reads = () => exchanges.filter(exchange => exchange.method === 'query' && exchange.response &&
        exchange.startOrder > after && (operation === undefined || exchange.operation === operation) &&
        (syntheticActor === undefined || exchange.request.postDataJSON().actor === syntheticActor));
      if (requireRead) await waitForReply(() => reads()[0]);
      return Promise.all(reads().map(exchange => summary(exchange, summarizeRows)));
    }

    async function capsSince(after, syntheticActor) {
      if (!authorizedActors.has(syntheticActor)) throw new TrialStop('unexpected-caps-identity');
      const exchange = await waitForReply(() => exchanges.find(item => item.method === 'caps' && item.response
        && item.startOrder > after && item.actor === syntheticActor));
      const body = await exchange.response.json().catch(() => null);
      const ids = items => Array.isArray(items) ? items.map(item => identifier(item.id)).sort() : null;
      return { actor: exchange.actor, startOrder: exchange.startOrder, responseOrder: exchange.responseOrder,
        http: exchange.response.status(), commands: ids(body?.commands), queries: ids(body?.queries) };
    }

    async function capture(label) {
      await ready();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await frame.locator('body').evaluate(() => document.fonts.ready.then(() => true));
      const name = `${slug(label)}.png`;
      await writeFile(join(directory, name), await stage.screenshot(), { flag: 'wx' });
      report.captures.push(name);
      return name;
    }

    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await project.waitFor({ state: 'visible' });
    if (await project.getAttribute('aria-current') !== 'page') await project.click();
    await ready();
    const result = await exercise({
      page, stage, frame, ready, command, readsSince, capsSince, capture, mark: () => order,
      requestCounts: () => ({ sent: exchanges.filter(x => x.method === 'command').length,
        blocked: (report.blockedRequests['write-blocked'] ?? 0) + (report.blockedRequests['kernel-method-blocked'] ?? 0) }),
      begin: label => { step = slug(label); },
      // Record only selected synthetic values and explicit observations.
      record: observation => report.steps.push({ ...observation, step, at: new Date().toISOString() }),
    });
    if (!outcomes.has(result)) throw new TrialStop('missing-outcome');
    report.outcome = result;
  } catch (error) {
    const assertion = error?.code === 'ERR_ASSERTION';
    report.outcome = assertion ? 'failed' : 'blocked';
    report.stop = {
      step,
      reason: error instanceof TrialStop ? error.message : assertion ? 'assertion-failed' :
        error?.name === 'TimeoutError' ? 'browser-timeout' : 'run-error',
    };
  } finally {
    try {
      await context?.close();
      if (scratch) {
        const resolved = await realpath(scratch);
        if (dirname(resolved) !== scratchParent || !basename(resolved).startsWith('trial-chrome-')) {
          throw new TrialStop('unexpected-scratch-path');
        }
        await rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
      }
    } catch {
      report.scratchCleanup = 'incomplete';
    }
    report.finishedAt = new Date().toISOString();
    report.requests = exchanges.map(({ method, operation, actor, startOrder, responseOrder, response }) => ({
      method, operation, actor, startOrder, responseOrder, ...(response && { http: response.status() }),
    }));
    if (writeBlocked()) {
      report.outcome = 'blocked';
      report.stop ??= { step, reason: 'disallowed-write-attempt' };
    }
    await writeFile(join(directory, 'browser.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  }
  return report;
}
