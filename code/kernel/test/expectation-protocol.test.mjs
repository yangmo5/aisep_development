import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { publicInput, verifyExpectations } from '../gen/expectation.mjs';
import { testContract, replay } from '../runtime/replay.mjs';
import { example } from './example.mjs';
import { tempFile } from './database.mjs';

const load = path => JSON.parse(readFileSync(path, 'utf8'));
const encode = value => typeof value === 'string' ? value : JSON.stringify(value);
const actor = { id:'a', roles:['member'] };
const observer = { id:'c', roles:['viewer'] };
const refused = code => ({ status:code === 'TYPE' ? 'invalid' : 'denied', code, ruleId:'create' });
const scenario = (id,...steps) => ({ id, sources:['s1'], steps });
const write = (who,qty,expect) => ({ actor:who, command:'create', input:{qty}, expect });
const query = (who,...rows) => ({ actor:who, query:'own', expect:{status:'ok',rows} });
function subject() {
  const contract=example();
  contract.commands[0].guard=['gte',['input','qty'],1];
  contract.entities[0].fields[0].min=1;
  contract.entities[0].fields.push({id:'origin',type:'actor',required:true});
  contract.commands[0].modifies.push('item.origin');
  contract.commands[0].effects[0].set.origin=['actor.id'];
  contract.queries[0].fields=['_id','qty','origin'];
  return contract;
}
const shown={_id:1,qty:2,origin:'a'};
function expanded() {
  return {scenarios:[scenario('readBack',write(actor,2,{status:'ok',id:1}),query(actor,shown),query({...actor,id:'b'})),
    scenario('permission',write(observer,2,refused('ROLE')),query(actor)),
    scenario('boundary',write(actor,0,refused('GUARD')),query(actor))]};
}
function compact() {
  return {actors:{a:{roles:['member']},b:{roles:['member']},c:{roles:['viewer']}},scenarios:[
    scenario('readBack',write('a',2,{id:1}),{actor:'a',query:'own',expect:{rows:[shown]}},{actor:'b',query:'own',expect:{rows:[]}}),
    scenario('permission',write('c',2,{reject:'ROLE'}),{actor:'a',query:'own',expect:{rows:[]}}),
    scenario('boundary',write('a',0,{reject:'GUARD'}),{actor:'a',query:'own',expect:{rows:[]}}),
  ]};
}
function run(t,contract,...outputs) {
  const calls=[], revisions=[], dir=dirname(tempFile(t));
  const result=verifyExpectations({dir,candidate:{contract},sources:[{text:'Keep the amount positive and private to its author.'}],
    ask:async (stage,instruction,data,retry)=>{
      calls.push({stage,instruction,data,retry});
      assert.ok(outputs.length,'extra expectation call');
      return encode(outputs.shift());
    },
    revise:async failure=>{revisions.push(failure);return {error:'UNRESOLVED'};},
  });
  return {result,calls,revisions,dir};
}

// The public interaction patterns below are minimized from recorded failures. No archive needed at test time.
test('a conflicting boundary probe and a role-only control must not drive a change to the product',async t=>{
  const bad=expanded();
  bad.scenarios.push(scenario('confounded',write(observer,0,refused('TYPE')),query(actor)));
  const fixed=expanded();
  fixed.scenarios.push(scenario('separate',write(actor,'0',refused('TYPE')),query(actor)));
  const {result,calls,revisions,dir}=run(t,subject(),bad,fixed);
  assert.equal((await result).verification.aligned,true);
  assert.equal(revisions.length,0);
  assert.deepEqual(calls.map(c=>[c.stage,c.retry]),[['expectation',0],['expectation',1]]);
  assert.match(calls[1].instruction,/第 4 个场景第 1 步.*TYPE.*ROLE/);
  assert.match(calls[1].instruction,/create.*scenarios\[1\]\.steps\[0\].*ROLE/);
  assert.deepEqual(load(join(dir,'expectations.json')).scenarios,fixed.scenarios);
  assert.deepEqual(JSON.parse(load(join(dir,'expectation-failure-1.json')).previousOutput),bad);
});

