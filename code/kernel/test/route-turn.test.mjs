import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { generateTurn } from '../gen/pipeline.mjs';
import { startTrial, version } from '../gen/change.mjs';
import { applyRuleEdits, isIndependentViewPlan } from '../gen/route-turn.mjs';
import { applyScopedStyles } from '../gen/route-view.mjs';
import { replay } from '../runtime/replay.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { uiCompositionGuidance } from '../gen/prompts.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example } from './example.mjs';

const html = '<html><head><style>button{color:#223344;}</style></head><body><button type="button">Add</button><script>const label="Add";</script></body></html>';
const style = { edits:[{find:'color:#223344;', replace:'color:#336644;'}] };
const newLimit = 'Let new entries be at most six. Still let people adjust old entries.';
const ok = id => ({status:'ok',id});
const guard = {status:'denied',code:'GUARD',ruleId:'create'};

function previous() {
  const contract = example();
  contract.sources[0].text = 'People can add quantities up to four, adjust their own entries, and read only their own entries.';
  contract.queries[0].fields = ['_id','qty'];
  contract.commands[0].guard = ['lte',['input','qty'],4];
  contract.commands[0].ensures = [['lte',['row','qty'],4]];
  contract.scenarios = [
    {id:'limit',sources:['request'],steps:[
      {actor:alice,command:'create',input:{qty:6},expect:guard},
      {actor:alice,command:'create',input:{qty:7},expect:guard},
    ]},
    {id:'retained',sources:['request'],steps:[
      {actor:alice,command:'create',input:{qty:4},expect:ok(1)},
      {actor:alice,command:'change',input:{id:1,delta:2},expect:ok(1)},
      {actor:alice,query:'own',id:1,expect:{status:'ok',rows:[{_id:1,qty:6}]}},
      {actor:bob,query:'own',id:1,expect:{status:'ok',rows:[]}},
    ]},
  ];
  return { contract, extern:{}, html };
}

const edits = [
  {at:['commands','create','guard',2],from:4,to:6},
  {at:['commands','create','ensures',0,2],from:4,to:6},
  {at:['scenarios','limit','steps',0,'expect'],from:guard,to:ok(1)},
];

function checks(source = 's2', limit = 6) {
  return { actors:{a:{roles:['member']},b:{roles:['member']}},scenarios:[{id:'boundary',sources:[source],steps:[
    {actor:'a',command:'create',input:{qty:limit},expect:{id:1}},
    {actor:'a',command:'create',input:{qty:limit + 1},expect:{reject:'GUARD'}},
    {actor:'b',query:'own',id:1,expect:{rows:[]}},
    {actor:'a',query:'own',id:1,expect:{rows:[{_id:1,qty:limit}]}},
  ]}] };
}

function offline(t, outputs, inspect = async () => ({})) {
  const dir = dirname(tempFile(t)), calls = [], nodes = [], decisions = [];
  return { calls,nodes,decisions,dir,conversation:true,async ask(stage,prompt,data,retry,options) {
    calls.push({stage,prompt,data:structuredClone(data),retry,options});
    const queue = outputs[stage];
    assert.ok(queue?.length, `unexpected ${stage}`);
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return typeof next === 'string' ? next : JSON.stringify(next);
  },orchestration:{
    inspect,
    decide(info) { decisions.push(info); },
    start(info) { const id = `actual-${nodes.length + 1}`; nodes.push({...info,logical:info.id,id}); return id; },
    end(id,outcome) { const node = nodes.find(node=>node.id===id); (node.outcomes ??= []).push(outcome); },
  } };
}

test('a read-only answer finishes in the existing first call, on the one supplied RDL base', async t => {
  const base = previous(), text = 'Who can see my entry?';
  const input = offline(t,{contract:[{turn:{reply:'The recorded rules allow you to see your own entry.'}}]});
  const result = await generateTurn({...input,text,previous:base});
  assert.equal(result.reply,'The recorded rules allow you to see your own entry.');
  assert.equal(result.lane,'lane-0-qa');
  assert.equal(result.ledger.at(-1).kind,'answer');
  assert.deepEqual(input.calls.map(call=>call.stage),['contract']);
  assert.match(input.calls[0].prompt,/Deliver the answer or local edit now/u);
  assert.doesNotMatch(input.calls[0].prompt,/仍输出完整契约/u);
  assert.doesNotMatch(input.calls[0].prompt,/Schema /u);
  assert.deepEqual(input.calls[0].data.previous.contract,base.contract);
  assert.equal(Object.hasOwn(input.calls[0].data,'previousRdl'),false);
  assert.equal(Object.hasOwn(input.calls[0].data,'ruleBasis'),false);
  assert.equal(input.calls[0].data.historyScope.existingRecords,'unknown');
  assert.deepEqual(input.decisions.map(({reason,source})=>[reason,source]),[['DIRECT_RESULT','model']]);
  assert.deepEqual(input.nodes,[]);
});

