import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { bench } from '../ladder/bench.mjs';
import { topic, adapters } from './bench-simulation.mjs';
import { generateCandidate } from '../gen/pipeline.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { alice, bob } from './example.mjs';

const text = 'Each person sees their own entries. Across all users, the sum of units must not exceed 20. Each ten points gives one unit, rounded down.';
function draft() {
  return {
    roles: ['member'],
    entities: { entry: { fields: { units: { type: 'integer', required: true } } } },
    commands: { add: {
      roles: ['member'], input: { points: { type: 'integer', required: true, min: 10 } },
      guard: 'rows.entry.reduce((n, e) => n + e.units, 0) + Math.floor(input.points / 10) <= 20',
      effects: [{ op: 'insert', entity: 'entry', set: { units: 'Math.floor(input.points / 10)' } }],
      modifies: ['entry.units'], ensures: ['row.units > 0'],
    } },
    queries: { mine: { roles: ['member'], entity: 'entry', where: 'row._createdBy === actor.id', fields: ['_id','units'] } },
    invariants: { positive: { check: 'rows.entry.every(r => r.units > 0)' } },
    scenarios: { first: { steps: [
      { actor: alice, command: 'add', input: { points: 135 }, expect: {status:'ok',id:1} },
      { actor: bob, command: 'add', input: { points: 80 }, expect: {status:'denied',code:'GUARD',ruleId:'add'} },
      { actor: alice, query: 'mine', expect: {status:'ok',rows:[{_id:1, units:13}]} },
    ] } }, gaps: [],
  };
}
function turn(t, value, opts = {}) {
  const dir = dirname(tempFile(t));
  return generateCandidate({ dir, text, authoring: 'thin', ask: async () => JSON.stringify(value), ...opts });
}

test('a keyed draft compiles JS once, enforces a shared total and keeps reads private in the native kernel', async t => {
  const { contract, report } = await turn(t, draft());
  assert.ok(report.passed);
  assert.equal(contract.version, 'rdl-k/1');
  assert.deepEqual(contract.sources.map(x => x.text), [text]);
  assert.ok(!JSON.stringify(contract).includes('Math.floor'));
  using app = openKernel(contract);
  assert.deepEqual(app.command('add', alice, {points:135}), {status:'ok',id:1});
  assert.equal(app.command('add', bob, {points:80}).code, 'GUARD');
  assert.deepEqual(app.query('mine', bob), {status:'ok',rows:[]});
  assert.deepEqual(app.command('add', bob, {points:79}), {status:'ok',id:2});
  assert.deepEqual(app.query('mine', alice).rows, [{_id:1,units:13}]);
  assert.deepEqual(app.query('mine', bob).rows, [{_id:2,units:7}]);
});

test('a changed rule keeps untouched schema, sources and old data, with no implicit adoption', async t => {
  const previous = await turn(t, draft());
  const original = structuredClone(previous.contract);
  const filename = tempFile(t);
  { using app = openKernel(original, {filename}); app.command('add',alice,{points:135}); }
  const change = 'From now on only the first 15 units are allowed.';
  const { commands, scenarios } = draft();
  commands.add.guard = commands.add.guard.replace('<= 20', '<= 15');
  const { contract } = await turn(t, {commands,scenarios}, {text:change,previous:{contract:previous.contract,extern:{}}});
  assert.deepEqual(previous.contract, original);
  assert.deepEqual(contract.entities, original.entities);
  assert.deepEqual(contract.queries, original.queries);
  assert.deepEqual(contract.invariants, original.invariants);
  assert.deepEqual(contract.sources.map(x=>x.text), [text,change]);
  assert.ok(contract.commands[0].sources.includes(contract.sources[1].id));
  using app = openKernel(contract, {filename});
  assert.equal(app.command('add',bob,{points:30}).code, 'GUARD');
  assert.deepEqual(app.query('mine',alice).rows, [{_id:1,units:13}]);
});