test('a syntax-only status repair retains parseable probes before a blind full-document rewrite',async t=>{
  const bad=expanded();
  bad.scenarios[2].steps[0].expect={status:'invalid',code:'GUARD',ruleId:'create'};
  const fixed=structuredClone(expanded());
  fixed.scenarios.pop();
  const {result,calls}=run(t,subject(),bad,fixed);
  const {verification}=await result;
  assert.equal(verification.aligned,true);
  assert.deepEqual(calls.map(c=>[c.stage,c.retry]),[['expectation',0],['expectation',1]]);
  assert.deepEqual(verification.passedIds,['readBack','permission','boundary']);
  assert.deepEqual(verification.scenarios.find(s=>s.id==='boundary').steps[0].expect,refused('GUARD'));
});

test('a legacy seed and a mismatched refusal envelope keep the original cause and the post-rejection read',async t=>{
  for (const code of ['TYPE','GUARD']) {
    const first=expanded(), missing=scenario('missing',{actor,command:'create',input:{},expect:refused(code)},query(actor));
    const step=missing.steps[0];
    step.expect.status=code==='TYPE'?'denied':'invalid';
    missing.steps.unshift({initial:{item:[]}});
    first.scenarios.push(missing);
    const {result,calls,revisions,dir}=run(t,subject(),first,compact());
    const {verification}=await result;
    assert.equal(verification.aligned,code==='TYPE');
    assert.equal(revisions.length,code==='TYPE'?0:1);
    assert.deepEqual(calls[0].data,calls[1].data);
    assert.deepEqual(JSON.parse(load(join(dir,'expectation-failure-1.json')).previousOutput),first);
    assert.deepEqual(load(join(dir,'expectations.json')).scenarios.at(-1),{
      id:'missing',sources:['s1'],initial:{item:[]},steps:[{...step,expect:refused(code)},query(actor)]});
    assert.equal(load(join(dir,'observations-1.json')).at(-1).steps[0].unchanged,true);
  }
});

test('a same-id rewrite cannot replace a normalized rejection or change the input',async t=>{
  const first=expanded();
  first.scenarios[2].steps[0].expect.status='invalid';
  for (const change of [step=>{step.expect=refused('TYPE');},step=>{step.input.qty=-1;}]) {
    const next=expanded();change(next.scenarios[2].steps[0]);
    const {result,revisions}=run(t,subject(),first,next);
    await assert.rejects(result,e=>e.code==='EXPECTATION_INVALID' && /同一编号/.test(e.failure));
    assert.equal(revisions.length,0);
  }
});

test('an actor column is a scalar identifier in expected rows, initial data and inputs',async t=>{
  for (const [mutate,path] of [
    [p=>p.scenarios[0].steps[1].expect.rows=[{...shown,origin:actor}],/第 1 个场景第 2 步.*expect\.rows\[0\]\.origin/],
    [p=>p.scenarios[0].initial={item:[{...shown,_createdBy:'a',_createdAt:'2026-01-01T00:00:00.000Z',_rev:1,active:true,origin:actor}]},/initial\.item\[0\]\.origin/],
    [p=>p.scenarios[0].steps[0].input.owner=actor,/input\.owner/],
  ]) {
    const bad=expanded(), contract=subject();
    contract.commands[0].input.push({id:'owner',type:'actor'});
    mutate(bad);
    const {result,calls,revisions}=run(t,contract,bad,expanded());
    await result;
    assert.match(calls[1].instruction,path);
    assert.match(calls[1].instruction,/origin.*actor.*字符串|owner.*actor.*字符串/);
    assert.equal(revisions.length,0);
    assert.deepEqual(calls[0].data,calls[1].data);
  }
});

