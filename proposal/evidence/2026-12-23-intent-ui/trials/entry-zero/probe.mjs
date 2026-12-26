import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKernelHttp } from '../../../../../code/kernel/http.mjs';
import { openKernel } from '../../../../../code/kernel/runtime/runtime.mjs';
import { validateUi } from '../../../../../code/kernel/ui-check.mjs';

const phase = process.argv[2];
assert.ok(['before', 'after', 'final', 'practice'].includes(phase), 'Specify before, after, final, or practice');
const output = new URL(`${phase}.json`, import.meta.url);
assert.ok(!existsSync(output), 'The historical report is already recorded');
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const temp = relative(repo, tmpdir());
assert.ok(isAbsolute(temp) || temp === '..' || temp.startsWith(`..${sep}`), 'Use an external system temporary directory');
using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-entry-zero-'));
const studio = new URL('../../studio/', import.meta.url);
const read = (base, name) => readFileSync(new URL(name, base), 'utf8');
const archive = (name, request) => {
  const base = new URL(`${name}/requests/${request}/`, studio);
  return {
    contract: JSON.parse(read(base, 'snapshot/contract.json')),
    html: read(base, 'generation/ui/index.html'),
  };
};
const { contract, html } = archive('points-r5-live', '28772d21-5002-42e1-93c4-8e5c8b9ab832');
const practice = archive('practice', '29346148-5f38-4ba5-bbc9-4a3e5de720f1');
const variant = (buttons) => {
  let source = html;
  for (const [button, cap] of buttons) {
    const assignment = `${button}.disabled=busy||!${cap}||locked;`;
    assert.ok(source.includes(assignment));
    source = source.replace(assignment, `${button}.disabled=(ready&&!row)||busy||!${cap}||locked;`);
  }
  return source;
};
const left = ['btnL', 'okL'], right = ['btnR', 'okR'];
const pages = { archive: html, 'both-disabled': variant([left, right]), 'left-disabled': variant([left]) };
const ids = { left: 'scoreLeftStart', right: 'scoreRightStart' };
const scorer1 = { id: 'scorer-1', roles: ['scorer'] }, scorer2 = { id: 'scorer-2', roles: ['scorer'] };
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const { chromium } = createRequire(new URL('../../../../../code/package.json', import.meta.url))('playwright');
const browser = await chromium.launch({ executablePath: chrome, headless: true });

async function withPage(spec, source, actor, inspect) {
  const uiFile = join(scratch.path, 'archive.html');
  writeFileSync(uiFile, source);
  const app = createKernelHttp({ contract: spec, uiFile, actors: { actor } });
  await app.listen(0);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  try {
    const origin = app.url();
    const cookie = app.sessionCookie(actor);
    const get = path => fetch(origin + path, { headers: { cookie } }).then(response => response.json());
    const [name, value] = cookie.split('=');
    await context.addCookies([{ name, value, url: origin }]);
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    const commands = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/cmd/')) {
        commands.push({ id: request.url().split('/').at(-1), input: request.postDataJSON() });
      }
    });
    await page.goto(origin);
    return await inspect({ page, frame: page.frameLocator('iframe'), origin, get, commands });
  } finally {
    await context.close();
    await app.close();
  }
}

function replay(pageId, actor, side, wanted) {
  return withPage(contract, pages[pageId], actor, async ({ page, frame, origin, get, commands }) => {
    const caps = await get('/api/caps');
    const initial = await get('/api/q/currentGame');
    const permitted = caps.commands.filter(command => command.availability === 'available').map(command => command.id);
    await frame.getByText('尚未开始', { exact: true }).waitFor({ timeout: 5000 });
    const l = frame.getByRole('button', { name: '左方加一分', exact: true });
    const r = frame.getByRole('button', { name: '右方加一分', exact: true });
    const buttons = { left: { visible: await l.isVisible(), enabled: await l.isEnabled() },
      right: { visible: await r.isVisible(), enabled: await r.isEnabled() } };
    assert.deepEqual([buttons.left.visible, buttons.right.visible], [true, true]);
    if (pageId === 'both-disabled') assert.deepEqual([buttons.left.enabled, buttons.right.enabled], [false, false]);
    if (phase === 'after' && actor.id === 'scorer-1' && pageId !== 'left-disabled') {
      await page.screenshot({ path: fileURLToPath(new URL(`${pageId}-empty.png`, import.meta.url)) });
    }
    const button = side === 'left' ? l : r;
    let click, browserReadback;
    if (wanted === 'written') {
      const readback = page.waitForResponse(response => response.url().includes('/api/q/currentGame'), { timeout: 5000 });
      await button.click({ timeout: 1500 });
      click = 'written';
      browserReadback = await (await readback).json();
      assert.equal(browserReadback.rows.length, 1);
      await frame.getByText('进行中', { exact: true }).waitFor({ timeout: 5000 });
      assert.deepEqual(commands, [{ id: ids[side], input: {} }]);
    } else {
      await assert.rejects(button.click({ timeout: 900 }), { name: 'TimeoutError' });
      click = 'disabled-timeout';
      assert.deepEqual(commands, []);
    }
    const final = await get('/api/q/currentGame');
    if (actor.roles.length) {
      assert.deepEqual(initial, { status: 'ok', rows: [] });
      assert.equal(final.rows.length, wanted === 'written' ? 1 : 0);
      if (wanted === 'written') {
        const [row] = final.rows;
        assert.deepEqual([row.scoreLeft, row.scoreRight], side === 'left' ? [1, 0] : [0, 1]);
      }
    } else {
      assert.equal(final.code, 'ROLE');
      assert.deepEqual(permitted, []);
    }
    using proof = openKernel(contract);
    const proofCommand = proof.command(ids[side], actor, {});
    assert.equal(proofCommand.status, actor.roles.length ? 'ok' : 'denied');
    return { pageId, actor, port: new URL(origin).port, buttons, side, click, commands, permitted, initial, browserReadback, final, proofCommand };
  });
}