test('invalid expressions identify the exact slot, cannot claim verification and never execute in the host', async t => {
  for (const [code, path] of [
    ['globalThis.aisepTest = 1', 'commands.add.guard'],
    ['rows.entry.some(r => row.units > 0)', 'commands.add.guard'],
    ['rows.entry.reduce((n,r) => n - r.units, 0)', 'commands.add.guard'],
    ['input.points > 10; false', 'commands.add.guard'],
    ['rows.entry.some(r => r.units > 0) || missing()', 'commands.add.guard'],
  ]) {
    const value = draft(); value.commands.add.guard = code;
    await assert.rejects(turn(t, value), e => e.code === 'CONTRACT_INVALID' && e.failure.path === path && !!e.failure.reason);
    assert.equal(globalThis.aisepTest, undefined);
  }
  for (const extra of [{verified:true},{sources:[{id:'fake',text}]},{commands:{add:{...draft().commands.add,humanStatus:'decided'}}}]) {
    await assert.rejects(turn(t, {...draft(), ...extra}), { code: 'CONTRACT_INVALID' });
  }
});

test('the blind revision receives the submitted draft and the exact arithmetic failure', async t => {
  const value = draft(); value.commands.add.effects[0].set.units = 'Math.random()';
  const dir = dirname(tempFile(t));
  const {report, attempts} = await turn(t, null, {dir, ask: async (_stage,_prompt,data,retry) => {
    if (!retry) return JSON.stringify(value);
    assert.equal(data.failure.path,'commands.add.effects[0].set.units');
    assert.deepEqual(JSON.parse(data.previousOutput),value);
    return JSON.stringify(draft());
  }});
  assert.equal(attempts,2);
  assert.ok(report.passed);
  assert.equal(JSON.parse(readFileSync(join(dir,'contract-failure-1.json'))).failure.path,'commands.add.effects[0].set.units');
});

test('a clarification answer is added by the host and cannot be silently overwritten by duplicate keys', async t => {
  const resume = { answer:'The shared ceiling is twenty.', decisions:[{text:'How many?',options:['20','15'],reason:'Allows two groups.'}] };
  const {contract} = await turn(t,draft(),{resume});
  assert.deepEqual(contract.sources.map(s=>s.text), [text,resume.answer]);
  const duplicate = JSON.stringify(draft()).replace('"guard":', '"guard":"false","guard":');
  await assert.rejects(turn(t,null,{ask:async()=>duplicate}), e=>e.code === 'CONTRACT_INVALID' && /duplicate|重复/iu.test(JSON.stringify(e.failure)));
});

test('explicitly narrower permissions are never replaced by the authoring compiler', async t => {
  const value = draft(); value.commands.add.modifies = [];
  await assert.rejects(turn(t,value), e=>e.code === 'CONTRACT_INVALID' && e.failure.actual?.code === 'MODIFIES');
});

test('a filtered sum uses its own row and excludes other owners, with a true floor on negative values', async t => {
  const value = draft();
  value.commands.add.guard = 'rows.entry.filter(e => e._createdBy === actor.id).reduce((n, e) => n + e.units, 0) + Math.floor(input.points / 10) <= 20 && Math.floor(-7/2) === -4';
  value.scenarios.first.steps[1].expect = {status:'ok',id:2};
  const {contract} = await turn(t,value);
  using app = openKernel(contract);
  assert.equal(app.command('add',alice,{points:199}).status, 'ok');
  assert.equal(app.command('add',bob,{points:199}).status, 'ok');
  assert.equal(app.command('add',alice,{points:20}).code, 'GUARD');
  assert.equal(app.command('add',alice,{points:10}).status, 'ok');
});

test('only the requested front end changes, independent expectations and desktop checks still run at both levels', async t => {
  const parent = dirname(tempFile(t)), set = join(parent,'set'), out = join(parent,'out');
  mkdirSync(set);
  writeFileSync(join(set,'task.json'),JSON.stringify(topic));
  await assert.rejects(bench({set,out,authoring:'other',adapterFactory:()=>adapters()}),/authoring/iu);
  let checks=0;
  const result = await bench({set,out,runs:1,authoring:'thin',adapterFactory:()=>{
    const stubs = adapters();
    return {...stubs,smoke:async()=>({passed:++checks===1}),client:{async chat(turns){
      const data = JSON.parse(turns[1].content);
      if (!data.text) return stubs.client.chat(turns);
      const value = {
        roles:['reader'],entities:{loan:{fields:{title:{type:'text',required:true},returned:{type:'boolean',default:false}}}},
        commands:{borrow:{roles:['reader'],input:{title:{type:'text',required:true}},guard:data.previous?'input.title.length > 0':true,
          effects:[{op:'insert',entity:'loan',set:{title:'input.title'}}], modifies:['loan.title','loan.returned'],ensures:[]}},
        queries:{loans:{entity:'loan',roles:['reader'],where:true,fields:['_id','title','returned']}},
        scenarios:{first:{steps:[{actor:{id:'a',roles:['reader']},command:'borrow',input:{title:'abc'},expect:{status:'ok',id:1}}]}},
      };
      return {content:JSON.stringify(value),usage:{total_tokens:10},finishReason:'stop'};
    }}};
  }});
  const run=result.topics[0].runs[0];
  assert.equal(result.authoring,'thin');
  assert.equal(run.calls,7);
  assert.deepEqual(run.levels.map(l=>l.checks.passed),[4,3]);
  assert.equal(run.firstFailureLevel,'L1');
  assert.equal(run.firstFailureLayer,'browser');
  assert.equal(run.passed,false);
});