test('a misplaced initial block is diagnosed before the actor check, with other independent protocol violations',async t=>{
  const bad=expanded();
  bad.scenarios[0].steps.unshift({initial:{item:[]}});
  bad.scenarios[1].steps[0].expect={status:'denied',code:'TYPE',ruleId:'create'};
  bad.scenarios[2].id='invalid-name';
  const {result,calls,revisions,dir}=run(t,subject(),bad,bad);
  await assert.rejects(result,{code:'EXPECTATION_INVALID',attempts:2});
  assert.equal(revisions.length,0);
  assert.match(calls[1].instruction,/第 1 个场景第 1 步.*initial.*steps/);
  assert.match(calls[1].instruction,/第 2 个场景第 1 步.*TYPE.*invalid/);
  assert.match(calls[1].instruction,/第 3 个场景.*id.*下划线/);
  assert.equal(calls.length,2);
  const failure=load(join(dir,'expectation-failure-2.json'));
  assert.equal(failure.diagnostics[0].path,'$.scenarios[0].steps[0].initial');
  assert.ok(!existsSync(join(dir,'comparison.json')));
});

test('compact probes declare stable identities, exact results and rejection causes, with no candidate details',async t=>{
  const contract=subject(), raw=compact();
  contract.sources[0].text='PRIVATE_CANDIDATE';
  contract.scenarios=[{...expanded().scenarios[0],id:'privateSample',sources:['request']}];
  const {result,calls,revisions,dir}=run(t,contract,raw);
  const {verification:v}=await result;
  assert.deepEqual(v.scenarios,expanded().scenarios);
  assert.deepEqual(load(join(dir,'expectations.json')).scenarios,expanded().scenarios);
  assert.deepEqual(v.passedIds,['readBack','permission','boundary']);
  assert.ok(replay(testContract(contract,v),undefined,{now:v.now}).passed);
  assert.equal(revisions.length,0);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].data,publicInput(contract,[{text:'Keep the amount positive and private to its author.'}]));
  assert.doesNotMatch(JSON.stringify(calls),/PRIVATE_CANDIDATE|privateSample|actor\.hasRole|"(?:guard|where|effects|modifies|ensures|invariants|extern|impl)"/);
  for (const token of ['actors','reject','同一','列表','按编号','初始','边界','字符串','拒绝后']) assert.ok(calls[0].instruction.includes(token),token);
});

test('compound rejections in the public format get only one blind correction, never an inferred code or role',async t=>{
  for (const [mutate,pattern] of [
    [p=>p.scenarios[2].steps[0].actor='c',/GUARD.*ROLE/],
    [p=>p.scenarios[1].steps[0].input={},/input\.qty.*TYPE.*ROLE/],
    [p=>p.scenarios[1].steps[0].expect={reject:'ROLE',code:'TYPE'},/expect.*reject/],
    [p=>p.scenarios[1].steps[0].actor={id:'c',roles:['member']},/actor.*字符串/],
    [p=>p.scenarios[1].steps[0].actor='unlisted',/actor.*actors/],
    [p=>p.scenarios[1].steps[0].expect={reject:'RUNTIME'},/reject.*TYPE/],
    [p=>p.scenarios[0].steps[1].expect.rows=[{_id:1,qty:2}],/rows\[0\].*origin/],
  ]) {
    const bad=compact();mutate(bad);
    const {result,calls,revisions}=run(t,subject(),bad,bad);
    await assert.rejects(result,{code:'EXPECTATION_INVALID',attempts:2});
    assert.match(calls[1].instruction,pattern);
    assert.deepEqual(calls[0].data,calls[1].data);
    assert.equal(revisions.length,0);
  }
});

