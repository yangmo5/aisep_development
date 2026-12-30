import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { startTrial } from '../gen/change.mjs';
import { replay } from '../runtime/replay.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

const initialPage = '<html><body><h1>Quantities</h1></body></html>';
const revisedPage = '<html><body><h1>Saved quantities</h1></body></html>';
const reply = content => ({ content:typeof content === 'string' ? content : JSON.stringify(content), usage:{total_tokens:15} });

function subject(t, chat) {
  const trials = [];
  t.after(() => trials.forEach(trial => trial.close()));
  const root = dirname(tempFile(t));
  function open() {
    const trial = createKernelTrial(root, {
      orchestration:true, modelClient:{ chat }, inspect:async () => ({controls:[]}),
    });
    trials.push(trial);
    return trial;
  }
  const trial = open();
  const filename = join(root, 'kernel', 'working.sqlite');
  const contract = example();
  contract.queries[0].fields = ['_id','qty'];
  const scenarios = [{
    id:'firstQuantity', sources:['request'],
    steps:[
      {actor:alice, command:'create', input:{qty:3}, expect:{status:'ok', id:1}},
      {actor:alice, query:'own', id:1, expect:{status:'ok', rows:[{_id:1,qty:3}]}},
    ],
  }];
  contract.scenarios = scenarios;
  assert.equal(replay(contract, scenarios).passed, true);
  openKernel(contract, { filename }).close();
  startTrial(filename, { contract, html:initialPage, verification:{
    aligned:true, disagreements:[], scenarios, passedIds:['firstQuantity'], sources:contract.sources,
  } });
  return { trial, open, root, contract };
}

test('a partial answer is saved with its question card and a pure answer remains read-only', async t => {
  const note = '目前每条数量只对创建人可见。';
  const { trial, open } = subject(t, async turns => {
    const { text } = JSON.parse(turns.at(-1).content);
    if (text === '别人能看到吗？') return reply({ turn:{reply:note} });
    assert.match(text, /共享范围/u);
    return reply({
      turn:{reply:note},
      decisions:[{
        text:'谁应该能看到修改后的记录？',
        options:['同一组成员','所有有账号的人'],
        reason:'和该记录有关的人才能处理后续操作。',
      }],
    });
  });
  const answer = await trial.submit({ requestId:'answer', intent:'question', text:'别人能看到吗？' });
  assert.equal(answer.status, 'answered');
  assert.equal(answer.result.message, note);
  assert.equal(trial.view().kernel.preview, undefined);

  const mixed = await trial.submit({ requestId:'clarify', text:'别人能看到吗？我想改共享范围。' });
  assert.equal(mixed.status, 'clarification');
  assert.equal(mixed.result.clarification.questions.length, 1);
  assert.equal(mixed.result.message, note);
  assert.equal(trial.view().kernel.preview, undefined);
  trial.close();
  assert.equal(open().turns().at(-1).result.message, note);
});

