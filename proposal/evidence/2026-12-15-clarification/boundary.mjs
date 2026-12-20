import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const dir=import.meta.dirname;
const file=name=>path.join(dir,(process.argv[2]||'boundary')+'-'+name);
const {chromium}=createRequire(import.meta.url)('playwright');
const request='员工填写金额、用途和日期提交报销。超过1000元需要主管审批，低于1000元直接待付款。主管驳回必须写明原因。财务负责付款，按月统计报销。';
const plan={kind:'approval',title:'费用报销',record:'报销单',fields:[{name:'金额',type:'money'},{name:'用途',type:'text',example:'差旅'},{name:'日期',type:'date'}],
  submit:{role:'员工',name:'申请报销'},review:{role:'主管',name:'批准',pending:'待审批',field:'金额',at:1000},
  reject:{name:'驳回',state:'已驳回',reason:'驳回原因'},finish:{role:'财务',name:'付款',ready:'待付款',done:'已付款'},monthly:{date:'日期',measure:'金额'}};
const report={request,fixtureResponses:0,externalCalls:0,synthetic:true,steps:[],posts:[],errors:[]};
const app=await startServer({host:'127.0.0.1',port:0,dataRoot:fs.mkdtempSync(path.join(os.tmpdir(),'aisep-layout-')),modelClient:{defaultSelection:{},async chat(){report.fixtureResponses++;return {content:JSON.stringify(report.fixtureResponses===1?plan:{...plan,review:{...plan.review,comparison:'gt'}})};}},enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const shot=async(page,key)=>page.screenshot({path:file(key+'.png')});
try {
 for(const [i,choice] of ['review','direct'].entries()){
  const page=await browser.newPage({viewport:i?{width:1280,height:800}:{width:1440,height:900}});page.setDefaultTimeout(5800);
  page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')report.posts.push({path:new URL(r.url()).pathname,intent:r.postDataJSON()?.intent})});
  const by=k=>page.getByTestId(k),chat=page.locator('#hci-conversation-log'),right=page.locator('#studio-canvas');
  await page.goto(app.baseUrl+'/?lang='+(i?'en':'zh-CN'));await by('studio-start-input').fill(request);await by('studio-start-input').press('Control+Enter');
  await by('approval-gap').waitFor();await by('studio-intake-submit').waitFor();
  assert.equal(await chat.locator('[data-option-id=review]').count(),1,'only the conversation should contain the choice');
  assert.equal(await right.locator('[data-option-id]').count(),0);assert.equal(await chat.locator('legend').count(),1);
  assert.equal(await chat.locator('input:checked').count(),0);const n=report.posts.length;
  const pick=id=>chat.locator(`[data-option-id="${id}"]`),preview=by('approval-gap').locator('.is-unresolved');
  await chat.locator('[data-option-id=review]:enabled').waitFor();await pick('review').focus();await page.keyboard.press('Space');await preview.getByText(i?'Requires approval':'需要审批',{exact:true}).waitFor();
  await page.keyboard.press('ArrowDown'); await preview.getByText(i?'Skip approval':'免审',{exact:true}).waitFor();
  await pick('__other__').check();await chat.locator('textarea').fill('等于时由财务复核');await preview.getByText(i?'Needs analysis':'待分析',{exact:true}).waitFor();
  await pick(choice).check();assert.equal(report.posts.length,n);assert.equal(report.fixtureResponses,i);await shot(page,choice);
  await by('studio-intake-submit').click();await by('record-board').waitFor();assert.equal(report.fixtureResponses,i+1);
  const id=new URL(page.url()).searchParams.get('project');const url=app.baseUrl+'/api/projects/'+id+'/requirement-space/trials';
  let trial=await (await fetch(url)).json();assert.equal(trial.recordBoard.approval.threshold,100000+i);
  for(const cents of [99999,100000,100001]){
   const cmd=trial.commands.find(c=>c.name==='申请报销'),args=[`R${cents}`,cents,'差旅','2026-12-15'];
   const input=Object.fromEntries(cmd.inputs.map((v,j)=>[v.id,args[j]]));
   const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:'B'+cents,version:trial.version,working:trial.working,expectedRevision:trial.revision,kind:'command',actionId:cmd.id,roleId:trial.roleId,input})});
   trial=await r.json();assert.equal(r.status,200,JSON.stringify(trial).slice(0,200));
  }
  const states=[99999,100000,100001].map(c=>trial.recordBoard.rows.find(r=>r.requestId==='R'+c)?.status);assert.deepEqual(states,['待付款',i?'待付款':'待审批','待审批']);
  await page.reload();await by('record-board').waitFor();await chat.locator('.studio-answer-line').waitFor();assert.equal(await chat.locator('input,button,textarea').count(),0);
  assert.equal(await chat.locator('.studio-answer-line').count(),1);assert.equal(await chat.getByText(request,{exact:true}).count(),1);
  await shot(page,choice+'-after');report.steps.push({choice,states,receipt:await chat.locator('.studio-answer-line').innerText(),viewport:page.viewportSize()});await page.close();
 }
 assert.deepEqual(report.errors,[]);report.ok=true;console.log(report.steps);
} catch(e){for(const ctx of browser.contexts())for(const page of ctx.pages())await shot(page,'failure');report.error=e.message;throw e;}
finally{fs.writeFileSync(file('report.json'), JSON.stringify(report,null,2)+'\n');await browser.close();await app.close()}