test('positive permission, boundary, privacy and exact-row disagreements reach strict replay without answer inference',async t=>{
  for(const [mutate,observed] of [
    [c=>c.commands[0].roles.push('viewer'),'ok'],
    [c=>c.commands[0].roles=['viewer'],'ROLE'],
    [c=>{c.commands[0].guard=true;c.entities[0].fields[0].min=0;},'ok'],
    [c=>c.queries[0].where=true,'ok'],
    [c=>c.commands[0].effects[0].set.origin='someoneElse','ok'],
  ]) {
    const contract=subject();mutate(contract);
    const {result,revisions,calls,dir}=run(t,contract,compact());
    const {verification:v}=await result;
    assert.equal(v.aligned,false);
    assert.equal(calls.length,1);
    assert.equal(revisions.length,1);
    assert.ok(v.disagreements.some(d=>(d.actual.code??d.actual.status)===observed));
    assert.deepEqual(load(join(dir,'expectations.json')).scenarios,expanded().scenarios);
    assert.deepEqual(load(join(dir,'observations-1.json')).map(s=>s.steps.length),[3,2,2]);
  }
});

test('a compact correction may not drop an operation, a cross-person probe or a detail check',async t=>{
  for (const mutate of [
    p=>p.scenarios.pop(),
    p=>p.scenarios[0].steps.pop(),
    p=>delete p.scenarios[0].steps[1].id,
    p=>p.scenarios[1].steps[0].expect={id:1},
  ]) {
    const first=compact(), second=compact();
    first.scenarios[0].steps[1].id=1;
    second.scenarios[0].steps[1].id=1;
    first.scenarios[0].steps[1].expect.rows=[{...shown,origin:actor}];
    mutate(second);
    const {result,calls,revisions,dir}=run(t,subject(),first,second);
    await assert.rejects(result,{code:'EXPECTATION_INVALID',attempts:2});
    assert.equal(revisions.length,0);
    assert.match(calls[1].instruction,/保留.*步骤/);
    assert.match(load(join(dir,'expectation-failure-2.json')).failure,/修复.*减少/);
  }
});

test('compact retries keep the same blind signature, exact source and initial state across correction',async t=>{
  const first=compact(), second=compact();
  for (const p of [first,second]) {
    p.scenarios[0].steps[1].id=1;
    p.scenarios[1].initial={item:[{_id:3,_rev:2,_createdBy:'b',_createdAt:'2025-01-01T00:00:00.000Z',active:true,qty:2,origin:'b'}]};
  }
  first.scenarios[0].steps[1].expect.rows=[{...shown,origin:actor}];
  const {result,calls,revisions,dir}=run(t,subject(),first,second);
  assert.ok((await result).verification.aligned);
  assert.deepEqual(calls[0].data,calls[1].data);
  assert.deepEqual(load(join(dir,'expectations.json')).scenarios[1].initial,second.scenarios[1].initial);
  assert.equal(revisions.length,0);
  assert.equal(calls.length,2);
});

test('ambiguous ids, duplicate JSON keys, scalar actor mixups and malformed status envelopes fail closed',async t=>{
  for (const bad of [
    encode(compact()).replace('"a":{"roles"','"a":{"roles":["viewer"]},"a":{"roles"'),
    encode(compact()).replace('"origin":"a"','"origin":7'),
    encode(compact()).replace('"readBack"','"PERMISSION"'),
    encode(compact()).replace('"reject":"ROLE"','"reject":"ROLE","status":"denied"'),
    encode(compact()).replace('"actor":"a"','"actor":"b","actor":"a"'),
  ]) {
    const {result,revisions}=run(t,subject(),bad,bad);
    await assert.rejects(result,{code:'EXPECTATION_INVALID',attempts:2});
    assert.equal(revisions.length,0);
  }
});

test('a real input violation in a legacy precedence probe retains exact TYPE even for a disallowed role',async t=>{
  const plan=expanded();
  plan.scenarios.push(scenario('inputFirst',write(observer,'bad',refused('TYPE')),query(actor)));
  const {result,calls,revisions}=run(t,subject(),plan);
  const {verification:v}=await result;
  assert.ok(v.aligned);
  assert.equal(calls.length,1);
  assert.equal(revisions.length,0);
  assert.deepEqual(v.scenarios,plan.scenarios);
});

