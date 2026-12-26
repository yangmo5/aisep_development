import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { prototypeHtml } from '../../../../code/kernel/client/page.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const repo = resolve(import.meta.dirname, '../../../..');
const ev = join(repo, 'proposal/evidence/2026-12-23-intent-ui');
const visual = join(ev, 'visual');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const rel = file => relative(repo, file).replaceAll('\\', '/');
const cssFile = join(repo, 'code/kernel/client/aisep-base.css');
const reference = join(repo, 'code/docs/ui/reference/aisep-base.css');
const baselineFile = join(visual, 'live-second-tmsabS/layout-ad7sgs/aisep-base.css.txt');
const baseline = readFileSync(baselineFile, 'utf8');
assert.equal(sha(baseline), '7078c2544c2c118dd51d03542ca51f27c7e6cc38e7e553fbaaf66eeb243613ca');
assert.deepEqual(readFileSync(cssFile), readFileSync(reference));
const cssDigest = sha(readFileSync(cssFile));
const css = readFileSync(cssFile, 'utf8').replaceAll('\r\n', '\n');
const modes = { baseline: baseline.replaceAll('\r\n', '\n'), production: css };
const out = mkdtempSync(join(process.argv.includes('--archive') ? visual : join(repo, 'tmp'), 'host-css-production-'));
const widths = [480, 760, 1440];
const viewport = width => ({ width, height: width === 1440 ? 900 : 800 });
const { chromium } = createRequire(new URL('../../../../code/package.json', import.meta.url))('playwright');
const chromePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const browser = await chromium.launch({ executablePath: chromePath,
  headless: true, args: ['--disable-background-networking'] });
const chrome = browser.version();
const options = { viewport: viewport(760), serviceWorkers: 'block', acceptDownloads: false, deviceScaleFactor: 1,
  locale: 'zh-CN', timezoneId: 'UTC', colorScheme: 'light', reducedMotion: 'reduce' };
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; sandbox allow-scripts; form-action 'none'; base-uri 'none'";
const url = 'https://offline-audit.invalid/';
const all = [];
const missing = [];
function add(name, path, contractPath) {
  if (!existsSync(path)) { missing.push(name); return; }
  const html = readFileSync(path, 'utf8');
  const digest = sha(readFileSync(path));
  const dupe = all.find(row => row.digest === digest);
  if (dupe) { dupe.aliases.push(name); return; }
  const full = prototypeHtml(html);
  assert.ok(full.includes('<style>' + css + '</style>'));
  const strip = full.replace('<style>' + css + '</style>', '').replace(
    '<style>[hidden]:not([hidden="until-found" i]) { display: none !important; }</style>', '');
  assert.equal(strip, html, name + ' only injected styles may differ');
  all.push({ name, path, digest, html, full, contract: json(contractPath), aliases: [] });
}

for (const id of ['frame', 'advice', 'points', 'practice', 'shipment', 'expense', 'lab', 'tools']) {
  const root = join(ev, 'studio', id);
  const receipt = json(join(root, 'receipt.json'));
  const last = receipt.requests.at(-1).requestId;
  const rootStage = join(root, 'requests', last, 'generation');
  add('studio-' + id, join(rootStage, 'ui/index.html'), join(rootStage, 'contract.json'));
}
for (const [n, run, ids] of [[2, 'live-second-tmsabS', ['food', 'score', 'board', 'frame']],
  [1, 'live-X02Z7O', ['food', 'score', 'board']]]) {
  for (const id of ids) for (const arm of ['A', 'B', 'C']) {
    const path = join(visual, run, id);
    add('round' + n + '-' + id + '-' + arm, join(path, arm, 'ui/index.html'), join(path, 'contract.json'));
  }
}

async function fixturePage(item, enable) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(3500);
  const errors = [];
  const outside = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    if (route.request().url() === url && route.request().isNavigationRequest()) {
      return route.fulfill({ body: item.full, contentType: 'text/html; charset=utf-8',
        headers: { 'Content-Security-Policy': csp } });
    }
    outside.push(route.request().url());
    return route.abort();
  });
  await enable(page);
  await page.goto(url, { waitUntil: 'load' });
  return { page, context, errors, outside };
}