test('the recorded inspectView-only first answer uses presentationOnly and skips contract verification', async t => {
  const base = previous();
  const first = {
    turn: {
      plan: { tasks: [{ use: 'inspectView', after: [] }] },
      reply: '本次只调整界面布局与密度，参考紧凑列表和单据结构；既有配色、字段、权限与业务规则均保持不变。',
    },
  };
  const updated = html.replace('<button type="button">Add</button>', '<button type="button" class="primary">Add</button>');
  const input = offline(t,{contract:[first],ui:[updated]},async (contract,page,scope) => {
    assert.deepEqual(contract,base.contract);
    assert.equal(scope.previous.html,base.html);
    return {};
  });
  const result = await generateTurn({...input,text:'只调整页面布局与密度，保留既有规则。',previous:base});
  assert.equal(isIndependentViewPlan(first.turn),true);
  assert.equal(result.presentationOnly,true);
  assert.equal(result.note,first.turn.reply);
  assert.equal(result.page.html,updated);
  assert.deepEqual(input.calls.map(call=>call.stage),['contract','ui']);
  assert.doesNotMatch(input.calls[0].prompt,/仍输出完整契约/u);
  assert.match(input.calls[0].prompt,/独立界面请求.*inspectView/u);
  assert.equal(input.nodes.some(node=>node.stage==='verify'),false);
  assert.equal(input.nodes.some(node=>node.stage==='preserve'),false);
  assert.deepEqual(input.decisions.map(({reason,source})=>[reason,source]),[['VIEW_DELEGATED','model']]);
});

test('a rule edit keeps an inspectView plan on the mixed business route', async t => {
  const base = previous();
  const first = {
    ruleEdits: edits,
    turn: {
      plan: { tasks: [{ use: 'inspectView', after: [] }] },
      reply: '规则和页面都需要按本轮要求处理。',
    },
  };
  const input = offline(t,{contract:[first],expectation:[checks()],ui:[html]});
  const result = await generateTurn({...input,text:`${newLimit} 同时调整页面布局。`,previous:base,sources:base.contract.sources});
  assert.equal(result.presentationOnly,undefined);
  assert.equal(result.contract.commands[0].guard[2],6);
  assert.ok(input.calls.some(call=>call.stage==='expectation'));
  assert.equal(input.decisions.some(({reason})=>reason==='VIEW_DELEGATED'),false);
});

test('existing style edit takes one model request, changing only the old declaration', async t => {
  const base = previous();
  const updated = html.replace('#223344','#336644');
  const input = offline(t,{contract:[{turn:{view:style}}]},async (contract,page,scope) => {
    assert.equal(contract,base.contract);
    assert.equal(page,updated);
    assert.equal(scope.previous.html,html);
    assert.equal(scope.parentId,'actual-1');
    return { title:'Quantity' };
  });
  const result = await generateTurn({...input,text:'Make the button text green.',previous:base});
  assert.equal(result.presentationOnly,true);
  assert.equal(result.page.html,updated);
  assert.equal(readFileSync(result.page.uiFile,'utf8'),updated);
  assert.equal(result.page.attempts,0);
  assert.deepEqual(input.calls.map(call=>call.stage),['contract']);
  assert.deepEqual(input.calls[0].data.styleBlocks,['button{color:#223344;}']);
  assert.ok(!input.calls[0].prompt.includes(uiCompositionGuidance));
  assert.deepEqual(input.nodes.map(node=>[node.stage,node.outcomes[0].status]),[['inspectView','completed']]);
  assert.deepEqual(input.decisions.map(decision=>decision.route),['direct']);
  assert.equal(input.decisions[0].source,'model');
  assert.deepEqual(result.runNodes,{render:input.nodes[0].id});
});

test('a single scoped status rule can gain weight without changing the adjacent status, markup, or script', async t => {
  const base = previous();
  const anchor = '.tag.ok{background:#e3f5ea;color:#17643c}';
  const replacement = '.tag.ok{background:#0f766e;color:#ffffff;font-weight:700}';
  base.html = html.replace('</style>',`${anchor}.tag.pending{background:#ffeecc;color:#554411}</style>`);
  const input = offline(t,{contract:[{turn:{view:{edits:[{find:anchor,replace:replacement}]}}}]});
  const result = await generateTurn({...input,text:'Make the passed state stand out a bit more. Leave everything else alone.',previous:base});
  assert.equal(result.page.html,base.html.replace(anchor,replacement));
  assert.deepEqual(input.calls.map(call=>call.stage),['contract']);
  assert.equal(input.decisions[0].reason,'LOCAL_CHANGE');
});