test('the complete JSON example in the independent prompt is executable as written',async t=>{
  const first=run(t,subject(),compact());
  await first.result;
  const raw=first.calls[0].instruction.split('\n').find(line=>line.startsWith('{"actors"'));
  assert.ok(raw);
  const contract=subject();
  contract.roles=['writer','reader'];
  contract.commands=[contract.commands[0]];
  contract.commands[0].id='add';
  contract.commands[0].roles=['writer'];
  contract.entities[0].fields.at(-1).id='owner';
  contract.commands[0].modifies=contract.commands[0].modifies.map(k=>k.replace('origin','owner'));
  contract.commands[0].effects[0].set={qty:['input','qty'],owner:['actor.id']};
  Object.assign(contract.queries[0],{id:'mine',roles:['writer'],fields:['_id','owner','qty']});
  const {result,calls}=run(t,contract,raw);
  assert.ok((await result).verification.aligned);
  assert.equal(calls.length,1);
});

test('independent checks distinguish target lookup, reference integrity and a business guard',async t=>{
  // Non-target ref(item) inputs enforce referential integrity at the TYPE layer before guard;
  // plain integer foreign keys validated via exists(...) guard return GUARD.
  for (const [guarded,inputType,code] of [[false,'ref(item)','TYPE'],[true,'integer','GUARD']]) {
    const contract=subject();
    const field={id:'parentId',type:'ref(item)'};
    const create=contract.commands[0];
    contract.entities[0].fields.push(field);
    create.input.push({id:'parentId',type:inputType,...(guarded && {min:1})});
    create.effects[0].set.parentId=['input','parentId'];
    create.modifies.push('item.parentId');
    contract.commands[1].input[0].type='ref(item)';
    if (guarded) create.guard=['and',create.guard,['or',['eq',['input','parentId'],null],
      ['exists','item',['eq',['row','_id'],['input','parentId']]]]];

    const plan=expanded();
    plan.scenarios.push(
      scenario('missingReference',{...write(actor,2,refused(code)),input:{qty:2,parentId:10}},query(actor)),
      scenario('malformedReference',{...write(actor,2,refused('TYPE')),input:{qty:2,parentId:0}},query(actor)),
      scenario('missingTarget',{actor,command:'change',input:{id:10,delta:1},
        expect:{status:'denied',code:'TARGET',ruleId:'change'}},query(actor)),
    );
    const {result,calls,dir,revisions}=run(t,contract,plan);
    assert.equal((await result).verification.aligned,true);
    assert.equal(revisions.length,0);
    const observations=load(join(dir,'observations-1.json')).slice(-3);
    assert.deepEqual(observations.map(s=>s.steps[0].actual.code),[code,'TYPE','TARGET']);
    assert.ok(observations.every(s=>s.steps[0].unchanged));
    assert.match(calls[0].instruction,/只有命令显式声明 target.*目标查找.*TARGET/u);
    assert.match(calls[0].instruction,/普通 ref\(\.\.\.\).*引用完整性.*TYPE.*业务条件.*GUARD/u);
    assert.match(calls[0].instruction,/不能仅凭 ref 类型或关联记录缺失推断拒绝码/u);
  }
});

test('compact input precedence is exact when a public field really is malformed, even for a different role',async t=>{
  const p=compact();
  p.scenarios.push(scenario('inputFirst',write('c','wrong',{reject:'TYPE'}),{actor:'a',query:'own',expect:{rows:[]}}));
  const {result,calls,revisions}=run(t,subject(),p);
  const {verification:v}=await result;
  assert.equal(v.aligned,true);
  assert.equal(calls.length,1);
  assert.equal(revisions.length,0);
  assert.deepEqual(v.scenarios.at(-1).steps[0].expect,refused('TYPE'));
});

