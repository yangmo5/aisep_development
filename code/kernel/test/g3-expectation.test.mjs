import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const denied = (code, ruleId='create') => ({status:code==='TYPE' ? 'invalid' : 'denied', code, ruleId});
const write = (qty, expect={status:'ok',id:1}) => ({actor:alice, command:'create', input:{qty}, expect});
const query = (...rows) => ({actor:alice, query:'own', expect:{status:'ok',rows}});
const scenario = (id, ...steps) => ({ id, sources:['s1'], steps });
const control = scenario('positive',write(2),query({_id:1,qty:2}));
const negative = (code='TYPE') => scenario('negative',write(0,denied(code)),query());
function subject() {
  const c = example();
  c.commands[0].guard = ['gt',['input','qty'],0];
  c.queries[0].fields = ['_id','qty'];
  return c;
}
async function evaluate(t, contract, scenarios, first) {
  const dir=dirname(tempFile(t));
  const calls=[], revisions=[];
  const result = await verifyExpectations({ dir, candidate:{contract}, sources:contract.sources,
    ask:async (stage, instruction, data, retry) => {
      calls.push({stage,instruction,data,retry});
      return JSON.stringify({scenarios:first && !retry ? first : scenarios});
    },
    revise:async issue => { revisions.push(issue); return {error:'UNRESOLVED'}; },
  });
  return {dir, calls, revisions, ...result.verification};
}

test('non-integer examples get one blind, localized syntax correction, including initial state and query results', async t => {
  for (const [change, pattern] of [
    [s => s.steps[0].input.qty=1.5, /第 2 个场景第 1 步.*小数.*安全整数/],
    [s => s.steps[1].expect.rows=[{_id:1, qty:0.2}], /第 2 个场景第 2 步.*小数.*安全整数/],
    [s => s.initial={item:[{qty:2.5}]}, /第 2 个场景.*initial.*小数.*安全整数/],
    [s => s.steps[0].input.qty=Number.MAX_SAFE_INTEGER+1, /第 2 个场景第 1 步.*安全整数/],
  ]) {
    const bad = negative('GUARD');
    change(bad);
    const r=await evaluate(t,subject(),[control,negative('GUARD')],[control,bad]);
    assert.equal(r.aligned,true);
    assert.equal(r.calls.length,2);
    assert.match(r.calls[1].instruction,pattern);
    assert.deepEqual(r.calls[1].data,r.calls[0].data);
    assert.doesNotMatch(r.calls[1].instruction,/bound\.check|\.guard|invariants/);
  }
});

test('input boundaries can move between TYPE and GUARD only with same-state positive control and exact strict replay', async t => {
  for (const code of ['TYPE','GUARD']) {
    const contract = subject();
    if (code==='GUARD') contract.commands[0].input[0].min=1;
    const original=[control,negative(code)];
    const r=await evaluate(t,contract,original);
    assert.equal(r.aligned,true);
    assert.equal(r.strictAligned,false);
    assert.equal(r.revisions.length,0);
    assert.equal(r.calls.length,1);
    assert.deepEqual(r.passedIds,['positive','negative']);
    const diff=r.denialDifferences[0];
    assert.equal(diff.expected.code,code);
    assert.equal(diff.actual.code,code==='TYPE'?'GUARD':'TYPE');
    assert.equal(diff.unchanged,true);
    assert.equal(diff.controlField,'qty');
    assert.deepEqual(read(join(r.dir,'expectations.json')).scenarios,original);
    assert.equal(read(join(r.dir,'observations-1.json'))[1].steps[0].passed,false);
    assert.deepEqual(read(join(r.dir,'comparison.json')).denialDifferences,r.denialDifferences);
    assert.equal(replay(testContract(contract,r),undefined,{now:r.now}).passed,true);
  }
});

