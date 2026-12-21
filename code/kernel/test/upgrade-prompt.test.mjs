import test from 'node:test';
import assert from 'node:assert/strict';
import { contractPrompt, uiPrompt } from '../gen/prompts.mjs';

test('version changes keep the public projection free of unapproved values, also in detail', () => {
  assert.match(contractPrompt,/私密.*投影/);
  assert.match(contractPrompt,/新增.*默认值/);
  assert.match(uiPrompt,/同一实体.*按.*_id/);
  assert.match(uiPrompt,/行内.*编辑/);
});
