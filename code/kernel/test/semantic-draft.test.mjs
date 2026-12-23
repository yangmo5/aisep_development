import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { compileSemanticDraft, runSemanticExperiment } from '../gen/semantic-draft.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { draft, mapping, request, simulate } from './semantic-experiment.mjs';

const compile = (bindings = mapping(), rules = draft) => compileSemanticDraft(rules, bindings, request);

test('business roles, objects and conditions become ordinary kernel rules with host-only sources and real denial checks', () => {
  const bindings = mapping(), before = structuredClone(bindings);
  const {ok, contract, report, trace} = compile(bindings);
  assert.equal(ok,true);
  assert.deepEqual(bindings,before);
  assert.equal(validateContract(contract).version,'rdl-k/1');
  assert.deepEqual(contract.sources,[{id:'s1',text:request.text},{id:'s2',text:request.answer}]);
  assert.deepEqual(contract.commands[0].sources,['s1','s2']);
  assert.deepEqual(contract.commands[0].modifies,['reading.value']);
  assert.deepEqual(contract.commands[0].roles,['writer']);
  assert.deepEqual(trace.map(x=>[x.rule,x.group,x.id]),[['r1','commands','add'],['r2','queries','mine']]);
  assert.equal(report.passed,true);
  const steps = report.scenarios[0].steps;
  assert.deepEqual(steps.map(s=>s.actual.code ?? s.actual.status),['ok','GUARD','ROLE','ok','ok']);
  assert.equal(steps[1].unchanged,true);
  assert.equal(steps[2].unchanged,true);
  assert.deepEqual(steps[3].actual.rows,[]);
  assert.deepEqual(steps[4].actual.rows,[{_id:1,value:4}]);
  using app = openKernel(contract);
  assert.deepEqual(app.query('mine',{id:'a',roles:['writer']}).rows,[]);
});

test('an unmappable outside-world condition blocks the candidate and identifies the exact business rule', () => {
  const raw = mapping(), rules = structuredClone(draft);
  const clause = '必须由现场仪器实时证明读数正确';
  rules[0].when.push(clause);
  raw.rules.r1 = {gap:'需要可信设备读数，当前输入和本地数据均无法证明。'};
  const result = compileSemanticDraft(rules, raw, {text:request.text+clause,answer:request.answer});
  assert.equal(result.ok,false);
  assert.equal(result.diagnostic.category,'unmapped');
  assert.equal(result.diagnostic.path,'rules.r1');
  assert.match(result.diagnostic.reason,/设备/);
  assert.match(result.diagnostic.suggestion,/来源|输入|外部/);
  assert.equal(result.contract,undefined);
  assert.equal(result.report,undefined);
});

for (const [name, edit, category, path] of [
  ['unknown field type', b=>b.objects.读数.fields.value.type='decimal','fields',/fields/],
  ['missing object', b=>delete b.objects.读数,'references',/读数/],
  ['unresolved role', b=>delete b.roles.复核人,'permissions',/复核人/],
  ['aliased roles', b=>b.roles.复核人='writer','permissions',/roles/],
  ['permission override', b=>b.rules.r1.roles=['viewer'],'permissions',/roles/],
  ['missing read', b=>delete b.rules.r2,'references',/r2/],
  ['extra write', b=>b.rules.r3=b.rules.r1,'references',/r3/],
  ['lost predicate', b=>b.rules.r2.when=[],'expressions',/when/],
  ['constant substituted for a predicate', b=>b.rules.r2.when=['true'],'expressions',/when/],
  ['arbitrary expression', b=>b.rules.r2.when=['globalThis.x = true'],'expressions',/when/],
  ['wrong guard type', b=>b.rules.r1.when=['input.value + 1'],'expressions',/guard/],
  ['unknown input reference', b=>b.rules.r1.when=['input.unknown > 1'],'references',/guard/],
  ['unknown query column', b=>b.rules.r2.fields.push('other'),'fields',/other/],
  ['invented source', b=>b.sources=[{id:'s1',text:'made up'}],'references',/sources/],
  ['no tests', b=>b.scenarios={},'replay-failed',/scenarios/],
]) test(`diagnose ${name} without emitting an accepted contract`, () => {
  const raw = mapping(); edit(raw);
  const result = compile(raw);
  assert.equal(result.ok,false);
  assert.equal(result.contract,undefined);
  assert.equal(result.diagnostic.category,category);
  assert.match(result.diagnostic.path,path);
  assert.ok(result.diagnostic.phase && result.diagnostic.reason && result.diagnostic.suggestion);
});

