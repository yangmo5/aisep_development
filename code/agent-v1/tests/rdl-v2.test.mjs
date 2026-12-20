import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {proposeComposableChange} from '../server/core/composable-change.mjs';
import {readSpaceRecord,createSpaceRecord,spaceDir} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial,readTrialContract} from '../server/requirements/space/hci/prototype-trials.mjs';
import {validateContract} from '../server/core/rdl-v2/contract.mjs';
import {configureTrialBackend} from '../server/core/rdl-v2/storage.mjs';
import {linkedActions} from '../ui/studio/linked-records.js';
import {createTempDir,removeTempDir} from './helpers.mjs';

const request='作者按页数提交印样，每页 3 元。仅本人和编辑能看待审印样，编辑通过后全体作者可见，不可重复通过。';
const rules={title:'印样',summary:request,roles:['作者','编辑'],tables:[{key:'proof',label:'印样',read:['作者','编辑'],
 visibility:{authorField:'owner',wholeRoles:['编辑'],whenTrue:'ok'},fields:[
 {key:'pages',label:'页数',type:'integer'},{key:'cost',label:'费用',type:'integer'},
 {key:'ok',label:'已通过',type:'bool',default:false},{key:'owner',label:'作者',type:'text'}]}],
 actions:[{key:'add',label:'交稿',roles:['作者'],inputs:[{key:'pages',label:'页数',type:'integer'}],checks:[{when:'pages > 0',message:'页数必须大于零'}],
 effects:[{op:'insert',table:'proof',values:{pages:'pages',cost:'pages * 3',owner:'actorId',ok:'false'}}]},
 {key:'sign',label:'通过',roles:['编辑'],inputs:[{key:'proofId',label:'印样',type:'text',ref:'proof'}],
 checks:[{when:'find(proof, r => r.id == proofId).ok == false',message:'已通过'}],
 effects:[{op:'update',table:'proof',where:'id == proofId',set:{ok:'true'}}]}],
 invariants:[{key:'cap',label:'总额不能超过 300',when:'every(proof, p => p.cost <= 300)'}],
 examples:[{name:'两名作者',steps:[{action:'add',role:'作者',actor:'作者甲',input:{id:'x',pages:2},expect:'allowed'},
 {action:'add',role:'作者',actor:'作者乙',input:{id:'y',pages:3},expect:'allowed'},
 {action:'sign',role:'编辑',actor:'编辑甲',input:{proofId:'x'},expect:'allowed'}]}]};
const field='field.rules.proof', sign='action.rules.sign';
function setup(t){
 const dir=createTempDir('rdl2-');t.after(()=>removeTempDir(dir));
 const {draft}=compileComposableRules(request,rules);const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir,{}, {readOnlyChecks:true});
 const send=(body,options={})=>{const {version,revision}=read();return updatePrototypeTrial(dir,{},{version,expectedRevision:revision,requestId:randomUUID(),...body},{readOnlyChecks:true,...options});};
 const role=(n,participant=1)=>send({kind:'role',roleId:'role.r'+n,participant});
 const add=(id,pages)=>send({kind:'command',actionId:'action.rules.add',input:{'rules.add.id':id,'rules.add.pages':pages}});
 const approve=(id,options)=>send({kind:'command',actionId:sign,input:{'rules.sign.proofId':id}},options);
 return {dir,read,send,role,add,approve};
}
const table=t=>t.linkedRecords.tables[0];
const visible=t=>table(t).rows.map(r=>r.id);

test('executable IR is bound to the validated working AST, rejects drift and never records a user decision from a trial',t=>{
 const {dir,read,add}=setup(t);assert.equal(read().contract,undefined);assert.equal(existsSync(join(spaceDir(dir),'trials.sqlite')),false);
 configureTrialBackend(dir,'rdl-v2');const ir=readTrialContract(dir);assert.equal(ir.version,'rdl/2');
 assert.equal(ir.R.length,2);assert.equal(ir.I.length,1);assert.equal(ir.A[0].steps[0].expect,'allowed');assert.equal(ir.A[0].actual,undefined);
 assert.deepEqual(ir.C[1].modifies,[field]);assert.ok(ir.Q[0].id);assert.ok(ir.P.length);assert.ok(ir.E.length);
 for(const change of [d=>d.C[0].sql='raw',d=>d.R.push(d.R[0]),d=>d.C[1].roles=['nonexistent'],d=>d.C[0].modifies=[],d=>d.A[0].actual='allowed',d=>d.E[0].decision='Decided']){
   const edited=structuredClone(ir);change(edited);assert.throws(()=>validateContract(edited,ir),{code:'RDL_INVALID'});
 }
 assert.equal(add('x',2).contract.version,'rdl/2');assert.deepEqual(readTrialContract(dir),ir);
});