test('a requested record layout change delegates drawing and retains the existing color, rule set and script', async t => {
  const base = previous();
  const adopted = structuredClone(base.contract);
  const records = '<table><thead><tr><th>Item</th><th>Quantity</th></tr></thead><tbody id="entries"></tbody></table>';
  const aligned = '<div class="aisep-scroll" tabindex="0" aria-label="Entries">' +
    '<table class="aisep-records"><thead><tr><th scope="col">Item</th>' +
    '<th class="aisep-number" scope="col">Quantity</th></tr></thead><tbody id="entries"></tbody></table></div>';
  base.html = html.replace('<script>', `<main>${records}</main><script>`);
  const request = 'Align item names and quantities for comparison. Keep the existing colors and behavior.';
  const input = offline(t,{
    contract:[{turn:{view:true}}],
    ui:[{edits:[{find:records,replace:aligned}]}],
  },async (contract, page, scope) => {
    assert.deepEqual(contract,adopted);
    assert.equal(scope.previous.html,base.html);
    assert.match(page, /<style data-aisep-composition>/u);
    assert.equal(page.replace(/<style data-aisep-composition>[\s\S]*?<\/style>/u,''),base.html.replace(records,aligned));
    return {};
  });
  const result = await generateTurn({...input,text:request,previous:base});
  assert.equal(result.presentationOnly,true);
  assert.equal(result.page.attempts,1);
  assert.deepEqual(input.calls.map(call=>call.stage),['contract','ui']);
  const { prompt, data } = input.calls[1];
  assert.equal(data.request,request);
  assert.equal(data.previousHtml,base.html);
  assert.equal(data.cosmetic,undefined);
  assert.deepEqual(data.revision.changes,[]);
  assert.match(prompt,/本轮明确重排.*布局/u);
  assert.match(prompt,/保留.*配色.*未涉及.*逻辑/u);
  assert.ok(prompt.includes(uiCompositionGuidance));
});

test('scoped style anchors can leave a separator in place and a whole rule cannot change its scope', () => {
  const anchor = '.flag{background:#e3f5ea;color:#17643c;display:inline-block}';
  const page = html.replace('</style>',`${anchor}</style>`);
  assert.equal(applyScopedStyles(page,[{find:'background:#e3f5ea',replace:'background:#17643c'}]),
    page.replace('background:#e3f5ea','background:#17643c'));
  assert.equal(applyScopedStyles(page,[{find:'background:#e3f5ea;color:#17643c',replace:'background:#17643c;color:#fff'}]),
    page.replace('background:#e3f5ea;color:#17643c','background:#17643c;color:#fff'));
  for (const replace of [
    '.flag,button{background:#0f766e;color:#fff;display:inline-block}',
    '.flag{background:#0f766e;color:#fff;display:none}',
    '.flag{background:#0f766e;color:#fff}',
    '.flag{color:#fff;background:#0f766e;display:inline-block}',
    '.flag{background:#0f766e;color:#fff;display:inline-block}.other{color:#fff}',
  ]) assert.throws(()=>applyScopedStyles(page,[{find:anchor,replace}]),{code:'UI_EDIT_SCOPE'});
});

test('adjacent colors and their hover rule can change without changing the border geometry or behavior', async t => {
  const base = previous();
  const anchor = 'background:var(--primary);\n  border:1px solid var(--primary);';
  const hover = 'button:hover:not(:disabled){background:#934322;border-color:#934322;}';
  const page = html.replace('color:#223344;',`color:#223344;\n  ${anchor}`).replace('</style>',`${hover}</style>`);
  base.html = page;
  const edits = [
    {find:anchor,replace:'background:#2e7d32;\n  border:1px solid #2e7d32;'},
    {find:hover,replace:hover.replaceAll('#934322','#246b2a')},
  ];
  const input = offline(t,{contract:[{turn:{reply:'The button is green. Your own records are already the only ones visible.',view:{edits}}}]},
    async contract=>{
      assert.deepEqual(contract.queries,base.contract.queries);
      return {};
    });
  const result = await generateTurn({...input,text:'Make the button green and show only my own entries.',previous:base});
  assert.equal(result.page.html,page.replace(anchor,edits[0].replace).replace(hover,edits[1].replace));
  assert.equal(result.presentationOnly,true);
  assert.deepEqual(input.calls.map(call=>call.stage),['contract']);
  for (const replace of [
    edits[0].replace.replace('1px','2px'),
    edits[0].replace.replace('solid','dotted'),
    edits[0].replace.replace('#2e7d32;','url(/image);'),
    'background:#2e7d32;border:1px solid #2e7d32;display:none;',
  ]) assert.throws(()=>applyScopedStyles(page,[{find:anchor,replace}]),{code:'UI_EDIT_SCOPE'});
  const nested = 'button{color:#223344;&:hover{background:#abcdef;}border:1px solid #222;}';
  assert.throws(()=>applyScopedStyles(html.replace('button{color:#223344;}',nested),[
    {find:'color:#223344;&:hover{background:#abcdef;}border:1px solid #222;',replace:'color:#345678;border:1px solid #333;'},
  ]),{code:'UI_EDIT_SCOPE'});
});

