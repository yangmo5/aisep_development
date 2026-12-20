import test from 'node:test';
import assert from 'node:assert/strict';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {canStartProcess} from '../server/core/process-intake.mjs';
import {initialIntakeSources,buildInitialIntake} from '../server/requirements/space/hci/initial-intake.mjs';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {configureTrialBackend} from '../server/core/rdl-v2/storage.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {trialAudience} from '../server/core/rdl-v2/audience-expectation.mjs';
import {proposeComposableChange} from '../server/core/composable-change.mjs';
import {forkWorkingTrial} from '../server/requirements/space/hci/prototype-trials.mjs';

const gated='社员提交照片。审核前只有本人和组长能看，组长审核通过后其他社员才能看到，不能重复通过。';
const privateChoice='访客提交的内容仅管理员可见，管理员审核后才公开';
const openChoice='游客无需登录即可公开发布内容，所有访客都能看到';
function example({own=true,published=false,swap=false,repeat=false}={}){
 const [author,reviewer]=own?['社员','组长']:['访客','管理员'];
 const act=(key,label,value)=>({key,label,roles:[reviewer],inputs:[{key:'entryId',label:'记录',type:'text',ref:'entries'}],
  checks:[{when:repeat?'exists(entries, e => e.id == entryId)':"find(entries, e => e.id == entryId).state == 'pending'",message:'只能处理待审记录'}],
  effects:[{op:'update',table:'entries',where:'id == entryId',set:{state:`'${value}'`}}]});
 return {rules:{title:'记录',summary:'分享记录',roles:published?[author]:[author,reviewer],tables:[{key:'entries',label:'记录',read:published?[author]:[author,reviewer],
  ...(!published?{visibility:{...(own?{authorField:'owner'}:{}),wholeRoles:[reviewer],roleWhen:[{roles:[author],field:'state',values:['visible']}]}}:{}),
  fields:[{key:'body',label:'内容',type:'text'},...(!published?[{key:'state',label:'状态',type:'text',default:'pending'}]:[]),...(own?[{key:'owner',label:'提交人',type:'text'}]:[])]}],
  actions:[{key:'create',label:'提交',roles:[author],inputs:[{key:'body',label:'内容',type:'text'}],checks:[{when:'nonBlank(body)',message:'请填写内容'}],
   effects:[{op:'insert',table:'entries',values:{body:'body',...(!published?{state:"'pending'"}:{}),...(own?{owner:'actorId'}:{})}}]},
   ...(!published?[act('skip','驳回',swap?'visible':'hidden'),act('accept','通过',swap?'hidden':'visible')]:[])],
  examples:[{name:'提交',steps:[{action:'create',role:author,actor:'A',input:{id:'a',body:'x'},expect:'allowed'},
   ...(!published?[{action:'accept',role:reviewer,actor:'B',input:{entryId:'a'},expect:'allowed'}]:[])]}]}};
}
async function run(text,proposal,choice){
 const calls=[];
 const workflow={modelClient:{async chat(m){calls.push(m);return {content:JSON.stringify(choice&&calls.length===1?{decisions:[{source:text,text:'谁可以看？',options:[openChoice,privateChoice],reason:'直接分享给大家。'}]}:proposal)};}},
  prepareIntake:async({shortcut})=>({fallback:true,shortcut}),draft:async({shortcut})=>({fallback:true,shortcut})};
 const api=withUnifiedIntake(workflow,{contractFirst:true});
 const start=await api.prepareIntake({text});
 const sourceBundle={userMessages:[{id:'source.user.1',text}]};
 if(choice){
  assert.equal(start.questions?.length,1);const payload={text},requestId='test.ask',initialIntake={userMaterials:[]};
  const intake=buildInitialIntake({projectId:'test',requestId,questions:start.questions,inputHash:canonicalHash(payload),frozenContext:initialIntake});
  const original={text,payload,requestId,initialIntake,status:'intake-clarification',result:{intake}};
  const selected=initialIntakeSources(original,[{questionId:start.questions[0].id,text:choice}]);
  sourceBundle.userMessages.push(...selected.userMessages);sourceBundle.knowledge=selected.questions;
 }
 const built=await api.draft({text:sourceBundle.userMessages.map(m=>m.text).join('\n'),sourceBundle});
 return {built,count:calls.length,prompts:calls};
}
test('a visibility decision bypasses a process with unconditional read access only in the opted-in route',()=>{
 const body={quickPrototype:true,text:'做个分享板。社员提交物种和地点。审核前只有本人和组长能看，组长审核通过后其他社员才能看到，不能重复通过。'};
 assert.equal(canStartProcess(body),true);assert.equal(canStartProcess(body,{contractFirst:true}),false);
});
test('the same guarded release works with first-turn wording in either language and no extra repair call',async()=>{
 for(const text of [gated,'社员提交照片，组长审核后其他社员才能看到。','Only the author and reviewer see pending entries. Other members can only see them after approval.']){
  const {built,count}=await run(text,example());assert.equal(count,1,text);assert.ok(built.validation?.ok,text);
  assert.ok(built.meta.coverageAudit.checked.includes('reviewed-visibility'));
 }
});
test('only the submitted option governs visibility, including when the writer cannot see pending entries',async()=>{
 for(const [choice,published] of [[privateChoice,false],[openChoice,true]]){
  const {built,count}=await run('做个分享板。',example({own:false,published}),choice);assert.equal(count,2);assert.ok(built.validation?.ok,choice);
  assert.ok(built.meta.coverageAudit.checked.includes(published?'immediate-visibility':'reviewed-visibility'));
 }
});
test('missing review structure and wrong branches fail before installation without a syntax retry',async()=>{
 for(const [text,proposal,choice] of [
  ['Other members can only see submissions after approval.',example({published:true})],
  ['社员和组长都能发记录，组长审核后其他社员可见。',example()],
  ['审核前只有组长能看，组长审核通过后其他社员仍看不到。',example()],
  [gated,example({swap:true})],[gated,example({repeat:true})],
  ['做个分享板。',example({own:false,published:true}),privateChoice],['做个分享板。',example({own:false}),openChoice],
  ['做个分享板。',example(),privateChoice],['审核前只有组长能看，组长审核通过后其他社员才能看到。',example()],
  ['审核前只有本人和组长能看，主管审核通过后其他社员才能看到。',example()]
 ]){
  const {built,count}=await run(text,proposal,choice);assert.equal(count,choice?2:1,text);assert.ok(built.fallback,text);
  assert.ok(built.shortcut?.missing?.some(m=>m.kind.endsWith('-visibility')),text);
 }
});