test('an update-only cycle cannot start even when a seeded replay passes', () => {
  const raw = mapping();
  raw.rules.r1 = {...raw.rules.r1,kind:'update',by:'id'};
  const rules = structuredClone(draft);
  rules[0].action='修改'; rules[0].result='更新已有读数。';
  raw.scenarios.start = {
    initial:{reading:[{_id:1,_rev:1,_createdBy:'a',_createdAt:'2026-12-22T00:00:00Z',value:3}]},
    steps:[{actor:{id:'a',roles:['writer']},command:'add',input:{id:1,value:4},expect:{status:'ok',id:1}}],
  };
  const result = compile(raw,rules);
  assert.equal(result.ok,false);
  assert.equal(result.diagnostic.category,'empty-first-step');
  assert.deepEqual(result.diagnostic.targets,[{entity:'reading',commands:['add']}]);
});

test('a guarded insert with no demonstrated success from empty is not a verified first step', () => {
  const raw = mapping();
  raw.scenarios.start.steps = raw.scenarios.start.steps.slice(1,3);
  const result = compile(raw);
  assert.equal(result.ok,false);
  assert.equal(result.diagnostic.category,'empty-first-step');
  assert.equal(result.diagnostic.code,'NO_EMPTY_WRITE_WITNESS');
});

test('a failing assertion preserves first divergence, expected and actual results, without accepting the candidate', () => {
  const raw = mapping();
  raw.rules.r1.when=['input.value >= 0'];
  const result = compile(raw);
  assert.equal(result.ok,false);
  assert.equal(result.contract,undefined);
  const d = result.diagnostic;
  assert.equal(d.category,'replay-failed');
  assert.equal(d.path,'scenarios.start.steps[1]');
  assert.deepEqual(d.expected,{status:'denied',code:'GUARD',ruleId:'add'});
  assert.deepEqual(d.actual,{status:'ok',id:2});
  assert.equal(d.unchanged,false);
  assert.equal(result.report.passed,false);
});

test('the offline experiment records a single metered correction, source rule, failed step and passing replay', async t => {
  const dir = dirname(tempFile(t));
  await simulate(dir);
  const saved = JSON.parse(readFileSync(join(dir,'semantic.json'),'utf8'));
  assert.equal(saved.usage.mode,'simulated');
  assert.equal(saved.usage.product.calls,3);
  assert.equal(saved.usage.product.retries,1);
  assert.equal(saved.ok,true);
  assert.deepEqual(saved.draft,draft);
  assert.equal(saved.attempts.length,2);
  assert.equal(saved.attempts[0].diagnostic.rule,'r1');
  assert.equal(saved.attempts[0].diagnostic.expected.code,'GUARD');
  assert.equal(saved.report.passed,true);
  assert.equal(validateContract(saved.contract).commands[0].id,'add');
});

test('a correction cannot change the acceptance steps to match a wrong result', async () => {
  const invalid = mapping(), changed = mapping();
  invalid.rules.r1.when=['input.value >= 0'];
  changed.scenarios.start.steps.splice(1,1);
  const responses = [{rules:draft},invalid,changed];
  const seen = [];
  const run = await runSemanticExperiment({...request,ask:async (stage,prompt,data,retry)=>{
    seen.push({stage,data,retry});
    return JSON.stringify(responses.shift());
  }});
  assert.equal(run.ok,false);
  assert.equal(run.diagnostic.code,'SCENARIOS_CHANGED');
  assert.equal(seen.length,3);
  assert.equal(seen[2].data.failure.path,'scenarios.start.steps[1]');
  assert.equal(seen[2].data.failure.actual.id,2);
  assert.equal(seen[2].retry,1);
});

