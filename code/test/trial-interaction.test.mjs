import {test} from 'node:test';
import assert from 'node:assert/strict';
import {trialRoleChoices,trialRoleName} from '../agent-v1/ui/shared/trial-roles.js';
import {linkedGroups} from '../agent-v1/ui/studio/linked-records.js';
import * as linked from '../agent-v1/server/requirements/space/hci/linked-records.mjs';
import {createPrototypeSelection} from '../agent-v1/ui/studio/prototype-presentation.js';
const data={mode:'role',roles:[{id:'a',name:'Operator'}],roleId:'a',commands:[{id:'submit',allowedRoles:['a']}],queries:[]};
test('only a real public operation makes an unassigned actor a guest',()=>{
 assert.deepEqual(trialRoleChoices(data).map(r=>r.id),['a']);
 const cn={locale:'zh-CN'}, available={...data,queries:[{allowedRoles:[]}]};
 assert.equal(trialRoleName(trialRoleChoices(available)[0],cn),'游客');
 assert.equal(trialRoleName(trialRoleChoices(data,{kind:'role',roleId:null})[0],cn),'未分配角色');
 assert.deepEqual(trialRoleChoices({...data,roleId:null}).map(r=>r.id),[null,'a']);
});
test('visible business keys can be searched, including a zero and a grouped record',()=>{
 const table={key:'ticket',parent:'parent',columns:['ticket','parent','title'],rows:[{ticket:0,title:'hello'},{ticket:'abc123',parent:0,title:'reply'}]};
 assert.equal(linkedGroups(table,'abc123').rows[0]?.ticket,0);
 assert.equal(linkedGroups(table,'0').rows[0]?.ticket,0);
 assert.equal(linkedGroups(table,'hi').rows.length,0);
});
function servicePlan(mode){
 const ref=id=>({op:'field',id}),get=(name,fieldId)=>({op:'get',record:{op:'variable',name},fieldId}),eq=(left,right)=>({op:'compare',operator:'eq',left,right});
 const lookup={collection:ref('tickets'),as:'x',predicate:eq(get('x','no'),ref('input'))};
 const phase=eq({op:'get',record:{op:'only',collection:{op:'filter',...lookup}},fieldId:'state'},{op:'literal',value:'waiting'});
 if(mode==='other')phase.left.record.collection.collection=ref('others');
 const guard={op:'all',args:[{op:'some',...lookup},mode==='optional'?{op:'any',args:[phase,{op:'literal',value:true}]}:phase]};
 const action={id:'ship',allowedRoles:['a'],inputFields:[{id:'input'}],guard,effects:[{fieldId:'tickets',value:{op:'map',collection:ref('tickets'),as:'y',value:{op:'if',condition:eq(get('y','no'),ref('input')),then:{op:'record',fields:{no:get('y','no'),state:{op:'literal',value:'sent'}}},else:{op:'variable',name:'y'}}}}]};
 const query={id:'all',allowedRoles:[],inputFields:[],businessKey:{columns:['ticket']},source:ref('tickets'),rowVariable:'q',projection:{op:'record',fields:{ticket:get('q','no'),phase:get('q','state')}}};
 return linked.planLinkedRecords({queryModule:{queries:[query]},model:{actions:[action]}})[0].links[0];
}
test('row actions follow only mandatory tests on the same record and projected column',()=>{
 assert.deepEqual(servicePlan().conditions,[{column:'phase',operator:'eq',value:'waiting'}]);
 assert.equal(servicePlan('optional').conditions,undefined);
 assert.equal(servicePlan('other').conditions,undefined);
});
test('keyboard selection consumes Enter without executing a button and Escape returns to trial',()=>{
 const handlers={},root={dataset:{},addEventListener:(type,cb)=>handlers[type]=cb};let picked='',prevented=false;
 const s=createPrototypeSelection({root,resolve:id=>id,onSelect:id=>picked=id});s.setActive(true);
 handlers.keydown({target:{dataset:{prototypeElement:'key'}},key:'Enter',preventDefault:()=>prevented=true});
 assert.equal(picked,'key');assert.ok(prevented);assert.equal(s.active,false);
 s.setActive(true);handlers.keydown({key:'Escape',preventDefault(){}});assert.equal(s.active,false);
});
test('a posting that writes a receipt is invoked only on the originating record',async()=>{
 const {linkedActions}=await import('../agent-v1/ui/studio/linked-records.js');
 const command={actionId:'post',inputId:'ref'},link={...command,conditions:[{column:'phase',operator:'eq',value:'draft'}]};
 const source={queryId:'loads',key:'k',links:[link],create:[],rows:[{k:0,phase:'done'},{k:2,phase:'draft'}]};
 const result={queryId:'bills',key:'key',create:[command],links:[],rows:[{key:0}]};
 const s=linkedActions([source,result]);assert.equal(s.available(link,source.rows[0]),false);assert.equal(s.available(link,source.rows[1]),true);
 assert.equal(s.available(link,{}),true);assert.equal(s.creates(result).length,0);
 assert.deepEqual(s.receipts(source,source.rows[0]),[result]);assert.deepEqual(s.receipts(source,source.rows[1]),[]);
 assert.equal(linkedActions([result]).creates(result).length,1);
});
test('separate typed keys have separate locators, including punctuation and non-ASCII keys',async()=>{
 const {linkedPage,linkedTarget}=await import('../agent-v1/ui/studio/linked-records.js');
 const table={queryId:'read',key:'x',rows:[{x:0},{x:'0'},{x:'海运 #35.3'}],links:[],create:[]};
 for(const r of table.rows){const page=linkedPage(table,r.x);assert.match(page,/^[\w.:-]+$/);assert.equal(linkedTarget([table],page).detail,r.x);assert.equal(linkedTarget([],page),null)}
 const page=linkedPage(table,0);table.rows.shift();assert.equal(linkedTarget([table],page),null);
});
test('a mandatory condition on a visible related key points to the matching stock only',async()=>{
 const {linkedActions}=await import('../agent-v1/ui/studio/linked-records.js');
 const stock={queryId:'inventory',key:'serial',links:[],create:[],rows:[{serial:'a',qty:0},{serial:'b',qty:2}]};
 const rule={queryId:'inventory',from:'lot',column:'qty',operator:'gt',value:0};
 const link={actionId:'submit',dependencies:[rule]};
 const state=linkedActions([stock]);
 assert.equal(state.blocker(link,{lot:'a'}).row.qty,0);
 assert.equal(state.blocker(link,{lot:'b'}),null);
 assert.equal(state.blocker(link,{lot:'c'}),null);
 assert.equal(linkedActions([]).blocker(link,{lot:'a'}),null);
});
