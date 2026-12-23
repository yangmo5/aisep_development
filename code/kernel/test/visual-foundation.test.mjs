import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyScopedStyles, styleContext } from '../gen/route-view.mjs';
import { includeVisualFoundation } from '../gen/visual-foundation.mjs';

const page = (body, head = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const recordSheet = '<main class="aisep-sheet"><table class="aisep-records"></table></main>';
const authoredCss = '.user-state { color: #572782; }';
const authored = `<style>${authoredCss}</style>`;

test('composition is opt-in and retains the legacy helpers', () => {
  const plain = page('<main class="aisep-field-description aisep-sheet-copy">Record</main>');
  assert.equal(includeVisualFoundation(plain), plain);

  const legacy = includeVisualFoundation(page('<form class="aisep-entry-grid"><label class="aisep-field">Value <input></label></form>'));
  assert.match(legacy, /\.aisep-entry-grid \{\s+display: grid;/u);
  assert.doesNotMatch(legacy, /table\.aisep-records/u);
  assert.equal(includeVisualFoundation(legacy), legacy);

  const headless = includeVisualFoundation(`<!doctype html><html lang="en">${recordSheet}</html>`);
  assert.match(headless, /<html lang="en"><head><style data-aisep-composition>/u);
  assert.match(headless, /table\.aisep-records/u);
  assert.equal(includeVisualFoundation(headless), headless);
});

test('a layout edit upgrades an old composition and coalesces duplicate managed styles', () => {
  const before = includeVisualFoundation(page('<main class="aisep-scroll">Old layout</main>', authored));
  const oldBlock = before.match(/<style data-aisep-composition>[\s\S]*?<\/style>/u)[0];
  const expected = includeVisualFoundation(page(recordSheet, authored));
  const newBlock = expected.match(/<style data-aisep-composition>[\s\S]*?<\/style>/u)[0];
  const revised = before.replace('<main class="aisep-scroll">Old layout</main>', recordSheet);
  assert.notEqual(newBlock, oldBlock);
  assert.equal(includeVisualFoundation(revised), expected);
  assert.equal(includeVisualFoundation(revised.replace(authored, newBlock + authored + oldBlock)), expected);
  assert.equal(includeVisualFoundation(expected), expected);
});

test('composition markers inside authored raw text or attribute values are preserved', () => {
  const example = '<style data-aisep-composition>.sample{color:red}</style>';
  const literals = `<!--${example}--><script>const example = ${JSON.stringify(example)};</script>`;
  const onlyAuthoredStyle = '<style title="example data-aisep-composition">.custom { color: blue; }</style>';
  const before = page(recordSheet, literals + onlyAuthoredStyle);
  const after = includeVisualFoundation(before);
  assert.match(after, /<head><style data-aisep-composition>/u);
  assert.ok(after.endsWith(literals + onlyAuthoredStyle + `</head><body>${recordSheet}</body></html>`));
  assert.equal(includeVisualFoundation(after), after);
});

test('the style-only editor sees authored CSS and leaves the managed block alone', () => {
  const html = includeVisualFoundation(page(recordSheet, authored));
  assert.deepEqual(styleContext(html), [authoredCss]);
  assert.equal(applyScopedStyles(html, [{ find: 'color: #572782;', replace: 'color: #164a38;' }]),
    html.replace('#572782', '#164a38'));
  assert.throws(() => applyScopedStyles(html, [{ find: 'letter-spacing: -.045em;', replace: 'letter-spacing: 0em;' }]),
    { code: 'UI_EDIT_SCOPE' });
});
