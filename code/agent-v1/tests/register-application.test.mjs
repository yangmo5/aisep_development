import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerDraft} from '../server/core/register-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {describeProcessApplication,processApplicationFiles} from '../server/harness/process-application.mjs';
import {editorStyles} from '../server/harness/process-editors.mjs';

const plan={kind:'register',title:'路况',item:'路段',roles:['记录员'],create:['记录员'],edit:['记录员'],move:[],layout:'list',stages:['在用','已归档'],
  fields:[{key:'area',label:'区域',type:'text'},{key:'code',label:'路段编号',type:'text'},{key:'state',label:'通行情况',type:'choice',options:['畅通','封闭']}],
  unique:['area','code'],filterBy:'area',share:{field:'state',value:'畅通',label:'畅通比例'},history:true};
function build(p=plan){
  const {draft}=registerDraft('记录每个路段的通行情况并保留修改历史。',structuredClone(p));
  const {space}=compileDraft(draft),{model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
  const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
  return {model,queryModule,operations,title:p.title};
}
test('the desktop register uses the same history and calculations, without Studio data or modules',async()=>{
  const view=describeProcessApplication(build());assert.equal(view?.surface?.kind,'register');
  const files=processApplicationFiles(view),app=files['public/app.js'];
  assert.match(app,/function createRegisterView/);assert.match(app,/function projectRegister/);assert.match(app,/function rowExpression/);
  assert.doesNotMatch(app,/requirement-space|from '\.\.\//);assert.ok(editorStyles('register').includes('.sv-card'));
  const {validateOperationInput}=await import('data:text/javascript;base64,'+Buffer.from(files['lib/validation.mjs']).toString('base64'));
  const input={'create.id':'r1','create.area':'南区','create.code':'C','create.state':'畅通'};
  const save=()=>validateOperationInput('action.interaction.create',input);
  const a=save(),b=save();assert.ok(a.ok&&b.ok);assert.ok(a.value['create.event']);assert.notEqual(a.value['create.event'],b.value['create.event']);
  assert.ok(Math.abs(a.value['create.at']-Date.now()/60000)<2);assert.equal(input['create.event'],undefined);
  assert.deepEqual(validateOperationInput('query.interaction.rows',{}),{ok:true,value:{}});
});
test('history cannot be offered without its projection, and missing measurements are never silently replaced with defaults',()=>{
  const c=build();c.queryModule.queries=c.queryModule.queries.filter(q=>!q.id.endsWith('changes'));assert.equal(describeProcessApplication(c),null);
  const q=build();q.model.presentation.surface.signals=[{field:'total',comparison:'gt',value:5,label:'待重查',adjustable:true}];assert.equal(describeProcessApplication(q),null);
});
test('the same register clock handles service dates, recurring log entries and ordinary no-history updates',async()=>{
  const {registerOperationInput}=await import('../server/requirements/space/register.mjs');
  const now=new Date(2026,11,17,0,1),day=Math.floor(Date.UTC(2026,11,17)/86400000),at=Math.floor(+now/60000);
  const set=(op,history=false)=>registerOperationInput(op,{id:'x'},history,now,()=> 'unique');
  assert.deepEqual(set('touch',true),{id:'x','touch.day':day,'touch.at':at,'touch.event':'unique'});
  assert.deepEqual(set('log'),{id:'x','log.at':at,'log.event':'unique'});
  assert.deepEqual(set('edit'),{id:'x'});assert.deepEqual(set('comment'),{id:'x','comment.at':at});
});
