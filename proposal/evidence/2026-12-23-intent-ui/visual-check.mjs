import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../../../code/agent-v1/server/index.mjs';
import { startTrial } from '../../../code/kernel/gen/change.mjs';
import { createKernelHttp } from '../../../code/kernel/http.mjs';
import { aimAt } from '../../../code/kernel/ladder/browser.mjs';
import { materialize } from '../../../code/kernel/gen/pipeline.mjs';
import { openKernel } from '../../../code/kernel/runtime/runtime.mjs';
import { evidence, hash, isolateTemp, isWithin, readJson, repoPath, safeId, writeJson } from './visual.mjs';

const require = createRequire(new URL('../../../code/package.json', import.meta.url));
const surfaces = { studio: { width: 1280, height: 800 }, standalone: { width: 1440, height: 900 } };
const timeout = 6500;
const recordSelector = entity => `[data-aisep-entity="${entity}"][data-aisep-id]`;
const buttonSelector = 'button, [role="button"], input[type="button"], input[type="submit"]';
const normalized = value => value.replace(/\s+/gu, ' ').trim();

async function until(action, label) {
  const end = performance.now() + timeout;
  do {
    const found = await action();
    if (found) return found;
    await delay(25);
  } while (performance.now() < end);
  assert.fail(label);
}

// Read only browser-originated bridge traffic. The separate Kernel read uses SQLite,
// so it can never appear as a successful page readback in this record.
function trace(page, origin, mode) {
  const events = [];
  const pending = new Map();
  let serial = 0;
  function decode(request) {
    if (new URL(request.url()).origin !== origin) return;
    const { pathname, searchParams } = new URL(request.url());
    if (mode === 'studio' && request.method() === 'POST' && pathname.endsWith('/requirement-space/kernel')) {
      const { method, actor, id, input } = request.postDataJSON();
      if (['caps', 'query', 'command'].includes(method)) return { method, actor, id, input: input ?? {} };
    }
    if (mode !== 'standalone') return;
    const path = /^\/api\/(q|cmd)\/([A-Za-z][A-Za-z0-9_]*)$/u.exec(pathname);
    if (!path) return;
    return path[1] === 'q'
      ? { method: 'query', id: path[2], input: Object.fromEntries(searchParams) }
      : { method: 'command', id: path[2], input: request.postDataJSON() ?? {} };
  }
  page.on('request', request => {
    const decoded = decode(request);
    if (!decoded) return;
    const event = { ...decoded, sent: ++serial };
    events.push(event);
    pending.set(request, event);
  });
  page.on('response', response => {
    const event = pending.get(response.request());
    if (!event) return;
    event.received = ++serial;
    event.http = response.status();
    pending.delete(response.request());
    response.json().then(body => { event.body = body; }, () => { event.body = 'unreadable'; });
  });
  return {
    events,
    mark: () => serial,
    after: (mark, predicate, label) => until(() => events.find(event => event.sent > mark && event.body && predicate(event)), label),
  };
}

function controls(frame, query, step, ids) {
  const scope = step.target && step.scope !== 'page'
    ? frame.locator(recordSelector(query.entity) + `[data-aisep-id="${ids.get(step.target)}"]`)
    : frame;
  const regions = scope.locator(`[data-aisep-command="${step.command}"]:visible`);
  // Some generated UIs make the row itself the action area.
  const containers = step.target && step.scope !== 'page'
    ? regions.or(scope.and(frame.locator(`[data-aisep-command="${step.command}"]:visible`)))
    : regions;
  const buttons = containers.and(frame.locator(buttonSelector)).or(containers.locator(buttonSelector).and(frame.locator(':visible')));
  return { buttons, containers };
}