test('one visible read and one guard drive both button state and actual command, including a second author and a visible control',t=>{
 const {dir,read,add,role,approve,send}=setup(t);configureTrialBackend(dir,'rdl-v2');
 const a=add('x',7);assert.equal(table(a).rows[0].cost,21);assert.equal(a.last.status,'allowed');
 assert.equal(approve('x').worldHash,a.worldHash);assert.equal(read().last.status,'denied');
 assert.deepEqual(visible(role(1,2)),[]);assert.deepEqual(visible(add('y',8)),['y']);
 const editor=role(2);assert.deepEqual(visible(editor).sort(),['x','y']);
 const available=trial=>{const q=table(trial),link=q.links.find(l=>l.actionId===sign);assert.ok(link.capability);return linkedActions([q]).available(link,q.rows.find(r=>r.id==='x'));};
 assert.equal(available(editor),true);const accepted=approve('x');assert.equal(available(accepted),false);
 assert.throws(()=>send({kind:'command',expectedRevision:editor.revision,actionId:sign,input:{'rules.sign.proofId':'y'}}),{code:'TRIAL_STALE'});
 const repeat=approve('x');assert.equal(repeat.last.status,'denied');assert.equal(repeat.worldHash,accepted.worldHash);
 assert.deepEqual(visible(role(1,2)).sort(),['x','y']);assert.deepEqual(visible(role(1)),['x']);
 const before=read().worldHash;assert.equal(add('z',101).worldHash,before);assert.equal(add('z',-1).worldHash,before);
});

test('a registered implementation only sees visible rows, cannot expand its writes or bypass guards, and can retry after rollback',t=>{
 const {dir,read,add,role,approve}=setup(t);configureTrialBackend(dir,'rdl-v2');add('x',2);add('y',5);const before=role(2).worldHash;
 const change=(key,column,value)=>({field,key,column,value});let calls=0;
 const invoke=patch=>approve('x',{externs:{[sign]:({queries,input})=>{calls++;assert.equal(input['rules.sign.proofId'],'x');assert.equal(queries['query.rules.proof'].length,2);return patch;}}});
 for(const [patch,code] of [[[change('x','ok',true),change('x','cost',99)],'RDL_MODIFIES'],[[change('y','ok',true)],'RDL_MODIFIES'],[[],'RDL_ENSURES'],[[change('x','ok','yes')],'RDL_TYPE']]){
   const bad=invoke(patch);assert.equal(bad.last.status,'denied');assert.ok(bad.last.reasonCodes.includes(code),JSON.stringify(bad.last));assert.equal(read().worldHash,before);
 }
 const accepted=invoke([change('x','ok',true)]);assert.equal(accepted.last.status,'allowed');assert.equal(accepted.last.execution,'extern');
 assert.equal(invoke([]).last.status,'denied');assert.equal(calls,5);assert.equal(read().worldHash,accepted.worldHash);
});

test('an existing trial can opt in, resume, roll back the executor and opt in again without two diverging worlds',t=>{
 const {dir,add,read}=setup(t);const prior=add('one',1);configureTrialBackend(dir,'rdl-v2');assert.equal(read().worldHash,prior.worldHash);
 const newer=add('two',2);assert.equal(existsSync(join(spaceDir(dir),'trials.sqlite')),true);
 configureTrialBackend(dir,'legacy');assert.equal(read().contract,undefined);assert.equal(read().worldHash,newer.worldHash);
 add('three',3);configureTrialBackend(dir,'rdl-v2');assert.deepEqual(visible(read()).sort(),['one','three','two']);
});

test('the middle panel reports the actual insert calculation before any trial data exists',async t=>{
 const {projectUnderstanding}=await import('../ui/studio/trial-guide.js');
 const {read,dir}=setup(t);configureTrialBackend(dir,'rdl-v2');const view=read();
 const guide=projectUnderstanding(view,view.working,{locale:'zh-CN'});
 assert.match(JSON.stringify(guide),/费用 = 页数 × 3/);
});

test('a key lookup is not a five-person quota, and query permissions are explained without showing private rows',async t=>{
 const {projectUnderstanding}=await import('../ui/studio/trial-guide.js');
 const {read,dir,role,add}=setup(t);configureTrialBackend(dir,'rdl-v2');const view=read();
 const guide=trial=>projectUnderstanding(trial,trial.working,{locale:'zh-CN'});
 assert.equal(view.participants.filter(p=>p.roleId==='role.r1').length,2);
 assert.match(guide(view).rows.find(r=>r.key==='role.r1').text,/本人|自己/);
 assert.match(guide(view).rows.find(r=>r.key==='role.r1').text,/已通过/);
 assert.match(guide(view).rows.find(r=>r.key==='role.r2').text,/全部/);
 add('private-draft',19);const other=role(1,2);assert.deepEqual(visible(other),[]);
 assert.deepEqual(guide(other).rows,guide(view).rows);
 assert.ok(!JSON.stringify(guide(other)).includes('private-draft'));
});