test('a reply alongside a page edit retains the reviewable preview and its instruction', async t => {
  const note = '原规则仍然只有创建人能看到自己的记录。';
  const { trial } = subject(t, async turns => {
    const data = JSON.parse(turns.at(-1).content);
    if (data.contract) return reply(revisedPage);
    return reply({ turn:{ reply:note, view:true } });
  });
  const turn = await trial.submit({ requestId:'change', text:'改一下页标题。原来的记录是谁能看？' });
  assert.equal(turn.status, 'note');
  assert.equal(turn.result.presentationOnly, true);
  assert.ok(turn.result.message.startsWith(note));
  assert.match(turn.result.message, /页面结构与文字.*Quantities → Saved quantities/u);
  assert.match(turn.result.message, /改动已生成，可在右侧试用并决定是否采用。/u);
  assert.equal(turn.result.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.equal(trial.view().kernel.preview.presentationOnly, true);
  assert.equal(trial.view().kernel.current.number, 1);
});

test('a page retry after reopening keeps the partial answer without asking for it again', async t => {
  const note = '记录的可见范围沿用现在的规则。';
  const outcomes = [{ turn:{reply:note, view:true} }, new Error('offline'), revisedPage];
  const { trial, open, root } = subject(t, async () => {
    assert.ok(outcomes.length, 'unexpected model call');
    const output = outcomes.shift();
    if (output instanceof Error) throw output;
    return reply(output);
  });
  await assert.rejects(trial.submit({ requestId:'edit', text:'修改页标题，并告诉我现在的可见范围。' }),
    { code:'VIEW_INTERRUPTED' });
  assert.equal(trial.turns().length, 0);
  trial.close();

  const resumed = open();
  const { resumeInput } = resumed.view().kernel;
  assert.ok(resumeInput);
  const turn = await resumed.submit({ ...resumeInput, requestId:'retry', resumeView:true });
  assert.equal(turn.result.resumedView, true);
  assert.equal(turn.result.trialWork.calls, 1);
  assert.ok(turn.result.message.startsWith(note));
  assert.match(turn.result.message, /页面结构与文字.*Quantities → Saved quantities/u);
  assert.match(turn.result.message, /改动已生成，可在右侧试用并决定是否采用。/u);
  assert.equal(turn.result.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
  assert.equal(resumed.view().kernel.preview.presentationOnly, true);
  const retry = readKernelRuns(root).find(run => run.requestId === 'retry');
  const [render] = retry.nodes.filter(node => node.stage === 'render');
  assert.equal(render.status,'completed');
  assert.deepEqual(retry.nodes.find(node => node.stage === 'preview').dependsOn,[render.id]);
  assert.ok(retry.events.every(event => event.code !== 'NODE_REFERENCE_UNKNOWN'));
  assert.equal(outcomes.length, 0);
});

test('a reset while the first response is pending stops a delegated page call on the stale base', async t => {
  let release, firstCall;
  const waiting = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { firstCall = resolve; });
  let calls = 0;
  const { trial, open } = subject(t, async () => {
    if (++calls > 1) return reply(revisedPage);
    firstCall();
    await waiting;
    return reply({ turn:{view:true} });
  });
  const submitted = trial.submit({ requestId:'stale', text:'改一下页标题。' });
  const failed = assert.rejects(submitted, { code:'STALE_BASE' });
  await started;
  try {
    const other = open();
    const { session } = other.view().kernel;
    other.action({ method:'reset', session, confirmed:true });
  } finally {
    release();
  }
  await failed;
  assert.equal(calls, 1);
  assert.equal(trial.turns().length, 0);
  assert.equal(trial.view().kernel.preview, undefined);
});

test('a guarded edit replays prior behavior once in its own node after verification', async t => {
  const text = 'Raise the quantity limit to twelve and update the page title. Keep the same readers.';
  const steps = [
    {actor:alice, command:'create', input:{qty:12}, expect:{status:'ok', id:1}},
    {actor:alice, command:'create', input:{qty:13}, expect:{status:'denied', code:'INVARIANT', ruleId:'bound'}},
    {actor:alice, query:'own', id:1, expect:{status:'ok', rows:[{_id:1,qty:12}]}},
  ];
  const { trial, root, contract } = subject(t, async turns => {
    const data = JSON.parse(turns.at(-1).content);
    if (data.sources) {
      const source = data.sources.find(source => source.text === text);
      assert.ok(source);
      return reply({ scenarios:[{id:'currentLimit', sources:[source.id], steps}] });
    }
    if (data.contract) return reply(revisedPage);
    return reply({ contract:after, turn:{view:true,plan:{method:'contract',
      tasks:[{use:'verify'},{use:'render',after:['verify']}]}} });
  });
  const after = structuredClone(contract);
  after.sources.push({id:'changeLimit', text});
  after.invariants[0].check[1][2][2] = 12;
  after.invariants[0].sources = ['changeLimit'];
  after.scenarios.push({id:'authoredLimit',sources:['changeLimit'],steps});
  assert.equal(replay(after).passed, true);

  const {session} = trial.view().kernel;
  const turn = await trial.submit({requestId:'new-limit',text,session});
  assert.ok(turn.result.preservation.held >= 2);
  assert.equal(trial.view().kernel.current.number, 1);
  assert.equal(trial.view().kernel.preview.number, 2);
  const { nodes } = readKernelRuns(root)[0];
  const [preserve] = nodes.filter(node => node.stage === 'preserve');
  assert.equal(nodes.filter(node => node.stage === 'preserve').length, 1);
  const verify = nodes.find(node => node.stage === 'verify');
  const render = nodes.find(node => node.stage === 'render');
  const preview = nodes.find(node => node.stage === 'preview');
  assert.equal(preserve.status, 'completed');
  assert.deepEqual(preserve.dependsOn, [verify.id]);
  assert.ok(render.dependsOn.includes(verify.id) || render.dependsOn.includes(preserve.id));
  assert.deepEqual(preview.dependsOn,[preserve.id,render.id]);
  const kernelDir = join(root,'kernel');
  const artifacts = readdirSync(kernelDir,{recursive:true}).filter(file => file.endsWith('preservation.json'));
  assert.equal(artifacts.length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(kernelDir,artifacts[0]),'utf8')), turn.result.preservation);
});

test('a parallel page cannot publish when prior visibility loses its proof', async t => {
  const text = 'Let other members see each entry and change the page title.';
  const { trial, root, contract } = subject(t, async turns => {
    const data = JSON.parse(turns.at(-1).content);
    if (data.sources) {
      const source = data.sources.find(source => source.text === text);
      assert.ok(source);
      // This simulated reviewer omits the new cross-person grant. The
      // proposed rule passes these checks yet cannot replace the old access gate.
      const steps = [after.scenarios[0].steps[0], {
        actor:alice, command:'create', input:{qty:11}, expect:{status:'denied',code:'INVARIANT',ruleId:'bound'},
      }, after.scenarios[0].steps[1]];
      return reply({ scenarios:[{id:'incompleteGrant', sources:[source.id], steps}] });
    }
    if (data.contract) return reply(revisedPage);
    return reply({ contract:after, turn:{view:true,plan:{method:'explore',
      tasks:[{use:'verify'},{use:'render',after:[]}]}} });
  });
  const after = structuredClone(contract);
  after.sources.push({id:'grant',text});
  after.queries[0].where = true;
  after.queries[0].sources = ['grant'];
  const {session} = trial.view().kernel;
  await assert.rejects(trial.submit({requestId:'unproven-scope',text,session}), {code:'BUSINESS_REGRESSION'});
  assert.equal(trial.turns().length, 0);
  assert.equal(trial.view().kernel.preview, undefined);
  assert.equal(trial.view().kernel.current.number, 1);
  const {nodes,events} = readKernelRuns(root)[0];
  const [preservation] = nodes.filter(node => node.stage === 'preserve');
  assert.equal(nodes.filter(node => node.stage === 'preserve').length, 1);
  assert.equal(preservation.status, 'failed');
  assert.equal(preservation.code, 'BUSINESS_REGRESSION');
  const page = nodes.find(node => node.stage === 'render');
  assert.equal(page.status,'superseded');
  assert.ok(events.some(event => event.nodeId === page.id && event.type === 'node-superseded'));
});
