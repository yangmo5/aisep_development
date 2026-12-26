import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { publicInput, verifyExpectations } from '../gen/expectation.mjs';
import { generateCandidate, generateTurn } from '../gen/pipeline.mjs';
import { splitTurn } from '../gen/route-turn.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

// The two authoring attempts in the December 23 Studio replay used
// capability/text for [verify, render] and [verify], respectively.
test('known capability field aliases preserve task order and discard free-form instructions', () => {
  for (const uses of [['verify', 'render'], ['verify']]) {
    const output = { contract: {} };
    const turn = { plan: { tasks: uses.map(capability => ({ capability, text:'Run using this capability.' })) } };
    assert.deepEqual(splitTurn({ ...output, turn }), {
      output,
      route: { plan: { tasks: uses.map(use => ({ use })) } },
    });
  }
  const plan = { tasks:[{ capability:'verify', effort:'high' }, { use:'render', after:['verify'] }] };
  assert.deepEqual(splitTurn({ turn:{plan} }).route.plan.tasks,
    [{ use:'verify', effort:'high' }, { use:'render', after:['verify'] }]);
});

test('capability aliases do not authorize unknown tasks, conflicting keys or invalid dependencies', () => {
  for (const tasks of [
    [{ capability:'install', text:'Install immediately.' }],
    [{ capability:'verify', use:'render' }],
    [{ capability:'verify' }, { use:'verify' }],
    [{ capability:'verify', after:['render'] }],
    [{ capability:'render', after:['render'] }],
    [{ capability:'render' }, { capability:'inspectView' }],
    [{ capability:'verify', text:{ intent:'verify' } }],
    [{ use:'verify', extra:true }],
  ]) {
    assert.throws(() => splitTurn({ turn:{ plan:{tasks} } }), { code:'TURN_PLAN_INVALID' });
  }
});