test('a lone wrong cause is a strict disagreement, even when the public role list contradicts it',async t=>{
  const p=compact();
  p.scenarios[1].steps[0].expect={reject:'GUARD'};
  const {result,calls,revisions}=run(t,subject(),p);
  const {verification:v}=await result;
  assert.equal(v.aligned,false);
  assert.equal(calls.length,1);
  assert.equal(revisions.length,1);
  assert.equal(v.disagreements[0].expected.code,'GUARD');
  assert.equal(v.disagreements[0].actual.code,'ROLE');
});

test('a compact retry cannot remove a seeded state or substitute a different reader for the hidden detail',async t=>{
  for (const mutate of [
    p=>delete p.scenarios[1].initial,
    p=>{p.scenarios[0].steps[2].actor='b2';p.actors.b2={roles:['member']};},
    p=>{p.scenarios[0].steps[1].actor='b-1';p.scenarios[0].steps[2].actor='a';},
  ]) {
    const first=compact();
    first.actors['b-1']=first.actors.b;
    delete first.actors.b;
    Object.assign(first.scenarios[0].steps[2],{actor:'b-1',id:1});
    first.scenarios[1].initial={item:[{_id:3,_rev:2,_createdBy:'b-1',_createdAt:'2025-01-01T00:00:00.000Z',active:true,qty:2,origin:'b-1'}]};
    const second=structuredClone(first);
    first.scenarios[0].steps[1].expect.rows=[{...shown,origin:actor}];
    mutate(second);
    const {result,revisions}=run(t,subject(),first,second);
    await assert.rejects(result,e=>e.code==='EXPECTATION_INVALID' && /不能减少/.test(e.failure));
    assert.equal(revisions.length,0);
  }
});

test('new and legacy public formats expose the same rejection disagreement evidence without rewriting the blind plan',async t=>{
  const compactCase=compact(), original=expanded();
  compactCase.scenarios[2].steps[0].expect={reject:'TYPE'};
  original.scenarios[2].steps[0].expect=refused('TYPE');
  for (const p of [compactCase,original]) {
    const {result,dir,revisions}=run(t,subject(),p);
    const {verification:v}=await result;
    assert.equal(v.strictAligned,false);
    assert.equal(v.denialDifferences[0].actual.code,'GUARD');
    assert.equal(v.denialDifferences[0].expected.code,'TYPE');
    assert.equal(v.denialDifferences[0].unchanged,true);
    assert.equal(load(join(dir,'observations-1.json'))[2].steps[0].passed,false);
    assert.deepEqual(load(join(dir,'expectations.json')).scenarios,original.scenarios);
    assert.equal(revisions.length,0);
  }
});

test('an old full-format collision cannot be resolved by simply omitting the conflicting calls on retry',async t=>{
  const first=expanded();
  first.scenarios.push(scenario('confounded',write(observer,0,refused('TYPE')),query(actor)));
  const {result,revisions}=run(t,subject(),first,expanded());
  await assert.rejects(result,e=>e.code==='EXPECTATION_INVALID' && /不能减少/.test(e.failure));
  assert.equal(revisions.length,0);
});

test('a leading seed declaration in a compact probe can be moved without losing an assertion or billing a retry',async t=>{
  const first=compact();
  first.scenarios[1].steps.unshift({initial:{item:[]}});
  const {result,calls}=run(t,subject(),first);
  const {verification:v}=await result;
  assert.ok(v.aligned);
  assert.deepEqual(v.scenarios[1].initial,{item:[]});
  assert.deepEqual(v.scenarios[1].steps,expanded().scenarios[1].steps);
  assert.equal(calls.length,1);
});

