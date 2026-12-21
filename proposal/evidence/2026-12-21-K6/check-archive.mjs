// Supplement the Studio flow with the frozen per-operation assertions, including detail reads.
// Only the interface mapping is supplied here, for the exact live-2 archive. No model transport.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHtml } from '../../../code/kernel/gen/pipeline.mjs';
import { validateUi } from '../../../code/kernel/ui-check.mjs';
import { bind } from '../../../code/kernel/ladder/bind.mjs';
import { verify } from '../../../code/kernel/ladder/checks.mjs';
import { beginChange } from '../../../code/kernel/ladder/change-checks.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const board = file => JSON.parse(read(`../../../code/kernel/ladder/board/${file}.json`));
const levels = [...board('levels'), board('L3')];
const student = { a:'student', b:'student', t:'teacher' };
const roles = [{ a:'visitor', b:'visitor' }, { a:'classmate', b:'classmate', x:'visitor' }, student, student];
const actions = {
  '发布': { id:'postMessage', input:'content' },
  '删除': { id:'deleteMessage', input:'messageId' },
  '通过': { id:'approveMessage', input:'messageId' },
};
const report = { mode:'archive', source:'live-2', binding:'fixed, validated with rendered controls', modelCalls:0, levels:[] };
using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-k6-checks-'));
let prior;
for (const [i, level] of levels.entries()) {
  const dir = join(scratch.path, level.id);
  mkdirSync(dir);
  const source = `live-2/raw/0${2*i+2}.txt`;
  const contract = JSON.parse(read(source));
  const html = i === 3 ? prior.html : parseHtml(read(`live-2/raw/0${2*i+3}.txt`));
  const decisions = i ? [] : JSON.parse(read('live-2/raw/01.txt')).decisions;
  const { controls } = await validateUi(contract, html);
  const mapping = {
    roles:roles[i], queries:[{id:'messages',field:'content'}], button:i < 2 ? '发布' : '发布留言',
    actions:Object.fromEntries(level.checks.filter(s => s.do).map(s => [s.do, actions[s.do]])),
    topics:i ? [] : ['谁可以发布留言', '谁在什么条件下可以看到'], ambiguous:[],
  };
  const binding = await bind({ level, contract, controls, decisions, ask:() => JSON.stringify(mapping) });
  const context = { dir, level, contract, html, binding, saved:new Map() };
  const checks = i === 3 ? beginChange({ dir, level, prior }).verify(context) : verify(context);
  const rows = JSON.parse(readFileSync(join(dir, 'checks.json'), 'utf8'));
  assert.deepEqual(rows.map(r => r.step), level.checks);
  report.levels.push({ id:level.id, source, mapping, ...checks, failed:rows.flatMap((r,i) => r.passed ? [] : [{number:i+1,...r}]) });
  if (checks.passed !== checks.total) process.exitCode = 1;
  prior = context;
}
console.log(JSON.stringify(report, null, 2));
