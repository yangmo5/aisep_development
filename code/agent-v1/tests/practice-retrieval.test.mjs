import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import * as knowledge from '../server/knowledge/practices.mjs';
import * as topics from '../server/requirements/knowledge/template-aliases.mjs';
import {createTemplateRagIndex} from '../server/requirements/space/hci/rag.mjs';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
const index=createTemplateRagIndex();
const ids=entries=>entries.map(e=>e.id.replace(/^knowledge\.practice\./,''));
const field=(label,kind,unit)=>({label,kind,unit});
const sameTopic='web_application:posts-and-replies';
for(const input of ['不用注册的留言板','我需要个无需注册的留言板，支持搜索','留言板，不用注册','不要给留言板加注册','a message board without registration','a no-registration message board','Without registration, make a message board','a message board that does not require registration']){
 test('keep the requested topic and separate its excluded feature for '+input,()=>{
   const result=topics.retrievalIntent(input);
   assert.equal(result.original,input);assert.ok(result.excluded.includes('registration'));
   assert.match(result.text,/留言板|message board/iu);assert.doesNotMatch(result.text,/注册|registration/iu);
   assert.equal(index.search(input)[0]?.clauseId,sameTopic);
 });
}
test('prohibiting a duplicate is a constraint, excluding a feature is not',()=>{
 for(const text of ['不允许重复登记','登记活动，禁止重复登记','不允许重复注册','do not allow duplicate registrations']){
   const result=topics.retrievalIntent(text);assert.ok(!result.excluded.includes('registration'));
   assert.match(result.text,/重复|duplicate/iu);
 }
 assert.ok(topics.retrievalIntent('不需要登记，只有展示').excluded.includes('entry'));
 assert.ok(topics.retrievalIntent('做个不用审核的展示墙').excluded.includes('approval'));
 assert.doesNotMatch(topics.positiveText('做个不用审核的展示墙'),/审核/u);
 for(const text of ['不做留言板，只统计水温','不用留言板','no message board, just notes'])assert.doesNotMatch(topics.positiveText(text),/留言板|message board/i);
 for(const text of ['不要给留言板加回复','留言板没有回复功能','留言板，不允许回复。','A message board without replies']){
   assert.ok(topics.retrievalIntent(text).excluded.includes('replies'));
   assert.match(topics.positiveText(text),/留言板|message board/iu);
   assert.ok(!index.search(text).some(e=>e.clauseId===sameTopic));
 }
});
const sparse='我想给社团做个随手记每笔开销的小工具。';
test('field evidence can add missing guidance, and remove contradicted ones without touching the original',()=>{
 const initial=knowledge.practiceEntries(sparse),before=structuredClone(initial);
 assert.ok(!ids(initial).includes('money-boundaries'));
 const result=knowledge.reconcilePractices({text:sparse,initial,facts:{fields:[field('本次支出','money','元')]}});
 assert.ok(ids(result.selected).includes('money-boundaries'));assert.ok(ids(result.added).includes('money-boundaries'));
 assert.deepEqual(initial,before);assert.ok(result.selected.every(p=>knowledge.resolvePractice(p)&&p.applicability.guidanceOnly));
 const text='登记作品名称和价格，支持导出 CSV。';
 const points=knowledge.reconcilePractices({text,initial:knowledge.practiceEntries(text),facts:{fields:[field('价格','integer','积分')]}});
 assert.ok(!ids(points.selected).includes('money-boundaries'));assert.ok(ids(points.removed).includes('money-boundaries'));
 for(const options of [{excluded:['money-boundaries']},{useTemplateDefaults:false}]){
   const r=knowledge.reconcilePractices({text,initial:knowledge.practiceEntries(text),facts:{fields:[field('价格','money','元')]},...options});
   assert.ok(!ids(r.selected).includes('money-boundaries'));if(options.useTemplateDefaults===false)assert.equal(r.selected.length,0);
 }
});
test('an existing selection keeps its edition, and a substituted record is never trusted',()=>{
 const p=JSON.parse(readFileSync(new URL('../../software_engineering_templates/practices/2.0.0.json',import.meta.url))).find(x=>x.id==='form-errors');
 const entry={id:'knowledge.practice.'+p.id,version:p.version,hash:createHash('sha256').update(JSON.stringify(p)).digest('hex'),text:'Default only where the user is silent. '+p.guidance+' '+p.exceptions};
 const apply=initial=>knowledge.reconcilePractices({text:'登记作品名称',initial,facts:{fields:[field('作品名称','text')]}});
 const kept=apply([entry]).selected.find(x=>x.id===entry.id);assert.equal(kept.version,entry.version);assert.equal(kept.hash,entry.hash);
 assert.ok(!apply([{...entry,text:'invent policy'}]).selected.some(p=>p.text==='invent policy'));
});
test('actual intake records the before and after sets with no second call and no example data',async()=>{
 for(const enabled of [true,false]){
   const calls=[];
   const intake=withUnifiedIntake({modelClient:{async chat(msg){calls.push(msg);return {content:JSON.stringify({collection:{title:'社团开销',record:'开销',fields:[{label:'支出',kind:'money',required:true}],states:[],edit:true,remove:true}})};}},prepareIntake:async()=>({questions:[],fallback:true})},{});
   const packet={text:sparse,knowledgeEntries:enabled?knowledge.practiceEntries(sparse):[],useTemplateDefaults:enabled};
   const result=await intake.prepareIntake(packet);assert.equal(result.fallback,undefined);assert.equal(calls.length,1);
   assert.equal(calls[0].at(-1).content,sparse);assert.doesNotMatch(calls[0][0].content,/99\.99, 100\.00/);
   const ready=await intake.draft({text:sparse,sourceBundle:{userMessages:[{text:sparse}]}});
   assert.equal(ids(ready.meta.practices??[]).includes('money-boundaries'),false);
   assert.equal(ids(result.practiceSelection?.selected??[]).includes('money-boundaries'),enabled);
   assert.equal(ready.meta.practiceSelection?.added?.includes('knowledge.practice.money-boundaries')??false,enabled);
   assert.equal(calls.length,1);
 }
});
import {startServer} from '../server/index.mjs';
import {createTempDir,httpJson,removeTempDir} from './helpers.mjs';
import {readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {installedPracticeEntries} from '../server/requirements/space/hci/installed-practices.mjs';
import {readSourceBundle} from '../server/requirements/space/hci/conversation-sources.mjs';
for(const [enabled,kind,label,text] of [[true,'money','支出',sparse],[undefined,'money','开销',sparse],[false,'money','支出',sparse],[true,'integer','积分价格','登记作品名称和价格。']]){
 test(`Studio pins the applicable guidance without model replay on reload (${enabled}, ${label})`,async t=>{
   const dataRoot=createTempDir('fresh-practices-'),calls=[];
   const modelClient={defaultSelection:{},async chat(msg){calls.push(msg);return {content:JSON.stringify({collection:{title:'随手记',record:'记录',fields:[{label:'名称',kind:'text',required:true},{label,kind,required:true}],states:[],edit:true,remove:true}})};}};
   const app=await startServer({dataRoot,env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,
    canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
   t.after(async()=>{await app.close();removeTempDir(dataRoot);});
   const post=(url,body)=>httpJson(app.baseUrl,url,{method:'POST',body});
   const project=(await post('/api/projects',{title:'Practice'})).json.project.id;
   const dir=app.store.projectDir(project),base=`/api/projects/${project}/requirement-space`;
   const body={requestId:'test.defaults',text,intent:'requirements',quickPrototype:true,useTemplateDefaults:enabled};
   const result=await post(base+'/conversation',body);assert.equal(result.status,200,result.text.slice(0,300));
   assert.equal(result.json.turn.status,'prototype');assert.equal(calls.length,1);
   const {space}=readSpaceRecord(dir);
   const bundle=readSourceBundle(dir,space.events.findLast(e=>e.kind==='space_draft_installed').sourceBundleHash);
   assert.equal(bundle.userMessages[0].text,text);
   const after=ids(installedPracticeEntries(dir,space,project));
   assert.deepEqual(after,ids(bundle.knowledge));assert.equal(after.includes('money-boundaries'),enabled!==false&&kind==='money');
   if(enabled!==false){
     const meta=result.json.turn.result.meta;
     const keys=entries=>entries.map(({id,version,hash})=>({id,version,hash}));
     assert.deepEqual(meta.practices??[],keys(knowledge.practiceEntries(text)));
     assert.deepEqual(meta.practiceSelection.selected,keys(bundle.knowledge));
     assert.equal(meta.practiceSelection.basis,'compiled-fields');
     assert.deepEqual((await post(base+'/conversation',body)).json.turn.result.meta.practiceSelection,meta.practiceSelection);
   }
   if(enabled===false)assert.deepEqual(after,[]);
   assert.equal((await httpJson(app.baseUrl,base+'/trials')).status,200);
   assert.equal((await post(base+'/conversation',body)).json.turn.status,'prototype');assert.equal(calls.length,1);
   assert.deepEqual(ids(installedPracticeEntries(dir,readSpaceRecord(dir).space,project)),after);
 });
}
test('visibility guidance is scoped to explicit access decisions and distinct from optional filters',()=>{
 const select=t=>ids(knowledge.practiceEntries(t));
 for(const text of ['采购员可以录入明细，经理只能看总额。','邀请成员只能看到本人创建的记录。','学生发言必须经审核，其他同学才能看到。','Reviewers may only see totals.','Members can only view their own submissions.'])assert.ok(select(text).includes('scoped-visibility'),text);
 for(const text of ['我想做一个轻量的留言板软件。','默认筛选我的工单，能清空筛选','Start by showing my own items.','不需要权限控制，只做自用便签。'])assert.ok(!select(text).includes('scoped-visibility'),text);
 const row=knowledge.currentPractices.find(p=>p.id==='scoped-visibility');
 assert.match(row.check,/second|peer/i);assert.match(row.check,/total/i);
 assert.match(knowledge.practiceDisplay(row).check[0],/明细/u);
});

test('game scoring guidance requires a live table-tennis score and excludes free, historical, mixed, and non-live requests',()=>{
 const scoring='game-scoring-rules';
 const include=[
   '乒乓球记分牌。',
   '乒乓球记分牌，可以清零。',
   '我想做个乒乓球比赛记分器，左右两边点一下各加一分，支持重新开局。',
   'Build a table tennis scoreboard. Add points to either side and reset for a new game.',
   '做乒乓球计分板，现场给双方加分，赛后查询历史比分。',
   '乒乓球比赛现场计分。',
   'Build a table tennis scoreboard without registration.',
   '乒乓球记分牌，允许自定义配色。',
   '离线实时记分的乒乓球计分牌。',
   '乒乓球计分板，报名人数不设上限。',
   'Build a table tennis scoreboard with no registration limit.',
   'Build a table tennis scoreboard with no cap on registrations.',
 ];
 for(const text of include){
   assert.equal(knowledge.openScoringDecision(text),true,text);
   assert.equal(knowledge.scoringReferenceApplies(text),true,text);
   assert.ok(ids(knowledge.practiceEntries(text)).includes(scoring),text);
 }
 const exclude=[
   '乒乓球记分器，自由累计，不判胜负',
   '乒乓球记分器，只做加分，不设上限',
   '乒乓球记分器，可以无限加分，手动清零',
   '乒乓球记分器，不需要赛制，只记录比分',
   '乒乓球记分器，手动记分，什么时候结束由用户决定',
   '保存往届乒乓球比赛比分，支持历史查询',
   '记录和查询已经结束的乒乓球比赛比分',
   '普通计数器',
   '只提乒乓球但没实时记分动作',
   '乒乓球记分牌，先得七分直接赢',
   '乒乓球计分板，点击查询往届比赛比分',
   '乒乓球计分板，双方可以查询往届比赛比分',
   '实时记录乒乓球馆的场地预约',
   'table tennis scoreboard with unlimited points',
   'table tennis scoreboard with unlimited scores',
   '乒乓球计分板，不设上限',
 ];
 for(const text of exclude){
   assert.equal(knowledge.openScoringDecision(text),false,text);
   assert.equal(knowledge.scoringReferenceApplies(text),false,text);
   assert.ok(!ids(knowledge.practiceEntries(text)).includes(scoring),text);
 }
 for(const text of ['羽毛球记分板，每边都能加分','羽毛球、篮球、乒乓球和羽毛球的通用记分器']){
   assert.equal(knowledge.openScoringDecision(text),true,text);
   assert.equal(knowledge.scoringReferenceApplies(text),false,text);
 }
});

test('the updated edition remains bilingual and keeps old pins byte stable',()=>{
 const read=x=>JSON.parse(readFileSync(new URL('../../software_engineering_templates/practices/'+x+'.json',import.meta.url)));
 const old=read('2.0.0');
 for(const p of old){
   const hash=createHash('sha256').update(JSON.stringify(p)).digest('hex');
   assert.equal(knowledge.resolvePractice({id:'knowledge.practice.'+p.id,version:p.version,hash,text:'Default only where the user is silent. '+p.guidance+' '+p.exceptions})?.hash,hash);
 }
 for(const p of knowledge.currentPractices){assert.equal(p.version,'2.2.0');assert.ok(Array.isArray(knowledge.practiceDisplay(p).check));}
});
test('routing is specified in terms of ownership and relationships instead of a mandatory product name',async()=>{
 let prompt;
 const workflow=withUnifiedIntake({modelClient:{async chat(msg){prompt=msg[0].content;return {content:'{"unsupported":true}'};}},prepareIntake:async()=>({})},{});
 await workflow.prepareIntake({text:'做个不需要注册的意见箱。'});
 assert.doesNotMatch(prompt,/community forum|feedback\/suggestion box|shared multi-user board/i);
 assert.match(prompt,/respect explicit exclusions/i);
});

test('feature exclusions cover a coordinated list while preserving its head noun',()=>{
 for(const [text,features] of [['不要登录和回复的帖子板',['login','replies']],['帖子，不要评论和回复',['replies']],['无需管理员审核的留言板',['approval']],['不要注册、登录或用户评论的留言板',['registration','login','replies']],['message board without registration, login or replies',['registration','login','replies']],['a message board with no admin approval and no comments',['approval','replies']]]){
   const result=topics.retrievalIntent(text);
   assert.deepEqual(result.excluded,features,text);
   assert.match(result.text,/帖子|留言板|message board/iu);
   assert.doesNotMatch(result.text,/注册|登录|回复|评论|审核|registration|login|replies|approval|comments/iu);
   if(features.includes('replies'))assert.ok(!index.search(text).some(e=>e.clauseId===sameTopic));
 }
 for(const text of ['不要登录，但用户可以回复的留言板','留言板不用注册，支持回复','message board without login but with replies']){
   const r=topics.retrievalIntent(text);assert.ok(!r.excluded.includes('replies'));assert.match(r.text,/回复|replies/iu);
 }
});
test('a removable initial filter does not select a mandatory access policy',()=>{
 for(const text of ['默认只看未完成任务，可取消','默认仅看本人的工单。','Start with a filter to only see open cases.', 'By default only view open tasks.'])assert.ok(!ids(knowledge.practiceEntries(text)).includes('scoped-visibility'),text);
 for(const text of ['默认只看未完成，成员只能看到自己的工单。','By default only view open tasks, but reviewers can only see the total.'])assert.ok(ids(knowledge.practiceEntries(text)).includes('scoped-visibility'),text);
});