test('a legacy syntax correction retains the original, independently authored negative checks for strict replay',async t=>{
  for (const expectedCode of ['TYPE','GUARD']) {
    const first=expanded();
    const missing=scenario('absentInput',{actor,command:'create',input:{},expect:refused(expectedCode)},query(actor));
    missing.steps.unshift({initial:{item:[]}});
    first.scenarios.push(missing);
    const {result,calls,dir,revisions}=run(t,subject(),first,expanded());
    const {verification:v}=await result;
    assert.equal(calls.length,2);
    const kept=load(join(dir,'expectations.json')).scenarios.find(s=>s.id==='absentInput');
    assert.deepEqual(kept.steps,missing.steps.slice(1));
    assert.deepEqual(kept.initial,{item:[]});
    assert.equal(v.aligned,expectedCode==='TYPE');
    assert.equal(revisions.length,expectedCode==='TYPE'?0:1);
  }
});

test('neither a mixed call nor repeated, conflicting or late seed blocks may be silently hoisted',async t=>{
  for (const change of [
    s=>s.steps.unshift({initial:{},other:1}), s=>s.steps.push({initial:{}}),
    s=>s.steps.unshift({initial:{}},{initial:{}}), s=>{s.initial={};s.steps.unshift({initial:{}});},
    s=>{s.steps[0].initial={};},
  ]) {
    const p=compact();change(p.scenarios[0]);
    await assert.rejects(run(t,subject(),p,p).result,{code:'EXPECTATION_INVALID'});
  }
});

test('compact visibility checks use the same list and explicit hidden ids to verify detail reads in the blind plan',async t=>{
  const doc=compact();
  const steps=doc.scenarios[0].steps;
  steps[1].expect.hiddenIds=[];
  steps[2].expect.hiddenIds=[1];
  const {result,dir,calls,revisions}=run(t,subject(),doc);
  assert.equal((await result).verification.aligned,true);
  const plan=load(join(dir,'expectations.json'));
  const [,list,detail,empty,hidden]=plan.scenarios[0].steps;
  assert.deepEqual(detail,{...list,id:1});assert.deepEqual(hidden,{...empty,id:1});
  assert.equal(detail.actor.id,'a');assert.equal(hidden.actor.id,'b');
  assert.deepEqual(detail.expect,{status:'ok',rows:[shown]});
  assert.deepEqual(hidden.expect,{status:'ok',rows:[]});
  assert.equal(calls.length,1);assert.equal(revisions.length,0);
  assert.ok(replay(testContract(subject(),plan),undefined,{now:plan.now}).passed);
});

test('a detail hidden by a result limit is still checked when the independent caller explicitly expects it to be inaccessible',async t=>{
  const contract=subject();contract.queries[0].limit=1;
  const doc=compact();
  const steps=doc.scenarios[0].steps;
  steps.splice(1,0,write('a',3,{id:2}));steps[2].expect.hiddenIds=[2];
  const {result,calls,revisions}=run(t,contract,doc);
  const {verification}=await result;
  assert.equal(verification.aligned,false);assert.equal(calls.length,1);assert.equal(revisions.length,1);
  const [diff]=verification.disagreements;
  assert.equal(diff.id,2);assert.deepEqual(diff.expected.rows,[]);assert.equal(diff.actual.rows[0]._id,2);
  assert.doesNotMatch(JSON.stringify(calls[0].data),/"limit"/);
  const explicit=compact();
  explicit.scenarios[0].steps.splice(1,1,steps[1],{actor:'a',query:'own',expect:{rows:[shown]}},
    {actor:'a',query:'own',id:2,expect:{rows:[{...shown,_id:2,qty:3}]}});
  const authorized=run(t,contract,explicit);
  assert.equal((await authorized.result).verification.aligned,true);assert.equal(authorized.calls.length,1);
});