test('sparse changes preserve unrelated fields and leave the original formula sources intact', async t=>{
  const initial=draft();
  initial.entities.entry.fields.note={type:'text'};
  initial.commands.add.modifies.push('entry.note');
  const old=await turn(t,initial);
  const updated=structuredClone(initial.commands);
  updated.add.modifies.push('entry.tag');
  const next=await turn(t,{entities:{entry:{fields:{tag:{type:'text'}}}},commands:updated},
    {previous:old,text:'Add an optional tag.'});
  assert.deepEqual(next.contract.entities[0].fields.map(f=>f.id),['units','note','tag']);
  assert.deepEqual(next.contract.queries,old.contract.queries);
});

test('switching from externally calculated effects stops shipping stale code but rejects unsolicited modules', async t=>{
  const native=await turn(t,draft());
  const prior=structuredClone(native.contract), op=prior.commands[0];
  delete op.effects;
  op.impl={extern:'old'};
  const previous={contract:prior,extern:{old:'export default function(ctx) {return {op:"insert",entity:"entry",set:{units:13}}}'}};
  const change={commands:draft().commands};
  const next=await turn(t,change,{previous,text:'Use the new formula.'});
  assert.deepEqual(next.extern,{});
  assert.equal(typeof previous.extern.old,'string');
  await assert.rejects(turn(t,{...change,extern:{unused:'export default ()=>null'}},{previous}),{code:'CONTRACT_INVALID'});
});

test('independent correction amends this draft without reverting adjacent rules or duplicating evidence', async t=>{
  const old=await turn(t,draft());
  const updated=draft();
  updated.queries.mine.where=true;
  updated.commands.add.guard=updated.commands.add.guard.replace('<= 20','<= 19');
  const candidate=await turn(t,null,{previous:old,text:'Share reads and cap totals at 19.',ask:async (_s,_p,_data,revision)=>
    JSON.stringify(revision?{commands:updated.commands}:{queries:updated.queries})});
  const fixed=await candidate.revise({code:'EXPECTATION_MISMATCH'});
  assert.ok(fixed.contract);
  assert.equal(fixed.contract.queries[0].where,true);
  assert.equal(fixed.contract.sources.length,2);
  using app=openKernel(fixed.contract);
  assert.equal(app.command('add',alice,{points:200}).code,'GUARD');
});

test('typed text attributes are not treated as collections and optional values can be explicitly defaulted', async t=>{
  const value=draft();
  value.commands.add.input.bonus={type:'integer'};
  value.commands.add.effects[0].set.units='Math.floor((input.points + (input.bonus ?? 0)) / 10)';
  value.queries.mine.where="actor.attr('team').length > 0 && row._createdBy === actor.id";
  value.scenarios.first.steps[2].actor={...alice,attrs:{team:'A'}};
  assert.equal((await turn(t,value)).report.passed,true);
});