test('v2 probes peer visibility on a clean copy with both a positive and negative control and never reuses a trial row',t=>{
 const {read,dir,add}=setup(t);configureTrialBackend(dir,'rdl-v2');const original=read();
 assert.equal(original.revision,0);assert.deepEqual(visible(original),[]);
 const receipt=original.contract.peerCheck;
 assert.deepEqual(receipt,{status:'passed',query:'query.rules.proof',operation:sign,peerRole:'role.r1',before:false,after:true,ownVisible:true,otherHidden:true});
 add('live',3);assert.deepEqual(read().contract.peerCheck,receipt);assert.deepEqual(visible(read()),['live']);
});

test('v2 preserves people with private submissions when changing the backend of a legacy project',t=>{
 const {read,dir,role,add}=setup(t);assert.ok(read().participants.some(p=>p.number===4));
 role(1,4);add('four',1);configureTrialBackend(dir,'rdl-v2');
 assert.equal(read().participant,4);assert.deepEqual(visible(read()),['four']);
 assert.deepEqual(visible(role(1)),[]);assert.deepEqual(visible(role(1,4)),['four']);
});

test('one guard change updates the middle panel, row actions and execution in a separate preview without touching the working session',async t=>{
 const {projectUnderstanding}=await import('../ui/studio/trial-guide.js');
 const {forkWorkingTrial}=await import('../server/requirements/space/hci/prototype-trials.mjs');
 const {dir,role,add,read}=setup(t);configureTrialBackend(dir,'rdl-v2');add('short',1);add('long',3);
 const before=role(2),changes=structuredClone(rules);
 changes.actions[1].checks.push({when:'find(proof, r => r.id == proofId).pages >= 2',message:'满 2 页才可通过'});
 const candidate=compileDraft(compileComposableRules(request+' 满 2 页才可通过。',changes).draft).space;
 const preview=forkWorkingTrial(dir,'new-guard',candidate).trial;
 const target={comparison:'new-guard',side:'new'};
 assert.equal(before.worldHash,preview.worldHash);assert.notEqual(preview.contract.hash,before.contract.hash);
 assert.deepEqual(table(preview).links[0].capability.allowed,['long']);
 assert.match(JSON.stringify(projectUnderstanding(preview,preview.working,{locale:'zh-CN'})),/满 2 页才可通过/);
 const attempt=id=>{const view=readPrototypeTrial(dir,target);return updatePrototypeTrial(dir,target,{kind:'command',requestId:randomUUID(),version:view.version,expectedRevision:view.revision,actionId:sign,input:{'rules.sign.proofId':id}});};
 assert.equal(attempt('short').last.status,'denied');assert.equal(attempt('long').last.status,'allowed');
 assert.equal(read().worldHash,before.worldHash);assert.equal(read().contract.hash,before.contract.hash);
 assert.deepEqual(table(read()).links[0].capability.allowed.sort(),['long','short']);
});

test('a native trial implementation never shares the other writer’s hidden rows with a host, even on errors',t=>{
 const {read,dir,role,add,send}=setup(t);configureTrialBackend(dir,'rdl-v2');
 add('secret',1);role(1,2);add('visible',3);const before=read();let seen;
 const request={kind:'command',actionId:'action.rules.add',input:{'rules.add.id':'new','rules.add.pages':5}};
 const bad=send(request,{externs:{'action.rules.add':({queries})=>{seen=structuredClone(queries);queries['query.rules.proof'].length=0;throw Error('synthetic host error');}}});
 assert.deepEqual(seen['query.rules.proof'].map(row=>row.id),['visible']);assert.equal(bad.last.status,'denied');assert.equal(bad.worldHash,before.worldHash);
 assert.deepEqual(visible(read()),['visible']);assert.deepEqual(visible(role(1)),['secret']);
});