function layoutData() {
  const selector = 'main,form,label,input:not([type=hidden]),textarea,select,button,table,thead,tbody,tr,th,td,dl,dt,dd,' +
    '.row,.stack,.toolbar,.split,.tiles,.empty,.notice,.tag,nav.tabs,ul.list > li,h1,h2,p,[data-aisep-field]';
  const properties = ['display','flexDirection','flexBasis','gap','justifyContent','height','minHeight','maxWidth',
    'width','minWidth','paddingTop','paddingLeft','marginLeft','rowGap','fontWeight','fontSize','lineHeight','color',
    'backgroundColor','opacity','resize','borderTopColor','borderTopWidth','borderRadius','whiteSpace'];
  const round = value => Math.round(value * 10) / 10;
  const nodes = [...document.querySelectorAll(selector)].map((node, i) => {
    const bounds = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const visible = bounds.width > 0 && bounds.height > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const inView = bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
    const control = node.matches('input,textarea,select,button');
    const hit = visible && inView && control && !node.disabled
      ? node.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)) : null;
    return { i, tag: node.localName, id: node.id || null, classes: [...node.classList],
      group: node.closest('[data-aisep-command]')?.dataset.aisepCommand ?? null,
      text: (node.getAttribute('aria-label') || node.getAttribute('placeholder') || node.textContent || '').trim().slice(0, 45),
      visible, hit, box: [bounds.x, bounds.y, bounds.width, bounds.height].map(round),
      style: Object.fromEntries(properties.map(key => [key, style[key]])),
    };
  });
  return { viewport: [innerWidth, innerHeight], scrollWidth: document.documentElement.scrollWidth,
    bodyHeight: document.body.scrollHeight, nodes, queries: window.__queries ?? [] };
}

function sampleFor(contract) {
  const ids = new Map(contract.entities.map(({id}, i) => [id, i + 11]));
  const now = '2026-01-05T15:00:00.000Z';
  const fields = query => {
    const number = ids.get(query.entity);
    const ent = contract.entities.find(row => row.id === query.entity);
    const one = { _id: number, _createdAt: now, _createdBy: 'preview', _rev: 1 };
    for (const field of ent.fields) {
      const defaults = { text: '示例', actor: 'preview', time: now, boolean: false,
        integer: Math.min(field.max ?? 20, Math.max(field.min ?? 1, 1)), enum: field.values?.[0] };
      const ref = /^ref\(([^)]+)\)$/u.exec(field.type)?.[1];
      one[field.id] = field.default ?? defaults[field.type] ?? ids.get(ref) ?? 1;
    }
    return Object.fromEntries(query.fields.map(key => [key, one[key]]));
  };
  return {
    caps: {
      commands: contract.commands.map(command => command.target
        ? { id: command.id, input: command.input, availability: 'select-record', ids: [ids.get(command.target.entity)] }
        : { id: command.id, input: command.input, availability: command.input.length ? 'needs-input' : 'available' }),
      queries: contract.queries.map(({id,input}) => ({id,input})),
    },
    rows: Object.fromEntries(contract.queries.map(query => [query.id, { status: 'ok', rows: [fields(query)] }])),
  };
}

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function survey(item) {
  const { page, context, errors, outside } = await fixturePage(item, page =>
    page.addInitScript(({ caps, rows }) => {
      window.__queries = [];
      window.aisep = Object.freeze({ async caps() { return structuredClone(caps); }, async query(id) {
        window.__queries.push(id);
        return structuredClone(rows[id] ?? { status: 'ok', rows: [] });
      }, async command() { throw new Error('Layout survey does not permit writes'); }, onChange() { return () => {}; } });
    }, sampleFor(item.contract)));
  try {
    await page.waitForFunction(() => window.__queries.length > 0);
    const sizes = {};
    for (const width of widths) {
      await page.setViewportSize(viewport(width));
      sizes[width] = {};
      for (const [mode, style] of Object.entries(modes)) {
        await page.locator('head style').first().evaluate((el, text) => { el.textContent = text; }, style);
        await settle(page);
        sizes[width][mode] = await page.evaluate(layoutData);
        if (width === 760 && ['studio-lab', 'round2-food-C', 'round2-board-A'].includes(item.name)) {
          await page.screenshot({ path: join(out, item.name + '-' + mode + '.png'), animations: 'disabled' });
        }
      }
      await page.locator('head style').first().evaluate((el, text) => { el.textContent = text; }, modes.baseline);
    }
    return { name: item.name, source: rel(item.path), sha256: item.digest, aliases: item.aliases, sizes, errors, outside };
  } finally {
    await context.close();
  }
}