test('an explicit audience gets a second trial author even without an owner field or a second example',t=>{
 for(const published of [false,true]){
  const dir=createTempDir('reader-');t.after(()=>removeTempDir(dir));
  const {draft}=compileComposableRules(published?openChoice:privateChoice,example({own:false,published}).rules);
  createSpaceRecord(dir,compileDraft(draft).space);
  assert.equal(readPrototypeTrial(dir,{}).participants,undefined);
  configureTrialBackend(dir,'rdl-v2');const data=readPrototypeTrial(dir,{});
  assert.ok(data.participants?.some(p=>p.roleId==='role.r1'&&p.number===2));
  assert.equal(data.contract.peerCheck.status,'passed');
  if(!published)assert.equal(data.contract.peerCheck.ownVisible,false);
 }
});

test('unique source labels survive foreign model labels without changing permission IDs',async()=>{
 const foreign=JSON.parse(JSON.stringify(example()).replaceAll('组长','Supervisor').replaceAll('社员','Member'));
 const {built,count}=await run(gated,foreign);assert.equal(count,1);assert.ok(built.validation?.ok);
 assert.deepEqual(built.draft.roles,[{id:'role.r1',name:'社员'},{id:'role.r2',name:'组长'}]);
 assert.deepEqual(built.meta.sourceRoleLabels.map(r=>r.from),['Member','Supervisor']);
 assert.deepEqual(built.meta.rules.roles,['社员','组长']);
 const {space}=compileDraft(built.draft);
 const next=proposeComposableChange(space,{nextRules:built.meta.rules,text:'保留角色。',candidateId:'names'});
 assert.deepEqual(next.space.base.model.roles.map(r=>r.name),['社员','组长']);
 assert.equal(built.meta.coverageAudit.audience.ownVisible,true);
 const reversed=JSON.parse(JSON.stringify(example()).replaceAll('组长','TEMP').replaceAll('社员','组长').replaceAll('TEMP','社员'));
 assert.ok((await run(gated,reversed)).built.fallback);
});