test('SQLite rolls back staged fields before receipt persistence, including an interrupted command',async t=>{
 const {stageCommand,withTrialTransaction,saveTrialSession,loadTrialSession}=await import('../server/core/rdl-v2/storage.mjs');
 const dir=createTempDir('rdl2-rollback-');t.after(()=>removeTempDir(dir));configureTrialBackend(dir,'rdl-v2');
 const file=join(dir,'test.json'),record={revision:1,world:{rows:[{id:'a',amount:7}],priorOnly:true}};
 saveTrialSession(dir,file,record);
 withTrialTransaction(dir,()=>{
  stageCommand(dir,file,record.world,stage=>{assert.equal(stage({rows:[]}).rows.length,0);return {status:'denied'};});
  assert.deepEqual(loadTrialSession(dir,file),record);
  assert.throws(()=>stageCommand(dir,file,record.world,stage=>{stage({rows:[]});throw Error('interrupted');}),/interrupted/);
  assert.deepEqual(loadTrialSession(dir,file),record);
 });
 saveTrialSession(dir,file,{revision:2,world:{rows:[]}});
 assert.deepEqual(loadTrialSession(dir,file),{revision:2,world:{rows:[]}});
});

test('a date display toggle in a journal keeps the requested arithmetic and does not invent disabled dates',async()=>{
 const {worksheetDraft}=await import('../server/core/worksheet-draft.mjs');
 const tool={kind:'worksheet',title:'计价本',inputs:[{key:'x',label:'件数',unit:'件',whole:true,min:1}],outputs:[{key:'y',label:'合计',unit:'元',formula:'x*7+4',digits:0}],checks:[],examples:[{inputs:{x:3},outputs:{y:25}}],journal:{item:'名称',date:true,remove:false}};
 const {meta}=worksheetDraft('每件七元另加四元，保存每笔计价。',tool);
 assert.equal(meta.surface.journal.date,'日期');assert.equal(meta.surface.outputs[0].formula,'x*7+4');
 assert.equal(tool.journal.date,true);assert.throws(()=>worksheetDraft('计算费用',{...tool,journal:{...tool.journal,date:false}}));
});

test('distinct relative sessions never alias and a rejected first SQLite request still preserves the previous JSON state',async t=>{
 const {loadTrialSession,saveTrialSession}=await import('../server/core/rdl-v2/storage.mjs');
 const {dir,read,add}=setup(t);const before=add('one',3);configureTrialBackend(dir,'rdl-v2');
 assert.equal(add('bad',0).last.status,'denied');assert.equal(read().worldHash,before.worldHash);
 const a=join(dir,'A','trial.json'),b=join(dir,'B','trial.json');
 saveTrialSession(dir,a,{world:{x:1}});saveTrialSession(dir,b,{world:{x:2}});
 assert.equal(loadTrialSession(dir,a).world.x,1);assert.equal(loadTrialSession(dir,b).world.x,2);
});

test('trial database initialization only publishes a complete store and never replaces existing data on a second enable',async t=>{
 const {readdirSync}=await import('node:fs');const {DatabaseSync}=await import('node:sqlite');
 const {dir,read,add}=setup(t);configureTrialBackend(dir,'rdl-v2');
 const file=join(spaceDir(dir),'trials.sqlite');const db=new DatabaseSync(file,{readOnly:true});
 try{assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(r=>r.name),['core','sessions','settings']);}finally{db.close();}
 const prior=add('stable',5);configureTrialBackend(dir,'rdl-v2');assert.equal(read().worldHash,prior.worldHash);
 assert.equal(readdirSync(spaceDir(dir)).some(f=>f.endsWith('.pending')),false);
});

test('generation review only copies business labels from the current RDL working version, never submitted rows or an approval',async t=>{
 const {linkedReviewSummary}=await import('../ui/studio/trial-guide.js');
 const {read,dir,add,role}=setup(t);configureTrialBackend(dir,'rdl-v2');
 const trial=read(),zh={locale:'zh-CN'},summary=linkedReviewSummary(trial,trial.working,zh);
 assert.deepEqual(summary.objects,['印样']);
 assert.deepEqual(summary.rows.map(r=>r.label).slice(0,2),['作者','编辑']);
 assert.match(summary.rows[0].text,/本人提交/);assert.ok(summary.rows.some(r=>r.label==='试用核对'));
 assert.ok(summary.rows.every(row=>Object.keys(row).sort().join(',')==='label,text'));
 assert.equal(linkedReviewSummary(trial,{...trial.working,hash:'stale'},zh),null);
 assert.equal(linkedReviewSummary(trial,{...trial.working,revision:trial.working.revision+1},zh),null);
 assert.equal(linkedReviewSummary({...trial,contract:undefined},trial.working,zh),null);
 add('never-copy-this-id',4);const changed=role(2);
 assert.deepEqual(linkedReviewSummary(changed,changed.working,zh),summary);
 const en=linkedReviewSummary(changed,changed.working,{locale:'en'});assert.ok(en.rows.some(r=>r.label==='Trial check'));
 assert.doesNotMatch(JSON.stringify(summary),/never-copy-this-id|已确认需求|正式验收通过/);
});