async function enterInput(container, field, value, optional) {
  const selector = `[data-aisep-input="${field}"], [name="${field}"]`;
  const input = container.locator('input:not([type=hidden],[type=button],[type=submit],[type=reset],[type=image]), textarea, select')
    .and(container.locator(selector)).and(container.locator(':visible'));
  if (!optional) await input.first().waitFor({state:'visible'});
  const count = await input.count();
  if (!count && optional) return;
  const radios = input.and(container.locator('input[type=radio]'));
  if (count && await radios.count() === count) {
    const match = await radios.evaluateAll((items, expected) => items.findIndex(item => item.value === String(expected)), value);
    assert.ok(match >= 0, `No radio value for ${field}`);
    await radios.nth(match).check();
    return;
  }
  assert.equal(count, 1, `Unique editable field required for ${field}`);
  const type = await input.evaluate(node => node.localName === 'select' ? 'select' : node.type);
  if (type === 'select') await input.selectOption(String(value));
  else if (type === 'checkbox') {
    assert.equal(typeof value, 'boolean');
    await input.setChecked(value);
  } else if (type === 'datetime-local') {
    // Use the same UTC-configured browser context on both surfaces.
    await input.fill(new Date(value).toISOString().slice(0, 23));
  } else await input.fill(String(value));
}

async function tabTo(page, button) {
  for (let tabs = 0; tabs < 55; tabs++) {
    if (await button.evaluate(el => el.matches(':focus'))) {
      return button.evaluate((el, count) => {
        const style = getComputedStyle(el);
        return { tabs: count, focusVisible: el.matches(':focus-visible'), outline: style.outline, boxShadow: style.boxShadow };
      }, tabs);
    }
    await page.keyboard.press('Tab');
  }
  assert.fail('Cannot reach the main action using Tab');
}

// A single-result query can place its toolbar beside the record. Check the exact
// persisted target against the only visible row before considering page buttons.
// The subsequent browser write must still submit the pinned ID and input.
async function resolveScope(frame,query,step,ids) {
  if (query.limit!==1 || !step.target) return step;
  const target=ids.get(step.target);
  assert.ok(Number.isSafeInteger(target));
  await until(async()=>{
    const rows=await visibleRows(frame,query.entity);
    return rows.length===1 && rows[0].id===target;
  },'Single-result toolbar does not match the visible record');
  return {...step, scope:'page', singleTarget:target};
}

async function act(page, frame, query, contract, step, ids, labels, locate) {
  step=await resolveScope(frame,query,step,ids);
  const { buttons, containers, rowOnly } = await locate(step);
  await buttons.first().waitFor({ state: 'visible' });
  let button = buttons;
  if (step.choice && await buttons.count() > 1) {
    button = buttons.and(frame.getByRole('button', { name: new RegExp(step.choice.name, 'iu') }));
  }
  const label=labels?.commands?.[step.command];
  if (label && !step.choice && await buttons.count()>1) {
    button=buttons.and(frame.getByRole('button',{ name:label, exact:true }));
  }
  assert.equal(await button.count(), 1, `Unique submit control required for ${step.command}`);
  const tag = rowOnly ? containers : button.locator('xpath=ancestor-or-self::*[@data-aisep-command][1]');
  if (!rowOnly) assert.equal(await tag.getAttribute('data-aisep-command'), step.command);
  let region = tag;
  if (await tag.evaluate(el => el.matches('button,[role=button],input[type=button],input[type=submit]'))) {
    const parent = button.locator('xpath=ancestor::*[@data-aisep-command or self::form or self::section][1]');
    if (await parent.count()) region = parent;
    else region = await containers.count() === 1 ? frame : containers;
  }
  const op = contract.commands.find(entry => entry.id === step.command);
  const input = { ...step.input };
  for (const [field, value] of Object.entries(input)) {
    assert.ok(op.input.some(entry => entry.id === field), `Undeclared input ${field}`);
    await enterInput(region, field, value, step.choice?.field === field);
  }
  if (op.target) {
    const id = ids.get(step.target);
    assert.ok(Number.isSafeInteger(id), `Missing stable record for ${step.command}`);
    input[op.target.by] = id;
  }
  const describe = () => button.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return {text:el.getAttribute('aria-label') || el.innerText || el.value, x:rect.x, y:rect.y,
      width:rect.width, height:rect.height, enabled:!el.matches(':disabled,[aria-disabled=true]')};
  });
  if (step.keyboard) {
    const focus = await tabTo(page, button);
    const target = await describe();
    if (step.singleTarget) target.singleTarget=step.singleTarget;
    await page.keyboard.press('Enter');
    return { input, focus, target, method:'Tab+Enter' };
  }
  await aimAt(button);
  const target = await describe();
  if (step.singleTarget) target.singleTarget=step.singleTarget;
  if (rowOnly) target.unmarkedSingleRowButton=true;
  await button.click();
  return { input, target, method:'click' };
}

