// Independent synthetic maintenance policy controls. No procurement-specific rule is used here.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyExpectations } from '../gen/expectation.mjs';

const tmp=mkdtempSync(join(tmpdir(),'aisep-action-mapping-'));
const sourceOld='维护员登记检查后完成维修。';
const sourceCombined='仅维护员能登记检查并完成维修，可以一次办理，不要求单独审批。';
const sourceSeparate='维护员先登记检查，再由主管审批；审批前不允许完成维修。';
const actor=(id,roles)=>({id,roles});
const rule=(roles)=>({roles,sources:['request']});
const update=(id,roles,from,to)=>({id,...rule(roles),target:{entity:'job',by:'id'},
  input:[{id:'id',type:'integer',required:true}],guard:['eq',['row','status'],from],
  effects:[{op:'update',entity:'job',set:{status:to}}],modifies:['job.status'],ensures:[]});
function contract({combined=false,wrong=false}={}) {
  return {version:'rdl-k/1',roles:['worker','reviewer'],sources:[{id:'request',text:sourceOld}],
    entities:[{id:'job',fields:[{id:'status',type:'enum',values:['new','checked','approved','done'],required:true}]}],
    commands:[{id:'open',...rule(['worker']),input:[],guard:true,
      effects:[{op:'insert',entity:'job',set:{status:'new'}}],modifies:['job.status'],ensures:[]},
      update('check',['worker'],'new','checked'),update('approve',['reviewer'],'checked','approved'),
      update('finish',['worker'],wrong?'checked':'approved','done'),
      ...(combined?[update('process',['worker'],'new','done')]:[])],
    queries:[{id:'list',...rule(['worker','reviewer']),entity:'job',where:true,fields:['_id','status']}],
    invariants:[],qualityContracts:[],gaps:[],
    scenarios:[{id:'oldControl',sources:['request'],steps:[
      {actor:actor('w',['worker']),command:'open',input:{},expect:{status:'ok',id:1}},
      {actor:actor('w',['worker']),command:'check',input:{id:1},expect:{status:'ok',id:1}},
      {actor:actor('w',['worker']),command:'finish',input:{id:1},expect:{status:'ok',id:1}}]}]};
}
const create={actor:'w',command:'open',input:{},expect:{id:1}};
const invoke=(actor,command)=>({actor,command,input:{id:1},expect:{id:1}});
const inspect=status=>({actor:'w',query:'list',expect:{rows:[{_id:1,status}]}});
const denied={actor:'w',command:'finish',input:{id:1},expect:{reject:'GUARD'}};
function plan(steps) { return {actors:{w:{roles:['worker']},r:{roles:['reviewer']}},scenarios:[
  {id:'policy',sources:['s2'],steps}]}; }
async function exercise({candidate,words,steps,revision=false}) {
  const old=contract();
  old.commands.find(c=>c.id==='finish').guard=['eq',['row','status'],'checked'];
  const calls=[];
  const ask=async (stage,instruction,data)=>{
    calls.push({stage,instruction,data});
    if (Object.keys(data).length===1 && data.sources) return JSON.stringify({obligations:[
      {sources:[{id:'s2',quote:words}],outcome:'维护员完成维修；不允许未授权人员操作。'}],unresolved:[]});
    return JSON.stringify(data.scenarios ? {verdict:'contract_wrong',reason:'The explicit approval step is missing.'} : plan(steps));
  };
  const result=await verifyExpectations({ask,dir:mkdtempSync(`${tmp}/run-`),candidate:{contract:candidate},previous:{contract:old},
    sources:[{text:sourceOld},{text:words}],orchestration:{},maxFixRounds:1,
    revise:async()=>revision?{contract:candidate,defended:true}:{error:'STOP'}});
  return {result,calls};
}

test('a combined operation can satisfy a result without imposing the old split calls',async()=>{
  const candidate=contract({combined:true});
  const unauthorized={actor:'r',command:'process',input:{id:1},expect:{reject:'ROLE'}};
  const {result,calls}=await exercise({candidate,words:sourceCombined,steps:[create,unauthorized,inspect('new'),invoke('w','process'),inspect('done')]});
  assert.equal(result.verification.aligned,true);
  assert.equal(calls.length,2);
  assert.deepEqual(Object.keys(calls[0].data),['sources']);
  assert.doesNotMatch(JSON.stringify(calls[0].data),/"(?:commands|queries|previousControls|guard|effects|actual|expect)"/u);
  const {instruction,data}=calls[1];
  assert.equal(data.businessObligations.obligations[0].sources[0].quote,sourceCombined);
  assert.ok(data.previousControls.length);
  assert.ok(data.interfaceEvolution.commands.some(x=>x.id==='process' && x.change==='added'));
  assert.ok(data.interfaceEvolution.commands.some(x=>x.id==='check' && x.change==='unchanged'));
  assert.match(instruction,/先.*(?:结果|拒绝)/su);
  assert.match(instruction,/(?:合并|合步|一次调用)/u);
  assert.match(instruction,/(?:明确|原话).*(?:顺序|先后|分步)/su);
  assert.doesNotMatch(JSON.stringify(data.interfaceEvolution),/"(?:guard|effects|expect|actual)"/u);
  assert.match(instruction,/(?:不是用户批准|不能补充来源)/u);
});

test('explicit separate approval is preserved; a missing required approval is detected',async()=>{
  const steps=[create,invoke('w','check'),denied,inspect('checked'),invoke('r','approve'),invoke('w','finish'),inspect('done')];
  const good=await exercise({candidate:contract(),words:sourceSeparate,steps});
  assert.equal(good.result.verification.aligned,true);
  assert.equal(good.calls.length,1);
  const bad=await exercise({candidate:contract({wrong:true}),words:sourceSeparate,steps,revision:true});
  assert.equal(bad.result.verification.aligned,false);
  assert.ok(bad.result.verification.disagreements.some(d=>d.command==='finish' && d.step===3));
  const audit=bad.calls.find(c=>c.instruction.includes('黑盒业务验收复核员'));
  assert.ok(audit);
  assert.doesNotMatch(JSON.stringify(audit.data),/"actual"/u);
  assert.doesNotMatch(JSON.stringify(audit.data),/"(?:guard|effects)"/u);
});

test('source-only outcome review cannot cite invented text or a question as user authorization',async()=>{
  for (const ref of [{id:'s2',quote:'用户从未说过的授权'}, {id:'s1',quote:'维护员登记检查后完成维修。'}]) {
    const candidate=contract({combined:true}), old=contract();
    let calls=0;
    await assert.rejects(verifyExpectations({dir:mkdtempSync(`${tmp}/source-`),candidate:{contract:candidate},previous:{contract:old},
      sources:[{text:sourceOld,kind:'question'},{text:sourceCombined}],orchestration:{},
      ask:async (_stage,_instruction,data)=>{
        calls++;
        assert.deepEqual(Object.keys(data),['sources']);
        return JSON.stringify({obligations:[{sources:[ref],outcome:'允许任意人办理'}],unresolved:[]});
      },revise:async()=>({error:'STOP'})}),{code:'EXPECTATION_OUTCOMES_INVALID'});
    assert.equal(calls,1);
  }
});
