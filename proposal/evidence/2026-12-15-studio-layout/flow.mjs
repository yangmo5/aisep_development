import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const dir=import.meta.dirname;
const file=name=>path.join(dir,(process.argv[2]||'flow')+'-'+name);
const {chromium}=createRequire(import.meta.url)('playwright');
const request='员工填写金额、用途和日期提交报销。超过1000元需要主管审批，低于1000元直接待付款。主管驳回必须写明原因。财务负责付款，按月统计报销。';
const plan={kind:'approval',title:'费用报销',record:'报销单',fields:[{name:'金额',type:'money'},{name:'用途',type:'text',example:'差旅'},{name:'日期',type:'date'}],
  submit:{role:'员工',name:'申请报销'},review:{role:'主管',name:'批准',pending:'待审批',field:'金额',at:1000},
  reject:{name:'驳回',state:'已驳回',reason:'驳回原因'},finish:{role:'财务',name:'付款',ready:'待付款',done:'已付款'},monthly:{date:'日期',measure:'金额'}};
const report={request,fixtureResponses:0,externalCalls:0,synthetic:true,steps:[],posts:[],errors:[]};
const app=await startServer({host:'127.0.0.1',port:0,dataRoot:fs.mkdtempSync(path.join(os.tmpdir(),'aisep-layout-')),modelClient:{defaultSelection:{},async chat(){assert.equal(++report.fixtureResponses,1);return {content:JSON.stringify(plan)};}},enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(9500);
const at=s=>page.locator(s),by=id=>page.getByTestId(id),button=name=>page.getByRole('button',{name,exact:true});
const chat=at('#hci-conversation-log'),field=at('#hci-conversation-form textarea[name=message]');
const shot=name=>page.screenshot({path:file(name+'.png')});
const read=async route=>(await page.request.get(`${app.baseUrl}/api/projects/${new URL(page.url()).searchParams.get('project')}/requirement-space/${route}`)).json();
const done=async name=>{assert.equal(await chat.locator('form,fieldset,details,button,.hci-card').count(),0);report.steps.push(name);console.log(name)};
const click=async name=>{await button(name).click();await page.waitForLoadState('networkidle');};
page.on('pageerror',e=>report.errors.push(e.message));
await page.route('**/api/**',route=>{const r=route.request();if(r.method()==='POST'){
 const path=new URL(r.url()).pathname;const body=r.postDataJSON();report.posts.push({path,action:body.intent||body.kind||body.action});
 if(path.endsWith('/messages')||['confirm','fast-confirm'].includes(body.action)){report.errors.push('build attempt');return route.abort();}
}return route.continue()});
try {
 await page.goto(app.baseUrl+'/?lang=zh-CN');await by('studio-start-input').fill(request);
 const failure='暂时无法创建项目，请稍后重试。';
 await page.route('**/api/projects',route=>route.fulfill({status:503,json:{message:failure}}),{times:1});
 await by('studio-start-input').press('Control+Enter');
 await by('studio-start-form').getByText(failure,{exact:false}).waitFor({timeout:2800});
 assert.equal(await by('studio-start-input').inputValue(),request);assert.equal(report.fixtureResponses,0);
 await done('a simulated create failure is visible beside the original input, retry uses the same text');
 await by('studio-start-input').press('Control+Enter');
 await by('approval-gap').waitFor();const choice=at('#studio-canvas [data-option-id=review]');await choice.waitFor();
 assert.equal(report.fixtureResponses,0);assert.equal(await choice.isChecked(),false);await choice.check();
 await chat.getByText(request,{exact:true}).waitFor();await chat.getByText('刚好达到这个数值时，需要审批吗？',{exact:true}).waitFor();
 await at('#studio-canvas [data-testid=approval-gap]').getByText('审批规则预览').waitFor();assert.ok(await by('approval-gap').evaluate(el=>el.getBoundingClientRect().top>=60));await shot('question');
 await done('one business boundary asked, input and option in the canvas, no model');
 await by('studio-intake-submit').click();await by('record-board').waitFor();assert.equal(report.fixtureResponses,1);
 await chat.getByText('等于门槛时也要审批',{exact:true}).waitFor();assert.doesNotMatch(await chat.innerText(),/请先回答/);assert.equal(await field.inputValue(),'');assert.equal(await by('studio-intake-submit').count(),0);await done('one simulated reply after choice, prototype available');
 const id=new URL(page.url()).searchParams.get('project');const trial=await read('trials');assert.equal(trial.recordBoard.approval.threshold,100000);
 await field.fill('这是一份未发送的草稿');
 await by('studio-review-open').click();await by('prototype-flow').waitFor();
 for(let i=0;i<2;i++){
  await click('按原型整理验收条件');await at('.process-criteria textarea').first().waitFor();
  await click('确认验收条件');await at('.studio-release .hci-subcard select:visible').first().waitFor();if(await button('授权查询访问').isVisible())await click('授权查询访问');
  const sources=at('.studio-release .hci-subcard select:visible');await sources.first().waitFor();assert.equal(await sources.first().inputValue(),'');
  if(await sources.count()>1)await click('将待选原文填为本次范围');
  await sources.first().selectOption('confirmed');await click('确认来源');
  const review=await read('releases');assert.equal(review.versions.length,0);assert.ok(review.contract);
  await done('synthetic criteria, sources and access '+(i+1));
  if(!i){
   await click('按原型整理应用方案');await button('采用应用方案').waitFor();await shot('proposal');
   assert.equal(await at('#studio-canvas [data-local-app-proposal] button').count()>0,true);assert.deepEqual((await read('releases')).working,review.working);
   assert.equal(await button('按原型整理应用方案').isVisible(),false);assert.equal(await at('#studio-status').isVisible(),false);
   await done('proposal displayed in the right pane with no automatic adoption');
   await click('采用应用方案');assert.ok((await read('releases')).working.revision>review.working.revision);
   assert.equal(await field.inputValue(),'这是一份未发送的草稿');
   if(!await at('#studio-release-panel').isVisible())await by('studio-review-open').click();
  }
 }
 await button('确认并生成应用').waitFor();await shot('ready');assert.equal((await read('releases')).versions.length,0);
 assert.equal((await read('trials')).worldHash,trial.worldHash);assert.equal(app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length,0);
 assert.equal(report.fixtureResponses,1);assert.deepEqual(report.errors,[]);await done('reached the build confirmation without generating, no trial changes');report.ok=true;
} catch(e){await shot('failure');report.error=e.message;console.log(report.posts,report.errors);throw e;}
finally {fs.writeFileSync(file('report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();await app.close();}
