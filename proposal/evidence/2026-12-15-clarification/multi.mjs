import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const dir=import.meta.dirname;
const file=name=>path.join(dir,(process.argv[2]||'multi')+'-'+name);
const {chromium}=createRequire(import.meta.url)('playwright');
const request='员工填写金额、用途和日期提交报销。超过1000元需要主管审批，低于1000元直接待付款。主管驳回必须写明原因。财务负责付款，按月统计报销。';
const plan={kind:'approval',title:'费用报销',record:'报销单',fields:[{name:'金额',type:'money'},{name:'用途',type:'text',example:'差旅'},{name:'日期',type:'date'}],
  submit:{role:'员工',name:'申请报销'},review:{role:'主管',name:'批准',pending:'待审批',field:'金额',at:1000},
  reject:{name:'驳回',state:'已驳回',reason:'驳回原因'},finish:{role:'财务',name:'付款',ready:'待付款',done:'已付款'},monthly:{date:'日期',measure:'金额'}};
import {postRequirementsConversation} from '../../../code/agent-v1/server/requirements/space/hci/conversation.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
const report={synthetic:true,externalCalls:0,fixtureAnalyses:0,steps:[],posts:[],errors:[]};
const app=await startServer({host:'127.0.0.1',port:0,dataRoot:fs.mkdtempSync(path.join(os.tmpdir(),'aisep-multi-')),modelClient:{defaultSelection:{},async chat(){report.fixtureAnalyses++;return {content:JSON.stringify(plan)};}},enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(5000);
const shot=key=>page.screenshot({path:file(key+'.png')});
page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')report.posts.push({path:new URL(r.url()).pathname,intent:r.postDataJSON()?.intent})});
const step=key=>{report.steps.push(key);console.log(key)};
async function call(uri,body){const r=await fetch(app.baseUrl+uri,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});const data=await r.json();assert.ok(r.ok,JSON.stringify(data).slice(0,160));return data;}
const create=async title=>(await call('/api/projects',{title})).project.id,base=id=>`/api/projects/${id}/requirement-space`;
const by=k=>page.getByTestId(k),chat=page.locator('#hci-conversation-log'),card=chat.locator('.studio-clarification'),visible=card.locator('fieldset:not([hidden])'),custom=visible.locator('textarea'),composer=page.locator('#hci-conversation-form textarea[name=message]');
const click=id=>visible.locator(`[data-option-id="${id}"]`).check(),where=id=>visible.locator(`textarea[data-question-id="${id}"]`).waitFor({state:'attached'}),action=name=>card.getByRole('button',{name,exact:true}).click(),next=()=>action('下一题'),back=()=>action('上一题');
const open=id=>page.locator(`.project-sidebar-select[data-project-id="${id}"]`).click();
const questions=[
 ['approval','Is approval required?','提交借阅申请后，要先审批吗？','Require approval','需要审批','Wait for approval before lending.','管理员通过后才能借出。','Skip approval','直接借出','Lend without approval.','提交后直接借出。'],
 ['overdue','May overdue readers borrow?','借阅逾期后还能继续借书吗？','Block','暂停借阅','Prevent new borrowing until return.','归还逾期图书后才能借阅。','Allow','允许借阅','Allow more loans.','逾期时仍可借阅。'],
 ['limit','How many books can each reader borrow?','每位读者最多同时借几本？','Two books','两本','Allow two active loans.','最多同时借阅两本。','Five books','五本','Allow five active loans.','最多同时借阅五本。'],
 ['renew','Who can renew a loan?','谁可以办理续借？','Librarians','管理员','Only librarians may renew a loan.','续借需由管理员办理。','Readers','读者本人','Readers may renew their own loans.','读者可以自行续借。'],
 ['fine','Are overdue fines required?','逾期后要收取费用吗？','Charge','收取费用','Charge a late fee.','按规则收取逾期费。','No fee','不收取费用','No fee is due.','逾期不收费。'],
 ['audit','Which details should be kept?','审批记录要显示哪些信息？','Reviewer','审批人','Show the reviewer.','显示审批人的姓名。','Time','审批时间','Show the time of the decision.','显示每次审批的时间。'],
 ['record','How long should approval history be kept?','审批历史需要保留多久？','One year','一年','Keep one year of history.','保留最近一年的历史。','Three years','三年','Keep three years of history.','保留最近三年的历史。']
].map(([id,text,question,a,za,at,zat,b,zb,bt,zbt])=>({q:{id,text,required:true,options:[{id:'a',label:a,text:at},{id:'b',label:b,text:bt}]},gap:{id,question:text,required:true,zhCN:{question,options:[{id:'a',label:za,text:zat},{id:'b',label:zb,text:zbt}]}}}));
const pack=items=>({questions:items.slice(0,4).map(i=>i.q),receipt:{analysis:{gaps:items.map(i=>i.gap)}}});
const context=id=>({projectId:id,modelClient:{async chat(){throw Error('unexpected model request')}},requirementsWorkflow:{
 async prepareIntake(){report.fixtureAnalyses++;return pack(questions.slice(0,5))},
 async draft(input){report.fixtureAnalyses++;assert.deepEqual(input.deferredQuestions,[questions[4].q.text]);return {ok:false,attempts:[],blockers:[],workflow:{questions:[questions[4].q],analysis:{gaps:[questions[4].gap]},receipt:{stage:'clarification'}}};},
 async prepareFeedback(input){report.fixtureAnalyses++;return pack(input.text.includes('Show the time')?questions.slice(6):questions.slice(5,6));}
}});
const post=(id,body)=>postRequirementsConversation(app.store.projectDir(id),body,context(id));
const requests=[];let drop='before';
try {
 const id=await create('图书借阅'),other=await create('费用报销');
 const original='图书借阅系统，审批、逾期、借阅数量和续借细节待定。';
 const first=await post(id,{requestId:'books',intent:'requirements',text:original});assert.equal(first.result.intake.questions.length,4);
 const ready=await call(base(other)+'/conversation',{requestId:'cost',intent:'requirements',quickPrototype:true,text:request.replace('超过1000元需要主管审批，低于1000元','达到1000元需要主管审批，否则'),materials:[]});assert.equal(ready.turn.status,'prototype');
 const trial=await call(base(other)+'/trials');const reference={projectId:other,objectId:trial.recordBoard.queryId,objectKind:'query',workingRevision:trial.working.revision,workingHash:trial.working.hash,quote:'报销单'};
 const feedback=await post(other,{requestId:'audit',intent:'feedback',text:'想增加审批历史，需要先确定记录的内容和保留时间。',reference});assert.equal(feedback.status,'clarification');
 await page.route('**/requirement-space/conversation',async route=>{
   const r=route.request();if(r.method()!=='POST')return route.continue();
   const body=r.postDataJSON();requests.push(body);if(drop==='before'){drop='';return route.abort('internetdisconnected');}
   try{await new Promise(resolve=>setTimeout(resolve,220));const turn=await post(r.url().split('/projects/')[1].split('/')[0],body);report.last=turn.status;
    if(drop==='after'){drop='';return route.abort('connectionclosed');}return route.fulfill({json:{turn}});
   }catch(e){report.errors.push(e.message);return route.fulfill({status:400,json:{error:e.message}});}
 });
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await where('approval');assert.equal(await visible.count(),1);assert.equal(await card.count(),1);assert.equal(await card.locator(':checked').count(),0);
 assert.equal(await visible.locator('legend').innerText(),questions[0].gap.zhCN.question);await composer.fill('下一条消息草稿');
 await click('a');await next();await where('overdue');assert.equal(await page.locator(':focus').getAttribute('data-option-id'),'a');await click('a');await next();await where('limit');await click('__other__');await custom.focus();await custom.fill('普通读者 3 本');await page.keyboard.press('Enter');await page.keyboard.insertText('教师 8 本');
 const own='普通读者 3 本\n教师 8 本';await back();await back();await click('b');await next();await next();assert.equal(await custom.inputValue(),own);step('keyboard, multiline custom answer and edits');
 await shot('custom');await page.reload();await custom.waitFor();assert.equal(await custom.inputValue(),own);assert.equal(await composer.inputValue(),'下一条消息草稿');
 await by('studio-language').selectOption('en');await page.waitForURL(/lang=en/);await custom.waitFor();assert.equal(await custom.inputValue(),own);assert.equal(await visible.locator('legend').innerText(),questions[2].q.text);await shot('en');
 await by('studio-language').selectOption('zh-CN');await page.waitForURL(/lang=zh-CN/);await custom.waitFor();await open(other);await where('audit');assert.equal(await composer.inputValue(),'');await open(id);await custom.waitFor();assert.equal(await custom.inputValue(),own);step('reload, language switch and project isolation');
 await page.locator('#studio-settings-toggle').click();await page.locator('#studio-toggle-chat').click();await page.keyboard.press('Escape');await by('show-clarification').click();await custom.waitFor();assert.equal(await custom.inputValue(),own);step('return from hidden conversation');
 await next();await by('studio-intake-submit').click();await card.locator('.studio-question-error').waitFor();assert.equal(requests.length,0);await click('b');assert.equal(report.fixtureAnalyses,3);assert.equal(readSpaceRecord(app.store.projectDir(id)),null);assert.equal(report.posts.length,0);
 await by('studio-intake-submit').click();const retry=page.getByRole('button',{name:'重试',exact:true});await retry.waitFor();assert.equal(requests.length,1);assert.equal(await visible.locator(':checked').getAttribute('data-option-id'),'b');step('missing answer and offline submission retained');
 await by('studio-intake-submit').dblclick({delay:20});await where('fine');assert.equal(requests.length,2);assert.equal(requests[0].requestId,requests[1].requestId);const answers=requests[1].answers;
 assert.deepEqual(answers.map(x=>x.questionId),['approval','overdue','limit','renew']);assert.deepEqual(answers.map(x=>x.text),[questions[0].q.options[1].text,questions[1].q.options[0].text,own,questions[3].q.options[1].text]);report.answers=answers;
 await page.reload();await where('fine');assert.equal(await card.count(),1);assert.equal(await chat.locator('.studio-answer-line').count(),4);assert.equal(await composer.inputValue(),'下一条消息草稿');await shot('answered');step('idempotent retry, one accepted batch and one remaining question');
 await open(other);await where('audit');await by('record-board').waitFor();const input=by('record-board').locator('input[type=text]:visible, input:not([type]):visible').first();await input.fill('半途填写的差旅单');const before=report.posts.length;
 await click('a');await by('choice-preview').getByText('显示审批人的姓名。').waitFor();await by('studio-tab-understanding').click();await click('__other__');await custom.fill('每次审批的经办人');await by('choice-preview').getByText('每次审批的经办人').waitFor();assert.equal(await by('studio-tab-understanding').getAttribute('aria-selected'),'true');await by('studio-tab-prototype').click();await click('b');await by('choice-preview').getByText('显示每次审批的时间。').waitFor();assert.equal(await input.inputValue(),'半途填写的差旅单');assert.equal(report.posts.length,before);await shot('feedback');
 drop='after';await by('studio-feedback-submit').click();await where('record');assert.equal(await input.inputValue(),'半途填写的差旅单');await page.reload();await where('record');assert.equal(await chat.locator('.studio-answer-line').count(),1);assert.equal(requests.length,3);report.feedback=requests.at(-1);assert.equal(report.feedback.intent,'confirm-feedback');assert.equal(report.feedback.questionnaireHash,feedback.result.clarification.questionnaireHash);assert.equal(report.feedback.expectedRevision,0);assert.equal(report.feedback.feedbackRequestId,'audit');
 const after=await call(base(other)+'/trials');assert.deepEqual(after.working,trial.working);assert.equal(after.worldHash,trial.worldHash);assert.deepEqual(after.recordBoard.rows,trial.recordBoard.rows);assert.equal(after.revision,trial.revision);report.trialUnchanged=true;await shot('feedback-after');step('feedback leaves in-progress form intact, lost response recovered, no adoption or business writes');
 assert.equal(report.posts.length,3);
 const image={id:'front',name:'front.png',type:'image/png',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a1cAAAAASUVORK5CYII='};
 const img=await create('图片核对');const imgTurn=await post(img,{intent:'requirements',requestId:'images',text:original,images:[image,{...image,id:'back',name:'back.png'}]});
 assert.equal(imgTurn.result.intake.questions.length,4);await page.goto(app.baseUrl+'/?lang=zh-CN&project='+img);await where('approval');
 for(let i=0;i<3;i++){await click('a');await next();}
 assert.equal(await custom.count(),2);await custom.nth(0).fill('正面借书证号');await by('studio-intake-submit').click();await card.locator('.studio-question-error').waitFor();assert.equal(await page.locator(':focus').getAttribute('data-image-id'),'back');await custom.nth(1).fill('反面有效期');await page.reload();await custom.nth(1).waitFor();assert.equal(await custom.nth(0).inputValue(),'正面借书证号');assert.equal(await custom.nth(1).inputValue(),'反面有效期');await shot('images');
 step('two images in the fourth slot, per-image validation and draft restoration');assert.deepEqual(report.errors,[]);report.ok=true;
}catch(e){report.error=e.message;console.log(report.errors);await shot('failure');throw e;}finally{fs.writeFileSync(file('report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();await app.close()}
