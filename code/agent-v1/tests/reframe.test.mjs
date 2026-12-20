import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {createTestEnv} from './helpers.mjs';
import {compileFlow} from '../server/core/flow-draft.mjs';
import {performSpaceAction} from '../server/requirements/space/service.mjs';
import {enrichProjectWorkbenchSources} from '../server/core/workbench-sources.mjs';
const messages=(dir,trial)=>enrichProjectWorkbenchSources(dir,{schema:'aisep-hci-workbench/1',workingDraft:trial.working}).appliedFeedback??[];
import {changeSurface} from '../server/core/surface-change.mjs';
import {readSpaceRecord,readSpaceSnapshot} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {suggestProcessReview,sealDirectReleaseReview} from '../server/requirements/space/hci/direct-release-compiler.mjs';
const raw='厂里的制图员交图给审查员，想知道能否生产。',text='按图号填图名和参数，审查员退回时要写明理由，制图员修改后能重新提交，每次意见都要保留。';
const design={kind:'reviewForm',title:'图纸审查',item:'图纸',key:'图号',editor:'制图员',reviewer:'审查员',direct:true,approved:'能生产',fields:[{name:'图名',type:'text'},{name:'参数',type:'text',multiline:true}]};
function setup(t){
 const env=createTestEnv({prefix:'adapt-shape-'});t.after(env.cleanup);const dir=env.store.projectDir(env.project.id);
 const {draft}=compileFlow(raw,{title:'图纸进度',summary:'制图员交给审查员确认',subject:'图纸',submit:'交图',address:'person',layout:'board',roles:[{name:'制图员',people:['甲班','乙班']},{name:'审查员',people:['丙班','丁班']}],fields:[{label:'图名',kind:'text'},{label:'参数',kind:'longText'}],start:'待审',steps:[{by:'receiver',action:'可生产',state:'通过'}]});
 performSpaceAction(dir,{action:'install-draft',draft},{trustedUser:true});
 const read=()=>readPrototypeTrial(dir);const before=read();const {hash,revision}=before.working;const working={hash,revision};let calls=0;
 const change=(body={},answer=design)=>changeSurface(dir,{working,text,mode:'preview',...body},{projectId:env.project.id,modelClient:{chat:async(msgs)=>{
  calls++;assert.match(msgs[0].content,/reframe/);assert.ok(msgs[1].content.includes(raw));return {content:JSON.stringify({reframe:answer})};
 }}});
 const send=(actionId,input)=>{const b=read(),out=updatePrototypeTrial(dir,{}, {version:b.version,expectedRevision:b.revision,working:b.working,requestId:randomUUID(),roleId:b.roleId,kind:'command',actionId,input});assert.equal(out.last.status,'allowed',JSON.stringify(out.last));return out;};
 return {dir,change,send,read,before,calls:()=>calls};
}
test('switch an empty handoff into a reviewed workflow without overwriting the first message or adopting on preview',async t=>{
 const {dir,change,read,before,calls,send}=setup(t);
 const preview=await change();assert.equal(preview.reframe.kind,'reviewForm');assert.equal(preview.count,0);assert.deepEqual(read(),before);
 assert.deepEqual(messages(dir,read()),[]);
 const body={mode:'adopt',text,receipt:preview.receipt,requestId:'change.'+randomUUID()};
 await assert.rejects(change({...body,text:text+'。'}));assert.deepEqual(read(),before);
 const installed=await change(body);assert.equal(installed.revision,before.working.revision+1);assert.equal(calls(),1);
 const s=readSpaceRecord(dir).space;assert.equal(s.sources[0].text,raw);assert.ok(s.sources.some(f=>f.kind==='feedback'&&f.text===text));
 assert.equal(s.presentation.surface.kind,'reviewForm');assert.equal(readSpaceSnapshot(dir,before.working.revision).space.presentation.surface.kind,'flow');
 assert.equal(read().flowCheck.status,'passed');assert.deepEqual(read().surface.rows,[]);
 const row=send('action.interaction.register',{'register.id':'G1','register.event':'c1','register.at':1,'register.v1':'设计','register.v2':'规格'});
 assert.equal(row.surface.rows[0].status,'pending');assert.equal((await change(body)).replayed,true);assert.equal(calls(),1);
 const applied=messages(dir,read());assert.equal(applied.length,1);assert.equal(applied[0].text,text);assert.ok(Date.parse(applied[0].at));
 assert.equal(applied[0].reframe.approved,design.approved);assert.equal(applied[0].reframe.reviewer,design.reviewer);
 const next=read().working;suggestProcessReview(dir,{workingHash:next.hash,workingRevision:next.revision});const review=sealDirectReleaseReview(dir);assert.ok(review.ok,JSON.stringify(review.blockers));
});
test('a business write after preview keeps the old workflow and its rows',async t=>{
 const {dir,change,read,before,send}=setup(t);const {receipt}=await change();
 const action=readSpaceRecord(dir).space.base.model.actions[0];
 const sample=readSpaceRecord(dir).space.trajectories.flatMap(t=>t.steps).find(s=>s.actionId===action.id&&s.expect.status==='allowed').input;
 const stored=send(action.id,sample);assert.notEqual(stored.worldHash,before.worldHash);
 await assert.rejects(change({mode:'adopt',receipt,requestId:'apply.'+randomUUID()}));assert.equal(read().worldHash,stored.worldHash);assert.equal(read().surface.plan.kind,'flow');
});

test('an identical required text key repeated among fields is one input, a conflicting declaration remains unresolved',async t=>{
 const {change,before,read}=setup(t);
 const duplicate={...design,fields:[{name:design.key,type:'text'},...design.fields]};
 const preview=await change({},duplicate);assert.deepEqual(preview.reframe.plan.fields,design.fields);
 for(const conflict of [{name:design.key,type:'integer'},{name:design.key,type:'text',optional:true},{name:design.key,type:'text',multiline:true}]){
   await assert.rejects(change({},{...duplicate,fields:[conflict,...design.fields]}));
 }
 assert.deepEqual(read(),before);
});

test('a design cannot replace an explicit personal audience with a shared queue',async t=>{
 const {change,read,before}=setup(t);
 await assert.rejects(change({text:text+'只有指定的审查员能看，其他人不能浏览。'}));
 assert.deepEqual(read(),before);
});
