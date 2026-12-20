import test from 'node:test';
import assert from 'node:assert/strict';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {registerDraft} from '../server/core/register-draft.mjs';
import {compileFlow} from '../server/core/flow-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {readReleaseReview} from '../server/requirements/space/hci/release-workbench.mjs';
import {suggestProcessReview,compileDirectReleaseContract} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {projectRegister} from '../server/requirements/space/register.mjs';
const base={kind:'register',title:'装箱管理',item:'箱',roles:['分拣员'],create:['分拣员'],edit:['分拣员'],move:[],stages:['在用','关闭'],layout:'list'};
const number={...base,fields:[{key:'bags',type:'integer',label:'包数',min:1},{key:'size',type:'integer',label:'单包重量',min:1}],calculation:{left:'bags',op:'multiply',right:'size',label:'总重',unit:'克'},signals:[{label:'复查',field:'bags',value:6,comparison:'gte',adjustable:true}]};
const text='总重按包数乘单包重量计算，包数大于等于6时提示复查。';
const ratio={...base,fields:[{key:'name',label:'名称',type:'text'},{key:'state',type:'choice',label:'等级',options:['合格','报废','待验']}],filterBy:'name',search:['name'],share:{field:'state',value:'合格',label:'合格比例'}};
function setup(t,{draft}){
 const dir=createTempDir('acceptance-readback-');t.after(()=>removeTempDir(dir));const {space}=compileDraft(draft);createSpaceRecord(dir,space);
 const trial=()=>readPrototypeTrial(dir),review=()=>readReleaseReview(dir);
 function suggest(){const {working}=review();const before=trial();
  const result=suggestProcessReview(dir,{workingRevision:working.revision,workingHash:working.hash});assert.equal(result.ok,true);
  const after=review();assert.equal(after.suggestion.model.calls,0);assert.equal(after.contract,null);assert.deepEqual(after.versions,[]);assert.equal(before.worldHash,trial().worldHash);
  return compileDirectReleaseContract(dir).suggestion;
 }
 return {dir,trial,suggest,review};
}
test('native handoff includes real participants, non-member empty results, group commands and a denied post',t=>{
 const {suggest}=setup(t,compileFlow('同伴可以单聊和建群交流。',{title:'同学',subject:'留言',summary:'同学发送消息。',layout:'thread',address:'person',roles:[{name:'同学'}],submit:'发送',fields:[{label:'内容',kind:'longText'}],groups:{label:'讨论组',create:'建组',post:'发布'}}));
 const steps=suggest().specification.scenarios.flatMap(s=>s.steps);
 const reads=steps.filter(s=>s.queryId&&s.expect.status==='allowed');assert.ok(reads.every(s=>s.actorRoles.length===1&&s.actorId));
 const refusal=steps.find(s=>s.actionId==='action.interaction.post'&&s.expect.status==='denied');assert.ok(refusal);
 assert.ok(reads.some(s=>s.actorId===refusal.actorId&&s.queryId==='query.interaction.posts'&&!s.expect.rows.length));
 assert.ok(reads.some(s=>s.actorId!==refusal.actorId&&s.queryId==='query.interaction.posts'&&s.expect.rows.length===2));
});
test('editable register carries explicit edit and threshold choices and source-linked criteria, without adoption',t=>{
 const {suggest}=setup(t,registerDraft(text,number));const proposal=suggest(),steps=proposal.specification.scenarios.flatMap(s=>s.steps);
 for(const op of ['edit','threshold1'])assert.ok(steps.some(s=>s.actionId==='action.interaction.'+op&&s.expect.status==='allowed'&&s.actorId));
 const clause=proposal.acceptance.find(a=>a.text.includes('×'));assert.ok(clause?.text.includes('≥ 6'));assert.ok(clause.sourceRefs.length);
});
for(const [scope,answer,total] of [['all','全部登记记录',2],['filtered','仅按筛选结果',1]])test('ratio scope '+scope+' never expands the authorized query',t=>{
 const {trial}=setup(t,registerDraft('看合格比例，分母用'+answer+'。',ratio));const plan=trial().surface.plan;
 assert.equal(plan.share.scope,scope);
 const rows=['合格','待验'].map((state,i)=>({id:String(i),name:'X'+i,state,stage:'在用',archived:false}));
 for(const opts of [{scope:'X0'},{search:'X0'}]){const view=projectRegister({plan,rows},opts);assert.equal(view.rows.length,1);assert.deepEqual(view.share,{count:1,total,percent:100/total});assert.equal(view.breakdown.reduce((n,x)=>n+x.count,0),total);}
 assert.equal(projectRegister({plan,rows:rows.slice(1)},{scope:'X0'}).share.count,0);
});
test('wrong operator is visible in trial, does not produce a silently valid suggestion',t=>{
 const {trial,suggest,review}=setup(t,registerDraft(text,{...number,calculation:{...number.calculation,op:'add'}}));
 assert.equal(trial().flowCheck.status,'failed');assert.ok(trial().flowCheck.business.some(b=>b.path==='calculation.op'&&b.status==='conflict'));
 assert.throws(suggest,e=>e.code==='DIRECT_RELEASE_BUSINESS_CONFLICT'&&e.diagnostics.some(d=>d.path==='calculation.op'));assert.equal(review().suggestion,null);
});
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {randomUUID} from 'node:crypto';
import {registerBusinessChecks} from '../server/requirements/space/register-business.mjs';
import {localRegisterChange} from '../server/core/register-intake.mjs';
const elapsed={...number,fields:[...number.fields,{key:'previous',type:'date',label:'上次检查日期',pastOnly:true}],elapsed:{date:'previous',days:10,comparison:'gte',label:'该检查',action:'已检查'}};
const worksheet={kind:'worksheet',title:'核算',inputs:[{key:'days',label:'已用天数',min:0,whole:true},{key:'rate',label:'日用量',min:0.01}],outputs:[{key:'total',label:'用量',formula:'rate*days',unit:'kg',digits:2}],checks:[]};
async function resume(kind,answer,tool){
 const text='帮我管理装箱并估算用量。',calls=[];
 const replies=[kind==='register'?{registerQuestions:[{text:'数据怎么记录？',options:['按日期','手动输入']}]}:{tool:{kind:'worksheet',title:'试算'}},{tool}];
 const api=withUnifiedIntake({modelClient:{async chat(msg){calls.push(msg);return {content:JSON.stringify(replies.shift())}}},draft:async p=>({fallback:true,p}),prepareIntake:async()=>{throw Error('Unexpected second clarification')}},{});
 const q=(await api.prepareIntake({text})).questions[0];
 const entries=[{questionId:q.id,questionStart:0,questionEnd:q.text.length,answerStart:0,answerEnd:answer.length}];
 const sourceBundle={userMessages:[{id:'source.user.1',text},{id:'source.user.intakeAnswers',text:answer}],knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:'source.user.intakeAnswers',entries}}]};
 const input=text+'\n'+answer,result=await api.draft({text:input,sourceBundle});
 assert.equal(calls.length,2);assert.equal(calls[1].at(-1).content,input);if(result.fallback)assert.equal(result.p.text,input);
 return {...result,prompt:calls[1][0].content};
}
for(const kind of ['worksheet','register'])test(kind+' answer changes the runtime requirements without another question',async()=>{
 const auto='按包数乘单包重量，距上次检查日期满10天提示，点已检查更新为今天。';
 const complete=await resume(kind,auto,elapsed);assert.equal(complete.meta?.surface.kind,'register');assert.match(complete.prompt,/elapsed:/);
 assert.equal((await resume(kind,auto,worksheet)).fallback,true);
 const manual='手填已用天数和日用量，按日用量乘已用天数计算用量。';
 assert.equal((await resume(kind,manual,worksheet)).meta?.surface.kind,'worksheet');assert.equal((await resume(kind,manual,elapsed)).fallback,true);
});
test('manual and automatic estimates are separate decisions even on a register question',async()=>{
 const manual={...base,fields:[{key:'amount',type:'decimal',label:'估重',digits:1}]};
 const hand='估重由我手动填写。',auto='估重按包数乘单包重量自动计算。';
 for(const [answer,tool] of [[hand,manual],[auto,number]])assert.equal((await resume('register',answer,tool)).meta?.surface.kind,'register');
 for(const [answer,tool] of [[hand,number],[auto,manual]])assert.ok((await resume('register',answer,tool)).fallback);
});
const log={...base,fields:[{key:'title',type:'text',label:'编号'}],log:{roles:base.roles,action:'登记操作',item:'操作',oncePerDay:true}};
const proxy={...log,log:{...log.log,performer:'实际操作人'}};
test('actor-bound and on-behalf logging cannot silently replace each other after the answer',async()=>{
 for(const [answer,correct,wrong] of [['由本人登记每次操作。',log,proxy],['允许代录，每次手填实际操作人。',proxy,log]]){
  assert.equal((await resume('register',answer,correct)).meta?.surface.kind,'register');assert.ok((await resume('register',answer,wrong)).fallback);
 }
});
test('a recorded performer is distinct from the recorder and blank performer never writes',t=>{
 const dir=createTempDir('proxy-review-');t.after(()=>removeTempDir(dir));const {space}=compileDraft(registerDraft('为每个箱子代录，保存实际操作人。',proxy).draft);createSpaceRecord(dir,space);
 function write(op,input){const {version,revision}=readPrototypeTrial(dir);return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),kind:'command',actionId:'action.interaction.'+op,input:Object.fromEntries(Object.entries(input).map(([k,v])=>[op+'.'+k,v]))});}
 const first=write('create',{id:'A',title:'A'});const denied=write('log',{id:'A',day:20000,performer:' '});assert.equal(denied.last.status,'denied');assert.equal(first.worldHash,denied.worldHash);
 const accepted=write('log',{id:'A',day:20000,performer:'王青'});assert.equal(accepted.last.status,'allowed');
 const event=readPrototypeTrial(dir).surface.events[0];assert.equal(event.performer,'王青');assert.equal(event.actor,'trial.actor.role.r1');assert.equal(accepted.flowCheck.status,'passed');
 const {working}=readReleaseReview(dir);assert.ok(suggestProcessReview(dir,{workingRevision:working.revision,workingHash:working.hash}).ok);
});
test('English source boundaries, uncertainty, feedback precedence and opposed denominators',()=>{
 const src=text=>({id:'u',kind:'user_stated',text});
 const p={...number,fields:[{...number.fields[0],label:'Bags'},{...number.fields[1],label:'Mass'}]};
 const rules=registerBusinessChecks(p,[src('Bags times mass, alert when bags are at least 6.')]);assert.deepEqual(rules.map(r=>r.status),['matched','matched']);
 assert.equal(registerBusinessChecks(p,[src('bags plus mass')])[0].status,'conflict');assert.equal(registerBusinessChecks(p,[src('calculate my estimate')])[0].status,'unverified');
 const feedback={id:'new',kind:'feedback',text:'Set the denominator to filtered rows.'};
 const raw=[src('All registered records'),feedback];const modified={...ratio,share:{...ratio.share,scope:'filtered'}};
 assert.equal(registerBusinessChecks(modified,raw).find(c=>c.path==='share.scope').sourceId,'new');
 assert.deepEqual(localRegisterChange(ratio,'比例改成按当前筛选结果'),{scope:'filtered'});assert.deepEqual(localRegisterChange(modified,'Set the denominator to all entries'),{scope:'all'});
});
import {changeSurface} from '../server/core/surface-change.mjs';
async function change(dir,message){
 const before=readPrototypeTrial(dir),{hash,revision}=before.working,working={hash,revision};
 const options={projectId:'sample',modelClient:{async chat(){throw Error('No model in rule previews')}}};
 const proposed=await changeSurface(dir,{mode:'preview',working,text:message},options);
 const after=readPrototypeTrial(dir);assert.deepEqual(after.working,before.working);assert.equal(after.worldHash,before.worldHash);assert.equal(proposed.usage,null);
 return {proposed,simulate:()=>changeSurface(dir,{mode:'adopt',working,text:message,receipt:proposed.receipt,requestId:'example.'+randomUUID()},options)};
}
test('reversible correction comes from the cited words, then only the selected simulated change updates criteria',async t=>{
 const ctx=setup(t,registerDraft(text,{...number,calculation:{...number.calculation,op:'add'}}));
 const before=ctx.trial();const {proposed,simulate}=await change(ctx.dir,'按原需求修正「总重」');
 assert.equal(proposed.rule.restore.after,'包数 × 单包重量');assert.equal(ctx.trial().flowCheck.status,'failed');
 await simulate();const after=ctx.trial();assert.equal(after.flowCheck.status,'passed');assert.equal(after.worldHash,before.worldHash);
 assert.ok(ctx.suggest().acceptance.some(c=>c.text.includes('包数 × 单包重量')));
});
test('an explicit filter change overrides the old denominator in projections and release, not the visible records',async t=>{
 const ctx=setup(t,registerDraft('看合格比例，分母为全部登记记录。',ratio));
 const {simulate}=await change(ctx.dir,'比例改成按当前筛选结果');assert.equal(ctx.trial().surface.plan.share.scope,'all');
 await simulate();const after=ctx.trial();assert.equal(after.surface.plan.share.scope,'filtered');assert.equal(after.flowCheck.business.find(c=>c.path==='share.scope').status,'matched');
 assert.ok(ctx.suggest().acceptance.some(c=>c.text.includes('均按当前筛选结果计算')));
});
test('a missing allowed step still names the operation, without committing structural edits',t=>{
 const draft=registerDraft('编辑并评论装箱记录。',{...number,comment:base.roles}).draft;
 draft.scenarios[0].steps=draft.scenarios[0].steps.filter(s=>s.actionId!=='action.interaction.comment'||s.expect.status!=='allowed');
 const ctx=setup(t,{draft}),before=ctx.trial();assert.throws(ctx.suggest,e=>e.diagnostics?.some(d=>d.code==='RELEASE_SCENARIO_COVERAGE_REQUIRED'&&d.objectId==='action.interaction.comment'));
 assert.equal(ctx.review().suggestion,null);assert.deepEqual(ctx.trial().working,before.working);
});