test('a later explicit change supersedes only the affected visibility terms in a preview',t=>{
 const dir=createTempDir('reverse-');t.after(()=>removeTempDir(dir));
 const nextRules=example().rules;
 const {space}=compileDraft(compileComposableRules(gated,nextRules).draft);
 createSpaceRecord(dir,space);configureTrialBackend(dir,'rdl-v2');
 const before=readPrototypeTrial(dir,{});assert.equal(before.contract.peerCheck.ownVisible,true);
 delete nextRules.tables[0].visibility.authorField;
 const {space:next}=proposeComposableChange(space,{nextRules,text:'审核前改为仅组长能看，组长审核通过后其他社员才能看到。',candidateId:'replace-owner'});
 const expectation=trialAudience(next);assert.equal(expectation.ownerBefore,false);assert.equal(expectation.rejectRepeat,true);
 const {trial}=forkWorkingTrial(dir,'replace-owner',next);
 assert.equal(trial.contract.peerCheck.status,'passed');assert.equal(trial.contract.peerCheck.ownVisible,false);
 assert.equal(readPrototypeTrial(dir,{}).contract.peerCheck.ownVisible,true);
});

test('a transition can restrict access while protecting the creator and keeping the control visible',async()=>{
 const text='社员提交照片。归档前全员可见，组长归档后仅提交人和组长可见。不能重复归档。';
 const reverse=example();const rules=reverse.rules;
 rules.actions=rules.actions.filter(a=>a.key!=='skip');rules.actions[1].label='归档';
 rules.tables[0].visibility.roleWhen[0].values=['pending'];
 const {built}=await run(text,reverse);assert.ok(built.validation?.ok);
 assert.equal(built.meta.coverageAudit.audience.before,true);assert.equal(built.meta.coverageAudit.audience.after,false);
 for(const bad of [example(),example({published:true})])assert.ok((await run(text,bad)).built.fallback);
});

test('actor-scoped close cannot be replaced by a team-wide rule and vice versa',async()=>{
 const intro='社员提交图片。归档前全员可见，组长归档后仅提交人和组长可见。只有组长可以归档，不能重复归档。';
 for(const team of [true,false]){
  const answer=team?'提交人和所有组长都可以查看':'仅提交人和实际归档的组长可以查看';
  const model=example(),r=model.rules;
  r.actions=r.actions.filter(a=>a.key!=='skip');r.actions[1].label='归档';
  const t=r.tables[0];t.visibility.roleWhen[0].values=['pending'];
  if(!team){
   t.fields.push({key:'closer',label:'归档人',type:'text',default:''});
   delete t.visibility.wholeRoles;t.visibility.holderField='closer';t.visibility.roleWhen[0].roles.push('组长');
   r.actions[1].effects[0].set.closer='actorId';
  }
  const {built}=await run(intro+'\n'+answer,model);assert.equal(built.meta?.coverageAudit.audience?.otherReviewer,team);
  const opposite=team?'仅提交人和实际归档的组长可以查看':'提交人和所有组长都可以查看';
  assert.ok((await run(intro+'\n'+opposite,model)).built.fallback);
 }
});

test('the same submission cannot be published through an unrelated author-only update',async()=>{
 const candidate=example(),extra=structuredClone(candidate.rules.actions[2]);
 extra.key='revise';extra.label='修改';extra.roles=['社员'];candidate.rules.actions.push(extra);
 assert.ok((await run(gated,candidate)).built.fallback);
});

test('only exact independently probed statements replace generic unknowns',t=>{
 const dir=createTempDir('audience-sources-');t.after(()=>removeTempDir(dir));
 const {draft}=compileComposableRules(gated+'每天只能提交四次。',example().rules);
 createSpaceRecord(dir,compileDraft(draft).space);configureTrialBackend(dir,'rdl-v2');
 const data=readPrototypeTrial(dir,{});assert.equal(data.contract.peerCheck.status,'passed');
 const unknown=data.businessCheck?.checks.filter(c=>c.path==='unverifiedClause').map(c=>c.condition.quote)??[];
 assert.deepEqual(unknown,['每天只能提交四次']);
});

test('publication by one role with a separate read-only audience needs neither peer authors nor a review step',async()=>{
 const text='只允许管理员发布内容，访客只能阅读';
 const publication=example({own:false,published:true});
 const r=publication.rules;r.roles=['管理员','访客'];r.tables[0].read=r.roles;r.actions[0].roles=['管理员'];r.examples[0].steps[0].role='管理员';
 const {built}=await run(text,publication);
 assert.equal(built.meta.coverageAudit.audience?.readerRole,'role.r2');
 assert.equal(built.meta.coverageAudit.audience?.status,'passed');
 for(const mutation of [x=>x.actions[0].roles.push('访客'),x=>x.tables[0].read=['管理员'],x=>x.roles[1]='其他人']){
  const broken=structuredClone(publication);mutation(broken.rules);
  assert.ok((await run(text,broken)).built.fallback);
 }
});