test('自定义变体，乒乓球每局先到 11 分即胜，不加赛。双方都在 10 分时可得分，任一方获胜后禁止继续加分', () => {
  const text = '乒乓球计分。记分员开局和给任一方加一分。每局先到 11 分获胜，不加赛，结束后不能再加分。所有人可看比分和结果。';
  const rules = [
    {who:['记分员'],action:'开局',object:'一局',when:[],result:'双方零分，尚无胜方'},
    {who:['记分员'],action:'得分',object:'一局',when:['甲方未达到 11 分','乙方未达到 11 分'],result:'指定一方加一分，达到 11 分时记录胜方。'},
    {who:['记分员','观众'],action:'查看',object:'一局',when:[],result:'返回局号、双方分数和胜方。'},
  ];
  const score = {id:'s',roles:['scorer']}, other = {id:'v',roles:['viewer']};
  const point = side => ({actor:score,command:'point',input:{id:1,side},expect:{status:'ok',id:1}});
  const read = (a,b,winner) => ({actor:other,query:'scores',id:1,expect:{status:'ok',rows:[{_id:1,a,b,winner}]}});
  const field = {type:'integer',min:0,max:11,required:true};
  const raw = {
    roles:{记分员:'scorer',观众:'viewer'},objects:{一局:{id:'game',fields:{a:field,b:field,winner:{type:'enum',values:['A','B']}}}},
    rules:{
      r1:{id:'start',kind:'create',when:[],set:{a:0,b:0,winner:null}},
      r2:{id:'point',kind:'update',by:'id',input:{side:{type:'enum',values:['A','B'],required:true}},
        when:['row.a < 11','row.b < 11'],set:{a:"input.side === 'A' ? row.a + 1 : row.a",b:"input.side === 'B' ? row.b + 1 : row.b",
          winner:"input.side === 'A' && row.a === 10 ? 'A' : input.side === 'B' && row.b === 10 ? 'B' : null"}},
      r3:{id:'scores',kind:'read',when:[],fields:['_id','a','b','winner']},
    },
    scenarios:Object.fromEntries(['A','B'].map(side=>[side,{steps:[
      {actor:score,command:'start',expect:{status:'ok',id:1}},
      ...Array.from({length:10},()=>[point('A'),point('B')]).flat(),read(10,10,null),point(side),
      {...point('A'),expect:{status:'denied',code:'GUARD',ruleId:'point'}},
      side==='A' ? read(11,10,'A') : read(10,11,'B'),
    ]}]))};
  const result = compileSemanticDraft(rules,raw,{text});
  assert.equal(result.ok,true,JSON.stringify(result.diagnostic));
  assert.deepEqual(result.contract.commands[1].target,{entity:'game',by:'id'});
  assert.deepEqual(result.report.scenarios.map(s=>s.steps.at(-2).unchanged),[true,true]);
  raw.rules.r2.when.pop();
  assert.equal(compileSemanticDraft(rules,raw,{text}).diagnostic.category,'expressions');
});

test('the semantic path never spends a model call without a source or silently replaces a previous spec', async () => {
  for (const data of [{text:'  '},{...request,previous:{contract:{}}}]) {
    const result = await runSemanticExperiment({...data,ask:()=>assert.fail('must stop before asking')});
    assert.equal(result.ok,false);
    assert.equal(result.diagnostic.category,'references');
    assert.equal(compileSemanticDraft(draft,mapping(),data).ok,false);
  }
});

test('undeclared foreign key references are distinguished from field type errors', () => {
  const raw = mapping();
  raw.objects.读数.fields.owner={type:'ref(absent)'};
  const result = compile(raw);
  assert.equal(result.diagnostic.category,'references');
  assert.match(result.diagnostic.path,/owner/);
});

test('an absent scenario dictionary cannot be reported as field syntax', () => {
  const raw = mapping();
  delete raw.scenarios;
  const result=compile(raw);
  assert.equal(result.diagnostic.category,'replay-failed');
  assert.equal(result.diagnostic.code,'EMPTY_SCENARIOS');
});