function compare(base, changed) {
  const control = tag => ['input', 'select', 'textarea', 'button'].includes(tag);
  const changes = [];
  assert.deepEqual(base.nodes.map(n => [n.tag, n.id]), changed.nodes.map(n => [n.tag, n.id]));
  for (let index = 0; index < base.nodes.length; index++) {
    const from = base.nodes[index], to = changed.nodes[index];
    if (!from.visible && !to.visible) continue;
    const properties = Object.keys(from.style).filter(key => from.style[key] !== to.style[key]);
    const delta = from.box.map((value, i) => Math.round((to.box[i] - value) * 10) / 10);
    const sized = control(to.tag) && (Math.abs(delta[2]) > 0.5 || Math.abs(delta[3]) > 0.5);
    const displaced = control(to.tag) && (Math.abs(delta[0]) > 0.5 || Math.abs(delta[1]) > 0.5);
    if (properties.length || sized || displaced || from.visible !== to.visible || from.hit !== to.hit) {
      changes.push({ tag: from.tag, id: from.id, classes: from.classes, group: from.group, text: from.text,
        delta, sized, displaced, hidden: from.visible && !to.visible, gainedHit: from.hit === false && to.hit === true,
        lostHit: from.hit === true && to.hit === false, movedBeyond: from.hit === true && to.hit === null,
        fromBox: from.box, toBox: to.box,
        properties: Object.fromEntries(properties.map(key => [key, [from.style[key], to.style[key]]])) });
    }
  }
  return { changedOverflow: changed.scrollWidth - base.scrollWidth, changedBodyHeight: changed.bodyHeight - base.bodyHeight,
    affected: changes };
}

async function kernelFixture(item, kernel, width, actor, events) {
  return fixturePage(item, async page => {
    await page.setViewportSize(viewport(width));
    await page.exposeFunction('__trialKernel', (type, operation, input) => {
      const current = actor();
      const result = type === 'caps' ? kernel.caps(current) : kernel[type](operation, current, input);
      events.push({ type, actor: current.id, operation, input, result });
      return result;
    });
    await page.addInitScript(() => {
      window.aisep = Object.freeze({
        caps: () => window.__trialKernel('caps'),
        query: (id, input) => window.__trialKernel('query', id, input),
        async command(id, input) {
          const result = await window.__trialKernel('command', id, input);
          if (result.status !== 'ok') throw Object.assign(new Error(result.code), result);
          return result;
        },
        onChange() { return () => {}; },
      });
    });
  });
}

async function replaceStyle(page, mode) {
  await page.locator('head style').first().evaluate((el, text) => { el.textContent = text; }, modes[mode]);
}

async function tabFocus(page, input) {
  await page.keyboard.press('Tab');
  const focus = await input.evaluate(el => ({ active: el === document.activeElement, visible: el.matches(':focus-visible'),
    outline: getComputedStyle(el).outlineWidth }));
  assert.ok(focus.active && focus.visible && parseFloat(focus.outline) > 0, 'Expected visible keyboard focus');
  return focus;
}