test('a selected visibility boundary reaches the model before generation and cannot be overridden by an extra submitter',async()=>{
 const proposal=example({own:false});
 const result=await run('做个分享板。',proposal,privateChoice);
 assert.ok(result.built.validation.ok);
 assert.doesNotMatch(result.prompts[0][0].content,/pendingCreatorCanRead/);
 assert.match(result.prompts[1][0].content,/"pendingCreatorCanRead":false/);
 assert.equal(result.prompts[1][1].content,'做个分享板。\n'+privateChoice);
 assert.equal(result.count,2);
 const shared=example({own:false});
 shared.rules.actions[0].roles.push('管理员');
 shared.rules.tables[0].fields.push({key:'owner',label:'创建者',type:'text',default:''});
 shared.rules.actions[0].effects[0].values.owner='actorId';
 shared.rules.tables[0].visibility.authorField='owner';
 const wrong=await run('做个分享板。',shared,privateChoice);
 assert.equal(wrong.count,2);assert.ok(wrong.built.fallback);
 const failure=wrong.built.shortcut.missing.find(m=>m.kind==='reviewed-visibility');
 assert.equal(failure.detail,'mismatch');
 assert.deepEqual(failure.observed,{creator:true,peer:false,reviewer:true});
 assert.deepEqual(failure.required,{creator:false,peer:false,reviewer:true});
 delete shared.rules.tables[0].visibility.authorField;
 assert.ok((await run('做个分享板。',shared,privateChoice)).built.fallback);
});

test('explicit personal access and an undecided or compound review rule do not inherit a private default',async()=>{
 const yes=await run('做个分享板。',example(),gated);
 assert.match(yes.prompts[1][0].content,/"pendingCreatorCanRead":true/);
 for(const text of ['组长通过后其他社员才能看到。','社员也可提交，审核前只有本人和组长能看，组长通过后其他社员才能看到。']){
  const result=await run('做个分享板。',example(),text);
  assert.doesNotMatch(result.prompts[1][0].content,/pendingCreatorCanRead/);
 }
});

test('immediate public results must reach the named audience, not just two privileged publishers',async()=>{
 const admins=JSON.parse(JSON.stringify(example({own:false,published:true})).replaceAll('访客','管理员'));
 assert.ok((await run('做个分享板。',admins,openChoice)).built.fallback);
 const right=await run('做个分享板。',example({own:false,published:true}),openChoice);
 assert.equal(right.built.meta.coverageAudit.audience.immediate,true);
});


test('a subject or object mentioning the author cannot change an exclusive reader list',async()=>{
 const text='作者提交的文章仅主编可见，主编审核后才公开';
 const review=JSON.parse(JSON.stringify(example({own:false})).replaceAll('访客','作者').replaceAll('管理员','主编'));
 const ok=await run('做个稿件库。',review,text);
 assert.match(ok.prompts[1][0].content,/"pendingCreatorCanRead":false/);
 assert.equal(ok.built.meta.coverageAudit.audience.ownVisible,false);
 const wrong=JSON.parse(JSON.stringify(example()).replaceAll('社员','作者').replaceAll('组长','主编'));
 assert.ok((await run('做个稿件库。',wrong,text)).built.fallback);
});

test('a named private audience must match the reviewer before attaching a decision hint',async()=>{
 for(const text of ['审核前只有本人和财务能看，组长审核通过后其他社员才能看到。','审核前只有本人能看，组长审核通过后其他社员才能看到。','审核前仅组长可见，审核前只有本人和组长能看，组长审核通过后其他社员才能看到。']){
  const r=await run('做个分享板。',example(),text);
  assert.ok(r.built.fallback,text);assert.doesNotMatch(r.prompts[1][0].content,/pendingCreatorCanRead/);
 }
});

