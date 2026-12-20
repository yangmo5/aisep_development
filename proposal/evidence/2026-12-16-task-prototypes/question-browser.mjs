import {launch,designs,file,save,startServer,client} from './fixtures.mjs';
import {join} from 'node:path';import {tmpdir} from 'node:os';import {mkdtempSync} from 'node:fs';import assert from 'node:assert/strict';
const dataRoot=mkdtempSync(join(tmpdir(),'aisep-questions-'));
const questions=[{text:'交流对象如何选择？',options:['指定一个人','按小组交流','所有人可看','只给自己留记录']},{text:'还需要哪一种交流内容？',options:['只发文字','也要语音']}];
const report={source:'Isolated desktop project with synthetic replies through the conversation HTTP endpoint.',calls:[],errors:[],checks:[],builds:0};
const plan={...designs.thread,title:'小组互助',pending:['语音消息'],excluded:['公开广场']};
let packet;const modelClient={defaultSelection:{model:'fixture'},async chat(messages){
 const system=messages[0].content,content=messages.at(-1).content;
 if(system.includes('AISEP_TASK_REVIEW')){report.calls.push('review');packet=JSON.parse(content);return {content:JSON.stringify({observations:['试用两人能够互发文字。'],gaps:['语音消息尚未实现。']})}}
 if(!report.calls.length){report.calls.push('question');return {content:JSON.stringify({flowQuestions:questions})}}
 if(!report.calls.includes('design')){report.calls.push('design');report.designInput=content;return {content:JSON.stringify({flow:plan})}}
 report.calls.push('unexpected');throw Error('No more model requests');
}};
const options={port:0,dataRoot,env:{},unifiedIntake:true,loadEnv:false,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},modelClient};
let server=await startServer(options),browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});page.setDefaultTimeout(22500);
page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))report.builds++});
const get=k=>page.getByTestId(k),card=get('studio-intake-card'),turn=()=>page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'));
const shot=name=>page.screenshot({path:file('question-'+name+'.png')}),next=()=>card.getByRole('button',{name:'下一题'}).click();
const idle=()=>page.locator('.studio-bp[aria-busy=false] .tf-app').waitFor();
const text='给小组做个互相留言的地方，不需要公开广场。';
try{
 await page.goto(server.baseUrl+'/?lang=zh-CN');await get('studio-start-input').fill(text);const first=turn();await get('studio-start-submit').click();
 const response=await first;const id=response.url().split('/api/projects/')[1].split('/')[0];assert.equal((await response.json()).turn.status,'intake-clarification');
 await card.waitFor();assert.equal(await card.count(),1);await shot('first');await card.getByText('按小组交流',{exact:true}).first().click();await next();
 await card.getByText('自己填写',{exact:true}).filter({visible:true}).first().click();const edit=card.locator('textarea:visible');await edit.fill('文字优先，另保留语音消息需求。');
 await card.getByRole('button',{name:'上一题'}).click();await card.getByText('指定一个人',{exact:true}).first().click();await next();
 assert.equal(await edit.inputValue(),'文字优先，另保留语音消息需求。');await shot('second');await page.reload();await card.waitFor();
 if(!await edit.count())await next();assert.equal(await edit.inputValue(),'文字优先，另保留语音消息需求。');assert.deepEqual(report.calls,['question']);
 const send=turn();await get('studio-intake-submit').click();const answer=await send,info=(await answer.json()).turn;
 assert.equal(info.status,'prototype',info.result?.message);await idle();await page.waitForFunction(()=>document.querySelector('[data-testid=review-status]')?.textContent.includes('核对 1 项'));
 assert.deepEqual(report.calls,['question','design','review']);assert.equal(await card.count(),0);
 assert.match(report.designInput,/指定一个人/);assert.doesNotMatch(report.designInput,/按小组交流/);assert.match(report.designInput,/文字优先/);
 report.reviewMessages=packet.messages;assert.equal(packet.messages[0],text);assert.match(packet.messages[1],/指定一个人/);assert.match(packet.messages[1],/文字优先/);
 report.checks.push('User-language question card with four options, answer revision, custom text, refresh, one submission. Only final answers fed to design and review.');
 await page.locator('.tf-compose textarea').fill('只保留在试用数据里的文字');await page.locator('.tf-compose textarea').press('Enter');await page.locator('.tf-messages').getByText('只保留在试用数据里的文字',{exact:true}).waitFor();
 await page.locator('[data-tab=understanding]').click();await page.locator('#studio-understanding').waitFor();await get('doc-trial-steps').waitFor();assert.match(await get('doc-pending').innerText(),/语音消息/);assert.match(await get('doc-excluded').innerText(),/公开广场/);assert.match(await get('doc-trial-rules').innerText(),/双方可见/);report.understanding=await page.locator('#studio-understanding').innerText();await shot('understanding');
 await page.locator('[data-tab=prototype]').click();await idle();await page.locator('.tf-scope summary').click();report.scope=await page.locator('.tf-scope').innerText();await shot('scope');
 await page.getByTestId('flow-check').locator('summary').first().click();report.review=await get('task-review').innerText();await shot('review');
 assert.match(report.scope,/语音消息/);assert.match(report.scope,/公开广场/);assert.match(report.review,/语音消息/);
 await server.close();server=await startServer(options);await page.goto(server.baseUrl+'/?lang=en&project='+id);await idle();await page.locator('.tf-messages').getByText('只保留在试用数据里的文字',{exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('[data-testid=review-status]')?.textContent.includes('flagged 1'));await shot('reopen');
 assert.deepEqual(report.calls,['question','design','review']);assert.equal(report.builds,0);assert.deepEqual(report.errors,[]);report.checks.push('Scope, gaps and original request, review persistence after restart. No build or extra model use.');save('question-browser',report);console.log(report.checks,report.understanding.slice(0,370));
}catch(e){await shot('debug');console.log(report.calls,report.errors,report.reviewMessages,(await page.locator('body').innerText()).slice(-440));throw e}finally{await browser.close();await server.close()}
