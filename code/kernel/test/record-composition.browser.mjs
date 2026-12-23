import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { prototypeHtml } from '../client/page.mjs';
import { includeVisualFoundation } from '../gen/visual-foundation.mjs';

const sheet = `<main class="aisep-sheet">
  <h1>Records</h1>
  <form class="aisep-entry-grid">
    <label class="aisep-field aisep-grow">Reference name as printed on the original record
      <input id="reference" type="text" value="A longer reference retained across changes to the available space">
    </label>
    <label class="aisep-field">Value <input id="value" type="number" value="7"></label>
    <button id="save" type="button" class="primary">Save record</button>
  </form>
  <section aria-labelledby="record-list">
    <h2 id="record-list">Recent records</h2>
    <div class="aisep-scroll" tabindex="0" role="region" aria-labelledby="record-list">
      <table class="aisep-records">
        <thead><tr><th scope="col">Reference</th><th scope="col" class="aisep-number">Value</th><th scope="col" class="aisep-state">Status</th><th scope="col">Action</th></tr></thead>
        <tbody>
          <tr><td>A-017</td><td class="aisep-number">7</td><td><span class="aisep-state tag" data-tone="ok">Ready</span></td><td><button type="button">Open A-017</button></td></tr>
          <tr><td>A-018</td><td class="aisep-number">12,345.00</td><td><span class="aisep-state tag user-state" data-tone="warn">Awaiting review</span></td><td><button type="button">Open A-018</button></td></tr>
        </tbody>
      </table>
    </div>
  </section>
</main>`;

const page = body => `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <style>.user-state { color: #522894; background-color: #f3e9ff; }</style>
</head><body>${body}</body></html>`;

async function desktopPage(t) {
  let playwright;
  try { playwright = createRequire(import.meta.url)('playwright'); }
  catch { t.skip('Playwright is unavailable.'); return; }
  const executablePath = process.env.CHROME_PATH ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  if (executablePath && !existsSync(executablePath)) {
    t.skip('Set CHROME_PATH to a local Chrome.');
    return;
  }
  const browser = await playwright.chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await tab.route('**/*', route => route.abort());
  return tab;
}

async function measure(documentView) {
  return documentView.evaluate(() => {
    function rect(element) {
      const { left, top, bottom, width, height } = element.getBoundingClientRect();
      return { left, top, bottom, width, height };
    }
    const find = selector => document.querySelector(selector);
    const scroll = find('.aisep-scroll');
    return {
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      sheet: rect(find('main')),
      reference: rect(find('#reference')),
      value: rect(find('#value')),
      save: rect(find('#save')),
      scroll: { width: scroll.clientWidth, content: scroll.scrollWidth },
      rows: [...document.querySelectorAll('table tr')].map(row => rect(row).height),
      numbers: [...document.querySelectorAll('.aisep-number')].map(cell => {
        const text = document.createRange();
        text.selectNodeContents(cell);
        const css = getComputedStyle(cell);
        return { end: text.getBoundingClientRect().right, align: css.textAlign, variant: css.fontVariantNumeric };
      }),
      states: [...document.querySelectorAll('tbody .aisep-state')].map(state => ({
        ...rect(state), label: state.innerText, color: getComputedStyle(state).color,
        background: getComputedStyle(state).backgroundColor, clipped: state.scrollWidth > state.clientWidth
      }))
    };
  });
}

