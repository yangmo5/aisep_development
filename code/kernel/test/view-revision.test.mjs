import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { backendActionGuidance, uiActionGuidance } from '../gen/action-availability.mjs';
import { generateUi } from '../gen/pipeline.mjs';
import { policies } from '../client/page.mjs';
import { changePrompt, contractPrompt, uiPrompt } from '../gen/prompts.mjs';
import { viewDirection } from '../gen/view-design.mjs';
import { applyViewEdits } from '../gen/view-revision.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const button = '<button id="save" type="button" data-aisep-command="create">Save</button>';
const css = '.entry{display:grid;grid-template-columns:1fr auto}';
const page = `<!doctype html><html lang="en"><head><style>${css}</style></head><body>
<main><div class="entry"><input id="qty" data-aisep-input="qty">${button}</div></main>
<script>const open = () => aisep.query('own', {}); open();</script>
</body></html>`;
const layout = '.entry{display:grid;grid-template-columns:12rem auto}';
const layoutPage = page.replace(css, layout);
const patch = (...edits) => JSON.stringify({ edits:edits.map(([find,replace]) => ({ find,replace })) });
const inspect = async () => ({ controls:['Save'] });

test('local changes can keep unrelated markup, calls and CSS byte for byte', () => {
  const updated = applyViewEdits(page, patch([button, `${button}<label for="note">Note</label>`], [css, layout]));
  assert.equal(updated, layoutPage.replace(button, `${button}<label for="note">Note</label>`));
  assert.throws(() => applyViewEdits(page, patch(['input','textarea'])), error => error.diagnostic.code === 'UI_EDIT_INVALID');
  assert.throws(() => applyViewEdits(page, patch([button,''], ['id="save"','id="other"'])), error => error.diagnostic.code === 'UI_EDIT_INVALID');
  assert.throws(() => applyViewEdits(page, patch(['absent','#aaa'])), error => error.diagnostic.code === 'UI_EDIT_INVALID');
});

test('adding a field after an appearance revision starts from the accepted layout and preserves the original action', async t => {
  const contract = example();
  const previous = { contract, html:page };
  const dir = dirname(tempFile(t));
  const first = await generateUi({ contract, previous, dir, uiRequested:true, request:'Widen the quantity field', inspect,
    ask(_stage, prompt, data) {
      assert.equal(data.previousHtml, page);
      assert.match(prompt, /找|定位/u);
      return patch([css,layout]);
    } });
  assert.equal(first.html, layoutPage);
  assert.equal(readFileSync(first.uiFile, 'utf8'), layoutPage);

  const request = 'Add an optional note beside the existing controls';
  const next = structuredClone(contract);
  const note = { id:'note', type:'text', required:false };
  next.entities[0].fields.push(note);
  next.commands[0].input.push(note);
  next.queries[0].fields.push(note.id);
  next.sources.push({ id:'next', text:request });
  const added = '<label for="note">Note</label><input id="note" data-aisep-input="note">';
  const revised = await generateUi({ contract:next, previous:{ contract, html:first.html }, dir, inspect,
    request:'Keep the widened field and add the optional note',
    ask(_stage, prompt, data) {
      assert.equal(data.previousHtml, layoutPage);
      assert.equal(data.request, 'Keep the widened field and add the optional note');
      assert.deepEqual(data.revision.changes.map(item => item.group), ['entities','commands','queries']);
      assert.match(prompt, /新增字段时.{0,10}对照原按钮/u);
      return patch([button,button + added]);
    } });
  assert.equal(revised.html, layoutPage.replace(button, button + added));
});

test('a failed replacement is retried against the same base and cannot publish to the UI path', async t => {
  const contract = example();
  const dir = dirname(tempFile(t));
  const previous = { contract, html:layoutPage };
  const invalid = patch([css,'.entry{display:block}']);
  let calls = 0;
  await assert.rejects(generateUi({ contract, previous, dir, uiRequested:true, request:'Change the grid', inspect,
    ask(_stage, _prompt, data, retry) {
      assert.equal(data.previousHtml, layoutPage);
      assert.equal(retry, calls++);
      if (retry) {
        assert.equal(data.previousOutput, invalid);
        assert.equal(data.failure.code, 'UI_EDIT_INVALID');
      }
      return invalid;
    } }), { code:'UI_INVALID', attempts:2 });
  assert.equal(previous.html, layoutPage);
  assert.equal(existsSync(join(dir, 'ui', 'index.html')), false);
});

test('a structure-preserving update reuses the current page without a model call', async t => {
  const contract = example();
  const dir = dirname(tempFile(t));
  const result = await generateUi({ contract, previous:{ contract, html:layoutPage }, dir, inspect,
    ask() { assert.fail('unexpected draw'); } });
  assert.equal(result.html, layoutPage);
  assert.equal(result.attempts, 0);
});

test('opted-in composition styles travel in the verified HTML and are not duplicated when edited', async t => {
  const contract = example();
  const dir = dirname(tempFile(t));
  const unrelated = page.replace('class="entry"', 'class="entry aisep-field-description"');
  const unstyled = await generateUi({ contract, dir, ask:async () => unrelated, inspect });
  assert.equal(unstyled.html, unrelated);
  const source = page.replace('class="entry"', 'class="entry aisep-entry-grid"');
  const generated = await generateUi({ contract, dir, ask:async () => source, inspect });
  assert.match(generated.html, /<head><style data-aisep-composition>\n@layer aisep-composition/u);
  assert.match(generated.html, /<\/style><style>\.entry/u);
  assert.equal(policies(generated.html).styles.split(' ').length, 2);
  const next = await generateUi({ contract, dir, inspect, previous:{ contract, html:generated.html },
    uiRequested:true, request:'Widen the field', ask:async () => patch([css,layout]) });
  assert.equal(next.html, generated.html.replace(css, layout));
});

test('visibility hints use a read path shared by the selected object and its dependent records', () => {
  const parents = { id:'groups', entity:'group', roles:['reader'], fields:['_id','label'] };
  const detail = { id:'details', entity:'detail', roles:['reader'], fields:['_id','value'],
    input:[{ id:'group', type:'ref(group)' }] };
  const advice = queries => viewDirection({ contract:{ queries } }).practices.map(item => item.id);
  assert.deepEqual(advice([parents,detail]), ['context-selection']);
  assert.deepEqual(advice([{ ...parents, roles:['another'] },detail]), []);
  assert.deepEqual(advice([{ ...parents, fields:['label'] },detail]), []);
});

test('split action guidance reaches backend and UI authors and historical edits preserve acceptance intent', () => {
  assert.ok(contractPrompt.includes(backendActionGuidance()));
  assert.ok(uiPrompt.includes(uiActionGuidance()));
  assert.match(changePrompt, /旧记录的既有状态不回算/u);
  assert.match(changePrompt, /保留未受影响的自测和验收/u);
});