test('the initial product request and plan correction show the same valid envelope', async t => {
  const contract = example();
  contract.scenarios = [{ id:'first', sources:['request'], steps:[
    { actor:alice, command:'create', input:{ qty:2 }, expect:{ status:'ok', id:1 } },
  ] }];
  const text = contract.sources[0].text;
  const calls = [];
  const result = await generateCandidate({ text, dir:dirname(tempFile(t)), designReview:true, orchestration:{},
    async ask(stage, instruction, input) {
      calls.push({ stage, instruction, input:structuredClone(input) });
      const use = calls.length === 1 ? 'install' : 'verify';
      return JSON.stringify({ contract, turn:{ plan:{ tasks:[{ use }] } } });
    },
  });
  assert.deepEqual(calls.map(({stage}) => stage), ['productDraft', 'contract']);
  assert.deepEqual(result.route.plan.tasks, [{ use:'verify' }]);
  assert.ok(Buffer.byteLength(calls[0].instruction, 'utf8') < 2048);
  assert.match(calls[1].instruction, /\{"turn":\{"plan":\{"tasks":\[\{"use":"verify"\}/u);
  assert.doesNotMatch(calls[1].instruction, /turn\.view\.html/u);
  assert.equal(calls[1].input.failure.code, 'TURN_PLAN_INVALID');
  assert.match(calls[1].input.failure.reason, /\{"turn":\{"plan":\{"tasks":\[\{"use":"verify"\}/u);
});

test('successful write assertions need the predicted record ID on authoring and correction', async t => {
  const contract = example();
  const step = { actor:alice, command:'create', input:{ qty:2 }, expect:{ status:'ok' } };
  contract.scenarios = [{ id:'first', sources:['request'], steps:[step] }];
  const instructions = [];
  await generateCandidate({ text:contract.sources[0].text, dir:dirname(tempFile(t)), orchestration:{},
    async ask(_stage, instruction, input) {
      instructions.push(instruction);
      if (input.failure) {
        assert.deepEqual(input.failure.expected, { status:'ok' });
        assert.deepEqual(input.failure.actual, { status:'ok', id:1 });
        step.expect.id = 1;
      }
      return JSON.stringify({ contract });
    },
  });
  assert.equal(instructions.length, 2);
  for (const instruction of instructions) {
    assert.match(instruction, /成功命令的 expect 含 status:"ok" 与 id.*首次插入为 id:1/u);
    assert.match(instruction, /成功查询的 expect 含 status:"ok" 与 rows/u);
  }
});

test('delegating an unusable first page passes the observed failure with the verified contract', async t => {
  const contract = example();
  contract.queries[0].fields = ['_id','qty'];
  const text = contract.sources[0].text;
  const input = { qty:2 };
  contract.scenarios = [{ id:'first', sources:['request'], steps:[
    { actor:alice, command:'create', input, expect:{ status:'ok', id:1 } },
  ] }];
  const invalid = '<html><body><form onsubmit="return false"><button>Write</button></form></body></html>';
  const replacement = '<html><body><button type="button">Write</button></body></html>';
  const reason = 'Expected at least one query during initialization';
  const calls = [];
  const result = await generateTurn({ text, dir:dirname(tempFile(t)), orchestration:{
    async inspect(_contract, html) {
      if (html === invalid) throw new TypeError(reason);
      return { controls:[] };
    },
  }, async ask(stage, _instruction, data) {
    calls.push(stage);
    if (stage === 'intake') return JSON.stringify({ contract, turn:{ view:{ html:invalid } } });
    if (stage === 'expectation') return JSON.stringify({ actors:{ a:{ roles:['member'] } }, scenarios:[{
      id:'boundary', sources:[data.sources[0].id], steps:[
        { actor:'a', command:'create', input, expect:{ id:1 } },
        { actor:'a', command:'create', input:{ qty:'2' }, expect:{ reject:'TYPE' } },
        { actor:'a', query:'own', expect:{ rows:[{ _id:1, qty:2 }] } },
      ],
    }] });
    assert.equal(stage, 'ui');
    assert.equal(data.failure?.reason, `TypeError: ${reason}`);
    assert.equal(data.failure?.code, 'UI_INVALID');
    assert.deepEqual(data.contract.commands, contract.commands);
    assert.equal(data.previousHtml, undefined);
    return replacement;
  } });
  assert.equal(result.page.html, replacement);
  assert.deepEqual(calls, ['intake', 'expectation', 'ui']);
});

test('a follow-up question gives context but its premise does not become a requested action', async t => {
  const old = example();
  const previous = { contract:old, html:'<html><body></body></html>' };
  const text = 'Keep the current quantity rule and clarify who can change entries.';
  const decisions = [
    { text:'Who handles entries after archiving?', options:['The owner', 'A separate reviewer'], reason:'Different people act' },
    { text:'Who can change existing entries?', options:['Anyone', 'Only the owner'], reason:'Access differs' },
  ];
  const replies = ['Keep the current rules.', 'Option 2, including existing entries.'];
  const answer = replies.join('\n');
  const candidate = structuredClone(old);
  candidate.sources.push(...[text, ...replies].map((quote, i) => ({ id:`new${i}`, text:quote })));
  candidate.scenarios = [{ id:'first', sources:['request'], steps:[
    { actor:alice, command:'create', input:{ qty:2 }, expect:{ status:'ok', id:1 } },
  ] }];
  const dir = dirname(tempFile(t)), calls = [];
  const ask = async (_stage, prompt, input) => {
    calls.push({ prompt, input:structuredClone(input) });
    if (calls.length === 1) return JSON.stringify({ decisions });
    if (calls.length === 2) return JSON.stringify({ contract:{ ...candidate, scenarios:[] } });
    return JSON.stringify({ contract:candidate });
  };
  const options = { text, dir, previous, ask, conversation:true, orchestration:{} };
  const card = await generateCandidate(options);
  const result=await generateCandidate({ ...options, resume:{ decisions:card.decisions, answer, replies } });
  assert.equal(calls.length, 3);
  assert.match(calls[0].prompt, /只为完成.*已请求.*澄清/u);
  for (const { prompt, input } of calls.slice(1)) {
    assert.deepEqual(input.decisions, [
      { text:decisions[0].text, answer:replies[0] },
      { text:decisions[1].text, answer:replies[1], options:['', decisions[1].options[1]] },
    ]);
    assert.equal(input.answer, answer);
    assert.match(prompt, /问题中预设的动作、状态和权限.*未确认.*不落实/u);
  }
  assert.deepEqual(publicInput(result.contract,result.sources).sources,[
    {id:'s1',text},
    {id:'s2',text:decisions[0].text,kind:'question'},
    {id:'s3',text:replies[0]},
    {id:'s4',text:decisions[1].text,kind:'question',options:['',decisions[1].options[1]]},
    {id:'s5',text:replies[1]},
  ]);
});

test('a question alone cannot authorize an independent assertion',async t=>{
  const contract=example();
  contract.queries[0].fields=['_id','qty'];
  const question={text:'Should everyone see all entries after closing?',kind:'question'};
  const dir=dirname(tempFile(t));
  const sources=[question,{text:'Keep the current access and quantity rules.'}];
  const base={actors:{a:{roles:['member']}},scenarios:[{actor:'a',sources:['s1'],steps:[
    {command:'create',input:{qty:2},expect:{id:1}},
    {command:'create',input:{qty:'2'},expect:{reject:'TYPE'}},
    {query:'own',expect:{rows:[{_id:1,qty:2}]}},
  ]}]};
  const run=()=>verifyExpectations({dir,candidate:{contract},sources,
    ask:async()=>JSON.stringify(base),revise:async()=>assert.fail('No contract revision expected')});
  await assert.rejects(run(),{code:'EXPECTATION_INVALID'});
  base.scenarios[0].sources.push('s2');
  const result=await run();
  assert.equal(result.verification.aligned,true);
});
