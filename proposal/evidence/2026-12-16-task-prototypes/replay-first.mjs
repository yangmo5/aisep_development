import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync} from 'node:fs';
import {archive,save,launch,startServer,client,file} from './fixtures.mjs';
const id=process.argv[2]??'talk-first',original=archive(id);let requests=0;
const modelClient={defaultSelection:{model:'recorded',reasoningEffort:'high'},async chat(messages){
  const request=original.requests[requests++];if(messages[0].content.includes('AISEP_TASK_REVIEW'))return {content:'{"observations":[],"gaps":[]}'};
  assert.equal(messages.at(-1).content,original.text);return {content:request.answer};
}};
const app=await startServer({port:0,dataRoot:mkdtempSync(join(tmpdir(),'aisep-replay-')),env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const send=client(app);const browser=await launch();const page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});page.setDefaultTimeout(10000);
try{
 const project=(await send('/api/projects',{title:'存档重放'})).project.id;
 const {turn}=await send(`/api/projects/${project}/requirement-space/conversation`,{requestId:'turn.first',intent:'requirements',quickPrototype:true,text:original.text});
 assert.equal(turn.status,'prototype');assert.equal(turn.result.readiness.status,'passed');
 const path=`/api/projects/${project}/requirement-space/trials`;
 const data=await send(path);assert.equal(data.surface.plan.layout,'thread');
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+project);const draft=page.locator('.tf-compose textarea'),list=page.locator('.tf-messages');
 await draft.fill('第一版回放通过了吗？');await draft.press('Enter');await list.getByText('第一版回放通过了吗？').waitFor();
 await page.locator('.studio-bp-host select').selectOption('role.owner#2');await page.locator('.studio-bp[aria-busy=false] .tf-app').waitFor();
 await list.getByText('第一版回放通过了吗？').waitFor();await draft.fill('收到了');await draft.press('Enter');await list.getByText('收到了').waitFor();
 await page.locator('.studio-bp-host select').selectOption('role.owner');await page.locator('.studio-bp[aria-busy=false] .tf-app').waitFor();
 await page.reload();await list.getByText('收到了').waitFor();await page.screenshot({path:file(id+'-replay.png')});
 save(id+'-replay',{source:'archived model output, no live calls, no real AI review',requests,turn:turn.status,readback:data.flowCheck,rows:(await send(path)).surface.rows.length});
 console.log('Reopened with both directions, reply visible.');
}finally{await browser.close();await app.close()}