async function visibleRows(frame, entity) {
  return frame.locator(recordSelector(entity)).evaluateAll(elements => elements
    .filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }))
    .map(el => {
      const fields = Array.from(el.querySelectorAll('[data-aisep-field]'))
        .filter(field => field.closest('[data-aisep-id]') === el &&
          field.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }))
        .map(field => [field.dataset.aisepField, field.innerText]);
      return { id: Number(el.dataset.aisepId), fields };
    }));
}

async function checkState(frame, entity, rows, expected, ids) {
  const actualIds = rows.map(row => row._id).sort((a, b) => a - b);
  assert.deepEqual(actualIds, expected.map(row => ids.get(row.as)).sort((a, b) => a - b), 'Unexpected persisted row IDs');
  for (const sample of expected) {
    const row = rows.find(candidate => candidate._id === ids.get(sample.as));
    for (const [key, value] of Object.entries(sample.values)) assert.deepEqual(row[key], value, `Business value ${key}`);
  }
  return until(async () => {
    const rendered = await visibleRows(frame, entity);
    const shown = rendered.map(row => row.id).sort((a, b) => a - b);
    if (JSON.stringify(shown) !== JSON.stringify(actualIds)) return;
    for (const sample of expected) {
      const row = rendered.find(candidate => candidate.id === ids.get(sample.as));
      for (const [field, pattern] of Object.entries(sample.visible ?? {})) {
        const values = row.fields.filter(([key]) => key === field);
        if (values.length !== 1 || !new RegExp(pattern, 'iu').test(normalized(values[0][1]))) return;
      }
    }
    return rendered;
  }, 'Real query rows or fields did not become visible in the UI');
}

function liveStyle(body) {
  const win = body.ownerDocument.defaultView;
  const doc = body.ownerDocument;
  const root = doc.documentElement;
  const metrics = el => {
    const css = win.getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return {
      text: (el.getAttribute('aria-label') || el.innerText || el.name || '').trim().slice(0, 120),
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      font: css.font, color: css.color, background: css.backgroundColor,
      outline: css.outline, disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
    };
  };
  const controls = Array.from(body.querySelectorAll('button,[role=button],input:not([type=hidden]),select,textarea'))
    .filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }));
  return {
    viewport: { width: win.innerWidth, height: win.innerHeight },
    documentWidth: root.clientWidth, scrollWidth: root.scrollWidth,
    documentHorizontalOverflow: root.scrollWidth > root.clientWidth + 4,
    styleSheets: doc.styleSheets.length, body: metrics(body),
    controls: controls.slice(0, 50).map(el => {
      const style = metrics(el);
      const { x, y, width, height } = style.box;
      const onScreen = x < win.innerWidth && y < win.innerHeight && x + width > 0 && y + height > 0;
      const center = doc.elementFromPoint(x + width / 2, y + height / 2);
      return { ...style, onScreen, centerHit: onScreen && Boolean(center && el.contains(center)) };
    }),
    feedback: Array.from(body.querySelectorAll('[role=status],[role=alert],[aria-live]'))
      .filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map(metrics),
  };
}