test('the record sheet adapts to real desktop pane widths and the standalone window', async t => {
  const tab = await desktopPage(t);
  if (!tab) return;
  const html = prototypeHtml(includeVisualFoundation(page(sheet)));
  await tab.setContent('<!doctype html><iframe name="preview" title="Preview" width="480" height="800" frameborder="0"></iframe>');
  const preview = tab.frame({ name: 'preview' });
  await preview.setContent(html);
  const results = [];
  for (const width of [480, 661, 748]) {
    await tab.locator('iframe').evaluate((frame, pixels) => { frame.width = pixels; }, width);
    results.push(await measure(preview));
    if (width === 480) {
      await preview.locator('.aisep-scroll').focus();
      await tab.keyboard.press('ArrowRight');
      await preview.waitForFunction(() => document.querySelector('.aisep-scroll').scrollLeft > 0, undefined, { timeout: 2000 });
      assert.equal(await preview.evaluate(() => scrollX), 0);
    }
  }
  await tab.setContent(html);
  results.push(await measure(tab));
  assert.deepEqual(results.map(({ viewport }) => viewport), [480, 661, 748, 1440]);

  for (const sample of results) {
    const { viewport, document, sheet, reference, value, save, scroll, rows, numbers, states } = sample;
    t.diagnostic(`${viewport}px: sheet ${sheet.width}px, controls ${[reference, value, save].map(rect => Math.round(rect.width)).join('/')}px × ${reference.height}px, rows ${rows.join('/')}px, table ${scroll.width}/${scroll.content}px`);
    assert.equal(document, viewport, 'the document must not scroll sideways');
    assert.ok(reference.width > value.width + 90, 'the longer field earns the remaining space');
    assert.ok(Math.abs(value.bottom - save.bottom) <= 1, 'the value and the primary action share a baseline');
    for (const control of [reference, value, save]) assert.ok(control.height >= 32 && control.height <= 36);
    assert.ok(Math.abs(reference.height - save.height) <= 1);
    if (viewport === 480) {
      assert.ok(reference.bottom + 7 < value.top, 'the long field is on its own line');
      assert.ok(scroll.content > scroll.width, 'the narrow pane scrolls only inside the table');
    } else {
      assert.ok(Math.abs(reference.bottom - value.bottom) <= 1, 'the fields and action share a line');
      assert.ok(scroll.content <= scroll.width + 1, 'the table fits once the pane is wider');
    }
    if (viewport === 1440) assert.ok(sheet.width >= 1000 && sheet.width <= 1160 && sheet.left >= 100);
    for (const height of rows) assert.ok(height >= 38 && height <= 42, `row height ${height}px`);
    for (const number of numbers) {
      assert.equal(number.align, 'right');
      assert.match(number.variant, /tabular-nums/u);
      assert.ok(Math.abs(number.end - numbers[0].end) <= 1, 'header and values share a right edge');
    }
    assert.deepEqual(states.map(({ label }) => label), ['Ready', 'Awaiting review']);
    assert.ok(Math.abs(states[0].left - states[1].left) <= 1);
    assert.ok(states[0].width < states[1].width && states.every(({ clipped }) => !clipped));
    assert.equal(states[0].color, 'rgb(47, 125, 79)', 'the existing tone palette is retained');
    assert.equal(states[1].color, 'rgb(82, 40, 148)', 'an authored tone wins');
    assert.equal(states[1].background, 'rgb(243, 233, 255)');
  }
});

test('only opted-in records change and row actions keep a visible keyboard focus', async t => {
  const tab = await desktopPage(t);
  if (!tab) return;
  const legacy = includeVisualFoundation(page(`<form class="aisep-entry-grid" id="legacy">
    <label class="aisep-field">Legacy value <input></label><button type="button">Legacy action</button></form>`));
  const legacyMetrics = () => tab.locator('#legacy').evaluate(form => ({
    display: getComputedStyle(form).display,
    input: form.querySelector('input').getBoundingClientRect().toJSON(),
    button: form.querySelector('button').getBoundingClientRect().toJSON()
  }));
  await tab.setContent(prototypeHtml(legacy));
  const before = await legacyMetrics();
  assert.equal(before.display, 'grid');
  await tab.setContent(prototypeHtml(includeVisualFoundation(legacy.replace('</body>', `${sheet}</body>`))));
  assert.deepEqual(await legacyMetrics(), before);

  const header = await tab.locator('.aisep-records th').first().evaluate(element => {
    const { color, backgroundColor, fontWeight } = getComputedStyle(element);
    return { color, backgroundColor, fontWeight };
  });
  assert.deepEqual(header, { color: 'rgb(68, 64, 60)', backgroundColor: 'rgb(250, 250, 249)', fontWeight: '650' });
  const row = tab.locator('.aisep-records tbody tr').first();
  const background = () => row.evaluate(element => getComputedStyle(element).backgroundColor);
  const initial = await background();
  await row.hover();
  assert.notEqual(await background(), initial);
  await tab.locator('.aisep-scroll').focus();
  await tab.keyboard.press('Tab');
  const focused = await tab.getByRole('button', { name: 'Open A-017' }).evaluate(element => ({
    visible: element.matches(':focus-visible'), outline: getComputedStyle(element).outlineStyle
  }));
  assert.deepEqual(focused, { visible: true, outline: 'solid' });
});
