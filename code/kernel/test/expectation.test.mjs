import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { generateContract } from '../gen/pipeline.mjs';
import { createMeter } from '../gen/usage.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';
import { tempFile } from './database.mjs';
import { levels } from './ladder-simulation.mjs';

const load = path => JSON.parse(readFileSync(path,'utf8'));
const fixture = () => load(new URL('fixtures/board/L2.json',import.meta.url));
const actor = { id:'a', roles:['student'] };
const post = { actor, command:'post', input:{body:'校门见'}, expect:{status:'ok', id:1} };
const own = { actor, query:'feed', id:1, expect:{status:'ok',rows:[{_id:1,body:'校门见',status:'pending'}]} };
const other = { ...own, actor:{ ...actor, id:'b' }, expect:{status:'ok',rows:[]} };
const refuse = { actor, command:'approve', input:{id:1}, expect:{status:'denied',code:'ROLE',ruleId:'approve'} };
const expected = {scenarios:[
  {id:'ownRead',sources:['s2'],steps:[post, own]},
  {id:'privacy',sources:['s2'],steps:[post, other, refuse]},
]};
function defect() {
  const c = fixture();
  c.queries[0].where.splice(2,1);
  // Author checks removed from the candidate's own suite, all other cases still execute.
  c.scenarios[0].steps = c.scenarios[0].steps.filter(s => !(s.query && s.actor.id === 'a'));
  assert.ok(replay(validateContract(c)).passed);
  return c;
}
function simulation(t, ...outputs) {
  const dir = dirname(tempFile(t)), calls = [];
  const meter = createMeter(dir,{async chat(turns) {
    calls.push({instruction:turns[0].content,data:JSON.parse(turns[1].content)});
    assert.ok(outputs.length,'unexpected retry');
    const response = outputs.shift();
    return { content:typeof response === 'string' ? response : JSON.stringify(response), usage:{prompt_tokens:48,completion_tokens:12,total_tokens:60} };
  }});
  const log = () => readFileSync(join(dir,'usage.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  return {dir, calls, meter, log, ask:meter.forLevel('L2'), text:levels[2].say, sources:[{id:'s1',text:levels[1].say}]};
}

test('the L2 self-consistent omission is localized to the author read and stays visible after a failed correction', async t => {
  const broken = defect();
  broken.sources.push({id:'fabricated',text:'CANDIDATE_ONLY'});
  const opts = simulation(t,broken,expected,broken);
  const result = await generateContract(opts);
  assert.deepEqual(opts.log().map(e=>[e.stage,e.retry]),[['contract',0],['expectation',0],['contract',1]]);
  assert.ok(result.report.passed);
  const { verification } = result;
  assert.equal(verification.aligned,false);
  assert.deepEqual(verification.passedIds,['privacy']);
  const [mismatch] = verification.disagreements;
  assert.equal(verification.disagreements.length,1);
  assert.deepEqual(mismatch,{scenario:'ownRead',step:2,actor,query:'feed',id:1,expected:own.expect,actual:other.expect,sources:[levels[2].say]});
  assert.deepEqual(opts.calls[2].data.failure.disagreements,[mismatch]);
  assert.match(opts.calls[2].data.failure.disagreements[0].sources[0],/作者自己能看到待审的/);
  const request = opts.calls[1];
  assert.deepEqual(request.data,{
    sources:[...opts.sources,{id:'s2',text:levels[2].say}],roles:broken.roles,entities:broken.entities,
    commands:broken.commands.map(({id,roles,input,target})=>({id,roles,input,...(target && {target})})),
    queries:broken.queries.map(({id,roles,entity,fields})=>({id,roles,entity,fields})),
  });
  assert.doesNotMatch(JSON.stringify(request),/CANDIDATE_ONLY|vision_2_2|周五班会|actor\.hasRole|"(?:guard|where|effects|modifies|ensures|invariants|impl|extern|order|limit)"/);
  const plan = load(join(opts.dir,'expectations.json')), actual = load(join(opts.dir,'observations-1.json'));
  assert.deepEqual(plan.scenarios,expected.scenarios);
  assert.doesNotMatch(JSON.stringify(plan),/"actual"/);
  assert.doesNotMatch(JSON.stringify(actual),/"expect(ed)?"/);
  assert.deepEqual(actual[0].steps[1].actual,other.expect);
  assert.equal(load(join(opts.dir,'comparison.json')).aligned,false);
});

test('one semantic correction replays the same independent expectations without changing the contract format', async t => {
  const opts = simulation(t,defect(),expected,fixture());
  const result = await generateContract(opts);
  assert.equal(result.verification.aligned,true);
  assert.deepEqual(result.contract,fixture());
  assert.deepEqual(result.verification.passedIds,['ownRead','privacy']);
  assert.equal(opts.log().filter(e=>e.stage==='expectation').length,1);
  assert.deepEqual(load(join(opts.dir,'observations-2.json'))[0].steps[1].actual,own.expect);
  assert.deepEqual(load(join(opts.dir,'contract.json')),fixture());
});

test('invalid contract revisions cannot erase independent findings or replace a valid candidate', async t => {
  for (const revision of [{}, { ...fixture(), roles:[...fixture().roles,'newRole'] }]) {
    const opts = simulation(t,defect(),expected,revision);
    const result = await generateContract(opts);
    assert.deepEqual(result.contract,defect());
    assert.equal(result.verification.aligned,false);
    assert.ok(result.verification.revisionError);
    assert.equal(opts.log().length,3);
  }
});

test('an independent success with missing business content cannot itself authorize a weaker required-text guard',async t=>{
  const c=fixture(),loose=fixture();
  loose.commands[0].guard=true;
  const blank={...post,input:{body:''}},reading=structuredClone(own);
  reading.expect.rows[0].body='';
  const probe={scenarios:[...expected.scenarios,{id:'blank',sources:['s2'],steps:[blank,reading]}]};
  for (const revision of [loose,{contract:{...loose,commands:loose.commands.map((op,i)=>i===1?{...op,guard:[op.guard]}:op)}}]) {
    const opts=simulation(t,c,probe,revision);
    const result=await generateContract(opts);
    assert.deepEqual(result.contract,c);
    assert.equal(result.verification.aligned,false);
    assert.equal(result.verification.revisionError,'REQUIRED_TEXT_RELAXED');
    assert.deepEqual(result.verification.passedIds,['ownRead','privacy']);
    assert.deepEqual(result.verification.disagreements[0].actual,{status:'denied',code:'GUARD',ruleId:'post'});
    assert.equal(load(join(opts.dir,'comparison-rejected.json')).aligned,true);
    assert.deepEqual(load(join(opts.dir,'contract.json')),c);
    assert.equal(opts.log().length,3);
    assert.match(opts.calls[1].instruction,/不代表业务允许留空/);
  }
  // Direct user requirements can allow empty strings. The host does not add a runtime rule.
  const request='可以提交空文本。';loose.sources.push({id:'allow',text:request});
  const direct=simulation(t,loose,probe);
  assert.equal((await generateContract({...direct,text:request})).verification.aligned,true);
  assert.equal(direct.log().length,2);
});

test('automatic alignment cannot trade a passing privacy scenario for another read',async t=>{
  const exposed=fixture();
  exposed.queries[0].where=true;
  // A model can rewrite its own tests to pass. Independent checks must still protect the second actor.
  exposed.scenarios=[{id:'short',sources:['review'],steps:[post,own]}];
  assert.equal(replay(exposed).passed,true);
  const opts=simulation(t,defect(),expected,exposed);
  const result=await generateContract(opts);
  assert.deepEqual(result.contract,defect());
  assert.equal(result.verification.aligned,false);
  assert.equal(result.verification.revisionError,'INDEPENDENT_REGRESSION');
  assert.deepEqual(result.verification.passedIds,['privacy']);
  assert.deepEqual(load(join(opts.dir,'comparison-rejected.json')).passedIds,['ownRead']);
  assert.deepEqual(load(join(opts.dir,'comparison.json')).passedIds,['privacy']);
  assert.equal(opts.log().length,3);
});

test('syntax retries stay blind, cost product tokens and stop after one revision', async t => {
  for (const invalid of ['{', {scenarios:[]}, {scenarios:[expected.scenarios[0]]},
    {scenarios:[{...expected.scenarios[1],sources:['fabricated']}]},
    {scenarios:[{...expected.scenarios[0],steps:[post,{...own,expect:{status:'ok'}},refuse]}]}]) {
    const opts = simulation(t,fixture(),invalid,expected);
    assert.equal((await generateContract(opts)).verification.aligned,true);
    assert.deepEqual(opts.calls[2].data,opts.calls[1].data);
    assert.notEqual(opts.calls[2].instruction,opts.calls[1].instruction);
    assert.doesNotMatch(opts.calls[2].instruction,/vision_2_2|周五班会|actor\.hasRole/);
    assert.deepEqual(opts.log().slice(1).map(e=>[e.stage,e.group,e.retry,e.tokens]),[['expectation','product',0,60],['expectation','product',1,60]]);
    assert.equal(opts.meter.summary().product.tokens,180);
    assert.equal(opts.meter.summary().binding.calls,0);
  }
  const twice = simulation(t,fixture(),'{','{',expected);
  await assert.rejects(generateContract(twice),{code:'EXPECTATION_INVALID',attempts:2});
  assert.equal(twice.log().length,3);
  assert.ok(existsSync(join(twice.dir,'expectation-failure-2.json')));
});

test('a candidate cannot advance past the shared call limit during an expectation correction', async t => {
  const opts = simulation(t,...Array(18).fill('uncharged?'),fixture(),'{',expected);
  for (let i=0;i<18;i++) await opts.ask('binding','',{});
  await assert.rejects(generateContract(opts),{code:'CALL_LIMIT'});
  assert.equal(opts.meter.summary().calls,20);
  assert.equal(opts.log().at(-1).stage,'expectation');
  assert.equal(opts.log().at(-1).event,'stop');
});

test('a role invented for a negative case is corrected using only public vocabulary', async t => {
  const unknown = structuredClone(expected);
  unknown.scenarios[1].steps[1].actor.roles = ['invented'];
  const opts = simulation(t,fixture(),unknown,expected);
  await generateContract(opts);
  assert.match(opts.calls[2].instruction,/第 2 个场景第 2 步.*roles/);
  assert.deepEqual(opts.calls[1].data,opts.calls[2].data);
});

test('public denial status and empty-only probes are syntax issues, never contract revisions', async t => {
  const wrongStatus = { ...refuse, command:'post', input:{}, expect:{status:'denied',code:'TYPE',ruleId:'post'} };
  for (const steps of [[post,own,wrongStatus], [other]]) {
    const opts = simulation(t,fixture(),{scenarios:[{id:'format',sources:['s2'],steps}]},expected);
    const {verification} = await generateContract(opts);
    assert.deepEqual(opts.log().map(c=>c.stage),['contract','expectation','expectation']);
    assert.ok(verification.aligned);
  }
});

test('source IDs in the contract and in the black-box plan are separate namespaces', async t => {
  const c = fixture();
  c.sources.push({id:'S2',text:'unconfirmed prose'});
  const opts = simulation(t,c,expected);
  assert.equal((await generateContract(opts)).verification.aligned,true);
  assert.equal(opts.log().length,2);
  assert.doesNotMatch(JSON.stringify(opts.calls[1]),/unconfirmed prose/);
});

test('a real archived model output catches the missing L2 author rule by replay without a new model call', async t => {
  const dir = new URL('../../../proposal/evidence/2026-12-21-K9/counterexample/',import.meta.url);
  const opts = simulation(t,defect(),load(new URL('raw/01.txt',dir)),load(new URL('raw/02.txt',dir)));
  opts.sources = [levels[0].say,levels[0].answer,levels[1].say].map(text=>({text}));
  const result = await generateContract(opts);
  assert.deepEqual(opts.calls[1].data, load(new URL('expectation-input.json',dir)));
  const issue = opts.calls[2].data.failure.disagreements[0];
  assert.ok(issue.sources.includes(levels[2].say));
  assert.equal(issue.step,2);
  assert.equal(issue.expected.rows[0].status,'pending');
  assert.deepEqual(issue.actual.rows,[]);
  assert.ok(result.verification.aligned);
});


test('K9 archived syntax retry preserves all 110 independent steps including the original TYPE refusal',async t=>{
  const base=new URL('../../../proposal/evidence/2026-12-21-K9/',import.meta.url);
  const data=path=>load(new URL(path,base));
  const original=data('live/raw/12.txt'),retry=data('syntax/raw/01.txt');
  const input=data('live/L2/expectation-input.json');
  const opts=simulation(t,data('live/raw/11.txt'),original,retry);
  const {verification}=await generateContract({...opts,text:input.sources.at(-1).text,sources:input.sources.slice(0,-1),
    previous:{contract:data('live/L1/contract.json'),extern:{}}});
  assert.deepEqual(opts.calls[1].data,input);
  assert.deepEqual(opts.calls[2].data,input);
  assert.deepEqual(opts.log().map(c=>[c.stage,c.retry]),[['contract',0],['expectation',0],['expectation',1]]);
  assert.equal(verification.aligned,true);
  assert.equal(verification.strictAligned,undefined);
  const before=original.scenarios[5].steps[0].expect;
  assert.deepEqual(before,{status:'denied',code:'TYPE',ruleId:'postMessage'});
  before.status='invalid';
  const merged=load(join(opts.dir,'expectations.json')).scenarios;
  assert.deepEqual(merged,[...retry.scenarios,...original.scenarios]);
  assert.equal(merged.flatMap(s=>s.steps).length,110);
  assert.equal(verification.passedIds.length,22);
});

test('a permutation is diagnosed without granting a pass or disclosing the candidate order to the independent check',async t=>{
  const c=fixture();
  const otherPost={...post,input:{body:'另一条'},expect:{status:'ok',id:2}};
  const first=own.expect.rows[0],second={...first,_id:2,body:'另一条'};
  for(const [rows,orderOnly] of [
    [[second,first],true],[[{...second,body:'错值'},first],false],[[second],false],
  ]) {
    const probe={scenarios:[{id:'list',sources:['s2'],steps:[post,otherPost,refuse,{actor,query:'feed',expect:{status:'ok',rows}}]}]};
    const opts=simulation(t,c,probe,c);
    const {verification}=await generateContract(opts);
    assert.equal(verification.aligned,false);
    assert.deepEqual(verification.passedIds,[]);
    const [mismatch]=verification.disagreements;
    assert.equal(mismatch?.kind,orderOnly?'order':undefined);
    assert.equal(opts.calls[2].data.failure.disagreements[0].kind,mismatch.kind);
    assert.deepEqual(mismatch.expected.rows,rows);
    assert.deepEqual(mismatch.actual.rows,[first,second]);
    assert.doesNotMatch(JSON.stringify(opts.calls[1].data),/"order"/);
    assert.match(opts.calls[1].instruction,/未.*指定.*排序.*_id.*升序/);
    assert.match(opts.calls[0].instruction,/未.*指定.*排序.*_id.*升序/);
    if(orderOnly)assert.match(opts.calls[2].instruction,/仅.*顺序.*保留.*明确/);
  }
});

test('explicit ordering is still verified exactly with the original independent results',async t=>{
  const c=fixture(), next=structuredClone(c);
  next.queries[0].order[0].direction='desc';
  for(const scenario of next.scenarios) for(const step of scenario.steps) if(step.query==='feed') step.expect.rows?.reverse();
  const request='新记录排在最前面。';
  for(const spec of [c,next])spec.sources.push({id:'order',text:request});
  const first=own.expect.rows[0],second={...first,_id:2,body:'另一条'};
  const probe={scenarios:[{id:'list',sources:['s2'],steps:[post,{...post,input:{body:'另一条'},expect:{status:'ok',id:2}},refuse,
    {actor,query:'feed',expect:{status:'ok',rows:[second,first]}}]}]};
  const opts=simulation(t,c,probe,next);
  const result=await generateContract({...opts,text:request});
  assert.equal(result.verification.aligned,true);
  assert.equal(opts.calls.length,3);
  assert.deepEqual(result.verification.scenarios,probe.scenarios);
  assert.equal(result.contract.queries[0].order[0].direction,'desc');
});

test('an independent probe cannot unconditionally reopen a one-time creation path to invent parallel records', async t=>{
  const initial=fixture();
  initial.commands[0].guard=['eq',['count','message',true],0];
  initial.invariants.push({id:'other',sources:['review'],check:['not',['exists','message',['eq',['row','body'],'']]]});
  initial.invariants.push({id:'single',sources:['review'],check:['lte',['count','message',true],1]});
  initial.scenarios=[{id:'start',sources:['review'],steps:[post,own]}];
  const proposed=structuredClone(initial);
  proposed.commands[0].guard=true;
  proposed.invariants.pop();
  const probe={scenarios:[...expected.scenarios,{id:'parallel',sources:['s2'],steps:[post,{...post,expect:{status:'ok',id:2}},own]}]};
  const opts=simulation(t,initial,probe,proposed);
  const result=await generateContract(opts);
  assert.equal(result.verification.revisionError,'CREATION_SCOPE_RELAXED');
  assert.equal(result.verification.aligned,false);
  assert.deepEqual(result.contract,initial);
  assert.equal(load(join(opts.dir,'comparison-rejected.json')).aligned,true);
  assert.match(opts.calls[1].instruction,/不同场景.*首个动作/u);
  const explicit=simulation(t,proposed,probe);
  assert.equal((await generateContract(explicit)).verification.aligned,true);
});