test('local editable acceptance uses the current query predicate and arithmetic, with no user or trial-row evidence',async t=>{
 const {suggestProcessReview}=await import('../server/requirements/space/hci/direct-release-compiler.mjs');
 const {readReleaseReview}=await import('../server/requirements/space/hci/release-workbench.mjs');
 const {dir,read,add}=setup(t);configureTrialBackend(dir,'rdl-v2');add('not-an-acceptance-example',7);
 const {working,worldHash}=read();
 const reply=suggestProcessReview(dir,{workingHash:working.hash,workingRevision:working.revision});
 assert.equal(reply.suggestion.calls,0);
 const {contract,suggestion,versions}=readReleaseReview(dir);assert.equal(contract,null);assert.deepEqual(versions,[]);
 const criteria=suggestion.contract.acceptance;
 const permission=criteria.find(e=>e.id.endsWith('query.rules.proof')).text;
 assert.match(permission,/作者.*本人提交.*已通过/);assert.match(permission,/编辑.*全部/);
 assert.match(criteria.find(e=>e.id.endsWith('action.rules.add')).text,/费用 = 页数 × 3/);
 assert.doesNotMatch(JSON.stringify(criteria),/not-an-acceptance-example|已确认需求|试用核对/);
 assert.equal(read().worldHash,worldHash);
 assert.equal(read().contract.sameRulesRevision,working.revision);
 const newer=read(),again=()=>suggestProcessReview(dir,{workingHash:newer.working.hash,workingRevision:newer.working.revision});
 assert.throws(again,{code:'PROCESS_REVIEW_EXISTS'});assert.deepEqual(read().working,newer.working);
 assert.throws(()=>suggestProcessReview(dir,{workingHash:working.hash,workingRevision:working.revision}),{code:'REQUIREMENTS_WORK_STALE'});
 const {forkWorkingTrial}=await import('../server/requirements/space/hci/prototype-trials.mjs');
 const changes=structuredClone(rules);changes.actions[0].checks[0].when='pages >= 2';
 const {space:next}=proposeComposableChange(readSpaceRecord(dir).space,{nextRules:changes,text:'至少印两页。',candidateId:'two-pages'});
 const original=readSpaceRecord(dir).space.base.model.actions[0].sourceRefs;
 assert.deepEqual(next.base.capabilities.find(c=>c.id.endsWith('.add')).basis,[...original,'source.evolution.two-pages'].sort());
 assert.deepEqual(next.base.capabilities.filter(c=>!c.id.endsWith('.add')),readSpaceRecord(dir).space.base.capabilities.filter(c=>!c.id.endsWith('.add')));
 assert.deepEqual(readReleaseReview(dir).suggestion,suggestion);
 const preview=forkWorkingTrial(dir,'two-pages',next).trial;
 assert.equal(preview.contract.sameRulesRevision,undefined);
});

test('editing after drafting removes the retired review operation and rebinds a same-key submission to the new source',async t=>{
 const {suggestProcessReview}=await import('../server/requirements/space/hci/direct-release-compiler.mjs');
 const {dir,read}=setup(t);configureTrialBackend(dir,'rdl-v2');
 const {working}=read();suggestProcessReview(dir,{workingHash:working.hash,workingRevision:working.revision});
 const base=readSpaceRecord(dir).space,changes=structuredClone(rules);
 changes.actions.pop();changes.examples[0].steps.pop();changes.actions[0].effects[0].values.ok='true';
 const change={nextRules:changes,text:'取消审核，今后交稿直接公开。',candidateId:'publish'};
 const {space}=proposeComposableChange(base,change);
 assert.deepEqual(space.scope.deliveryCapabilityIds.sort(),['capability.action.rules.add','capability.query.rules.proof']);
 assert.deepEqual(space.base.capabilities.map(c=>c.id).sort(),space.scope.deliveryCapabilityIds);
 const history=[...base.base.model.actions[0].sourceRefs,'source.evolution.publish'];
 assert.deepEqual(space.base.model.actions[0].sourceRefs,history);
 assert.deepEqual(space.base.capabilities.find(c=>c.id.endsWith('.add')).basis,[...history].sort());
 assert.deepEqual(readSpaceRecord(dir).space,base);
 const manual=structuredClone(base);manual.events=manual.events.filter(e=>e.kind!=='space_capabilities_projected');
 assert.throws(()=>proposeComposableChange(manual,change),{code:'EVOLUTION_REQUEST_INVALID'});
});
