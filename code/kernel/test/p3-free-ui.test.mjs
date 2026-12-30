import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { startTrial } from '../gen/change.mjs';
import { generateCandidate, generateUi } from '../gen/pipeline.mjs';
import { assessFreeChange, combinePreviewStability } from '../gen/ui-pipeline.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { deriveFallbackPresentation } from '../dsl/presentation.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

function contractFor(text) {
  const contract = example();
  contract.sources = [{ id: 'request', text }];
  contract.scenarios = [{ id: 'created', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 1 }, expect: { status: 'ok', id: 1 } },
  ] }];
  return contract;
}

test('the first authoring response can carry a user-evidenced free-page choice without changing the contract', async t => {
  const text = '个人工具：用可拖动刻度调整输入，再保存实际结果。';
  const contract = contractFor(text);
  const result = await generateCandidate({ text, orchestration: {}, dir: dirname(tempFile(t)),
    async ask() { return JSON.stringify({ contract, uiIntent: { mode: 'html', quote: '用可拖动刻度调整输入' } }); },
  });
  assert.equal(result.uiIntent?.mode, 'html');
  assert.equal(result.uiIntent?.quote, '用可拖动刻度调整输入');
  assert.deepEqual(result.contract, contract);
});

test('a page choice invented from model advice is not treated as user evidence', async t => {
  const text = '记录自己的数量。';
  const contract = contractFor(text);
  const result = await generateCandidate({ text, orchestration: {}, dir: dirname(tempFile(t)),
    async ask() { return JSON.stringify({ contract, uiIntent: { mode: 'html', quote: '使用自由画布' } }); },
  });
  assert.equal(result.uiIntent, undefined);
});

