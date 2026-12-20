import assert from 'node:assert/strict';
import test from 'node:test';
import {currentIntakeChoices} from '../ui/shared/conversation-content.js';
import {firstLinkedAction,projectUnderstanding} from '../ui/studio/trial-guide.js';

const basis={revision:2,hash:'v2'};
const question={requestId:'ask',status:'intake-clarification',result:{intake:{schema:'aisep-hci-initial-intake/1',projectId:'p',requestId:'ask',confirmedByRequestId:'reply',
  questions:[{id:'q1',options:[{text:'按月',id:'x'}],recommendation:{optionId:'x'}},{id:'q2'}]}}};
const answer={requestId:'reply',intakeRequestId:'ask',status:'prototype',answers:[{questionId:'q2',text:'甲、乙两人'},{questionId:'q1',text:'按周'}],result:{readiness:{working:basis}}};
test('only project and version bound answers appear in question order, never defaults or a new draft',()=>{
 const choices=(turns,project='p',working=basis)=>currentIntakeChoices(turns,project,working);
 assert.deepEqual(choices([question,answer,{status:'running'}]),['按周','甲、乙两人']);
 for(const turns of [[question],[answer],[answer,question],[question,{...answer,status:'failed'}],
    [question,{...answer,intakeRequestId:'old'}],[question,{...answer,requestId:'new'}],
    [question,{...answer,answers:[{questionId:'other',text:'错题'}]}],
    [question,{...answer,answers:[answer.answers[0],answer.answers[0]]}]]) assert.deepEqual(choices(turns),[]);
 assert.deepEqual(choices([question,answer],'p2'),[]);
 for(const basis of [{hash:'v2',revision:3},{hash:'v3',revision:2},{}])assert.deepEqual(choices([question,answer],'p',basis),[]);
});

test('the first step identifies one authorized top-level creator, with no row action, hidden role or ambiguous fallback',()=>{
 const id='action.rules.open',op={id,name:'登记',allowedRoles:['editor'],inputs:[]};
 const source={roleId:'editor',commands:[op],composableRules:true,linkedRecords:{tables:[{create:[{actionId:id}],links:[]}]}};
 assert.equal(firstLinkedAction(source),op);
 assert.equal(firstLinkedAction({...source,mode:'persona',persona:{roleIds:['editor']}}),op);
 for(const data of [{...source,mode:'persona',persona:{roleIds:[]}},{...source,roleId:'reader'},{...source,commands:[]},{...source,composableRules:false},
   {...source,linkedRecords:{tables:[...source.linkedRecords.tables,{links:[{actionId:id}]}]}},
   {...source,commands:[op,{...op,id:'second'}],linkedRecords:{tables:[{create:[{actionId:id},{actionId:'second'}],links:[]}]}}]) assert.equal(firstLinkedAction(data),null);
});

test('signed-in users never get a shortcut to a guest credential form',()=>{
 const op={id:'action.rules.register',name:'注册',allowedRoles:[],inputs:[{id:'pw',name:'口令'}]};
 const t={roleId:'role.member',commands:[op],composableRules:true,linkedRecords:{tables:[{create:[{actionId:op.id}],links:[]}]}};
 assert.equal(firstLinkedAction(t),null);assert.equal(firstLinkedAction({...t,roleId:null}),op);
});

test('a public device operation with a passcode is not an account form, even when the action key is register',()=>{
 const id='action.rules.register';
 const trial={roleId:'role.member',composableRules:true,linkedRecords:{tables:[{create:[{actionId:id}],links:[]}]}};
 for(const name of ['注册设备','Register device','登录现场记录']){
  const op={id,name,allowedRoles:[],inputs:[{id:'passcode',name:'设备口令'}]};
  assert.equal(firstLinkedAction({...trial,commands:[op]}),op,name);
 }
});

test('public account forms follow effective trial roles, including assigned guests and persona inputs',()=>{
 const id='action.rules.open';
 for(const name of ['注册账号','登录','Register account','Sign in']){
  const op={id,name,allowedRoles:[],inputs:[{id:'password',name:'试用密码'}]};
  const trial={commands:[op],composableRules:true,roleId:null,linkedRecords:{tables:[{create:[{actionId:id}],links:[]}]}};
  assert.equal(firstLinkedAction({...trial,roleId:'member'}),null,name);
  assert.equal(firstLinkedAction({...trial,mode:'persona',persona:{roleIds:['member']}}),null,name);
  assert.equal(firstLinkedAction({...trial,roleId:'visitor',roles:[{id:'visitor',name:'游客'}]}),op,name);
  assert.equal(firstLinkedAction({...trial,mode:'persona',persona:{roleIds:[]}}),op,name);
 }
});

test('member and guest descriptions agree with public business actions and account-only forms',()=>{
 const make=(name,roles=[{id:'member',name:'成员'}],roleId='member')=>{
  const op={id:'action.rules.register',name,allowedRoles:[],inputs:[{id:'passcode',name:'试用口令'}]};
  const trial={mode:'role',working:basis,roleId,roles,commands:[op],queries:[{name:'登记记录',allowedRoles:[]}],composableRules:true,
    linkedRecords:{tables:[{create:[{actionId:op.id}],links:[]}]}};
  return projectUnderstanding(trial,basis,{locale:'zh-CN',narrative:text=>text}).rows;
 };
 for(const roleId of ['member',null]){
  const rows=make('注册设备',undefined,roleId);
  assert.match(rows.find(r=>r.label==='成员').text,/注册设备/);
  assert.match(rows.find(r=>r.label==='游客').text,/注册设备/);
  const accounts=make('注册账号',undefined,roleId);
  assert.doesNotMatch(accounts.find(r=>r.label==='成员').text,/注册账号/);
  assert.match(accounts.find(r=>r.label==='游客').text,/注册账号/);
 }
 const named=make('注册账号',[{id:'guest',name:'游客'},{id:'member',name:'成员'}]);
 assert.equal(named.filter(r=>r.label==='游客').length,1);
 assert.match(named.find(r=>r.label==='游客').text,/注册账号/);
});
