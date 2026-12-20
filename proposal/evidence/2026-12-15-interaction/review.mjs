// Two independent browser cases in a disposable local store. Neither case calls a model.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {trustedActorDraft} from '../../../code/agent-v1/tests/helpers/trusted-actor-draft.mjs';
const {chromium}=createRequire(import.meta.url)('playwright'),f=n=>path.join(import.meta.dirname,n);
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-independent-'));
const negative='p_20261214_ed863c';
fs.cpSync(f('../../../code/data/studio-semantics-20261214/projects/'+negative),path.join(dataDir,'projects',negative),{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
const app=await startServer(readStudioConfig({overrides:{port:0,dataDir}}).options);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const report={type:'offline replay, historical failure and synthetic independent reviewer draft',modelAttempts:0,errors:[],unexpected:[]};
app.modelClient.chat=async()=>{report.modelAttempts++;throw Error('No model in trial')};
const call=async (url,body)=>{const res=await fetch(app.baseUrl+'/api/projects'+url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const result=await res.json();assert.equal(res.status,200,result.message);return result;};
const runs=id=>app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;
let page;
async function open(id,allow=false){
 page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(8000);page.on('pageerror',e=>report.errors.push(e.message));
 await page.route('**/api/**',route=>{const req=route.request();if(req.method()==='GET'||allow&&req.url().endsWith('/trials'))return route.continue();report.unexpected.push(new URL(req.url()).pathname);return route.abort()});
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await page.getByTestId('linked-records').waitFor();
}
try{
 const path1='/'+negative+'/requirement-space/trials',before=await call(path1),prior=runs(negative);assert.equal(before.flowCheck.status,'failed');
 await open(negative);const check=page.getByTestId('flow-check');await check.locator('summary').click();
 const issue=check.locator('.lr-issue').filter({hasText:'预期拒绝，实际已执行'}).first();await issue.waitFor();
 report.negative={id:negative,issue:await issue.innerText(),working:before.working.hash};await page.screenshot({path:f('review-negative.png')});
 await issue.getByRole('button').click();const panel=page.locator('.studio-bp-operation');await panel.first().waitFor();report.negative.located=true;
 const after=await call(path1);assert.equal(after.worldHash,before.worldHash);assert.equal(after.revision,before.revision);assert.equal(runs(negative),prior);report.negative.unchanged=true;await page.close();
 const created=await call('',{title:'独立评审'}),id=created.project.id,root='/'+id+'/requirement-space';
 const draft=trustedActorDraft();draft.queries[0].businessKey={scope:'entity.review',columns:['author']};draft.actions[0].inputFields.shift();
 draft.scenarios[0].steps.forEach((step,i)=>{delete step.input['input.reviewerId'];step.expect={status:i===1?'denied':'allowed',...(i===1?{worldUnchanged:true}:{})};});
 const install=await call(root,{action:'install-draft',draft});assert.equal(install.result.installed,true);
 const t=await call(root+'/trials');assert.equal(t.flowCheck.status,'passed');assert.ok(t.linkedRecords);
 report.review={working:t.working.hash,trialCheck:t.flowCheck.status,steps:[]};await open(id,true);
 const view=page.getByTestId('linked-records');const action=async handle=>{
  const r=page.waitForResponse(res=>res.request().method()==='POST'&&res.url().endsWith('/trials'));await handle();const res=await r;assert.equal(res.status(),200);const body=await res.json();await page.locator('.studio-bp[aria-busy=true]').waitFor({state:'hidden'});return body;
 };
 async function vote(text,expected){
  await view.locator('button[data-op-id]').first().click();const form=view.locator('form'),field=form.locator('[name="input.result"]');await field.fill(text);
  const body=await action(()=>form.locator('[type=submit]').click());assert.equal(body.last.status,expected);report.review.steps.push({actor:body.participant,status:body.last.status,changed:body.last.before!==body.last.after});
  if(expected==='denied'){assert.equal(body.last.before,body.last.after);assert.equal(await field.inputValue(),text);}
 }
 const select=page.locator('.studio-bp-role select');await vote('建议通过','allowed');await vote('重复提交','denied');
 await action(()=>select.selectOption('role.reviewer#2'));assert.equal(await view.locator('form').count(),0);await vote('需补充预算','allowed');
 assert.equal(await view.locator('.lr-row').count(),2);await page.screenshot({path:f('review-votes.png')});
 await action(()=>select.selectOption('role.reviewer'));assert.equal(await view.locator('[name="input.result"]').inputValue(),'重复提交');
 report.review.draftRestored=true;report.engineeringRuns=runs(negative)-prior+runs(id);
 assert.equal(report.engineeringRuns,0);assert.equal(report.modelAttempts,0);assert.deepEqual(report.errors,[]);assert.deepEqual(report.unexpected,[]);report.completed=true;
}catch(e){if(page&&!page.isClosed())await page.screenshot({path:f('review-failure.png')});throw e;}
finally{await browser.close();await app.close();fs.writeFileSync(f(report.completed?'review.json':'review-failure.json'),JSON.stringify(report,null,2)+'\n');console.log(report);}