test('one numeric boundary can be isolated from unrelated text, while a different principal cannot prove it', async t => {
  const c = subject();
  c.commands[0].input.unshift({id:'principal',type:'text',required:true});
  const good = structuredClone(control), bad = negative();
  good.steps[0].input.principal = alice.id;
  bad.steps[0].input.principal = 'other';
  const measured = await evaluate(t,c,[good,bad]);
  assert.equal(measured.aligned,true);
  assert.equal(measured.denialDifferences[0].controlField,'qty');
  c.commands[0].guard=['eq',['input','principal'],['actor.id']];
  const unauthorized = await evaluate(t,c,[good,bad]);
  assert.equal(unauthorized.aligned,false);
  assert.equal(unauthorized.disagreements[0].actual.code,'GUARD');
});

test('a repeated action needs a previously successful identical target, independent invisibility and retained row', async t => {
  const c = subject();
  const action=c.commands[1];
  action.effects[0].set={active:false}; action.modifies=['item.active'];
  c.queries[0].where=['row','active'];
  c.queries.push({...c.queries[0],id:'allRows',roles:['viewer'],where:true});
  const first={actor:alice,command:'change',input:{id:1,delta:2},expect:{status:'ok',id:1}};
  const repeat={...first,expect:denied('GUARD','change')};
  const visible={...query({_id:1,qty:2}), actor:{id:'v',roles:['viewer']},query:'allRows'};
  const steps=[write(2),first,repeat,query(),visible];
  const result=await evaluate(t,c,[scenario('repeat',...steps)]);
  assert.equal(result.aligned,true);
  assert.equal(result.denialDifferences[0].actual.code,'TARGET');
  assert.equal(result.denialDifferences[0].unchanged,true);
  for (const bad of [steps.slice(0,-1),[write(2),first,repeat,visible],
    [write(2),first,{...repeat,input:{...repeat.input,id:2}},query(),visible]]) {
    const r=await evaluate(t,c,[scenario('repeat',...bad)]);
    assert.equal(r.aligned,false);
    assert.equal(r.revisions.length,1);
  }
});

test('same command id cannot mask a wrong rejection, stale start, hidden write, runtime failure or read disagreement', async t => {
  for (const [change, actualCode] of [
    [(c,s) => c.commands[0].guard=true,'ok'],
    [(c,s) => s.steps[0].actor={id:'x',roles:['viewer']},'ROLE'],
    [(c,s) => {s.steps[0].actor={id:'x',roles:['viewer']};s.steps[0].input={};s.steps[0].expect=denied('ROLE');},'TYPE'],
    [(c,s) => s.steps[0].expect=denied('ROLE'),'GUARD'],
    [(c,s) => s.steps[0].expect=denied('TYPE','change'),'GUARD'],
    [(c,s) => s.steps[0].expect=denied('TARGET'),'GUARD'],
    [(c,s) => c.commands[0].guard=['gt',['div',2,['input','qty']],0],'EXPRESSION'],
    [(c,s) => {c.commands[0].guard=true; c.commands[0].modifies=['item.qty'];},'MODIFIES'],
    [(c,s) => {c.commands[0].guard=true; c.commands[0].ensures=[['gt',['row','qty'],0]];},'ENSURES'],
    [(c,s) => {s.steps[0].input.qty=30;s.steps[0].expect=denied('GUARD');},'TYPE'],
    [(c,s) => s.steps[1].expect.rows=[{_id:1,qty:2}],'GUARD'],
    [(c,s) => s.steps.pop(),'GUARD'],
    [(c,s) => {c.commands[0].guard=['eq',['count','item',true],0];s.steps.unshift(write(2));s.steps[2]=query({_id:1,qty:2});},'GUARD'],
  ]) {
    const c=subject(), s=negative(); change(c,s);
    const r=await evaluate(t,c,[control,s]);
    assert.equal(r.aligned,false,String(change));
    assert.equal(r.revisions.length,1);
    assert.ok(!r.passedIds.includes('negative'));
    assert.ok(r.disagreements.some(d=>d.scenario==='negative' && (d.actual.code ?? d.actual.status)===actualCode),String(change));
  }
});