test('ordinary cold-start requests keep the native path when it is enabled', async t => {
  let trial;
  t.after(() => trial?.close());
  const project = dirname(tempFile(t));
  const text = 'Only change your own quantity, up to ten.';
  const contract = contractFor(text);
  contract.queries[0].fields = ['_id', 'qty'];
  const checks = { actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [
    { id: 'checks', sources: ['s1'], steps: [
      { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
      { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
      { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
    ] },
  ] };
  trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { async chat(turns) {
      const data = JSON.parse(turns.at(-1).content);
      const value = data.basePresentation ? deriveFallbackPresentation(contract, {})
        : data.sources && data.entities && data.commands ? checks : { contract };
      return { content: JSON.stringify(value), usage: { total_tokens: 1 } };
    } },
  });
  const result = await trial.submit({ requestId: 'ordinary-native', text, session: trial.view().kernel.session });
  assert.equal(result.status, 'prototype');
  assert.ok(trial.view().kernel.current.presentation);
  assert.equal(result.result.uiIntent, undefined);
});

test('picking an element of an existing HTML project does not turn it into a native page', async t => {
  let trial;
  t.after(() => trial?.close());
  const project = dirname(tempFile(t));
  const root = join(project, 'kernel');
  mkdirSync(root, { recursive: true });
  const filename = join(root, 'working.sqlite');
  const contract = contractFor('Only change your own quantity, up to ten.');
  const html = '<!doctype html><html><head><title>Tool</title></head><body><main id="focus">Old</main></body></html>';
  const revised = html.replace('Old', 'New');
  openKernel(contract, { filename }).close();
  startTrial(filename, { contract, html, verification: { aligned: true, sources: contract.sources,
    scenarios: contract.scenarios, passedIds: ['created'], disagreements: [] } });
  const calls = [];
  trial = createKernelTrial(project, { orchestration: true, designReview: false, nativePresentation: true,
    runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    inspect: async () => ({ controls: [] }), modelClient: { async chat(turns) {
      const input = JSON.parse(turns.at(-1).content);
      calls.push(input);
      const answer = input.previousHtml ? revised : { turn: { view: true } };
      return { content: typeof answer === 'string' ? answer : JSON.stringify(answer), usage: { total_tokens: 1 } };
    } } });
  const turn = await trial.submit({ requestId: 'html-picked', text: '调整这个区域的排版',
    selectedTarget: { target: 'focus' }, session: trial.view().kernel.session });
  assert.equal(turn.result.presentationOnly, true);
  assert.ok(calls.some(input => input.previousHtml === html));
  assert.equal(trial.view().kernel.preview.presentation, undefined);
});

test('a free-page revision receives the selected page reference as unverified context', async t => {
  const contract = contractFor('Only change your own quantity, up to ten.');
  const html = '<!doctype html><html><head><title>Tool</title></head><body><main id="focus">Old</main></body></html>';
  const referenceContext = { source: { kind: 'current', version: 1 },
    target: { kind: 'element', id: 'css:#focus' }, targetStatus: 'page-location-unverified' };
  let received;
  await generateUi({ contract, dir: dirname(tempFile(t)), previous: { contract, html }, uiRequested: true,
    request: '调整这个区域的排版', changeContext: { referenceContext },
    inspect: async () => ({ controls: [] }),
    ask: async (_stage, prompt, data) => { received = { prompt, data }; return html.replace('Old', 'New'); },
  });
  assert.deepEqual(received.data.referenceContext, referenceContext);
  assert.match(received.prompt, /引用.*不是.*授权/u);
});

test('an HTML page cannot publish an unrelated known business change', async t => {
  const previousContract = contractFor('Only change your own quantity, up to ten.');
  const candidate = structuredClone(previousContract);
  candidate.queries[0].where = ['and', candidate.queries[0].where, ['gt', ['row', 'qty'], 0]];
  candidate.commands.find(command => command.id === 'create').guard = ['gte', ['input', 'qty'], 0];
  const html = '<!doctype html><html><head><title>Tool</title></head><body><main>Old</main></body></html>';
  await assert.rejects(generateUi({ contract: candidate, dir: dirname(tempFile(t)),
    previous: { contract: previousContract, html }, authoredHtml: html.replace('Old', 'New'),
    changeContext: { text: '修改查询 own 的筛选条件', answers: [] }, inspect: async () => ({ controls: [] }) }),
  error => error.code === 'UI_INVALID' && error.failure?.code === 'UI_CHANGE_SCOPE'
    && error.failure.violations.some(item => item.key === 'command:create'));
});

test('an HTML layout change is not reported as a verified P scope', async t => {
  const contract = contractFor('Only change your own quantity, up to ten.');
  const html = '<!doctype html><html><head><title>Tool</title></head><body><main>Old title</main></body></html>';
  const result = await generateUi({ contract, dir: dirname(tempFile(t)), previous: { contract, html },
    authoredHtml: html.replace('Old title', 'New title'), changeContext: { text: '调整页面标题', answers: [] },
    inspect: async () => ({ controls: [] }) });
  assert.equal(result.stabilityReceipt?.verdict, 'UNKNOWN_SCOPE');
  assert.ok(result.stabilityReceipt.actualChanges.some(item => item.kind === 'html'));
});

function roleChangeCase() {
  const before=contractFor('Members and viewers can read their own entries.');
  before.roles.push('auditor');
  before.queries[0].roles.push('viewer','auditor');
  before.queries[0].input=[{id:'term',type:'text'},{id:'limit',type:'integer'}];
  const after=structuredClone(before);
  after.queries[0].roles=after.queries[0].roles.filter(role=>role!=='viewer');
  const html='<html><body>Old</body></html>';
  const assess=contract=>assessFreeChange({previous:{contract:before,html},contract,html:html.replace('Old','New'),
    changeContext:{text:'修改查询 own 不允许 viewer 查看'}});
  return {before,after,assess};
}

test('an explicitly scoped role change keeps other rights and is checked with a separate scenario',()=>{
  const {before,after,assess}=roleChangeCase();
  const receipt=assess(after), change=receipt.actualChanges.find(item=>item.key==='query:own');
  assert.ok(change.details.some(item=>item.path==='roles.viewer' && item.change==='removed' && item.supported));
  assert.ok(!receipt.unresolvedChanges.includes('query:own'));
  assert.equal(receipt.verdict,'UNKNOWN_SCOPE'); // The changed HTML remains for review.
  assert.ok(receipt.scenarioReplays.some(item=>item.scenarioId==='created' && item.baselinePass && item.candidatePass));
  for(const [contract,viewerAllowed] of [[before,true],[after,false]]) {
    const kernel=openKernel(contract);
    try {
      const member={id:'same-author',roles:['member']}, viewer={id:'same-author',roles:['viewer']};
      assert.equal(kernel.command('create',member,{qty:3}).status,'ok');
      assert.equal(kernel.query('own',member,{}).rows[0].qty,3);
      const result=kernel.query('own',viewer,{});
      assert.equal(result.status,viewerAllowed?'ok':'denied');
      if(!viewerAllowed) assert.equal(result.code,'ROLE');
    } finally { kernel.close(); }
  }
  const extra=structuredClone(after);
  extra.queries[0].roles=extra.queries[0].roles.filter(role=>role!=='member');
  const unverified=assess(extra);
  assert.ok(unverified.actualChanges.find(item=>item.key==='query:own').details
    .some(item=>item.path==='roles.member' && !item.supported));
  assert.ok(unverified.unresolvedChanges.includes('query:own'));
});

for(const change of ['removed','modified']) test(`a scoped query role edit reports an unrequested input ${change}`,()=>{
  const {after,assess}=roleChangeCase();
  if(change==='removed') after.queries[0].input.shift();
  else after.queries[0].input[0].required=true;
  const receipt=assess(after), query=receipt.actualChanges.find(item=>item.key==='query:own');
  assert.ok(query.details.some(item=>item.path==='input.term' && item.change===change && !item.supported));
  assert.ok(receipt.unresolvedChanges.includes('query:own'));
  assert.equal(receipt.verdict,'UNKNOWN_SCOPE');
});

test('successive HTML previews report the net difference from the adopted page', () => {
  const contract = contractFor('Only change your own quantity, up to ten.');
  const base = { contract, html: '<html><body>First</body></html>' };
  const candidate = { contract, html: '<html><body>Last</body></html>' };
  const combined = combinePreviewStability({ base, candidate,
    prior: { verdict: 'UNKNOWN_SCOPE', unresolvedChanges: ['html:markup'] }, latest: { verdict: 'PASS' } });
  assert.equal(combined.verdict, 'UNKNOWN_SCOPE');
  assert.equal(combined.actualChanges.find(change => change.key === 'html:markup').beforeText, 'First');
  assert.equal(combined.actualChanges.find(change => change.key === 'html:markup').afterText, 'Last');
});

for (const unrelated of [false, true]) {
  test(`the HTML Studio entry ${unrelated ? 'blocks a known unrelated rule' : 'keeps an unresolved page change for review'}`, async t => {
    let trial;
    t.after(() => trial?.close());
    const project = dirname(tempFile(t)), root = join(project, 'kernel');
    mkdirSync(root, { recursive: true });
    const filename = join(root, 'working.sqlite');
    const contract = contractFor('Only change your own quantity, up to ten.');
    contract.queries[0].fields = ['_id', 'qty'];
    const request = '修改查询 own 的筛选条件';
    const candidate = structuredClone(contract);
    candidate.sources.push({ id: 'revision', text: request });
    candidate.queries[0].sources.push('revision');
    candidate.queries[0].where = ['and', candidate.queries[0].where, ['gt', ['row', 'qty'], 0]];
    if (unrelated) candidate.commands.find(command => command.id === 'create').guard = ['gte', ['input', 'qty'], 0];
    const html = '<!doctype html><html><head><title>Tool</title></head><body><main data-aisep-rule="bound">Old title</main></body></html>';
    openKernel(contract, { filename }).close();
    startTrial(filename, { contract, html, verification: { aligned: true, sources: contract.sources,
      scenarios: contract.scenarios, passedIds: ['created'], disagreements: [] } });
    const checks = { actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } }, scenarios: [
      { id: 'checks', sources: ['s1'], steps: [
        { actor: 'v', command: 'create', input: { qty: 1 }, expect: { reject: 'ROLE' } },
        { actor: 'a', command: 'create', input: { qty: 1 }, expect: { id: 1 } },
        { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 1 }] } },
      ] },
    ] };
    trial = createKernelTrial(project, { orchestration: false, designReview: false, nativePresentation: true,
      runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } }, inspect: async () => ({ controls: [] }),
      modelClient: { async chat(turns) {
        const data = JSON.parse(turns.at(-1).content);
        const value = data.previousHtml ? html.replace('Old title', 'New title')
          : data.sources && data.entities && data.commands ? checks : { contract: candidate };
        return { content: typeof value === 'string' ? value : JSON.stringify(value), usage: { total_tokens: 1 } };
      } },
    });
    const submit = () => trial.submit({ requestId: `html-rule-${unrelated}`, text: request, session: trial.view().kernel.session });
    if (unrelated) {
      await assert.rejects(submit(), error => error.code === 'UI_INVALID' && error.failure?.code === 'UI_CHANGE_SCOPE'
        && error.failure.violations.some(item => item.key === 'command:create'));
      assert.equal(trial.view().kernel.preview, undefined);
    } else {
      const turn = await submit();
      assert.equal(turn.result.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
      assert.match(turn.result.message, /页面结构与文字/u);
      assert.match(turn.result.message, /Old/u);
      assert.match(turn.result.message, /New/u);
      assert.ok(trial.view().kernel.preview);
    }
  });
}
