import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example } from './example.mjs';

const viewer = { id:'v', roles:['viewer'] };
const ok = id => ({status:'ok', id});
const rows = (...values) => ({status:'ok', rows:values});
const reject = (code, ruleId = 'create') => ({status:code==='TYPE' ? 'invalid' : 'denied', code, ruleId});
const write = (input, expect, actor=alice) => ({command:'create', actor, input, expect});
const read = (expect, actor=alice, query='own') => ({query, actor, expect});
const scenario = (id, ...steps) => ({id, sources:['s1'], steps});
const item = {_id:1, qty:2};
const json = path => JSON.parse(readFileSync(path, 'utf8'));

function subject() {
  const contract = example();
  contract.commands[0].guard = ['gt',['input','qty'],0];
  contract.queries[0].fields = ['_id','qty'];
  return contract;
}

async function verify(t, contract, scenarios, reply={fixes:[]}, {raw,revision}={}) {
  const dir=dirname(tempFile(t));
  const calls=[], revisions=[];
  const result=await verifyExpectations({dir, candidate:{contract}, sources:contract.sources,
    ask:async (stage, instruction, data, retry)=>{
      calls.push({stage,instruction,data,retry});
      return retry ? JSON.stringify(reply) : raw ?? JSON.stringify({scenarios});
    },
    revise:async failure=>{ revisions.push(failure); return revision ?? {error:'UNRESOLVED'}; },
  });
  return { ...result, calls, revisions, dir };
}

function strict(tested) {
  const { contract, verification:v } = tested;
  assert.equal(v.aligned,true,JSON.stringify(v.disagreements));
  assert.equal(v.strictAligned ?? true,true);
  assert.equal(v.denialDifferences,undefined);
  assert.deepEqual(v.disagreements,[]);
  assert.equal(replay(testContract(contract,v),undefined,{now:v.now}).passed,true);
}

function lateRead() {
  return scenario('numeric',write({qty:0},reject('TYPE')),write({},reject('TYPE')),
    write({qty:2},ok(1)),read(rows({...item})));
}

test('a typed integer failing a proven guard retains the denial and the later exact readback',async t=>{
  const original=lateRead(), contract=subject();
  const r=await verify(t,contract,[original]);
  strict(r);
  assert.equal(r.contract,contract);
  assert.equal(r.calls.length,1);
  assert.equal(r.revisions.length,0);
  assert.deepEqual(json(join(r.dir,'expectations.json')).scenarios,[original]);
  assert.deepEqual(r.verification.scenarios,[{...original,steps:[
    {...original.steps[0],expect:reject('GUARD')},...original.steps.slice(1),
  ]}]);
  assert.deepEqual(json(join(r.dir,'observations-1.json'))[0].steps[0],
    {actual:reject('GUARD'), passed:false, unchanged:true});
  assert.equal(r.verification.sampleCorrections[0].step,1);
});

test('the same guard proof can be made after an immediate empty read as well',async t=>{
  const original=lateRead();
  original.steps.splice(1,0,read(rows()));
  const r=await verify(t,subject(),[original]);
  strict(r);
  assert.deepEqual(r.verification.scenarios[0].steps.slice(1),original.steps.slice(1));
  assert.equal(r.revisions.length,0);
});

test('a successful insertion and identical reads around the later integer rejection prove the guard',async t=>{
  const original=scenario('priorControl',write({qty:2},ok(1)),read(rows(item)),
    write({qty:0},reject('TYPE')),read(rows(item)));
  const r=await verify(t,subject(),[original]);
  strict(r);
  assert.deepEqual(r.verification.scenarios[0].steps,[...original.steps.slice(0,2),
    {...original.steps[2],expect:reject('GUARD')},original.steps[3]]);
  assert.deepEqual(json(join(r.dir,'expectations.json')).scenarios,[original]);
  assert.equal(r.verification.sampleCorrections[0].proof.controlStep,1);
  assert.equal(r.revisions.length,0);
});

test('the earlier insertion cannot stand in for a missing exact read or a failed one-field control',async t=>{
  for (const change of [
    (_contract,steps)=>{steps.splice(1,1);},
    (_contract,steps)=>{steps[3].actor=bob; steps[3].expect=rows();},
    (contract,steps)=>{
      const cmd=contract.commands[0];
      cmd.input.push({id:'allow',type:'boolean',required:true});
      cmd.guard=['and',cmd.guard,['input','allow']];
      steps[0].input.allow=true;
      steps[2].input.allow=false;
    },
    (contract)=>{contract.commands[0].guard=true;},
  ]) {
    const contract=subject(), original=scenario('priorControl',write({qty:2},ok(1)),read(rows(item)),
      write({qty:0},reject('TYPE')),read(rows(item)));
    change(contract,original.steps);
    const r=await verify(t,contract,[original]);
    assert.equal(r.verification.sampleCorrections,undefined);
    assert.ok(!r.verification.aligned || r.verification.strictAligned===false);
    assert.deepEqual(json(join(r.dir,'expectations.json')).scenarios,[original]);
  }
});

