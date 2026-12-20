// Native RDL presentation fixtures. No model, private accounts or service credentials.
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {compileComposableRules} from '../../../code/agent-v1/server/core/composable-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {desktop} from './browser.mjs';
import {save,temp} from './common.mjs';
import {verify} from './verify.mjs';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const [tag,version='reviewed']=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);assert(['reviewed','delivery'].includes(version));
const revision=verify(version);
const sources=[];
for(const [key,name] of [['device','注册设备'],['account','注册账号']]){
 const source=tag+'-'+key;const dataRoot=join(temp,'trials',source);mkdirSync(dataRoot);
 const title=name+'试用';
 const op={key:'register',label:name,inputs:[{key:'name',type:'text',label:'名称'},{key:'passcode',type:'text',label:'试用口令'}],
  effects:[{op:'insert',table:'entries',values:{name:'name'}}]};
 const plan={title,summary:'登记名称',roles:['成员'],tables:[{key:'entries',label:'登记记录',fields:[{key:'name',label:'名称',type:'text'}]}],actions:[op],
  examples:[{name:'登记一次',steps:[{action:'register',input:{id:'one',name:'虚构记录',passcode:'虚构示例'},expect:'allowed'}]}]};
 const {draft}=compileComposableRules('登记时填写名称与试用口令，只保留名称。',plan);
 // The compact rules intake assigns named roles. Exercise public RDL forms on
 // the actual server using an explicitly public native draft, not a model run.
 draft.actions[0].allowedRoles=[];draft.queries[0].allowedRoles=[];
 const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);const gate=validateCompiledSpace(space);assert(gate.ok,JSON.stringify(gate.diagnostics));
 const app=await startServer({port:0,dataRoot,env:{},loadEnv:false,modelClient:{defaultSelection:{},async chat(){assert.fail('model not expected')}},engine:'v2',unifiedIntake:true,enableTitleGeneration:false,requirementsWorkflow:{mode:'workflow-v3'}});
 try{
  const reply=await fetch(app.baseUrl+'/api/projects',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title})});assert(reply.ok);
  const pid=(await reply.json()).project.id;createSpaceRecord(join(dataRoot,'projects',pid),space);
  save(source,{pid,key,revision,nativeDraftFixture:true,liveCalls:0,approved:false});sources.push(source);
 } finally {await app.close();}
}
await desktop(tag,sources,async({trial,page,open,act,proto,guide,rec,snap})=>{
 rec.revision=revision;rec.nativeDraftFixture=true;rec.controls=[];
 const id='action.rules.register';const tool=proto.locator(`button[data-op-id="${id}"]`),first=guide.locator('[data-first-action]');
 for(const i of [0,1]){
  await open(i);const before=await trial();assert.equal(before.roleId,'role.r1');assert.equal(before.commands[0].allowedRoles.length,0);
  assert.equal(await tool.count(),1-i);assert.equal(await first.count(),1-i);
  rec.controls.push({i,role:before.roleId,action:await tool.count(),shortcut:await first.count()});
  if(version==='delivery'){
   const member=await guide.locator('dt').filter({hasText:/^成员$/}).locator('..').locator('dd').innerText();
   const guest=await guide.locator('dt').filter({hasText:/^游客$/}).locator('..').locator('dd').innerText();
   if(i)assert.doesNotMatch(member,/注册账号/);else assert.match(member,/注册设备/);
   assert.match(guest,i?/注册账号/:/注册设备/);
   (rec.roleSummary??=[]).push({i,member,guest});
  }
  await snap(i?'account-member':'device-member');
  if(i===0){
   await first.click();assert.equal(await page.evaluate(()=>document.activeElement.dataset.opId),id);
   await page.keyboard.press('Enter');const form=proto.locator('form.lr-form');await form.waitFor();
   await form.locator('[name$=".name"]').fill('虚构设备 8');await form.locator('[name$=".passcode"]').fill('试用值');
   assert.equal(rec.posts.length,0);const result=await act(()=>form.locator('[type=submit]').click(),'device');assert.equal(result.last.status,'allowed');
   assert.equal(result.linkedRecords.tables[0].rows[0].name,'虚构设备 8');await page.reload();await guide.waitFor();assert.equal((await trial()).worldHash,result.worldHash);
  } else {
   const select=proto.locator('select').filter({has:page.locator('option[value=""]')}).first();
   const result=await act(()=>select.selectOption(''),'guest');assert.equal(result.roleId,null);assert.equal(result.worldHash,before.worldHash);
   await tool.waitFor();await first.waitFor();assert.equal(await first.count(),1);assert.equal(await tool.count(),1);
   rec.controls.push({i,role:null,action:await tool.count(),shortcut:await first.count()});await snap('account-guest');
  }
 }
 assert.deepEqual(rec.posts,['trials','trials']);
});
verify(version);