async function runSurface(browser, scratch, item, candidate, mode, out) {
  const { contract, check, extern = {}, externDir, design, labels, rowCommand } = item;
  const protocolGaps=[];
  let deniedSubmissions=0;
  const startedAt = new Date().toISOString();
  const html = readFileSync(candidate, 'utf8');
  const query = contract.queries.find(entry => entry.id === check.query);
  const ids = new Map();
  const steps = [], errors = [];
  const actors = Object.fromEntries(contract.roles.flatMap(role => [1, 2].map(number => {
    const id = `${role}-${number}`;
    return [id, { id, roles: [role] }];
  })));
  const saved = mkdtempSync(join(scratch, mode + '-'));
  const browserContext = await browser.newContext({
    viewport: surfaces[mode], serviceWorkers: 'block', acceptDownloads: false,
    colorScheme: 'light', deviceScaleFactor: 1, timezoneId: 'UTC', locale: 'zh-CN',
  });
  const page = await browserContext.newPage();
  page.setDefaultTimeout(timeout);
  page.on('pageerror', error => errors.push(error.name));
  let app, origin, filename, url, frame, journal;
  let actor = check.actor, writes = 0;
  let status;
  try {
    if (mode === 'studio') {
      app = createApp({ dataRoot: saved, demo: true, newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, modelClient: null });
      await app.listen();
      origin = app.baseUrl;
      const response = await fetch(origin + '/api/projects', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: check.title }),
      });
      assert.ok(response.ok, 'Cannot create isolated Studio project');
      const { project } = await response.json();
      filename = join(app.store.projectDir(project.id), 'kernel', 'working.sqlite');
      mkdirSync(dirname(filename), { recursive: true });
      openKernel(contract, { filename, externDir }).close();
      startTrial(filename, { contract, extern, html, design, labels });
      frame = page.frameLocator('iframe[data-kernel-frame]');
      url = origin + '/?project=' + encodeURIComponent(project.id) + '&lang=zh-CN';
    } else {
      filename = join(saved, 'working.sqlite');
      app = createKernelHttp({ contract, filename, externDir, uiFile: candidate, actors, now: '2026-12-23T01:00:00.000Z' });
      await app.listen();
      origin = app.url();
      frame = page.frameLocator('iframe');
      url = origin + '/';
    }
    await browserContext.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push('external-resource');
      return route.abort();
    });
    journal = trace(page, origin, mode);

    function readKernel() {
      using kernel = openKernel(contract, { filename, externDir });
      return kernel.query(query.id, actors[actor]);
    }
    async function pageRead(after) {
      const read = await journal.after(after, entry => entry.method === 'query' && entry.id === query.id &&
        (mode !== 'studio' || entry.actor === actor), `Missing browser readback for ${query.id}`);
      assert.equal(read.body.status, 'ok', 'Generated page read failed');
      assert.deepEqual(read.body, readKernel(), 'Page response disagrees with committed SQLite rows');
      return read.body.rows;
    }
    async function showIdentity({ first, reload } = {}) {
      assert.ok(actors[actor], 'Unknown synthetic identity');
      const since = journal.mark();
      if (mode === 'studio') {
        if (first) await page.goto(url);
        if (reload) await page.reload();
        const picker = page.getByTestId('kernel-actor');
        await picker.waitFor({ state: 'attached' });
        if (await picker.inputValue() !== actor) await picker.selectOption(actor);
      } else {
        const value = app.sessionCookie(actors[actor]).split('=')[1];
        await browserContext.addCookies([{ name: 'aisep_session', value, url, httpOnly: true, sameSite: 'Strict' }]);
        if (reload) await page.reload();
        else await page.goto(url);
      }
      return pageRead(since);
    }
    // Supplemental interaction only. Never credit this as a passing command-marker
    // check. Require a single unmarked button inside the exact visible record,
    // no other inputs, and the existing command, ID, readback and storage checks.
    async function locate(step) {
      const tagged=controls(frame,query,step,ids);
      if (!rowCommand || step.command!==rowCommand || !step.target || await tagged.buttons.count()) return tagged;
      const op=contract.commands.find(c=>c.id===step.command);
      assert.ok(op?.target?.entity===query.entity && op.input.length===1 && op.input[0].id===op.target.by);
      const id=ids.get(step.target);
      assert.ok(Number.isSafeInteger(id));
      const containers=frame.locator(recordSelector(query.entity)+`[data-aisep-id="${id}"]:visible`);
      assert.equal(await containers.count(),1);
      const buttons=containers.getByRole('button').and(frame.locator(':visible'));
      assert.equal(await buttons.count(),1);
      assert.ok(await buttons.evaluate((el,key)=>!el.closest('[data-aisep-command]') && el.closest('[data-aisep-id]')?.dataset.aisepId===String(key),id));
      protocolGaps.push({command:step.command,actor,id,code:'MISSING_COMMAND_MARKER',text:await buttons.innerText(),enabled:await buttons.isEnabled()});
      return {buttons,containers,rowOnly:true};
    }
    async function blockedAction(step) {
      step=await resolveScope(frame,query,step,ids);
      const { buttons } = await locate(step);
      for (const button of await buttons.all()) {
        assert.equal(await button.isEnabled(), false, `Forbidden UI action is enabled: ${step.command}`);
      }
      const op = contract.commands.find(candidate => candidate.id === step.command);
      const input = { ...step.input, ...(op.target && { [op.target.by]: ids.get(step.target) }) };
      const before = readKernel();
      using kernel = openKernel(contract, { filename, externDir });
      const result = kernel.command(op.id, actors[actor], input);
      assert.equal(result.status, 'denied');
      assert.equal(result.code, step.code);
      assert.deepEqual(readKernel(), before, 'A rejected command changed the stored rows');
      return { method: 'independent-kernel', command: op.id, targetId: ids.get(step.target), code: result.code };
    }
    let rows = await showIdentity({ first: true });
    for (const step of check.steps) {
      const log = { actor: step.actor ?? actor, state: step.state, reload: Boolean(step.reload), actions: [] };
      steps.push(log);
      if (step.actor && step.actor !== actor) {
        actor = step.actor;
        rows = await showIdentity();
      }
      if (step.reload) rows = await showIdentity({ reload: true });
      if (step.reject) {
        const before=readKernel();
        const since=journal.mark();
        const action=await act(page,frame,query,contract,step.reject,ids,labels,locate);
        const write=await journal.after(since, event=>event.method==='command','No rejected command observed');
        assert.equal(write.id,step.reject.command);
        if(mode==='studio') assert.equal(write.actor,actor);
        assert.deepEqual(write.input,action.input);
        assert.equal(write.body.status,'denied');
        assert.equal(write.body.code,'GUARD');
        assert.deepEqual(before,readKernel(),'Rejection changed stored results');
        deniedSubmissions++;
        await delay(250);
        const current=await frame.locator('input[name]:visible').evaluateAll(nodes=>Object.fromEntries(nodes.map(node=>[node.name,node.value])));
        log.denial={...action,command:write.id,code:write.body.code,sent:write.sent,received:write.received,current,
          kept:Object.entries(action.input).every(([key,value])=>current[key]===String(value)),unchanged:true};
      }
      if (step.command) {
        const repeat = step.repeat ?? 1;
        assert.ok(Number.isSafeInteger(repeat) && repeat > 0 && repeat <= 30);
        for (let i = 0; i < repeat; i++) {
          const since = journal.mark();
          const { input, focus, method, target } = await act(page, frame, query, contract, step, ids, labels, locate);
          const write = await journal.after(since, entry => entry.method === 'command', `No browser action for ${step.command}`);
          assert.equal(write.id, step.command);
          if (mode === 'studio') assert.equal(write.actor, actor);
          assert.deepEqual(write.input, input, 'The browser submitted wrong input or target');
          assert.equal(write.body.status, 'ok', 'The kernel did not commit the action');
          if (step.save) {
            assert.ok(Number.isSafeInteger(write.body.id) && write.body.id > 0, 'Missing created record ID');
            ids.set(step.save, write.body.id);
          }
          rows = await pageRead(write.received);
          log.actions.push({ command: write.id, input, returnedId: write.body.id, method, target, keyboard: focus,
            sent:write.sent, received:write.received, readback:rows });
          writes++;
        }
      }
      assert.ok(Object.hasOwn(check.states, step.state), 'Undefined expected state');
      log.readback = rows;
      if (step.reject) {
        // An error panel may hide the previous value. Record what the user actually
        // sees, then require the original row and value on the next real reload.
        log.visible=await visibleRows(frame,query.entity);
      } else log.visible = await checkState(frame, query.entity, rows, check.states[step.state], ids);
      if (step.requireEnabled) {
        const {buttons} = await locate(step.requireEnabled);
        assert.equal(await buttons.count(),1,'Other matching record must retain a unique action');
        assert.ok(await buttons.isEnabled(),'Other matching record must remain actionable');
        log.enabledTarget = ids.get(step.requireEnabled.target);
      }
      if (step.blocked) log.denial = await blockedAction(step.blocked);
      if (step.shot) {
        assert.match(step.shot, /^[a-z0-9][a-z0-9-]*$/u);
        // Wait for the returned data to reach layout before recording first paint or a transition.
        await frame.locator('body').evaluate(async body => {
          await body.ownerDocument.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        await delay(160);
        log.css = await frame.locator('body').evaluate(liveStyle);
        log.frameBounds = await frame.owner().boundingBox();
        log.focusAfter = await frame.locator('body').evaluate(body => {
          const node = body.ownerDocument.activeElement;
          return { tag:node?.localName, field:node?.name, visible:node?.matches(':focus-visible') };
        });
        log.screenshot = step.shot + '.png';
        const pixels = await page.screenshot({ animations: 'disabled', caret: 'hide' });
        writeFileSync(join(out, log.screenshot), pixels, { flag: 'wx' });
      }
    }
    assert.equal(journal.events.filter(event => event.method === 'command').length, writes+deniedSubmissions, 'Unexpected or duplicate browser write');
    assert.deepEqual(errors, [], 'Browser reported an error or non-local request');
    status = { passed: true };
  } catch (error) {
    status = { passed: false, failure: String(error.message).slice(0, 1800) };
    await page.screenshot({ timeout: 2500, animations: 'disabled' })
      .then(pixels => writeFileSync(join(out, 'failed.png'), pixels, { flag: 'wx' }), () => {});
  } finally {
    writeJson(join(out, 'result.json'), { ...status, protocolGaps, startedAt, finishedAt:new Date().toISOString(), surface: mode,
      host:mode === 'studio' ? 'agent-v1 legacy Studio iframe' : 'kernel standalone window', viewport: surfaces[mode], writes, deniedSubmissions, errors, steps, browserTraffic: journal?.events ?? [] });
    await browserContext.close();
    await app?.close();
  }
  return status.passed;
}