function replayPractice() {
  const actor = { id: 'user-1', roles: ['user'] };
  const input = { name: 'Isolated practice sample', targetMinutes: 15 };
  return withPage(practice.contract, practice.html, actor, async ({ frame, origin, get, commands }) => {
    const initial = await get('/api/q/listPieces');
    assert.deepEqual(initial, { status: 'ok', rows: [] });
    await frame.locator('#addName').fill(input.name);
    await frame.locator('#addMinutes').fill(String(input.targetMinutes));
    await frame.getByRole('button', { name: 'Add piece', exact: true }).click({ timeout: 5000 });
    await frame.getByText(input.name, { exact: true }).first().waitFor({ timeout: 5000 });
    assert.deepEqual(commands, [{ id: 'addPiece', input }]);
    const final = await get('/api/q/listPieces');
    using proof = openKernel(practice.contract);
    assert.deepEqual(proof.query('listPieces', actor), initial);
    assert.equal(proof.command('addPiece', actor, input).status, 'ok');
    assert.deepEqual(final, proof.query('listPieces', actor));
    assert.deepEqual(final.rows, [{ _id: 1, ...input, done: false }]);
    return { pageId: 'practice', actor, port: new URL(origin).port, commands, initial, final };
  });
}

const chromeVersion = browser.version();
let browserRuns;
try {
  browserRuns = phase === 'practice' ? [await replayPractice()] : [
    await replay('archive', scorer1, 'left', 'written'),
    await replay('archive', scorer2, 'right', 'written'),
    await replay('both-disabled', scorer1, 'left', 'blocked'),
    await replay('both-disabled', scorer2, 'right', 'blocked'),
    await replay('left-disabled', scorer1, 'right', 'written'),
    await replay('archive', { id: 'visitor', roles: [] }, 'left', 'blocked'),
  ];
} finally {
  await browser.close();
}

async function inspect(spec, source) {
  try {
    const { queries, commands, entries } = await validateUi(spec, source, { checkCreate: true });
    return { queries, commands, entries };
  } catch (error) {
    if (error.code !== 'UI_ENTRY_DISABLED') throw error;
    return { diagnostic: error.diagnostic };
  }
}

const checker = {};
if (phase !== 'practice') {
  for (const [name, source] of Object.entries(pages)) checker[name] = await inspect(contract, source);
}
checker.practice = await inspect(practice.contract, practice.html);
const report = {
  phase, chrome: chromeVersion, node: process.versions.node, time: new Date().toISOString(),
  archiveSha256: createHash('sha256').update(phase === 'practice' ? practice.html : html).digest('hex'),
  database: 'A fresh in-memory HTTP kernel for every browser run and a separate in-memory proof',
  browserRuns, checker,
};
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ phase, browserRuns: browserRuns.length, checker }));
assert.equal(checker.practice.entries.find(entry => entry.command === 'addPiece').status, 'actionable');
if (phase === 'before') {
  assert.ok(checker['both-disabled'].entries.every(entry => entry.reason === 'unsupported-input'));
} else if (phase !== 'practice') {
  assert.deepEqual(checker.archive.entries.map(entry => entry.status), ['actionable', 'actionable']);
  assert.equal(checker['both-disabled'].diagnostic.code, 'UI_ENTRY_DISABLED');
  assert.deepEqual(checker['left-disabled'].entries.map(entry => entry.status), ['observed', 'actionable']);
}
