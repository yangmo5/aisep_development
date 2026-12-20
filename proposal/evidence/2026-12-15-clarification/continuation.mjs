import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const dir=import.meta.dirname;
const file=name=>path.join(dir,(process.argv[2]||'continuation')+'-'+name);
const {chromium}=createRequire(import.meta.url)('playwright');
import {postRequirementsConversation} from '../../../code/agent-v1/server/requirements/space/hci/conversation.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
const report={synthetic:true,externalCalls:0,fixtureAnalyses:0,steps:[],posts:[],errors:[]};
const app=await startServer({host:'127.0.0.1',port:0,dataRoot:fs.mkdtempSync(path.join(os.tmpdir(),'aisep-multi-')),modelClient:{defaultSelection:{},async chat(){report.fixtureAnalyses++;throw Error('unexpected model call');}},enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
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
import {createSpaceRecord,spaceDir} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {workingIdentity} from '../../../code/agent-v1/server/requirements/space/hci/governance.mjs';
import {canonicalHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
import {DRAFT_EXAMPLE} from '../../../code/agent-v1/server/requirements/space/drafting/draft-prompt.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {readPrototypeComparison} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const question={id:'borrow-limit',text:'What happens when a reader exceeds the limit?',required:true,options:[{id:'block',label:'Block',text:'Reject requests over the limit.'},{id:'flag',label:'Allow and flag',text:'Allow borrowing above the limit and flag it for follow-up.'}]};
const choice='alt.borrow-limit.limit-record';
const context=id=>({projectId:id,modelClient:{async chat(){report.fixtureAnalyses++;return {content:JSON.stringify({route:'decision',holeId:'hole.borrowLimit',value:choice,rationale:'The user chose to allow and flag excess loans.',confidence:'high'})};}},requirementsWorkflow:{
 async prepareFeedback({text}){return {questions:text.includes('flag it for follow-up')?[]:[question],receipt:{stage:'clarification'}};},
 async prepareIntake(){return {questions:[question],receipt:{stage:'clarification'}};},
 async draft(input){report.fixtureAnalyses++;if(input.workflowAttempt===0)throw Object.assign(Error('Analysis timed out.'),{code:'MODEL_TIMEOUT'});return {ok:false,attempts:[],blockers:[],workflow:{questions:[{...question,id:'return',text:'What should happen to late returns?'}],receipt:{stage:'clarification'}}};}
}});
const post=(id,body)=>postRequirementsConversation(app.store.projectDir(id),body,context(id));
const start=async id=>page.goto(app.baseUrl+'/?lang=en&project='+id);
try{
 const id=await create('Library rules'),root=app.store.projectDir(id),installed=createSpaceRecord(root,compileDraft(structuredClone(DRAFT_EXAMPLE)).space);
 const original=workingIdentity(installed.space);const reference={projectId:id,objectId:'hole.borrowLimit',objectKind:'hole',workingRevision:original.revision,workingHash:original.hash};
 const turn=await post(id,{intent:'feedback',requestId:'policy',text:'Change how we handle the lending limit.',reference});assert.equal(turn.status,'clarification');
 const attempts=[];await page.route('**/requirement-space/conversation',async route=>{
   const r=route.request();if(r.method()!=='POST')return route.continue();
   const body=r.postDataJSON();attempts.push(body);const current=r.url().split('/projects/')[1].split('/')[0];
   try{const reply=await post(current,body);console.log(reply.status,reply.result.code,reply.result.message);report.lastStatus=reply.status;return route.fulfill({json:{turn:reply}});}
   catch(e){report.errors.push(e.message);return route.fulfill({status:400,json:{error:e.message}});}
 });
 await start(id);await where('borrow-limit');await click('flag');await by('studio-feedback-submit').click();await chat.locator('.studio-answer-line').waitFor();
 await page.getByRole('button',{name:'Apply changes',exact:true}).first().waitFor();assert.equal(report.lastStatus,'candidate');assert.equal(await card.count(),0);assert.equal(await chat.locator('button').count(),0);
 assert.deepEqual(workingIdentity(readSpaceRecord(root).space),original);const cmp=readPrototypeComparison(root,attempts[0].requestId);assert.equal(cmp.new.holes.find(h=>h.id==='hole.borrowLimit').resolution.value,choice);assert.deepEqual(workingIdentity(cmp.old),original);report.pending={original:original.hash,proposed:workingIdentity(cmp.new).hash,actual:workingIdentity(readSpaceRecord(root).space).hash};await shot('candidate');step('answer led to a candidate with an unchanged working version and a separate adoption action');
 const retry=await create('Retry analysis');await post(retry,{requestId:'start',intent:'requirements',text:'Library policies'});await start(retry);await click('flag');await by('studio-intake-submit').click();await page.locator('#studio-turn-actions').getByRole('button',{name:'Retry analysis'}).waitFor();assert.equal(await chat.locator('.studio-answer-line').count(),1);assert.equal(await card.count(),0);await page.reload();await page.locator('#studio-turn-actions').getByRole('button',{name:'Retry analysis'}).click();await where('return');assert.deepEqual(attempts[2],{requestId:attempts[1].requestId,retry:true});assert.equal(await chat.locator('.studio-answer-line').count(),1);step('analysis timeout recovered by original ID, answer shown once');
 const legacy=await create('Earlier project');await post(legacy,{requestId:'earlier',intent:'requirements',text:'Original request'});
 const ledger=path.join(spaceDir(app.store.projectDir(legacy)),'conversation.json');const stored=JSON.parse(fs.readFileSync(ledger,'utf8')),prior=stored.turns[0],old=prior.result.intake;
 const questions=Array.from({length:6},(_,i)=>({...question,id:'older-'+i,text:'Which option should apply for old rule '+(i+1)+'?'}));
 const {hash,...core}=old;core.questions=questions;prior.result.intake={...core,hash:canonicalHash({...core,inputHash:canonicalHash(prior.payload),frozenContext:prior.initialIntake})};fs.writeFileSync(ledger,JSON.stringify(stored));
 await start(legacy);for(let i=0;i<6;i++){await where('older-'+i);assert.equal(await visible.count(),1);await click('flag');if(i!==5)await action('Next');}
 assert.match(await card.locator('.studio-question-progress').innerText(),/2\/2.*2 of 2/);await shot('legacy');await by('studio-intake-submit').click();await chat.locator('.studio-answer-line').first().waitFor();assert.equal(attempts.at(-1).answers.length,6);assert.equal(await chat.locator('.studio-answer-line').count(),6);assert.equal(await card.count(),0);step('a saved six-question intake resumed in groups of four and two, sent once');
 const target=await create('Scope');const targetRoot=app.store.projectDir(target);createSpaceRecord(targetRoot,compileDraft(structuredClone(DRAFT_EXAMPLE)).space);
 const locate=await post(target,{requestId:'locate',intent:'feedback',text:'Change Borrow books and Return books.'});report.location=locate.result.clarification?.code;
 if(locate.result.clarification?.candidates?.length){await start(target);await card.waitFor();const rows=card.locator('.studio-feedback-option:visible');assert.ok((await rows.count())<=3);await rows.first().locator('button').click();assert.equal(await composer.inputValue(),locate.text);assert.equal(attempts.length,4);step('target selection reuses the original reference without auto-submission');}
 assert.equal(attempts.length,4);assert.deepEqual(report.errors,[]);report.ok=true;
}catch(e){report.error=e.message;console.log(report.errors);await shot('failure');throw e;}finally{fs.writeFileSync(file('report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();await app.close()}