test('a successful targeted example inherits its explicit input key before replay, never an observed result', async t => {
  const value = draft();
  value.commands.revise = {
    roles:['member'], input:{recordId:{type:'ref(entry)', required:true}}, target:{entity:'entry',by:'recordId'},
    guard:true, effects:[{op:'update',entity:'entry',set:{units:8}}], modifies:['entry.units'], ensures:['row.units === 8'],
  };
  const action = {actor:alice, command:'revise', input:{recordId:1}, expect:{status:'ok'}};
  value.scenarios.first.steps.push(action, {actor:alice,query:'mine',expect:{status:'ok',rows:[{_id:1,units:8}]}});
  const result=await turn(t,value);
  assert.equal(result.attempts,1);
  assert.deepEqual(result.contract.scenarios[0].steps[3].expect,{status:'ok',id:1});
  assert.equal(result.report.passed,true);
  assert.deepEqual(action.expect,{status:'ok'});
  action.expect.id=2;
  await assert.rejects(turn(t,value),e=>e.code==='CONTRACT_INVALID' && e.failure.expected.id===2 && e.failure.actual.id===1);
  delete action.expect.id;
  action.input.recordId=2;
  await assert.rejects(turn(t,value),e=>e.failure.actual.code==='TARGET' && e.failure.expected.id===2);
  delete value.scenarios.first.steps[0].expect.id;
  await assert.rejects(turn(t,value),e=>e.failure.step===0 && !('id' in e.failure.expected));
});


test('a revision sees only the editable dialect of the adopted rules and public history, including an exact round-trip', async t=>{
  const value=draft();
  value.commands.add.guard += " && (actor.hasRole('member') ? [1, 2].includes(1) : false) && !rows.entry.some(r => r.units < 0)";
  value.labels={entities:{entry:'登记'}};
  const prior=await turn(t,value), snapshot=structuredClone(prior.contract);
  const change='Keep the existing behavior.';
  const current=await turn(t,null,{text:change,previous:{...prior,inspectionNotes:'private'},ask:async(stage,prompt,data,retry)=>{
    assert.equal(retry,undefined);
    assert.equal(stage,'contract');
    assert.equal(data.previous.contract,undefined);
    assert.equal(data.previous.inspectionNotes,undefined);
    assert.deepEqual(data.previous.labels,value.labels);
    assert.deepEqual(data.history,[text]);
    assert.equal(data.previous.commands.add.id,undefined);
    assert.equal(data.previous.commands.add.sources,undefined);
    assert.match(data.previous.commands.add.guard,/Math.floor/);
    assert.equal(data.previous.entities.entry.fields.units.type,'integer');
    assert.ok(data.previous.scenarios.first.steps.length);
    return JSON.stringify(data.previous);
  }});
  for(const group of ['entities','commands','queries','scenarios','invariants']) {
    const clear=items=>items.map(({sources,...item})=>item);
    assert.deepEqual(clear(current.contract[group]),clear(snapshot[group]),group);
  }
  assert.deepEqual(prior.contract,snapshot);
  assert.deepEqual(current.contract.sources.map(s=>s.text),[text,change]);
});

test('amending a rule identifies every conflicting inherited scenario by stable key without deleting or editing old probes',async t=>{
  const first=draft();
  first.scenarios.existing=structuredClone(first.scenarios.first);
  const {contract}=await turn(t,first);
  const before=structuredClone(contract);
  const {commands,scenarios}=draft();
  commands.add.guard=commands.add.guard.replace('<= 20','<= 25');
  scenarios.first.steps[1].expect={status:'ok',id:2};
  const ask=async(stage,instruction,data,retry)=>{
    assert.equal(stage,'contract');
    if (!retry) return JSON.stringify({commands,scenarios:{newName:scenarios.first}});
    assert.deepEqual(data.failure.conflicts.map(c=>[c.key,c.origin,c.path]),[
      ['first','previous','scenarios.first.steps[1]'],['existing','previous','scenarios.existing.steps[1]']]);
    assert.match(data.failure.reason,/原编号/);
    assert.equal(data.failure.conflicts[0].call,'add');
    assert.equal(data.failure.expected.code,'GUARD');
    assert.equal(data.failure.actual.status,'ok');
    return JSON.stringify({commands,scenarios:{first:scenarios.first,existing:scenarios.first}});
  };
  const changed=await turn(t,null,{previous:{contract},text:'Allow up to twenty-five now',ask});
  assert.equal(changed.attempts,2);
  assert.ok(changed.report.passed);
  assert.deepEqual(changed.contract.scenarios.map(s=>s.id),['first','existing']);
  assert.deepEqual(contract,before);
  await assert.rejects(turn(t,{commands,scenarios:{newName:scenarios.first}},
    {previous:{contract},text:'Allow up to twenty-five now'}),{code:'CONTRACT_INVALID'});
});