test('an invalid snapshot never rewrites the expected rows or replaces the original actors with observed data',async t=>{
  const wrong=[{hiddenIds:[1]},{hiddenIds:[2,2]},{hiddenIds:[0]},{hiddenIds:[1.2]},{hiddenIds:'all'},
    {hiddenIds:[2],reject:'ROLE'},{hiddenIds:[],rows:[shown,shown]},{hiddenIds:[2],rows:[{qty:2,origin:'a'}]}];
  for (const patch of wrong) {
    const doc=compact();Object.assign(doc.scenarios[0].steps[1].expect,patch);
    const {result,calls,revisions}=run(t,subject(),doc,doc);
    await assert.rejects(result,e=>e.code==='EXPECTATION_INVALID' && e.diagnostics.some(d=>d.path.includes('hiddenIds')));
    assert.equal(calls.length,2);assert.deepEqual(calls[0].data,calls[1].data);assert.equal(revisions.length,0);
  }
});

test('a blind repair cannot silently discard the detail checks on a visibility snapshot',async t=>{
  const doc=compact();doc.scenarios[0].steps[2].expect.hiddenIds=[1];
  doc.scenarios[2].id='bad-name';
  const {result,revisions}=run(t,subject(),doc,compact());
  await assert.rejects(result,{code:'EXPECTATION_INVALID'});assert.equal(revisions.length,0);
});

test('the same number of detail calls cannot hide an id swap during a public-format correction',async t=>{
  const original=compact();original.scenarios[0].steps[2].expect.hiddenIds=[1];
  const switched=structuredClone(original);switched.scenarios[0].steps[2].expect.hiddenIds=[42];
  original.scenarios[2].id='not-a-valid-id';
  const {result,revisions}=run(t,subject(),original,switched);
  await assert.rejects(result,e=>e.code==='EXPECTATION_INVALID' && /不能减少/.test(e.failure));
  assert.equal(revisions.length,0);
});


test('a malformed list assertion retains each recoverable visible and hidden id through its only revision',async t=>{
  for(const change of [{hiddenIds:[2,2]},{hiddenIds:[2],status:'ok'},{hiddenIds:[2],id:3}]) {
    const malformed=compact(), step=malformed.scenarios[0].steps[1];
    Object.assign(step.expect,change);
    if (change.id) {delete step.expect.id;step.id=change.id;}
    const loss=run(t,subject(),malformed,compact());
    await assert.rejects(loss.result,e=>e.code==='EXPECTATION_INVALID' && /不能减少/.test(e.failure));
    const fixed=compact();fixed.scenarios[0].steps[1].expect.hiddenIds=[2];
    const corrected=run(t,subject(),malformed,fixed);
    assert.ok((await corrected.result).verification.aligned);assert.equal(corrected.calls.length,2);
  }
});

test('a missing list response is still correctable to empty without losing the hidden detail',async t=>{
  const first=compact(),step=first.scenarios[0].steps[2];step.expect={hiddenIds:[1]};
  const next=compact();next.scenarios[0].steps[2].expect.hiddenIds=[1];
  const {result,calls}=run(t,subject(),first,next);
  assert.ok((await result).verification.aligned);assert.equal(calls.length,2);
});

test('a bad id can become a real detail, but a named person and a valid target survive a format correction',async t=>{
  for(const target of [1.5,0,-1,'1',null]) {
    const first=compact();first.scenarios[0].steps[2].id=target;
    const next=compact();next.scenarios[0].steps[2].id=1;
    const {result}=run(t,subject(),first,next);
    assert.ok((await result).verification.aligned);
  }
  for (const id of ['a.b','部门 2','users/7']) {
    const doc=compact();doc.actors[id]=doc.actors.b;delete doc.actors.b;
    Object.assign(doc.scenarios[0].steps[2],{actor:id,id:1});doc.scenarios[2].id='bad-name';
    const substitute=compact();substitute.scenarios[0].steps[2].id=1;
    const {result}=run(t,subject(),doc,substitute);
    await assert.rejects(result,e=>e.code==='EXPECTATION_INVALID' && /不能减少/.test(e.failure));
  }
});
