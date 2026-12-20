import test from 'node:test';
import assert from 'node:assert/strict';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const basic='登记样品，记录名称和数量。';
function fixture(t,{text=basic,label='样品编号',check,copy=false,extra=[]}={}){
 const business=[{key:'name',type:'text',label:'名称'},...extra.map((label,i)=>({key:'code'+i,type:'text',label}))];
 const plan={title:'样品登记',summary:'按名称登记样品',
   tables:[{key:'samples',label:'样品',fields:business}],
   actions:[{key:'save',label:'登记',inputs:[{key:'id',type:'text',label},...business],
    checks:check?[{when:check,message:'编号不符合要求'}]:[],
    effects:[{op:'insert',table:'samples',values:Object.fromEntries(business.map(f=>[f.key,copy&&f.key==='name'?'id':f.key]))}]}],
   examples:[{name:'登记一项',steps:[{action:'save',input:{id:'LONG1',...Object.fromEntries(business.map(f=>[f.key,'同名']))},expect:'allowed'}]}]};
 const {draft}=compileComposableRules(text,plan),{space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('business-keys-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir),trial=read();let seq=0;
 const write=(id,name)=>{const {revision,version}=read();return updatePrototypeTrial(dir,{},{version,expectedRevision:revision,requestId:`add.${++seq}`,kind:'command',actionId:'action.rules.save',input:{'rules.save.id':id,'rules.save.name':name}})};
 const managed=trial.commands[0].inputs.filter(f=>f.managed).map(f=>f.id);
 assert.equal(trial.linkedRecords.tables[0].create[0].auto,managed.includes('rules.save.id'));
 return {managed,read,write};
}

test('plain surrogate key plus nonblank gets generated; neither an explicit input nor a separate business number gets lost',t=>{
 for(const options of [{},{check:'nonBlank(id)'},{label:'批次ID',extra:['批次编号']},{label:'ID',extra:['凭证号','车辆编号']}]){
   assert.deepEqual(fixture(t,options).managed,['rules.save.id']);
 }
 for(const options of [{text:'每件样品填写样品编号和名称。'},{label:'样品代码'},{text:'I enter the sample ID and name.',label:'Sample ID'},
   {text:'每批有批次ID和批次编号',label:'批次ID',extra:['批次编号']},{label:'名称'},{copy:true},{check:'textLength(id) == 5'},
   {text:'单号按纸面填，两条记录不能重号。'},{text:'用登记号查询。'}])assert.deepEqual(fixture(t,options).managed,[],JSON.stringify(options));
});

test('automatic entry does not remove original validation, overwrite duplicate IDs, or hide an existing manual number',t=>{
 const {write,read,managed}=fixture(t,{check:'nonBlank(id)'});assert.deepEqual(managed,['rules.save.id']);
 assert.equal(write('','空编号').last.status,'denied');const one=write('S-A1','旧单');assert.equal(one.last.status,'allowed');
 assert.equal(read().linkedRecords.tables[0].rows[0].id,'S-A1');assert.equal(read().linkedRecords.tables[0].autoKey,false);
 const repeat=write('S-A1','另一单');assert.equal(repeat.last.status,'denied');assert.equal(repeat.worldHash,one.worldHash);
});

test('explicit business inputs and incidental master keys are scoped separately',t=>{
 for(const [text,label,extra] of [['登记试样，填写批次编号。','批次ID',['批次编号']],['每笔填写送货单号和取货单号。','ID',['送货单号','取货单号']],['登记房号。','备案编号',['房号']],['No exports. Enter a tracking code.','ID',['Tracking code']]]){
  assert.deepEqual(fixture(t,{text,label,extra}).managed,['rules.save.id'],text);
 }
 for(const text of ['按条形码找样品。','车牌用来查找。','Enter a reference for each order.','每件填写批次编号和ID。']){
  assert.deepEqual(fixture(t,{text,label:'ID',extra:['批次编号']}).managed,[],text);
 }
});