async function actualTools(item, mode, width) {
  using kernel = openKernel(item.contract, { now: () => '2026-01-05T15:00:00.000Z' });
  const admin = { id: 'admin-1', roles: ['admin'] };
  const member = { id: 'member-1', roles: ['member'] };
  const outsider = { id: 'member-2', roles: ['member'] };
  const create = toolNo => kernel.command('addTool', admin, { toolNo });
  const one = create('A-01'), two = create('A-02');
  assert.ok(one.status === 'ok' && two.status === 'ok');
  assert.equal(kernel.command('borrowTool', member, { toolId: one.id }).status, 'ok');
  let actor = admin;
  const events = [];
  const { page, context, errors, outside } = await kernelFixture(item, kernel, width, () => actor, events);
  try {
    await replaceStyle(page, mode);
    const firstRow = page.locator('[data-aisep-entity="tool"][data-aisep-id="' + one.id + '"]');
    await firstRow.getByText('A-01', { exact: true }).waitFor();
    assert.ok(await firstRow.getByText('借出', { exact: true }).isVisible());
    const input = page.getByRole('textbox', { name: '编号' });
    const submit = page.getByRole('button', { name: '放入工具' });
    await settle(page);
    const formState = await page.evaluate(() => {
      const get = selector => {
        const e = document.querySelector(selector), s = getComputedStyle(e), r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, direction: s.flexDirection, basis: s.flexBasis };
      };
      return { form: get('#addForm'), label: get('#addForm label'), input: get('#toolNo'), button: get('#addBtn'),
        scrollWidth: document.documentElement.scrollWidth };
    });
    await page.screenshot({ path: join(out, 'tools-' + width + '-' + mode + '.png'), animations: 'disabled' });
    {
      const focus = await tabFocus(page, input);
      await page.keyboard.type('A-03');
      await page.keyboard.press('Enter');
      await page.getByText('A-03', { exact: true }).waitFor();
      assert.equal(events.filter(e => e.type === 'command').length, 1);
      const write = events.findIndex(e => e.type === 'command');
      assert.ok(events.slice(write + 1).some(e => e.type === 'query' && e.operation === 'listTools' &&
        e.result.rows.some(row => row.toolNo === 'A-03')));
      assert.equal(await input.evaluate(e => document.activeElement === e), true);
      await input.fill('A-03');
      await submit.click();
      await page.getByText('编号已存在或不可用，请更换编号后再放入。', { exact: true }).waitFor();
      assert.equal(await input.inputValue(), 'A-03');
      assert.deepEqual(events.filter(e => e.type === 'command').map(e => e.result.code ?? e.result.status), ['ok', 'GUARD']);
      assert.equal(kernel.query('listTools', admin).rows.length, 3);
      if (width === 760) await page.screenshot({ path: join(out, 'tools-760-' + mode + '-denied.png'), animations: 'disabled' });
      await page.reload({ waitUntil: 'load' });
      await replaceStyle(page, mode);
      await page.getByText('A-03', { exact: true }).waitFor();
      actor = outsider;
      await page.reload({ waitUntil: 'load' });
      await replaceStyle(page, mode);
      await firstRow.getByText('借出', { exact: true }).waitFor();
      assert.ok(!(await input.isVisible()) && await firstRow.getByRole('button', { name: '归还' }).count() === 0);
      const outsiderRead = events.filter(e => e.actor === outsider.id && e.type === 'query' && e.operation === 'listTools').at(-1);
      assert.deepEqual(Object.keys(outsiderRead.result.rows[0]), ['_id', 'toolNo', 'status']);
      formState.keyboardFocus = focus;
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    return { width, mode, formState, actions: true, events };
  } finally {
    await context.close();
  }
}

async function actualLab(item, mode, width) {
  using kernel = openKernel(item.contract, { now: () => '2026-01-05T15:00:00.000Z' });
  const member = { id: 'member-1', roles: ['member'] };
  const registrar = { id: 'registrar-1', roles: ['registrar'] };
  let actor = registrar;
  const events = [];
  const { page, context, errors, outside } = await kernelFixture(item, kernel, width, () => actor, events);
  try {
    await replaceStyle(page, mode);
    const name = page.locator('#regName');
    const form = page.locator('#registerForm');
    await name.waitFor();
    const formState = await form.evaluate(el => ({ height: el.getBoundingClientRect().height, axis: getComputedStyle(el).flexDirection }));
    assert.equal(formState.axis, mode === 'baseline' ? 'column' : 'row');
    if (mode === 'production') assert.ok(formState.height < 110, 'Instrument registration still forces the input basis onto the height');
    const focus = await tabFocus(page, name);
    await name.fill('Scope-01');
    const register = page.locator('#registerBtn');
    assert.equal(await register.isEnabled(), false, 'Archived page has the documented disabled registration control');
    await page.keyboard.press('Enter');
    assert.equal(await name.inputValue(), 'Scope-01');
    assert.ok(events.some(event => event.type === 'caps' && event.result.commands.some(command => command.id === 'registerInstrument')));
    assert.equal(events.filter(event => event.type === 'command').length, 0);
    assert.equal(await page.locator('#reservePanel').isVisible(), false);
    if (width === 760) await page.screenshot({ path: join(out, `lab-${mode}-disabled.png`), animations: 'disabled' });

    const seeded = kernel.command('registerInstrument', registrar, { name: 'Scope-01' });
    assert.equal(seeded.status, 'ok');
    actor = member;
    await page.reload();
    await replaceStyle(page, mode);
    const select = page.locator('#reserveInstrument');
    assert.deepEqual(await select.selectOption({ label: 'Scope-01' }), [String(seeded.id)]);
    assert.equal(await form.isVisible(), false);
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    return { mode, width, formState, focus, existingRegistrationBlocker: true, seededInstrumentVisibleToMember: true, events };
  } catch (error) {
    writeFileSync(join(out, `lab-${width}-${mode}-failure.json`), JSON.stringify({ message: error.message, events,
      pageText: await page.locator('body').innerText(), errors, outside }, null, 2), { flag: 'wx' });
    throw error;
  } finally { await context.close(); }
}