test('role visibility is checked before a targeted deletion, with the same id left intact on denial', () => {
  const rules=[...draft,{who:['登记人'],object:'读数',action:'撤销',when:['本人登记'],result:'删除该读数'}];
  const raw=mapping();
  raw.rules.r3={id:'remove',kind:'delete',by:'key',when:['row._createdBy === actor.id']};
  const a={id:'a',roles:['writer']}, c={id:'c',roles:['writer']};
  raw.scenarios.start.steps.push(
    {actor:c,command:'remove',input:{key:1},expect:{status:'denied',code:'TARGET',ruleId:'remove'}},
    {actor:a,query:'mine',id:1,expect:{status:'ok',rows:[{_id:1,value:4}]}},
    {actor:a,command:'remove',input:{key:1},expect:{status:'ok',id:1}},
    {actor:a,query:'mine',expect:{status:'ok',rows:[]}},
  );
  const result=compileSemanticDraft(rules,raw,{text:request.text+'登记人只能撤销自己的读数。',answer:request.answer});
  assert.equal(result.ok,true,JSON.stringify(result.diagnostic));
  assert.equal(result.report.scenarios[0].steps.at(-4).unchanged,true);
});

test('a gap stops before a revision, and a transport or budget stop is never a compiler error',async()=>{
  const gap=mapping(); gap.rules.r1={gap:'缺少可信输入'};
  const replies=[{rules:draft},gap];
  const result=await runSemanticExperiment({...request,ask:async()=>JSON.stringify(replies.shift())});
  assert.equal(result.attempts.length,1);
  assert.equal(result.diagnostic.category,'unmapped');
  await assert.rejects(runSemanticExperiment({...request,ask:async()=>{throw Object.assign(new Error(),{code:'CALL_LIMIT'});}}),{code:'CALL_LIMIT'});
});

test('a duplicate key in the mapping gets exactly one correction and the malformed value never runs',async()=>{
  const raw = JSON.stringify(mapping()).replace('"when":','"when":[],"when":');
  const replies = [JSON.stringify({rules:draft}),raw,raw,JSON.stringify(mapping())];
  const result=await runSemanticExperiment({...request,ask:async()=>replies.shift()});
  assert.equal(result.ok,false);
  assert.equal(result.attempts.length,2);
  assert.equal(result.report,undefined);
  assert.match(result.diagnostic.reason,/重复键/);
  assert.equal(replies.length,1);
});

test('a failed postcondition can be corrected but not deleted to force a passing replay',async()=>{
  const first=mapping(); first.rules.r1.ensures=['row.value > 4'];
  const run=async last=>{
    const replies=[{rules:draft},first,last];
    return runSemanticExperiment({...request,ask:async()=>JSON.stringify(replies.shift())});
  };
  const dropped=await run(mapping());
  assert.equal(dropped.attempts[0].diagnostic.actual.code,'ENSURES');
  assert.equal(dropped.ok,false);
  assert.equal(dropped.diagnostic.category,'expressions');
  assert.match(dropped.diagnostic.path,/r1.ensures/);
  const skipped=mapping(); skipped.rules.r1.ensures=['true'];
  assert.equal((await run(skipped)).ok,false);
  const fixed=mapping(); fixed.rules.r1.ensures=['row.value === input.value'];
  assert.equal((await run(fixed)).ok,true);
});

test('a failed first operation from an empty store retains the actual denial, separate from later mismatches',()=>{
  const raw=mapping();
  raw.rules.r1.when=['rows.reading.length > 0 && input.value > 0'];
  const result=compile(raw);
  assert.equal(result.ok,false);
  assert.equal(result.diagnostic.category,'empty-first-step');
  assert.equal(result.diagnostic.path,'scenarios.start.steps[0]');
  assert.deepEqual(result.diagnostic.actual,{status:'denied',code:'GUARD',ruleId:'add'});
  assert.equal(result.report.scenarios[0].steps.length,5);
});