test('a successful command writing the wrong value cannot become its own expected result',t=>{
 const {draft}=registerDraft('记录装箱评论。',{...number,comment:base.roles});
 const op=draft.actions.find(a=>a.id.endsWith('.comment'));
 op.effects[0].expr.appendRecord.body={input:'comment.event'};
 const ctx=setup(t,{draft});assert.throws(ctx.suggest,e=>e.code==='DIRECT_RELEASE_EXAMPLE_FAILED'&&e.diagnostics?.some(d=>d.objectId===op.id));
 assert.equal(ctx.review().suggestion,null);
});
import {answerNeeds} from '../server/core/answer-needs.mjs';
test('a raw date is not an elapsed rule, ordinary personal rows need no event log and access is not a denominator',()=>{
 assert.equal(answerNeeds('上次检查日期只留档，手填已用天数。').elapsed,false);
 assert.equal(answerNeeds('本人登记作品名称、作者与年份。').self,false);
 assert.equal(registerBusinessChecks(ratio,[{id:'s',kind:'user_stated',text:'允许管理员查看全部记录，展示合格比例。'}]).find(c=>c.path==='share.scope').status,'unverified');
 assert.equal(localRegisterChange(ratio,'比例改成按当前筛选结果并删除所有记录'),undefined);
});
test('feedback that changes only a number preserves strictness and supersedes the old duration',async t=>{
 const p={...elapsed,elapsed:{...elapsed.elapsed,comparison:'gt'}};
 const ctx=setup(t,registerDraft('上次检查超过10天提示。',p));const before=ctx.trial();
 const {simulate}=await change(ctx.dir,'提醒改成12天');await simulate();const next=ctx.trial();
 assert.equal(next.worldHash,before.worldHash);assert.equal(next.surface.plan.elapsed.comparison,'gt');
 const check=next.flowCheck.business.find(c=>c.path.startsWith('elapsed.'));assert.equal(check.status,'matched');assert.equal(check.expected,'> 12');
});
test('volume oracles use the requested dimensions, input scale, divisor and output unit, with no fixed business nouns',()=>{
 const p={...base,fields:['length','height','width'].map(key=>({key,type:'integer',label:key+' (mm)',min:1})),calculation:{label:'Storage',formula:'height * length * width / 1000000',unit:'L'}};
 const sources=[{id:'s',kind:'user_stated',text:'Length, width and height in mm. Calculate volume in liters.'}];
 const check=plan=>registerBusinessChecks(plan,sources)[0];assert.equal(check(p).status,'matched');
 assert.equal(check({...p,calculation:{...p.calculation,unit:'mL'}}).status,'conflict');
 assert.equal(check({...p,calculation:{...p.calculation,formula:'height * length * width / 1000'}}).status,'conflict');
});
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
const linked={title:'样品台账',summary:'研究员记录样品、逐次复查并标记完成。',roles:['研究员'],records:[
 {name:'样品',fields:[{label:'批号',kind:'text',required:true}],read:['研究员'],add:{label:'新增样品',roles:['研究员']},flags:[{label:'已完成',set:'标记完成',roles:['研究员']}]},
 {name:'复查',parent:'样品',fields:[{label:'观察记录',kind:'text',required:true}],read:['研究员'],add:{label:'登记复查',roles:['研究员']}}]};