test('a threshold patch keeps untouched old effects, checks and sources', async t => {
  const base = previous(), text = newLimit;
  const input = offline(t,{contract:[{ruleEdits:edits}],expectation:[checks()]});
  const result = await generateTurn({...input,text,previous:base,sources:base.contract.sources});
  assert.deepEqual(input.calls.map(call=>call.stage),['contract','expectation']);
  assert.equal(input.calls[1].options.parentId,input.nodes.find(node=>node.stage==='verify').id);
  assert.equal(result.verification.aligned,true);
  assert.equal(result.contract.commands[0].guard[2],6);
  assert.equal(result.contract.commands[0].ensures[0][2],6);
  assert.deepEqual(result.contract.commands[1],base.contract.commands[1]);
  assert.deepEqual(result.contract.queries,base.contract.queries);
  assert.deepEqual(result.contract.invariants,base.contract.invariants);
  assert.deepEqual(result.contract.scenarios[1],base.contract.scenarios[1]);
  assert.deepEqual(result.contract.scenarios[0].steps[1],base.contract.scenarios[0].steps[1]);
  assert.deepEqual(result.contract.sources.map(source=>source.text),[base.contract.sources[0].text,text]);
  assert.deepEqual(input.calls[1].data.sources.map(source=>source.text),result.contract.sources.map(source=>source.text));
  assert.equal(Object.hasOwn(input.calls[1].data.commands[0],'guard'),false);
  assert.equal(replay(base.contract).passed,true);
  assert.equal(result.page.html,html);
  assert.deepEqual(input.decisions.map(({reason,source})=>[reason,source]),[
    ['LOCAL_CHANGE','model'],['VERIFY_AND_VIEW','kernel'],['VERIFY_AND_VIEW','kernel'],
  ]);
  assert.ok(input.decisions[0].targets.includes('commands.create'));
  assert.equal(input.decisions[1].verifiedRuleRefs,undefined);
  assert.deepEqual(input.decisions[2].verifiedRuleRefs,['commands.create']);
  assert.deepEqual(result.runNodes,{verify:input.nodes[0].id,render:input.nodes[1].id});
});

test('thin authoring can patch the same compiled anchors without sending a second editable copy', async t => {
  const base = previous();
  const input = offline(t,{contract:[{ruleEdits:edits}],expectation:[checks()]});
  const result = await generateTurn({...input,text:newLimit,previous:base,sources:base.contract.sources,authoring:'thin'});
  const { data } = input.calls[0];
  assert.deepEqual(data.previous.contract.commands[0].guard,base.contract.commands[0].guard);
  assert.equal(Object.hasOwn(data,'ruleBasis'),false);
  assert.equal(Object.hasOwn(data,'previousRdl'),false);
  assert.equal(Object.hasOwn(data,'history'),false);
  assert.equal(result.contract.commands[0].guard[2],6);
  assert.equal(result.verification.aligned,true);
});

test('mixed reply, threshold and style survive together and can wait for independent verification', async t => {
  const base = previous();
  const text = `${newLimit} Make the button text green. What happens at seven?`;
  const first = {ruleEdits:edits,turn:{reply:'An entry of seven will be refused.',view:style,
    plan:{tasks:[{use:'inspectView',after:['verify']},{use:'verify',effort:'high'}]}}};
  const input = offline(t,{contract:[first],expectation:[checks()]});
  const result = await generateTurn({...input,text,previous:base,sources:base.contract.sources});
  const [verify,view] = input.nodes;
  assert.deepEqual(view.dependsOn,[verify.id]);
  assert.equal(view.stage,'inspectView');
  const plan = input.decisions.find(choice=>choice.route==='graph');
  assert.equal(plan.reason,'VERIFY_THEN_VIEW');
  assert.equal(plan.source,'model');
  assert.ok(plan.targets.includes('answer'));
  assert.equal(result.note,first.turn.reply);
  assert.equal(result.reply,undefined);
  assert.equal(result.contract.commands[0].guard[2],6);
  assert.equal(result.page.html,html.replace('#223344','#336644'));
  assert.equal(input.calls.length,2);
  assert.equal(input.calls[1].options.effort,'high');
});

