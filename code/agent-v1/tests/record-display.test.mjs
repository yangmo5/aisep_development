import {test} from 'node:test';import assert from 'node:assert/strict';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {linkedGroups} from '../ui/studio/linked-records.js';
const text='登记家电的型号和送修日期，记录每次检查情况和经手人。';
function servicePlan(){
 return {title:'检测登记',summary:'按家电登记检测情况',roles:['技师'],tables:[
  {key:'units',label:'家电',fields:[{key:'name',label:'型号',type:'text'},{key:'received',label:'送修日期',type:'date'},
   {key:'creator',label:'登记人',type:'text'},{key:'operator',label:'经手人',type:'text',default:''}]},
  {key:'checks',label:'检测单',fields:[{key:'origin',label:'送修设备',type:'text'},{key:'note',label:'检测记录',type:'text'}]}],
 actions:[{key:'save',label:'登记家电',inputs:[{key:'name',type:'text',label:'型号'},{key:'received',type:'date',label:'送修日期'}],effects:[{op:'insert',table:'units',values:{name:'name',received:'received',creator:'actorId'}}]},
 {key:'check',label:'检测',inputs:[{key:'unit',type:'text',label:'送修对象',ref:'units'},{key:'remark',type:'text',label:'检测记录'}],effects:[
 {op:'update',table:'units',where:'id == unit',set:{operator:'actorId'}},{op:'insert',table:'checks',values:{origin:'unit',note:'remark'}}]}],
 examples:[{name:'检测设备',steps:[{actor:'a',action:'save',input:{id:'u1',name:'X',received:'2030-01-01'},expect:'allowed'},{actor:'b',action:'check',input:{id:'r1',unit:'u1',remark:'完成'},expect:'allowed'}]}]};
}
function setup(t,plan=servicePlan()){
 const {space,diagnostics}=compileDraft(compileComposableRules(text,plan).draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('record-display-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir);let n=0;
 const cmd=body=>{const {revision,version}=read();return updatePrototypeTrial(dir,{},{version,expectedRevision:revision,requestId:'k'+(++n),...body})};
 const act=(name,data)=>{const r=cmd({kind:'command',actionId:'action.rules.'+name,input:Object.fromEntries(Object.entries(data).map(([k,v])=>[`rules.${name}.${k}`,v]))});assert.equal(r.last.status,'allowed')};
 return {read,act,cmd};
}
test('only the selected source key is bound for display; assigned people are people even after an update',t=>{
 const {act,read,cmd}=setup(t);const first='be21ab81-e3f0-4123-a764-2541c5f737a1';
 act('save',{id:first,name:'冷风机',received:'2030-01-01'});act('save',{id:'u2',name:'冷风机',received:'2030-02-01'});
 cmd({kind:'role',roleId:'role.r1',participant:2});act('check',{id:'s1',unit:first,remark:'trial.person.2.role.r1'});
 const [master,child]=read().linkedRecords.tables;
 assert.deepEqual(child.references,[{column:'origin',queryId:'query.rules.units'}]);assert.equal(child.rows[0].origin,first);
 assert.equal(master.actorColumn,'creator');assert.deepEqual(master.peopleColumns,['creator','operator']);
 assert.equal(master.owners[master.rows[0].operator].number,2);assert.equal(master.owners[master.rows[0].creator].number,1);
 assert.equal(child.peopleColumns,undefined);assert.equal(child.rows[0].note,'trial.person.2.role.r1');
});
test('a freely editable string is not turned into a reference or a person by a coincidental ID match',t=>{
 const plan=servicePlan();plan.actions[1].effects[1].values.origin='remark';plan.actions[1].effects[0].set.operator='remark';
 const {read}=setup(t,plan);const [a,b]=read().linkedRecords.tables;
 assert.equal(b.references,undefined);assert.ok(!a.peopleColumns?.includes('operator'));
});
test('record search uses the displayed relation value but returns the child with its original key',()=>{
 const rows=[{id:'c1',origin:'hidden-id',note:'蓝'},{id:'c2',origin:'else',note:'红'}];
 const table={rows,key:'id',columns:['id','origin','note'],autoKey:true,caption:(column,v)=>column==='origin'?(v==='hidden-id'?'春日奖':'秋日奖'):v};
 assert.deepEqual(linkedGroups(table,'春日').rows,[rows[0]]);assert.equal(linkedGroups(table,'hidden-id').total,0);assert.deepEqual(linkedGroups(table,'蓝').rows,[rows[0]]);
});

import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../server/requirements/space/hci/projection.mjs';
import {recordColumns} from '../server/requirements/space/hci/record-columns.mjs';
import {linkedCaptions,pickerDetails} from '../ui/studio/record-captions.js';
const zh=(a,b)=>a;
test('a relation stays a relation when its source is not available to the reader; do not publish a second table or key',()=>{
  const {space}=compileDraft(compileComposableRules(text,servicePlan()).draft);
  const child={queryId:'query.rules.checks',columns:['id','origin','note'],key:'id',rows:[{id:'c',origin:'internal-key',note:'原始数据'}]};
  recordColumns(chooseWorkingCandidate(buildCandidates(space),space),[child],new Map());assert.deepEqual(child.references,[{column:'origin'}]);
  const caption=linkedCaptions([child],()=>assert.fail('invisible query'),String,'当前不可见',zh);
  assert.equal(caption(child,'origin','internal-key'),'当前不可见');assert.equal(caption(child,'note','internal-key'),undefined);
});
test('only a consistently stored actor can be an author, including on a single table without a known sample identity',()=>{
  const plan=servicePlan();plan.actions[1].effects[0].set.operator='remark';
  const view=()=>{
    const {space}=compileDraft(compileComposableRules(text,plan).draft);
    const table={queryId:'query.rules.units',columns:['id','name','creator','operator'],key:'id',actorColumn:'creator',rows:[],owners:{}};
    recordColumns(chooseWorkingCandidate(buildCandidates(space),space),[table],new Map());return table;
  };
  const tab=view();assert.deepEqual(tab.peopleColumns,['creator']);
  assert.equal(linkedCaptions([tab],()=>{},String,'当前不可见',zh)(tab,'creator','missing'),'当前不可见');
  plan.actions[1].effects[0].set.creator='remark';const mixed=view();
  assert.ok(!mixed.actorColumn);assert.equal(mixed.peopleColumns,undefined);
});
test('name collisions use a distinguishing business value from the authorized rows and never copy actor, reference, pending or private data',()=>{
  const fields=[['name','比赛名称'],['account','手机'],['actor','经办人'],['src','来源编号'],['day','发布日期'],['start','公布时间（HH:mm）','integer']];
  const q={columns:fields.map(([id,name,type='text'])=>({id,name,type}))};
  const parent={queryId:'p',autoKey:true,key:'id',columns:['id',...fields.map(f=>f[0])],references:[{column:'src',queryId:'p2'}],peopleColumns:['actor'],rows:[0,1].map(i=>({id:'a'+i,name:'四强赛',account:'188'+i,src:'raw-ref-'+i,actor:'person'+i,day:'2030-05-10',start:900+i*60}))};
  const child={queryId:'c',references:[{column:'origin',queryId:'p'}]};
  const read=(view,value='a0')=>linkedCaptions([child,view],()=>q,String,'不可见',zh)(child,'origin',value);
  assert.match(read(parent),/四强赛.*15:00/);assert.match(read(parent,'a1'),/四强赛.*16:00/);
  assert.doesNotMatch(read(parent),/raw-ref|person|188/);assert.equal(read(parent,'missing'),'不可见');
  assert.doesNotMatch(read({...parent,pendingValues:[{key:'a0',columns:['start']}]}),/15:00|raw-ref|person|188/);
  assert.equal(read({...parent,rows:[]}), '不可见');
});

test('a long reference option retains the distinguishing amount next to person and duration',()=>{
  const list=['姓名','总分钟数','带方言','补贴','合计（元）'].map((name,i)=>({name,type:i?'integer':'text'}));
  assert.deepEqual(pickerDetails(list),[list[0],list[1],list[4]]);
});