test('linked records draft local criteria and query only the chosen parent even when names match',t=>{
 const ctx=setup(t,compileWorkspace(linked.summary,linked));assert.ok(ctx.review().processPrototype);
 const draft=ctx.suggest();const steps=draft.specification.scenarios.flatMap(s=>s.steps);
 const reads=steps.filter(s=>s.queryId==='query.work.q1'&&s.expect.status==='allowed'&&s.expect.rows.length);
 assert.ok(reads.length>=2);assert.ok(new Set(reads.map(s=>s.input['query.work.q1.parentId'])).size>=2);
 for(const step of reads){assert.equal(step.expect.rows.length,1);assert.equal(step.expect.rows[0].parentId,step.input['query.work.q1.parentId']);}
 assert.ok(steps.some(s=>s.queryId==='query.work.q1'&&s.expect.status==='denied'));
 assert.ok(draft.acceptance.some(a=>a.text.includes('所选')&&a.text.includes('样品')&&a.text.includes('复查')));
 assert.ok(draft.acceptance.every(a=>!a.text.includes('内部标识')));
});
test('the ratio of qualifying records to all records is an aggregate, independent of any row calculation',async()=>{
 const request='显示合格记录数除以全部登记记录数的百分比。';
 const result=await resume('register',request,ratio);assert.equal(result.meta?.surface.kind,'register');
 const checks=registerBusinessChecks(result.meta.surface,[{id:'u',kind:'user_stated',text:request}]);assert.deepEqual(checks.map(c=>c.status),['matched','matched']);
 const {share,...onlyList}=ratio;
 const missing=await resume('register',request,onlyList);assert.ok(missing.p.shortcut.missingOperations.includes('share'));
 const both=await resume('register',request+'包数乘单包重量自动计算总重。',ratio);assert.ok(both.p.shortcut.missingOperations.includes('calculation'));
});
test('an incorrectly bound parent query cannot use its own empty result as the expected rows',t=>{
 const {draft}=compileWorkspace(linked.summary,linked);draft.queries[1].filters[0].fieldId='id';
 const ctx=setup(t,{draft});const before=ctx.trial();
 assert.throws(ctx.suggest,e=>e.code==='DIRECT_RELEASE_EXAMPLE_FAILED'&&e.diagnostics[0].objectId==='query.work.q1');
 assert.equal(ctx.review().suggestion,null);assert.equal(ctx.trial().worldHash,before.worldHash);
});
test('the capacity limit and rejection remain intact when preparing linked-record criteria',t=>{
 const ctx=setup(t,compileWorkspace('登记样品与复查，每个样品最多两条复查。',{...linked,capacity:{child:'复查',limit:2}}));
 const proposal=ctx.suggest();assert.ok(proposal.acceptance.some(c=>c.text.includes('最多 2')&&c.text.includes('复查')));
 const boundary=proposal.specification.scenarios.find(sc=>sc.id.includes('boundary'));
 assert.ok(boundary);assert.ok(boundary.steps.some(s=>s.actionId==='action.work.add1'&&s.expect.status==='denied'));
 assert.deepEqual(boundary.steps.filter(s=>s.queryId==='query.work.q1'&&s.expect.status==='allowed').map(s=>s.expect.rows.length),[2,1]);
});
test('per-order entered counts stay a row formula, even if the result is a percentage',()=>{
 const n=answerNeeds('每张工单都要填完成件数和总件数。完成件数除以总件数得到百分比。');assert.equal(n.share,false);assert.equal(n.calculated,true);
 const r=answerNeeds('Calculate the number of approved records divided by all registered records.');assert.equal(r.share,true);assert.equal(r.calculated,false);
});
