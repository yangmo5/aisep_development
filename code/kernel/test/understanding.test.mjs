import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { diffRules } from '../gen/change.mjs';
import { ruleRows, kernelReply, recordLabel } from '../../agent-v1/ui/studio/kernel-understanding.js';
const load = level => JSON.parse(readFileSync(new URL(`fixtures/board/L${level}.json`, import.meta.url)));

test('project understanding follows role-specific conditions, effects and actual changes, independently of source prose', () => {
  const previous = load(2), contract = load(3);
  const changes = diffRules({ contract: previous }, { contract });
  contract.sources = [];
  const rows = ruleRows({ contract, changes });
  const find = (role, id) => rows.find(r => r.role === role && r.id === id);
  assert.match(find('teacher', 'post').result, /已发布/);
  assert.match(find('student', 'post').result, /待审/);
  assert.ok(find('teacher', 'post').changed);
  const perRole = ruleRows({ contract, changes }, true, { contract:previous });
  assert.equal(perRole.find(r => r.id === 'post' && r.role === 'student').changed, false);
  assert.equal(perRole.find(r => r.id === 'post' && r.role === 'teacher').changed, true);
  assert.ok(!find('student', 'remove').changed);
  assert.match(find('student', 'remove').condition, /本人/);
  assert.match(find('student', 'feed').condition, /已发布.*或.*本人/);
  assert.equal(find('teacher', 'feed').condition, '全部记录');
  assert.equal(find('outside', 'feed'), undefined);
  contract.queries[0].where = true;
  assert.equal(ruleRows({ contract }).find(r => r.id === 'feed').condition, '全部记录');
  assert.match(ruleRows({ contract }, false).find(r => r.id === 'post').result, /pending/);
});

test('boolean decisions and negations use business language, including conditional assignments', () => {
  const contract = load(3);
  contract.commands[0].effects[0].set = { approved: ['actor.hasRole','teacher'] };
  contract.commands[2].guard = ['not',['row','approved']];
  const rows = ruleRows({ contract });
  assert.match(rows.find(r => r.role === 'student').result,/未通过/);
  assert.match(rows.find(r => r.role === 'teacher').result,/已通过/);
  assert.match(rows.find(r => r.id === 'approve').condition,/未通过/);
  assert.doesNotMatch(JSON.stringify(rows),/\b(true|false)\b"/);
});


test('the same reply reflects the preview decision and keeps original record text in both languages', () => {
  const turn = { status:'note', requestId:'next' }, tr = (chinese) => chinese;
  const kernel = { current:{ number:1, request:'first' }, history:[] };
  assert.match(kernelReply(turn, kernel, tr),/未采用/);
  kernel.preview = { request:'next' };
  assert.match(kernelReply(turn, kernel, tr),/预览/);
  kernel.current = { number:2, request:'next' };
  delete kernel.preview;
  assert.match(kernelReply(turn, kernel, tr),/已采用.*V2/);
  const ref = { entity:'book', id:2, quote:'book #2 · book 书名' };
  assert.equal(recordLabel(ref,true), '图书 #2 · book 书名');
  assert.equal(recordLabel(ref,false), ref.quote);
});