test('a failed write, missing control, corrupted readback or unrelated guard is still a disagreement',async t=>{
  for (const [name,change] of [
    ['boundary now accepts zero',c=>{c.commands[0].guard=true;}],
    ['missing later read',(_c,s)=>{s.steps.pop();}],
    ['later write belongs to a different participant',(_c,s)=>{s.steps[2].actor=bob; s.steps[3].actor=bob;}],
    ['incorrect result',(_c,s)=>{s.steps[3].expect.rows[0].qty=3;}],
    ['zero rejected on a different predicate',c=>{c.commands[0].guard=['ne',['input','qty'],0];}],
    ['one-field control cannot pass the original write', (c,s)=>{
      c.commands[0].input.push({id:'owner',type:'actor',required:true});
      c.commands[0].guard=['and',c.commands[0].guard,['eq',['input','owner'],['actor.id']]];
      s.steps[0].input.owner=bob.id;
      s.steps[2].input.owner=alice.id;
    }],
    ['source explicitly names the rejection code',c=>{c.sources[0].text='Zero must return TYPE.';}],
  ]) await t.test(name,async t=>{
    const c=subject(), s=lateRead();
    change(c,s);
    const r=await verify(t,c,[s,scenario('other',read(rows()))]);
    assert.equal(r.verification.aligned,false);
    assert.equal(r.verification.sampleCorrections,undefined);
    assert.equal(r.revisions.length,1);
  });
});

function readerCase() {
  const contract=subject();
  contract.queries.push({...contract.queries[0],id:'review',roles:['viewer'],where:true});
  const acts=scenario('readAfterDeniedWrite',
    write({qty:2},ok(1)),
    read(rows(item),viewer,'review'),
    read(reject('ROLE','review'),alice,'review'),
    write({qty:2},reject('ROLE'),viewer),
    read(rows(item),alice,'review'));
  return {contract, acts};
}

test('the proven reader and caller denial do not authorize changing an explicitly named reader',async t=>{
  const {contract, acts}=readerCase();
  const r=await verify(t,contract,[acts]);
  assert.equal(r.verification.aligned,false);
  assert.equal(r.calls.length,1);
  assert.equal(r.revisions.length,1);
  assert.equal(r.contract,contract);
  assert.deepEqual(r.verification.scenarios,[acts]);
  assert.deepEqual(r.verification.disagreements.map(item=>[item.step,item.actor.id]),[[5,alice.id]]);
  assert.deepEqual(json(join(r.dir,'expectations.json')).scenarios,[acts]);
});

test('the independent author can name the reader without changing the caller denial or readback',async t=>{
  const {contract,acts}=readerCase();
  const pack = step=>{
    const {actor,expect,...call}=step;
    return {actor:actor.id,...call,expect:expect.code ? {reject:expect.code} : step.query ? {rows:expect.rows} : {id:expect.id}};
  };
  const steps=acts.steps.map(pack);
  delete steps[4].actor;
  const raw=JSON.stringify({actors:{[alice.id]:{roles:alice.roles},[viewer.id]:{roles:viewer.roles}},
    scenarios:[{id:acts.id,sources:acts.sources,actor:alice.id,steps}]});
  const r=await verify(t,contract,[],{assignments:{'$.scenarios[0].steps[4].actor':viewer.id}},{raw});
  strict(r);
  assert.equal(r.calls.length,2);
  assert.equal(r.revisions.length,0);
  assert.deepEqual(r.verification.scenarios[0].steps,[...acts.steps.slice(0,4),{...acts.steps[4],actor:viewer}]);
});

test('a role denial cannot substitute for an unproven read, a wider role or a changed record',async t=>{
  for (const [name,change] of [
    ['no same-caller denial',(_c,s)=>{s.steps.splice(2,1);}],
    ['no authorized read of the same rows',(_c,s)=>{s.steps.splice(1,1);}],
    ['candidate widens query roles',c=>{c.queries.find(q=>q.id==='review').roles.push('member');}],
    ['readback requests a different row',(_c,s)=>{s.steps[4].id=1;}],
    ['successful mutation after the control',(_c,s)=>{s.steps.splice(3,0,write({qty:3},ok(2)));}],
    ['write succeeds for the unauthorized role',c=>{c.commands[0].roles.push('viewer');}],
  ]) await t.test(name,async t=>{
    const {contract,acts}=readerCase();
    change(contract,acts);
    const r=await verify(t,contract,[acts]);
    assert.equal(r.verification.aligned,false);
    assert.equal(r.verification.sampleCorrections,undefined);
  });
});

