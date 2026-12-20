import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {keyedHandoffDraft} from '../server/core/keyed-handoff.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const handoff={kind:'handoff',title:'器材领取',roles:['器材员','队员'],item:'器材',code:'领取码',issue:'发放',redeem:'领取',pending:'待领取',done:'已领取',fields:['器材名称','存放位置']};
const copy='器材员登记器材并发放领取码，队员仅凭码领取，每个码限用一次。';
function compile(plan,edit=()=>{}){
  const {draft}=keyedHandoffDraft(copy,plan);edit(draft);
  const check=validateDraft(draft,{inputText:copy});assert.ok(check.valid,JSON.stringify(check.diagnostics?.slice(0,2)));
  const {space}=compileDraft(draft),gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0]?.id});
  assert.ok(gate.ok,JSON.stringify(gate.diagnostics.slice(0,2)));return space;
}
function setup(t,plan,edit){
  const space=compile(plan,edit),dir=createTempDir('flow-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir),rows=()=>read().surface.rows;
  const op=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body})};
  const role=(i,participant=1)=>op({kind:'role',roleId:read().roles[i].id,participant});
  function run(name,values,expected='allowed'){
    const before=read();const result=op({kind:'command',actionId:'action.interaction.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v]))});
    assert.equal(result.last.status,expected,JSON.stringify(result.last));if(expected==='denied')assert.equal(result.worldHash,before.worldHash);return result;
  }
  return {dir,read,rows,role,run};
}
test('claim by exact business code with no queue for other recipients',t=>{
 const {read,rows,role,run}=setup(t,handoff);
 const check=read().flowCheck;assert.equal(check.scenarios.find(s=>s.independent)?.status,'passed',JSON.stringify(check.scenarios.at(-1)));assert.equal(check.status,'passed');
 const issue=(id,code,f1)=>({id,code,f1,f2:'三楼'});
 run('issue',issue('opaque1','0037','网球拍'));run('issue',issue('opaque2','0037','另一条'),'denied');
 run('issue',issue('opaque3','5037','照相机'));assert.equal(rows().length,2);
 role(1);assert.deepEqual(rows(),[]);assert.ok(!JSON.stringify(read().surface).includes('0037'));
 run('redeem',{code:'37'},'denied');run('redeem',{code:'0037'});assert.equal(rows().length,1);assert.equal(rows()[0].f1,'网球拍');
 run('redeem',{code:'0037'},'denied');role(1,2);assert.equal(rows().length,0);run('redeem',{code:'0037'},'denied');
 assert.equal(rows().length,0);role(0);assert.equal(rows().filter(r=>r.claimant).length,1);assert.equal(rows()[1].code,'5037');
 run('issue',issue('opaque4','0037','重复发放'),'denied');
});
test('refuse a partial match if extra business constraints are outside the declared plan',()=>{
 for(const change of [{fields:[]},{roles:['店员','店员']},{expiration:5},{fields:['取件码','取件码']}])assert.throws(()=>keyedHandoffDraft(copy,{...handoff,...change}));
});

import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {describeProcessApplication,processApplicationFiles} from '../server/harness/process-application.mjs';
test('delivered editor binds the same role projection and business commands',()=>{
 const {model,queryModule}=buildCandidates(compile(handoff)).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 const view=describeProcessApplication({model,queryModule,operations,title:handoff.title});assert.equal(view?.surface.kind,'handoff');
 const files=processApplicationFiles(view),src=files['public/app.js'];assert.ok(src.includes('createHandoffView'));assert.ok(src.includes('ho-record'));
 assert.deepEqual(view.commands.map(c=>c.roles),[['role.owner'],['role.receiver']]);
});
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
test('only use a single code for an actual bearer-code handoff',async()=>{
 for(const extra of ['必须核对本人身份。','还要填写手机尾号并核对。','领用后归还。','自动生成兑换码。','超过一天自动过期。','允许匿名领取。','还要缴费。'])assert.throws(()=>keyedHandoffDraft(copy+extra,handoff),extra);
 for(const answer of [{tool:{kind:'custody',ask:[]}},{collection:{title:'记录',record:'器材',fields:[{label:'名称',kind:'text'}],edit:false,remove:false,states:[]}}]){
  let n=0;const w=withUnifiedIntake({modelClient:{chat:async()=>{n++;return {content:JSON.stringify(answer)}}},prepareIntake:async()=>({fallback:true})},{});
  const r=await w.prepareIntake({text:copy});assert.equal(r.fallback,true);assert.equal(n,1);
 }
});
test('one role cannot perform the other role’s step',t=>{
 const {read,role,run}=setup(t,handoff);const issue={id:'a',code:'AB01',f1:'球拍',f2:'A'};run('issue',issue);
 const before=read().worldHash;run('redeem',{code:'AB01'},'denied');role(1);run('issue',{...issue,id:'b',code:'AB02'},'denied');
 run('redeem',{code:'ab01'},'denied');assert.equal(read().worldHash,before);
});