test('a necessary redraw reapplies an already accepted style if the drafter returns the old color', async t => {
  const base = previous();
  base.html = html.replace('>Add</button>','>Add</button><p data-aisep-rule>Up to four</p>');
  const redrawn = base.html.replace('Up to four','Up to six');
  const text = `${newLimit} Make the button text green.`;
  const input = offline(t,{contract:[{ruleEdits:edits,turn:{view:style}}],expectation:[checks()],ui:[redrawn]});
  const result = await generateTurn({...input,text,previous:base,sources:base.contract.sources});
  assert.equal(result.page.html,redrawn.replace('#223344','#336644'));
  assert.match(input.calls.find(call=>call.stage==='ui').data.previousHtml,/#336644/u);
});

test('a view proposal with independent rule checks continues drafting the mixed turn', async t => {
  const base = previous();
  const text = `${newLimit} Make the button text green.`;
  const input = offline(t,{contract:[{turn:{view:style,plan:{tasks:[{use:'verify',effort:'high'}]}}},
    {ruleEdits:edits}],expectation:[checks()]});
  const result = await generateTurn({...input,text,previous:base,sources:base.contract.sources});
  assert.equal(result.contract.commands[0].guard[2],6);
  assert.equal(result.page.html,html.replace('#223344','#336644'));
  assert.deepEqual(input.calls.map(call=>call.stage),['contract','contract','expectation']);
  assert.equal(input.calls.at(-1).options.effort,'high');
  assert.equal(input.decisions.find(choice=>choice.route==='graph').source,'kernel');
});

test('structural continuation restores full prior fixtures only after the model asks for the authoring capability', async t => {
  const base = previous();
  base.contract.scenarios.push({id:'seeded',sources:['request'],
    initial:{item:[{_id:1,_rev:1,_createdAt:'2026-01-01T00:00:00.000Z',_createdBy:alice.id,qty:3,active:true}]},
    steps:[{actor:alice,query:'own',id:1,expect:{status:'ok',rows:[{_id:1,qty:3}]}}]});
  const text = `${newLimit} Make the button text green.`;
  const first = {turn:{view:style,plan:{tasks:[{use:'verify'},{use:'inspectView',after:[]}]}}};
  const input = offline(t,{contract:[first,{ruleEdits:edits}],expectation:[checks()]});
  const sources = [...base.contract.sources,{text:'An earlier question?',options:['First','Second']}];
  const result = await generateTurn({...input,text,previous:base,sources});
  const [compact,expanded] = input.calls;
  assert.deepEqual(compact.data.previous.omittedInitials,{seeded:['item']});
  assert.equal(Object.hasOwn(compact.data.previous.contract.scenarios.at(-1),'fixtureEntities'),false);
  assert.equal(Object.hasOwn(compact.data.previous.contract.scenarios.at(-1),'initial'),false);
  assert.deepEqual(compact.data.historyEvidence,[sources[1]]);
  assert.deepEqual(expanded.data.previous.contract,base.contract);
  assert.deepEqual(expanded.data.pendingTurn,first.turn);
  assert.equal(expanded.data.text,text);
  assert.equal(result.page.html,html.replace('#223344','#336644'));
  assert.equal(result.verification.aligned,true);
  assert.equal(input.decisions.find(choice=>choice.route==='graph').source,'model');
});

test('a structural patch uses the existing correction with full authoring context and keeps the view request', async t => {
  const base = previous();
  const text = `${newLimit} Record a flag on each entry, defaulting to false, and make the button text green.`;
  const field = {id:'flagged',type:'boolean',default:false};
  const initial = {item:[{_id:1,_rev:1,_createdAt:'2026-01-01T00:00:00.000Z',_createdBy:alice.id,qty:3,active:true}]};
  base.contract.scenarios.push({id:'seeded',sources:['request'],initial,
    steps:[{actor:alice,query:'own',id:1,expect:{status:'ok',rows:[{_id:1,qty:3}]}}]});
  // L5's rejected patch led with a two-part source path and included a new field.
  const first = {ruleEdits:[{at:['sources','s2'],from:null,to:{id:'s2',text}},
    {at:['entities','item','fields','flagged'],from:null,to:field},...edits],turn:{view:style}};
  const {contract} = applyRuleEdits(base,{ruleEdits:edits},[text]);
  contract.entities[0].fields.push(field);
  contract.commands[0].modifies.push('item.flagged');
  contract.queries[0].fields.push('flagged');
  const expectation = checks();
  for (const scenario of [...contract.scenarios,...expectation.scenarios]) {
    for (const row of scenario.initial?.item ?? []) row.flagged = false;
    for (const step of scenario.steps) {
      for (const row of step.expect.rows ?? []) row.flagged = false;
    }
  }
  const input = offline(t,{contract:[first,{contract}],expectation:[expectation],ui:[html]});
  const result = await generateTurn({...input,text,previous:base,sources:base.contract.sources});
  assert.deepEqual(input.calls.map(call=>call.stage),['contract','contract','expectation','ui']);
  const [compact, correction] = input.calls;
  assert.equal(Object.hasOwn(compact.data.previous.contract.scenarios.at(-1),'initial'),false);
  assert.deepEqual(correction.data.previous.contract,base.contract);
  assert.deepEqual(correction.data.pendingTurn,first.turn);
  assert.deepEqual(JSON.parse(correction.data.previousOutput),first);
  assert.deepEqual(correction.data.failure, {code:'RULE_EDIT_INVALID',path:'ruleEdits[0]',reason:'填写 at、from、to。'});
  assert.match(correction.prompt,/previous 已含完整起稿资料/u);
  assert.doesNotMatch(correction.prompt,/索要资料，已有|请求完整起稿资料/u);
  assert.ok(existsSync(join(input.dir,'contract-failure-1.json')));
  assert.equal(result.verification.aligned,true);
  assert.deepEqual(result.contract.entities[0].fields.at(-1),field);
  assert.equal(result.page.html,html.replace('#223344','#336644'));
});

test('a stale local anchor still gets only the same-base patch correction', async t => {
  const base = previous(), first = {ruleEdits:[{...edits[0],from:3},...edits.slice(1)]};
  const input = offline(t,{contract:[first,{ruleEdits:edits}],expectation:[checks()]});
  const result = await generateTurn({...input,text:newLimit,previous:base,sources:base.contract.sources});
  assert.deepEqual(input.calls.map(call=>call.stage),['contract','contract','expectation']);
  assert.equal(input.calls[1].data.failure.path,'ruleEdits[0]');
  assert.match(input.calls[1].prompt,/按诊断修正同一基版/u);
  assert.equal(result.verification.aligned,true);
});

test('clarification can retain an independently answerable part without applying its style', async t => {
  const question = {text:'Do you want to retain the old entries?',options:['Keep them','Archive them'],reason:'Keeping them allows continued work.'};
  const response = {decisions:[question],turn:{reply:'You can currently see your own entries.',view:style}};
  const input = offline(t,{contract:[response]});
  const result = await generateTurn({...input,text:'Change the rules and the button. Who can see my entries?',previous:previous()});
  assert.equal(result.note,response.turn.reply);
  assert.equal(result.decisions[0].text,question.text);
  assert.equal(result.page,undefined);
  assert.deepEqual(input.nodes,[]);
  assert.equal(input.decisions[0].reason,'OPEN_DECISION');
  assert.equal(input.decisions[0].source,'model');
});

test('expanded authoring can ask a consequential question revealed by the full basis', async t => {
  const text = 'Allow bulk updates and also make the button text green.';
  const questions = [{text:'If some entries are invalid, should the valid entries still be updated?',
    options:['Update the valid entries','Reject the entire batch'],reason:'A retry can affect a different set of entries.'}];
  const input = offline(t,{contract:[
    {turn:{view:style,plan:{tasks:[{use:'verify'}]}}},
    {decisions:questions,turn:{reply:'The current version updates one entry at a time.'}},
  ]});
  const result = await generateTurn({...input,text,previous:previous()});
  assert.equal(result.note,'The current version updates one entry at a time.');
  assert.equal(result.decisions[0].text,questions[0].text);
  assert.equal(result.page,undefined);
  assert.deepEqual(input.calls.map(({stage})=>stage),['contract','contract']);
  assert.deepEqual(input.decisions.map(({reason,source})=>[reason,source]),[['OPEN_DECISION','model']]);
});

test('independent correction replaces the provisional view, drawing from the prior form', async t => {
  const base = previous();
  base.html=html.replace('>Add</button>','>Add</button><p data-aisep-rule>Up to four</p>');
  const early = base.html.replace('Up to four','Up to five');
  const final = base.html.replace('Up to four','Up to six');
  const earlyEdits = edits.slice(0,2).map(edit=>({...edit,to:5}));
  const alignedEdits = edits.map((edit,index)=>index < 2 ? {...edit,from:5} : edit);
  const input = offline(t,{contract:[{ruleEdits:earlyEdits},{ruleEdits:alignedEdits}],expectation:[checks()],ui:[early,final]});
  const result = await generateTurn({...input,text:newLimit,previous:base,sources:base.contract.sources});
  const [verify,provisional,redraw] = input.nodes;
  const contractCalls = input.calls.filter(call=>call.stage==='contract');
  assert.equal(contractCalls.length,2);
  assert.equal(contractCalls[1].data.previous.contract.commands[0].guard[2],5);
  assert.equal(contractCalls[1].data.previous.contract.commands[0].ensures[0][2],5);
  assert.equal(input.calls.filter(call=>call.stage==='expectation').length,1);
  assert.equal(result.verification.aligned,true);
  assert.equal(result.contract.commands[0].guard[2],6);
  assert.equal(result.page.html,final);
  assert.deepEqual(input.calls.filter(call=>call.stage==='ui').map(call=>call.data.previousHtml),[base.html,early]);
  assert.deepEqual(redraw.dependsOn,[verify.id]);
  assert.notEqual(provisional.id,redraw.id);
  assert.equal(provisional.outcomes.at(-1).status,'superseded');
  assert.deepEqual(input.decisions.filter(choice=>choice.route==='graph').map(({reason,source})=>[reason,source]),[
    ['VERIFY_AND_VIEW','kernel'],['CONTRACT_REALIGNED','kernel'],
  ]);
  assert.deepEqual(result.runNodes,{verify:verify.id,render:redraw.id});
  assert.equal(JSON.parse(readFileSync(join(input.dir,'contract-before-alignment.json'),'utf8')).commands[0].guard[2],5);
});

test('interrupted independent verification blocks a dependent view and leaves no promoted page', async t => {
  const base = previous();
  const first = {ruleEdits:edits,turn:{view:true,plan:{method:'contract'}}};
  const unavailable = Object.assign(new Error('interrupted'),{code:'MODEL_ERROR'});
  const input = offline(t,{contract:[first],expectation:[unavailable]});
  await assert.rejects(generateTurn({...input,text:newLimit,previous:base,sources:base.contract.sources}),{code:'MODEL_ERROR'});
  const [verify,view] = input.nodes;
  assert.deepEqual(view.dependsOn,[verify.id]);
  assert.equal(verify.outcomes[0].status,'failed');
  assert.equal(view.outcomes[0].status,'blocked');
  assert.equal(existsSync(join(input.dir,'ui','index.html')),false);
  assert.deepEqual(input.calls.map(call=>call.stage),['contract','expectation']);
  assert.equal(input.decisions.find(choice=>choice.route==='graph').source,'model');
});

test('old behavior preservation runs after independent evidence and participates in the actual graph', async t => {
  const base = previous(), input = offline(t,{contract:[{ruleEdits:edits}],expectation:[checks()]});
  const preservation = { preservation:{retained:1}, demonstrated:[] };
  input.orchestration.preserve = spec => {
    assert.equal(spec.verification.aligned,true);
    assert.equal(spec.contract.commands[0].guard[2],6);
    return preservation;
  };
  const result = await generateTurn({...input,text:newLimit,previous:base,sources:base.contract.sources});
  const preserve = input.nodes.find(node=>node.stage==='preserve');
  assert.deepEqual(preserve.dependsOn,[input.nodes.find(node=>node.stage==='verify').id]);
  assert.equal(preserve.outcomes[0].status,'completed');
  assert.equal(result.preservation,preservation);
  assert.equal(result.runNodes.preserve,preserve.id);
});

test('a cold draft can return both contract and inspected page, with no composition model call', async t => {
  const base = previous(), text = base.contract.sources[0].text;
  const input = offline(t,{productDraft:[{contract:base.contract,turn:{view:{html}}}],expectation:[checks('s1',4)]});
  const result = await generateTurn({...input,text,designReview:true});
  assert.equal(result.page.html,html);
  assert.deepEqual(input.calls.map(call=>call.stage),['productDraft','expectation']);
  assert.ok(Buffer.byteLength(input.calls[0].prompt, 'utf8') < 2048);
  assert.deepEqual(Object.keys(input.calls[0].data), ['text']);
  assert.ok(input.nodes.some(node=>node.stage==='inspectView'));
});

test('a rejected supplied page delegates only the view and reuses the completed verifier', async t => {
  const base = previous(), text = base.contract.sources[0].text;
  const invalid = '<html><body>Missing a control</body></html>';
  const plan = {tasks:[{use:'render',after:['verify']}]};
  const input = offline(t,{intake:[{contract:base.contract,turn:{view:{html:invalid},plan}}],expectation:[checks('s1',4)],ui:[html]},async (_,page)=>{
    if (page === invalid) throw new TypeError('Missing the first control');
    return {};
  });
  const result = await generateTurn({...input,text});
  const [verify,discarded,replacement] = input.nodes;
  assert.equal(result.page.html,html);
  assert.equal(discarded.stage,'inspectView');
  assert.deepEqual(discarded.outcomes.map(step=>step.status),['failed','superseded']);
  assert.equal(replacement.stage,'render');
  assert.deepEqual(replacement.dependsOn,[verify.id]);
  assert.deepEqual(input.decisions.map(({reason,source})=>[reason,source]),[
    ['VERIFY_AND_VIEW','kernel'],['VIEW_REPLAN','kernel'],
  ]);
  assert.deepEqual(input.calls.map(call=>call.stage),['intake','expectation','ui']);
  assert.doesNotMatch(input.calls[0].prompt,/turn\.view\.html/u);
  assert.ok(input.calls[2].prompt.includes(uiCompositionGuidance));
});

test('Studio executes the old evidence replay once and records real graph dependencies', async t => {
  let trial;
  t.after(()=>trial?.close());
  const base = previous(), projectDir = dirname(tempFile(t));
  const root = join(projectDir,'kernel'), file = join(root,'working.sqlite');
  mkdirSync(root);
  const kernel = openKernel(base.contract,{filename:file});
  assert.deepEqual(kernel.command('create',alice,{qty:4}),ok(1));
  assert.deepEqual(kernel.command('change',alice,{id:1,delta:2}),ok(1));
  kernel.close();
  base.verification = {sources:base.contract.sources,scenarios:base.contract.scenarios,
    passedIds:base.contract.scenarios.map(scenario=>scenario.id),aligned:true,disagreements:[]};
  startTrial(file,base);
  const text = `${newLimit} Make the button text green. What happens at seven?`;
  const first = {ruleEdits:edits,turn:{reply:'An entry of seven will be refused.',view:style,
    plan:{tasks:[{use:'verify'},{use:'preserve',after:['verify']},{use:'inspectView',after:['verify']}]}}};
  const frames = [];
  const modelClient = {model:'fixed-route-test',async chat(turns){
    const data = JSON.parse(turns.at(-1).content);
    frames.push(data);
    return {content:JSON.stringify(data.sources ? checks() : first),usage:{total_tokens:13}};
  }};
  trial = createKernelTrial(projectDir,{modelClient,orchestration:true,inspect:async ()=>({controls:[]})});
  const turn = await trial.submit({requestId:'threshold',text,base:1});
  assert.equal(turn.status,'note');
  assert.match(turn.result.message,/An entry of seven will be refused/u);
  assert.ok(turn.result.preservation.held > 0);
  assert.ok(turn.result.preservation.replaced.length > 0);
  assert.equal(frames.length,2);
  assert.ok(frames[0].capabilities.includes('preserve'));
  const [run] = readKernelRuns(projectDir);
  assert.equal(run.reason,'VERIFY_THEN_VIEW');
  assert.equal(run.source,'model');
  assert.equal(run.mode,'simulated');
  assert.ok(run.targets.includes('commands.create'));
  const graphDecisions = run.events.filter(event=>event.type==='decision' && event.route==='graph');
  assert.ok(graphDecisions[0].targets.includes('commands'));
  assert.ok(graphDecisions.at(-1).targets.includes('commands.create'));
  assert.ok(graphDecisions.every(event=>event.source==='model'));
  const verify = run.nodes.find(node=>node.stage==='verify');
  const preservation = run.nodes.filter(node=>node.stage==='preserve');
  assert.equal(preservation.length,1);
  assert.deepEqual(preservation[0].dependsOn,[verify.id]);
  assert.equal(preservation[0].artifact,'preservation.json');
  const view = run.nodes.find(node=>node.stage==='inspectView' && node.dependsOn.includes(verify.id));
  assert.ok(view);
  assert.deepEqual(run.nodes.find(node=>node.stage==='preview').dependsOn,[preservation[0].id,view.id]);
  assert.ok(run.nodes.some(node=>node.stage==='expectation' && node.parentId===verify.id && node.tokens===13));
  assert.equal(version(file).contract.commands[0].guard[2],4);
});

test('local patches refuse stale bases, structural scope and ambiguous stylesheet anchors', () => {
  const base = previous();
  for (const ruleEdits of [
    [{...edits[0],from:3}],
    [{at:['queries','own','roles',0],from:'member',to:'viewer'}],
    [edits[0],{at:['commands','create','guard'],from:base.contract.commands[0].guard,to:true}],
    [edits[2]],
  ]) assert.throws(()=>applyRuleEdits(base,{ruleEdits},[newLimit]),{code:'RULE_EDIT_INVALID'});
  assert.equal(base.contract.commands[0].guard[2],4);
  assert.throws(()=>applyScopedStyles(html,[{find:'const label="Add";',replace:'const label="Read";'}]),{code:'UI_EDIT_SCOPE'});
  assert.throws(()=>applyScopedStyles(html,[{find:style.edits[0].find,replace:'display:none;'}]),{code:'UI_EDIT_SCOPE'});
  assert.throws(()=>applyScopedStyles(html.replace('button{','button{color:#223344;'),style.edits));
  assert.throws(()=>applyScopedStyles(html.replace('color:#223344;','content:"{color:#223344;";'),style.edits),{code:'UI_EDIT_SCOPE'});
});