function optionalCase() {
  const contract=subject();
  contract.entities[0].fields.push({id:'memo',type:'text'});
  contract.commands[0].input.push({id:'memo',type:'text'});
  contract.commands[0].effects[0].set.memo=['input','memo'];
  contract.commands[0].modifies.push('item.memo');
  const good=scenario('positive',write({qty:2,memo:'example'},ok(1)),read(rows(item)));
  const bad=scenario('invalidOptional',write({qty:2,memo:7},reject('TYPE')),
    write({qty:2,memo:null},reject('TYPE')),read(rows()));
  return {contract, good, bad};
}

const optionalFix = value => ({fixes:[{scenario:'invalidOptional',step:2,field:'memo',value}]});

test('an independent correction can replace only the mistaken public type sample and retain its refusal',async t=>{
  const { contract, good, bad }=optionalCase();
  const r=await verify(t,contract,[good,bad],optionalFix(false));
  strict(r);
  assert.deepEqual(r.calls.map(c=>c.retry),[0,1]);
  assert.equal(r.revisions.length,0);
  assert.deepEqual(json(join(r.dir,'expectations.json')).scenarios,[good,bad]);
  assert.deepEqual(r.verification.scenarios,[good,{...bad,steps:[
    bad.steps[0],{...bad.steps[1],input:{qty:2,memo:false}},bad.steps[2],
  ]}]);
  const before=json(join(r.dir,'observations-1.json'))[1];
  assert.equal(before.steps[1].unchanged,false);
  assert.equal(before.steps[2].passed,false);
  assert.equal(r.calls[1].data.correction.probes[0].field,'memo');
  assert.equal(Object.hasOwn(r.calls[1].data.correction.probes[0],'actual'),false);
});

test('nullable storage errors, unresolved type samples and edits outside the field cannot be glossed over',async t=>{
  const {contract,good,bad}=optionalCase();
  for (const reply of [optionalFix('valid'),optionalFix(7),{fixes:[]},
    {fixes:[{...optionalFix(false).fixes[0],actor:'v'}]}, {fixes:[{...optionalFix(false).fixes[0],field:'qty'}]}]) {
    const r=await verify(t,contract,[good,bad],reply);
    assert.equal(r.verification.aligned,false);
    assert.equal(r.verification.sampleCorrections,undefined);
    assert.equal(r.revisions.length,0);
  }
  // Input accepts null, but the non-nullable destination independently causes TYPE.
  contract.entities[0].fields.at(-1).required=true;
  const r=await verify(t,contract,[good,bad]);
  strict(r);
  assert.equal(r.calls.length,1);
  assert.deepEqual(r.verification.scenarios,[good,bad]);
});

test('a format retry consumes the only independent correction, even for a later nullable sample',async t=>{
  const {contract,good,bad}=optionalCase();
  const r=await verify(t,contract,[good,bad],{scenarios:[good,bad]},{raw:'{'});
  assert.equal(r.verification.aligned,false);
  assert.deepEqual(r.calls.map(c=>c.retry),[0,1]);
  assert.equal(r.revisions.length,0);
  assert.equal(r.verification.sampleDiagnostics[0].field,'memo');
});

function textBoundary() {
  const {contract}=optionalCase();
  contract.commands[0].input.at(-1).maxLength=20;
  contract.queries[0].fields.push('memo');
  const text='🙂β'.repeat(10);
  const short=text.slice(0,-3)+'z';
  const view=read(rows({...item,memo:text}));
  const probe=scenario('textBoundary',write({qty:2,memo:text},ok(1)),view,
    write({qty:2,memo:short},reject('TYPE')),structuredClone(view));
  return {contract,probe,text,short};
}

test('an exact-length text sample expands before checking input and expected rows',async t=>{
  const {contract,probe}=textBoundary();
  const [good,before,bad,after]=probe.steps;
  const length=n=>({$textLength:n});
  const result=await verify(t,contract,[],undefined,{raw:JSON.stringify({
    actors:{a:{roles:['member']}},scenarios:[{id:probe.id,actor:'a',sources:probe.sources,steps:[
      {command:good.command,input:{qty:2,memo:length(20)},expect:{id:1}},
      {query:before.query,expect:{rows:[{...item,memo:length(20)}]}},
      {command:bad.command,input:{qty:2,memo:length(21)},expect:{reject:'TYPE'}},
      {query:after.query,expect:{rows:[{...item,memo:length(20)}]}},
    ]}],
  })});
  strict(result);
  assert.equal(result.calls.length,1);
  assert.equal(result.revisions.length,0);
  assert.equal(result.verification.sampleCorrections,undefined);
  const steps=result.verification.scenarios[0].steps;
  assert.equal(steps[0].input.memo,'x'.repeat(20));
  assert.equal(steps[2].input.memo,'x'.repeat(21));
  assert.deepEqual(steps[1].expect,steps[3].expect);
  assert.equal(json(join(result.dir,'observations-1.json'))[0].steps[2].unchanged,true);
});

