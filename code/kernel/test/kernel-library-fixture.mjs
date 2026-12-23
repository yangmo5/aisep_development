import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileHash } from '../export/release-record.mjs';
import { digest } from '../runtime/storage.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { previewChange, startTrial } from '../gen/change.mjs';
import { previewBasis } from '../../agent-v1/server/core/kernel-preview.mjs';
import { alice, bob, example, now } from './example.mjs';

export const ids = { question: 'opening-question', adopted: 'first-adopted', appearance: 'appearance-adopted',
  firstPreview: 'preview-step-1', lastPreview: 'preview-step-2' };
export const answer = '最多保存 10 件，保存后只显示本人记录。';
export const original = '做一份个人用品登记。录入数量时检查上限，保存后同一设备的另一人各看各的记录。';

function page(title, color) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>main{max-width:560px;margin:32px auto;padding:24px;background:${color};border-radius:8px}form{display:flex;gap:8px;flex-wrap:wrap}</style></head>
<body><main><h1>${title}</h1><p data-aisep-rule="invariants.bound">最多保存 10 件</p>
<!-- <form data-aisep-command="change">示意代码不会显示</form> -->
<form data-aisep-command="create"><label>数量 <input data-aisep-input="qty" name="qty" type="number"></label><button>保存</button></form>
<p id="feedback" role="status"></p><ul data-aisep-query="own" id="items"></ul>
<script>
const form=document.querySelector('form'), list=document.querySelector('#items');
async function show(){const reply=await aisep.query('own');list.replaceChildren(...(reply.rows||[]).map(row=>{const line=document.createElement('li');line.textContent=row.qty;return line;}));}
form.addEventListener('submit',async event=>{event.preventDefault();const reply=await aisep.command('create',{qty:Number(form.qty.value)});document.querySelector('#feedback').textContent=reply.status==='ok'?'已保存':reply.code;await show();});
show();
</script></main></body></html>`;
}

export function journal(fixture, change = {}) {
  writeFileSync(fixture.journal, JSON.stringify({ turns: fixture.turns, ...change }, null, 2));
}

export function seedLibrary(directory) {
  const root = join(directory, 'kernel');
  const database = join(root, 'working.sqlite');
  const externDir = join(root, 'extensions');
  mkdirSync(externDir, { recursive: true });
  const contract = example();
  contract.sources = [{ id: 'original', text: original }, { id: 'answer', text: answer }];
  for (const op of [...contract.commands, ...contract.queries]) op.sources = ['original'];
  contract.invariants[0].sources = ['answer'];
  const scenario = { id: 'emptyOwn', sources: ['s1'], steps: [
    { actor: alice, query: 'own', expect: { status: 'ok', rows: [] } },
    { actor: bob, query: 'own', expect: { status: 'ok', rows: [] } },
  ] };
  const verification = { aligned: true, now, sources: [{ id: 's1', text: original }], scenarios: [scenario], passedIds: [scenario.id] };
  const first = { number: 1, contract, extern: {}, html: page('用品登记', '#f4f7fc'), verification };
  const second = { ...first, html: page('我的用品', '#f3f7ef') };
  using runtime = openKernel(contract, { filename: database });
  assert.equal(runtime.command('create', { id: 'private-trial-actor', roles: ['member'] }, { qty: 9 }).status, 'ok');
  startTrial(database, first);
  const money = JSON.parse(readFileSync(new URL('../../software_engineering_templates/practices/2.2.0.json', import.meta.url)))
    .find(row => row.id === 'money-boundaries');
  const retained = JSON.parse(readFileSync(new URL('../../software_engineering_templates/practices/1.0.0.json', import.meta.url)))
    .find(row => row.id === 'form-errors');
  const card = { questions: [{ id:'limit', text:'数量超出范围时如何处理？', options: [
    { id:'first', text:'禁止保存超限数量。' }, { id:'second', text:'保存并提示。' },
  ], recommendation: { kind:'ai', optionId:'first', reason:'通过一次明确的拦截保护已指定的上限。' } }, {
    id:'visibility', text:'另一位使用者能否读取这笔记录？', options: [
      { id:'own', text:'只查看本人记录。' }, { id:'shared', text:'共享记录。' },
    ], recommendation: { kind:'ai', optionId:'own', reason:'将读取范围与实际登录身份绑定。' },
  }, {
    id:'invalid-input', text:'数量格式错误后如何继续？', options: [
      { id:'keep', text:'保留输入并指出错误。' }, { id:'clear', text:'清空输入再重新录入。' },
    ], recommendation: { kind:'practice', optionId:'keep', reason:'保留有效信息。',
      practice: { id:'knowledge.practice.form-errors', version:retained.version, hash:fileHash(JSON.stringify(retained)) } },
  }] };
  const at = '2026-12-23T09:15:00.000Z';
  const turns = [
    { requestId: ids.question, status: 'clarification', text: original, createdAt: at,
      workSteps: [{ key:'productReview', at }], result: { intake: card, knowledge: [
        { id: 'money-boundaries', version: money.version, title: '金额精度与门槛', purpose: 'check', status: 'excluded', reason: '数量并非金额。' },
        { id: 'scoped-visibility', version: money.version, title: '不同身份能读到哪些结果', purpose: 'check', status: 'provided', reason: '原话限定读取人。' },
        { id: 'first-data', title: '第一笔业务的数据来源', purpose: 'check', reason: '旧档未保存是否送审。' },
      ] } },
    { requestId: ids.adopted, intakeRequestId: ids.question, initial: true, status: 'prototype', text: '',
      createdAt: '2026-12-23T09:17:00.000Z', answers: [{ questionId: 'limit', text: answer },
        { questionId: 'visibility', text: '只查看本人记录。' }, { questionId:'invalid-input', text:'清空输入再重新录入。' }],
      reference: { quote: 'private-trial-selection', read: { condition: 'private-trial-condition' } },
      workSteps: [{ key:'inspectView', at }], result: { stageSummary: { uiAttempts: 1 },
        visualReview: { practices: ['首笔结果就地出现。'], sizes: [{ width: 480, height: 900, issues: [] }] } } },
  ];
  const fixture = { directory, root, database, externDir, journal: join(root, 'conversation.json'), first, second, turns };
  journal(fixture, { pendingRead: 'private-trial-filter' });
  return fixture;
}

export function adoptAppearance(fixture, { checked = false } = {}) {
  const { first, second, database, externDir, turns } = fixture;
  const actors = { a: alice, b: bob };
  const change = previewChange({ filename: database, candidate: { ...second, externDir }, externDir, actors, presentationOnly: true });
  change.adopt(ids.appearance);
  turns.push({ requestId: ids.appearance, status: 'note', text: '标题改成「我的用品」，换浅绿色底。',
    createdAt: '2026-12-23T09:22:00.000Z', result: { presentationOnly: true, ...(checked && {
      stageSummary: { uiAttempts: 1 }, visualReview: { sizes: [{ width: 760, height: 900, issues: [] }] },
    }) }, workSteps: checked ? [{ key: 'inspectView' }] : [] });
  journal(fixture);
  assert.equal(digest(first.contract), digest(second.contract));
}

export function previewChain(fixture) {
  const contract = structuredClone(fixture.first.contract);
  contract.invariants[0].check[1][2][2] = 11;
  const entries = [ids.firstPreview, ids.lastPreview].map((requestId, i) => {
    const spec = { ...fixture.second, html: page(i ? '两次预览' : '一次预览', '#f4f7fc'),
      contract: structuredClone(contract) };
    spec.contract.invariants[0].check[1][2][2] += i;
    const baseKey = previewBasis({ ...fixture.first, request: null });
    return { base: 1, baseKey, requestId, spec, ...(i && { parentRequestId: ids.firstPreview }) };
  });
  journal(fixture, { preview: entries });
  return entries;
}

export async function exportCurrent(endpoint, post) {
  const { kernel } = await (await fetch(endpoint + '/workbench')).json();
  const response = await post(`${endpoint}/kernel`, { method: 'export', confirmed: true,
    number: kernel.current.number, hash: kernel.working.hash, session: kernel.session });
  assert.equal(response.status, 200);
  const receipt = await response.json();
  assert.ok(existsSync(join(receipt.directory, 'release-manifest.json')));
  return receipt;
}

export function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

export async function startPackage(directory) {
  const child = spawn(process.execPath, ['app/server.mjs', '--port=0'], { cwd: directory,
    env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const finished = once(child, 'exit');
  let failures = '';
  child.stderr.on('data', chunk => { failures += chunk; });
  async function close() {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await finished;
  }
  const lines = createInterface({ input: child.stdout });
  let timeout;
  try {
    const [address] = await Promise.race([once(lines, 'line'), finished.then(() => []), new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error('Isolated package did not listen within 15 seconds')), 15000);
    })]);
    assert.match(address ?? '', /^http:\/\/127\.0\.0\.1:\d+$/u, failures);
    return { address, [Symbol.asyncDispose]: close };
  } catch (error) {
    if (child.pid) await close();
    throw error;
  } finally {
    clearTimeout(timeout);
    lines.close();
  }
}
