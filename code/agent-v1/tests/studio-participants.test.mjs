import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {savePrototypeComparison,readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {trustedActorDraft} from './helpers/trusted-actor-draft.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

function setup(t,modify=()=>{}) {
  const dir=createTempDir('trial-people-');t.after(()=>removeTempDir(dir));
  const draft=trustedActorDraft();
  draft.scenarios[0].steps.forEach((s,i)=>s.expect={status:i===1?'denied':'allowed',...(i===1?{worldUnchanged:true}:{})});
  const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
  const preview=structuredClone(space); modify(preview);
  savePrototypeComparison(dir,'review',space,preview);
  const target={comparison:'review',side:'new'};
  const get=()=>readPrototypeTrial(dir,target);
  const send=(payload,current=get())=>updatePrototypeTrial(dir,target,{version:current.version,expectedRevision:current.revision,requestId:randomUUID(),...payload});
  return {get,send,dir};
}
const vote=(result,other={})=>({kind:'command',actionId:'action.review.vote',input:{'input.reviewerId':'irrelevant','input.result':result},...other});
const switchTo=participant=>({kind:'role',roleId:'role.reviewer',participant});
test('independent reviewers share a world, retain private forms, and replay checks without saving trial data',t=>{
  const {get,send,dir}=setup(t);
  const files=()=>fs.readdirSync(dir,{recursive:true});const before=files();
  const first=get();assert.deepEqual(first.participants.map(p=>p.number),[1,2]);
  assert.equal(first.flowCheck.status,'passed');assert.deepEqual(first.flowCheck.scenarios[0].steps.map(s=>[s.status,s.changed]),[['allowed',true],['denied',false],['allowed',true]]);
  assert.deepEqual(files(),before);assert.equal(first.revision,0);
  const result=send(vote('yes',{requestId:'vote-a'}));
  const denied=send(vote('again',{actorId:'other'}));assert.equal(denied.last.status,'denied');assert.equal(denied.worldHash,result.worldHash);
  const second=send(switchTo(2));assert.equal(second.participant,2);assert.deepEqual(second.history,[]);assert.deepEqual(second.inputs,{});assert.equal(second.last,null);
  assert.throws(()=>send(vote('yes',{requestId:'vote-a'}),first),{code:'TRIAL_REQUEST_CONFLICT'});
  assert.throws(()=>send(vote('late'),denied),{code:'TRIAL_STALE'});
  assert.throws(()=>send(vote('wrong',{participant:1})),{code:'TRIAL_ROLE_STALE'});
  assert.throws(()=>send(switchTo(9)),{code:'TRIAL_PARTICIPANT_UNKNOWN'});
  assert.equal(get().worldHash,result.worldHash);
  assert.equal(send(vote('no')).last.status,'allowed');assert.equal(get().participant,2);
  const restored=send(switchTo(1));assert.equal(restored.inputs['action.review.vote']['input.result'],'again');assert.equal(restored.history.length,2);
  const rows=send({kind:'query',queryId:'query.review.votes'}).last.rows;
  assert.equal(new Set(rows.map(r=>r.author)).size,2);assert.deepEqual(rows.map(r=>r.result).sort(),['no','yes']);
  send(switchTo(2));const reset=send({kind:'reset'});assert.equal(reset.participant,1);assert.equal(reset.worldHash,first.worldHash);
  assert.deepEqual(send(switchTo(2)).inputs,{});
});
test('a declared success that is denied stops the readiness claim without touching the trial',t=>{
  const {get}=setup(t,space=>{space.trajectories[0].steps[2].actorId='reviewer.alpha';});
  const data=get();assert.equal(data.flowCheck.status,'failed');assert.equal(data.flowCheck.scenarios[0].steps.at(-1).reason,'expectation');
  assert.equal(data.history.length,0);assert.equal(data.revision,0);
});

// A second domain uses unrelated names and a query alias. Relationships must
// follow the RDL expression graph, including the actual key comparison.
function linkedPlan(){
  const ref=id=>({op:'field',id}),get=(name,fieldId)=>({op:'get',record:{op:'variable',name},fieldId});
  const text=id=>({id,valueType:{kind:'text'}});
  const exists=id=>({op:'some',collection:ref('store'),as:'x',predicate:{op:'compare',operator:'eq',left:get('x','code'),right:ref(id)}});
  const add=(id,child)=>({id,allowedRoles:['clerk'],inputFields:[text('id'),text('description'),...(child?[text('ticket')]:[])],
    guard:{op:'all',args:[{op:'not',arg:exists('id')},...(child?[exists('ticket')]:[])]},
    effects:[{fieldId:'store',value:{op:'concat',left:ref('store'),right:{op:'list',items:[{op:'record',fields:{code:ref('id'),origin:child?ref('ticket'):{op:'literal',value:''},note:ref('description'),operator:{op:'actorId'}}}]}}}]});
  const query={id:'jobs',allowedRoles:[],inputFields:[],source:ref('store'),businessKey:{columns:['ticketNo']},rowVariable:'j',projection:{op:'record',fields:{ticketNo:get('j','code'),original:get('j','origin'),notes:get('j','note'),operator:get('j','operator')}}};
  return {queryModule:{queries:[query]},model:{actions:[add('open',false),add('followUp',true)]}};
}
test('ticket follow-ups use projected aliases and mandatory key equality, never input order or optional conditions',async()=>{
  const {planLinkedRecords}=await import('../server/requirements/space/hci/linked-records.mjs');
  const candidate=linkedPlan();
  const [p]=planLinkedRecords(candidate);
  assert.equal(p.key,'ticketNo');assert.equal(p.parent,'original');assert.equal(p.actorColumn,'operator');
  assert.equal(p.links[0].inputId,'ticket');assert.equal(p.links[0].actionId,'followUp');
  assert.deepEqual(p.create.map(a=>[a.actionId,a.inputId]),[['open','id'],['followUp','id']]);
  candidate.model.actions[1].guard.op='any';
  assert.equal(planLinkedRecords(candidate)[0].links.length,0);
  candidate.queryModule.queries[0].businessKey.columns.push('notes');
  assert.equal(planLinkedRecords(candidate).length,0);
});

test('an anonymous outsider can still exercise an expected refusal without a named participant',t=>{
  const {get}=setup(t,space=>{
    const [step]=space.trajectories[0].steps;delete step.actorRolesByAction;
    Object.assign(step,{actorRoles:[],actorId:'visitor',expect:{status:'denied',worldUnchanged:true}});
    space.trajectories[0].steps=[step];
  });
  const c=get().flowCheck;assert.equal(c.status,'passed');assert.equal(c.scenarios[0].steps[0].changed,false);
});
test('more than two contributors, explicit multi-role gaps and missing expectations remain distinguishable',t=>{
  const {get}=setup(t,space=>{
    const steps=space.trajectories[0].steps;
    steps.push({...steps[2],id:'step.third',actorId:'reviewer.gamma'});
  });
  assert.deepEqual(get().participants.map(p=>p.number),[1,2,3]);assert.equal(get().flowCheck.status,'passed');
  const {get:unchecked}=setup(t,space=>{delete space.trajectories[0].steps[0].expect;});
  assert.equal(unchecked().flowCheck.status,'unchecked');
  const {get:blocked}=setup(t,space=>{
    space.base.model.roles.push({...space.base.model.roles[0],id:'role.observer',name:'Observer'});
    const first=space.trajectories[0].steps[0];delete first.actorRolesByAction;first.actorRoles=['role.reviewer','role.observer'];
  });
  assert.equal(blocked().flowCheck.status,'failed');
});
test('linked presentation keeps query order, pagination, searchable children and disconnected references separate',async()=>{
  const {linkedGroups}=await import('../ui/studio/linked-records.js');
  const rows=Array.from({length:21},(_,n)=>({key:n+1,origin:null,note:`Job ${n+1}`}));
  rows.push({key:22,origin:13,note:'Follow-up'}, {key:23,origin:42,note:'Unrelated'});
  const table={key:'key',parent:'origin',rows,columns:['key','origin','note']};
  assert.equal(linkedGroups(table).rows.length,20);assert.equal(linkedGroups(table).rows[0].key,21);
  assert.equal(linkedGroups(table,'',5).rows[0].key,1);
  assert.equal(linkedGroups({...table,ordered:true}).rows[0].key,1);
  assert.equal(linkedGroups(table,'follow-UP').rows[0].key,13);
  assert.equal(linkedGroups(table,'unrelated').total,0);
  assert.equal(linkedGroups(table).unlinked,1);
  assert.equal(linkedGroups(table,'Job 13').unlinked,1);
  assert.equal(linkedGroups({...table,rows:rows.slice(0,-1)},'',1).unlinked,0);
});

test('a filtered child query is paired only with a verified parent link on the same child column',async()=>{
  const {planLinkedRecords}=await import('../server/requirements/space/hci/linked-records.mjs');
  const c=linkedPlan();const [parent]=c.queryModule.queries;
  const notes=structuredClone(parent);notes.id='notes';notes.source.id='annotations';
  notes.inputFields=[{id:'lookup',valueType:{kind:'text'}}];
  notes.predicate={op:'compare',operator:'eq',left:notes.projection.fields.original,right:{op:'field',id:'lookup'}};
  c.queryModule.queries.push(notes);
  const child=c.model.actions[1];child.effects[0].fieldId='annotations';child.effects[0].value.left.id='annotations';
  child.guard.args[0].arg.collection.id='annotations';
  const [plan]=planLinkedRecords(c);
  assert.equal(plan.related[0].queryId,'notes');assert.equal(plan.related[0].filter,'lookup');
  assert.equal(plan.related[0].parent,'original');assert.equal(plan.related[0].create[0].actionId,'followUp');
  notes.predicate.left=notes.projection.fields.notes;
  assert.deepEqual(planLinkedRecords(c)[0].related,[]);
});

test('actor aliases do not replace a literal business value equal to the participant name',t=>{
  const {get}=setup(t,space=>{
    const step=space.trajectories[0].steps[0];
    step.input['input.result']=step.actorId;
    const action=space.base.model.actions[0];
    action.guard={op:'all',args:[action.guard,{op:'compare',operator:'eq',left:{op:'field',id:'input.result'},
      right:{op:'literal',valueType:{kind:'text'},value:step.actorId}}]};
    step.expect.state={'field.review.votes':[{author:step.actorId,result:step.actorId}]};
    space.trajectories[0].steps=[step];
  });
  assert.equal(get().flowCheck.status,'passed');
});

test('automatic identifiers yield to every extra business constraint, including exclusions',async()=>{
  const {planLinkedRecords}=await import('../server/requirements/space/hci/linked-records.mjs');
  const c=linkedPlan(),a=c.model.actions[0];
  const q=c.queryModule.queries[0];q.projection.fields.ticketNo.fieldId='jobId';
  a.guard.args[0].arg.predicate.left.fieldId='jobId';
  const row=a.effects[0].value.right.items[0].fields;row.jobId=row.code;delete row.code;
  assert.equal(planLinkedRecords(c)[0].create[0].auto,true);
  a.guard.args.push({op:'not',arg:{op:'compare',operator:'eq',left:{op:'field',id:'id'},right:{op:'literal',value:'reserved'}}});
  assert.equal(planLinkedRecords(c)[0].create[0].auto,false);
});

test('conversation never claims a successful check for an unverified collection or a failed trial',async()=>{
  const {studioReply}=await import('../ui/shared/conversation-content.js');
  const reply=(status,locale)=>studioReply({status:'prototype',result:{meta:{collection:{layout:'board'}},readiness:{status}}},locale);
  assert.doesNotMatch(reply('unchecked','zh-CN'),/做好|通过/);
  assert.doesNotMatch(reply('unchecked','en'),/ready|passed/);
  assert.match(reply('failed','zh-CN'),/没跑通/);
  assert.match(reply('passed','en'),/ready/);
});

test('Studio chat keeps the request and a localized outcome while raw Harness text remains in engineering details',async()=>{
  const {engineeringMessage}=await import('../ui/shared/conversation-content.js');
  const status=(status,lang)=>engineeringMessage({type:'run_finished',payload:{executor:'deepseek',status}},lang);
  assert.equal(engineeringMessage({type:'assistant_message',payload:{executor:'deepseek',text:'## Harness details\nbaseline output'}},'zh-CN'),null);
  assert.equal(engineeringMessage({type:'user_message',payload:{text:'门槛调高一点'}},'zh-CN').text,'门槛调高一点');
  assert.match(status('completed','zh-CN').text,/验收/);assert.doesNotMatch(status('completed','zh-CN').text,/验收通过|已验收/);
  assert.match(status('failed','en').text,/failed/i);assert.match(status('stopped','zh-CN').text,/停止/);
  assert.equal(engineeringMessage({type:'assistant_message',payload:{text:'How many rooms?'}},'en').text,'How many rooms?');
});

test('condensed roster choices select the displayed verifier and keep the current identity after filtering',async()=>{
 const {populateParticipants}=await import('../ui/studio/trial-caption.js');
 const data={roleId:'role.member',participant:7,surface:{plan:{kind:'roster',slots:[{capacity:2}]},rows:[]},
  roles:['owner','member','verifier'].map(k=>({id:'role.'+k,name:k})),participants:[{roleId:'role.owner',number:1},...Array.from({length:32},(_,i)=>({roleId:'role.member',number:i+1})),{roleId:'role.verifier',number:1}]};
 const shown=[],select={append(o){shown.push(o.value);},addEventListener(k,fn){this.change=fn;}};let chosen;
 const old=globalThis.Option;try{globalThis.Option=class{constructor(text,value){this.value=value}};
 populateParticipants(select,data,null,{locale:'en'},value=>chosen=value);assert.ok(shown.includes('role.member#7'));assert.ok(!shown.includes('role.member#6'));
 select.selectedIndex=shown.indexOf('role.verifier');select.change();assert.deepEqual(chosen,{kind:'role',roleId:'role.verifier',participant:1});
 }finally{if(old)globalThis.Option=old;else delete globalThis.Option;}
});