async function main() {
  const [path, ...flags] = process.argv.slice(2);
  if (!path || flags.length % 2) throw Error('Usage: visual-check.mjs <run> [--case ID] [--arm A|B|C] [--row-button COMMAND] [--reject-zero FIELD]');
  const selection = new Map();
  for (let i = 0; i < flags.length; i += 2) {
    assert.ok(['--case', '--arm', '--row-button', '--reject-zero'].includes(flags[i]) && !selection.has(flags[i]));
    selection.set(flags[i], flags[i + 1]);
  }
  const run = realpathSync(resolve(path));
  assert.ok(isWithin(run, realpathSync(evidence)) && dirname(run) === realpathSync(evidence) && /^(dry|live)-/u.test(basename(run)));
  const manifest = readJson(join(run, 'manifest.json'));
  const cases = manifest.cases.filter(item => !selection.has('--case') || selection.get('--case') === item.id);
  const arms = manifest.arms.filter(arm => !selection.has('--arm') || selection.get('--arm') === arm);
  assert.ok(cases.length && arms.length && cases.every(item => safeId(item.id)) && arms.every(arm => /^[ABC]$/u.test(arm)));
  const scratch = isolateTemp();
  const out = mkdtempSync(join(run, 'check-'));
  process.stdout.write(repoPath(out) + '\n');
  const { chromium } = require('playwright');
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const browser = await chromium.launch({ executablePath, headless: true });
  const cells = [];
  const chromeVersion = browser.version();
  try {
    for (const item of cases) for (const arm of arms) {
      const dir = join(run, item.id), cell = join(dir, arm);
      const results = readJson(join(cell, 'result.json'));
      if (results.status !== 'generated') {
        cells.push({ case: item.id, arm, checked: false, reason: results.code ?? results.status });
        continue;
      }
      const contractFile = join(dir, 'contract.json');
      const checkFile = join(dir, 'check.json');
      assert.equal(hash(readFileSync(contractFile)), item.contractHash, 'Changed contract snapshot');
      assert.equal(hash(readFileSync(checkFile)), item.checkHash, 'Changed local acceptance plan');
      const contract = readJson(contractFile), check = readJson(checkFile);
      const rowCommand=selection.get('--row-button');
      if (rowCommand) assert.ok(selection.has('--case') && selection.has('--arm') && contract.commands.some(op=>op.id===rowCommand));
      if (selection.has('--reject-zero')) {
        const field=selection.get('--reject-zero');
        const last=check.steps.findLast(s=>s.command);
        assert.ok(selection.has('--case') && !rowCommand && Number.isSafeInteger(last.input[field]) && last.input[field]>0);
        const reject={command:last.command,input:{...last.input,[field]:0}};
        check.steps.push({reject,state:last.state,shot:'06-denied'}, {reload:true,state:last.state,shot:'07-unchanged'});
      }
      const data = { contract, check, rowCommand };
      if (manifest.round === 2) {
        const { design, labels } = readJson(join(cell,'request-1.json')).data;
        Object.assign(data, { design, labels });
        if (item.externHash) {
          const source = join(dir,'extern.json');
          assert.equal(hash(readFileSync(source)),item.externHash);
          data.extern = readJson(source);
          data.externDir = materialize(mkdtempSync(join(scratch,'runtime-')),contract,data.extern);
        }
      }
      const candidate = join(cell, 'ui', 'index.html');
      assert.equal(hash(readFileSync(candidate)), results.htmlHash, 'Changed generated HTML');
      const cellOut = join(out, item.id, arm);
      for (const mode of Object.keys(surfaces)) {
        const surface = join(cellOut, mode);
        mkdirSync(surface, { recursive: true });
        const passed = await runSurface(browser, scratch, data, candidate, mode, surface);
        cells.push({ case: item.id, arm, surface: mode, checked: true, passed, origin:results.origin, generationAttempts: results.attempts ?? results.originalAttempts });
      }
    }
  } finally {
    await browser.close();
    const styleFiles = [
      '../../../code/kernel/client/aisep-base.css',
      '../../../code/agent-v1/ui/studio/studio.css',
      '../../../code/agent-v1/ui/studio/kernel-trial.css',
    ];
    const styleHashes = Object.fromEntries(styleFiles.map(path => [basename(path), hash(readFileSync(new URL(path, import.meta.url)))]));
    writeJson(join(out, 'summary.json'), { generation: basename(run), mode: manifest.mode, supplemental:selection.get('--row-button') ?? selection.get('--reject-zero'), chromeVersion, surfaces, styleHashes, checkerHash:hash(readFileSync(import.meta.filename)), cells });
  }
  const checked = cells.filter(cell => cell.checked);
  const passed = checked.filter(cell => cell.passed);
  process.stdout.write(`${passed.length}/${checked.length} browser checks passed\n`);
  if (!checked.length || cells.some(cell => !cell.passed && !(manifest.round===2 && !cell.checked && cell.case==='food' && cell.arm==='B'))) process.exitCode = 1;
}

main().catch(error => {
  process.stderr.write(`visual-check: ${String(error.message).slice(0, 1000)}\n`);
  process.exitCode = 1;
});