async function cascadeBehaviors() {
  const html = `<!doctype html><html><head><style>
    .author { display:flex; align-items:center; }
    input.own { flex:1 1 120px; height:34px; padding:3px; }
    </style></head><body>
    <form class="author"><input class="own" type="text" aria-label="Author size"><button>Accept</button></form>
    <form id="stack" class="aisep-form-stack"><input id="fallback" type="text" aria-label="Fallback size"></form>
    <div class="row" id="hidden" hidden>Hidden</div>
    <div class="row" id="findable" hidden="until-found">Findable</div>
    </body></html>`;
  const { context, page } = await fixturePage({ full: prototypeHtml(html) }, () => {});
  try {
    const focus = await tabFocus(page, page.getByRole('textbox', { name: 'Author size' }));
    const states = await page.evaluate(() => {
      const style = selector => getComputedStyle(document.querySelector(selector));
      return { axis: style('.author').flexDirection, authorHeight: style('.own').height, authorPadding: style('.own').padding,
        optedIn: style('#stack').flexDirection, fallback: style('#fallback').height, hidden: style('#hidden').display,
        findable: style('#findable').contentVisibility, findableDisplay: style('#findable').display,
        reduced: style('.own').transitionDuration };
    });
    const { reduced, ...styles } = states;
    assert.deepEqual(styles, { axis: 'row', authorHeight: '34px', authorPadding: '3px', optedIn: 'column', fallback: '36px',
      hidden: 'none', findable: 'hidden', findableDisplay: 'flex' });
    assert.ok(reduced.split(',').every(value => value.trim() === '0s'), 'Reduced motion must remain effective');
    return { ...states, focus };
  } finally { await context.close(); }
}

try {
  const tools = all.find(row => row.name === 'studio-tools');
  const toolsResults = [];
  for (const width of [480, 760]) for (const mode of Object.keys(modes)) {
    toolsResults.push(await actualTools(tools, mode, width));
  }
  const cascade = await cascadeBehaviors();
  const lab = all.find(row => row.name === 'studio-lab');
  const labResults = [];
  for (const width of [480, 760]) for (const mode of Object.keys(modes)) {
    labResults.push(await actualLab(lab, mode, width));
  }
  for (const { mode, formState } of toolsResults) {
    assert.deepEqual([formState.form.direction, formState.input.basis, formState.input.h],
      mode === 'baseline' ? ['column', '120px', 120] : ['row', '120px', 34], 'Tool number must use the author height on the horizontal axis');
  }
  const results = [];
  for (let index = 0; index < all.length; index += 4) {
    results.push(...await Promise.all(all.slice(index, index + 4).map(survey)));
  }
  for (const { path, digest } of all) assert.equal(sha(readFileSync(path)), digest);
  assert.equal(sha(readFileSync(cssFile)), cssDigest);
  const comparisons = results.map(item => {
    const bySize = Object.fromEntries(widths.map(width => [width, Object.fromEntries(
      Object.keys(modes).filter(mode => mode !== 'baseline').map(mode => [mode, compare(item.sizes[width].baseline, item.sizes[width][mode])])
    )]));
    const baseOverflow = Object.fromEntries(widths.map(width => [width, item.sizes[width].baseline.scrollWidth - width]));
    return { name: item.name, source: item.source, sha256: item.sha256, aliases: item.aliases,
      errors: item.errors, outside: item.outside, baseOverflow, bySize };
  });
  const digestChecks = { originalHtmlUntouched: all.length, hostCssUntouched: sha(readFileSync(cssFile)) === cssDigest };
  const source = { css: rel(cssFile), cssDigest, chrome, modes: Object.fromEntries(Object.entries(modes).map(([key,value]) => [key,sha(value)])) };
  const stats = { pages: all.length, missing, widths, source, digestChecks, images: rel(out),
    actualModels: 0, blockedExternal: results.flatMap(r => r.outside), cascade, toolsResults, labResults, comparisons };
  assert.equal(stats.pages, 21);
  for (const row of comparisons) {
    assert.deepEqual(row.errors, [], row.name);
    assert.deepEqual(row.outside, [], row.name);
    for (const { production } of Object.values(row.bySize)) {
      assert.ok(production.changedOverflow <= 0, `${row.name}: new horizontal overflow`);
      assert.ok(!production.affected.some(node => node.lostHit || node.movedBeyond || node.hidden), `${row.name}: lost a visible control`);
    }
  }
  writeFileSync(join(out, 'summary.json'), JSON.stringify(stats, null, 2), { flag: 'wx' });
  process.stdout.write(rel(out) + '\n');
} finally { await browser.close(); }