test('limited follow-up visibility instructions retain the event and distinguish the actual handler from peers',async()=>{
 const first='社员提交图片。归档前全员可见，组长归档后仅提交人和组长可见。不能重复归档。\n提交人和所有组长都可以查看';
 const resolve=(...changes)=>trialAudience({id:'space.llm.rules',sources:[{kind:'user_stated',text:first},...changes.map(text=>({kind:'feedback',text}))]});
 const narrow='改为归档后仅提交人和实际归档的组长可见，已有记录也照此执行，其余规则不变。';
 const wide='改成归档后只有提交人和全体组长可以查看。';
 assert.equal(resolve().otherReviewer,true);assert.equal(resolve(narrow).otherReviewer,false);
 assert.equal(resolve(narrow,'把标题改短些').otherReviewer,false);
 assert.equal(resolve(narrow,wide).otherReviewer,true);assert.equal(resolve(narrow,wide).rejectRepeat,true);
 assert.equal(resolve(narrow,wide).event,'归档');assert.equal(resolve(narrow,wide).reviewer,'组长');
 for(const text of ['归档后仅提交人和实际归档的组长可见，除非已撤销。','归档后仅提交人和实际归档的组长可见吗？','归档后仅提交人和所有组长可见，归档后仅提交人和实际归档的组长可见。'])assert.equal(resolve(text).ambiguous,true);
 const {inferComposableChange}=await import('../server/core/composable-change.mjs');let prompt;
 const currentRules=example().rules;
 await inferComposableChange({space:{id:'space.llm.rules'},currentRules,text:narrow,modelClient:{chat:async messages=>{prompt=messages[0].content;return {content:JSON.stringify({rules:currentRules})};}}});
 for(const key of ['holderField','wholeRoles','authorField','roleWhen'])assert.ok(prompt.includes(key));
});

test('the first turn separates cross-person exposure from personal defaults without forcing the chosen answer back to questions',async()=>{
 const calls=[];const intake=withUnifiedIntake({modelClient:{async chat(m){calls.push(m);return {content:JSON.stringify({decisions:[{source:'共创墙',text:'谁能发布？',options:['大家都能发布并查看','仅负责人发布，成员查看'],reason:'大家都能参与。'}]})};}},prepareIntake:async()=>({fallback:true})},{contractFirst:true});
 const result=await intake.prepareIntake({text:'我想做个共创墙。'});
 assert.equal(result.questions?.length,1);assert.equal(calls.length,1);
 const prompt=calls[0][0].content;assert.match(prompt,/cross-person access/i);assert.match(prompt,/personal tool/i);
 assert.doesNotMatch(prompt,/Do not ask about ordinary fields, presentation or who clicks/);
 const answered=await run('做个分享板。',example({own:false}),privateChoice);
 assert.doesNotMatch(answered.prompts.at(-1)[0].content,/cross-person access/i);
});

test('a complete table read map has one unambiguous placement, never override or guess a missing entry',async()=>{
 const personal=example({published:true});const readers=personal.rules.tables[0].read;delete personal.rules.tables[0].read;
 const input='我要一个自用记录本。';
 const map={entries:readers};
 const ok=await run(input,{...personal,read:map});assert.equal(ok.built.validation?.ok,true);assert.equal(ok.count,1);
 assert.deepEqual(ok.built.meta.rules.tables[0].read,readers);
 for(const read of [{}, {other:readers}, {entries:[]}, {entries:['别人']}, {entries:readers,other:readers}])assert.ok((await run(input,{...personal,read})).built.fallback);
 assert.ok((await run(input,{...example({published:true}),read:map})).built.fallback);
});

test('immediate viewing with a time adverb still tests a named peer and rejects a different audience',async()=>{
 const model=example({published:true});
 const ok=await run('社员写一句话，提交后所有社员都能立即看到。',model);
 assert.equal(ok.built.meta?.coverageAudit.audience?.immediate,true);
 assert.ok((await run('社员写一句话，提交后所有组长都能立即看到。',model)).built.fallback);
});

test('unrestricted readers may be named before the create action, but a personal or negative qualifier never implies universal sharing',async()=>{
 const {audienceExpectation}=await import('../server/core/rdl-v2/audience-expectation.mjs');
 const choice='任何打开页面的人都能立即发言并看到全部发言';
 const ok=await run('我想做一个交流板。',example({own:false,published:true}),choice);
 assert.equal(ok.built.meta?.coverageAudit.audience?.immediate,true);
 for(const text of ['任何人都能立即发言并看到全部自己的发言','任何人都能立即发言但不能看到全部内容','任何人都能立即提交，只有本人可见','所有人都能立即看到自己的记录']){
  const result=audienceExpectation(text);assert.ok(!result||result.ambiguous||result.kind!=='immediate-visibility',text);
 }
});