test('a length marker outside the supported shape never counts as a negative write',async t=>{
  const {contract}=textBoundary();
  for (const input of [
    {qty:2,memo:{$textLength:21,extra:true}},
    {qty:2,memo:{$textLength:Number.MAX_SAFE_INTEGER}},
    {qty:{$textLength:21},memo:'x'},
  ]) {
    const raw=JSON.stringify({actors:{a:{roles:['member']}},scenarios:[{actor:'a',sources:['s1'],steps:[
      {command:'create',input:{qty:2,memo:'x'},expect:{id:1}},
      {command:'create',input,expect:{reject:'TYPE'}},
      {query:'own',expect:{rows:[{...item,memo:'x'}]}},
    ]}]});
    await assert.rejects(verify(t,contract,[],JSON.parse(raw),{raw}),{code:'EXPECTATION_INVALID'});
  }
});

test('a miscounted repeated text uses only its proven public boundary and keeps the oracle',async t=>{
  const {contract,probe,text,short}=textBoundary();
  assert.equal([...short].length,19);
  const result=await verify(t,contract,[probe]);
  strict(result);
  assert.equal(result.contract,contract);
  assert.equal(result.calls.length,1);
  assert.equal(result.revisions.length,0);
  assert.deepEqual(json(join(result.dir,'expectations.json')).scenarios,[probe]);
  const corrected={...probe.steps[2],input:{qty:2,memo:text+'z'}};
  assert.deepEqual(result.verification.scenarios,[{...probe,steps:[...probe.steps.slice(0,2),corrected,probe.steps[3]]}]);
  const before=json(join(result.dir,'observations-1.json'))[0];
  assert.equal(before.steps[2].unchanged,false);
  assert.equal(before.steps[3].passed,false);
  const [entry]=result.verification.sampleCorrections;
  assert.equal(entry.kind,'textLengthSample');
  assert.deepEqual(entry.verified,{expected:reject('TYPE'),actual:reject('TYPE'),passed:true,unchanged:true});
});

test('an ambiguous text rejection keeps its original scalar and disagreement',async t=>{
  for (const change of [
    (_contract,probe)=>{probe.steps[2].input.memo='unrelated';},
    (_contract,probe)=>{probe.steps[2].input.qty=3;},
    (_contract,probe)=>{probe.steps[2].actor=bob;},
    (_contract,probe)=>{probe.steps.splice(1,1);},
    (_contract,probe)=>{probe.steps[3].expect.rows[0].qty=3;},
    (contract)=>{delete contract.commands[0].input.at(-1).maxLength;},
  ]) {
    const {contract,probe}=textBoundary();
    change(contract,probe);
    const result=await verify(t,contract,[probe]);
    assert.equal(result.verification.aligned,false);
    assert.equal(result.verification.sampleCorrections,undefined);
    assert.deepEqual(result.verification.scenarios,[probe]);
  }
});

test('a recognizable length sample never authorizes a contract edit when strict readback still fails',async t=>{
  const {contract,probe}=textBoundary();
  contract.queries.push({...contract.queries[0],id:'empty',where:false});
  probe.steps.push(read(rows({...item,memo:probe.steps[0].input.memo}),alice,'empty'));
  const result=await verify(t,contract,[probe]);
  assert.equal(result.verification.aligned,false);
  assert.equal(result.verification.sampleCorrections,undefined);
  assert.equal(result.verification.sampleDiagnostics[0].field,'memo');
  assert.equal(result.revisions.length,0);
  assert.deepEqual(result.verification.scenarios,[probe]);
});

test('a contract revision replays the evidence for each corrected sample without another independent call',async t=>{
  const contract=subject();
  contract.queries.push({...contract.queries[0],id:'lookup',where:false});
  const samples=[lateRead(),scenario('lookup',write({qty:2},ok(1)),read(rows(item),alice,'lookup'))];
  for (const keepControl of [true,false]) {
    const revised=structuredClone(contract);
    revised.queries[1].where=['eq',['row','qty'],2];
    if (!keepControl) revised.commands[0].guard=['ne',['input','qty'],0];
    const result=await verify(t,contract,samples,undefined,{revision:{contract:revised}});
    assert.equal(result.calls.length,1);
    assert.equal(result.revisions.length,1);
    if (keepControl) strict(result);
    else {
      assert.equal(result.contract,contract);
      assert.equal(result.verification.aligned,false);
      assert.equal(result.verification.revisionError,'INDEPENDENT_SAMPLE_REGRESSION');
    }
  }
});
