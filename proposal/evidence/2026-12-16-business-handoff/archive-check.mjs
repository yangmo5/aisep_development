// Local diagnostic. A newer runtime receives old design replies and exact
// answers to matching questions. It cannot call a provider. This is NOT a
// measurement of live generation or an assertion that a task was completed.
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {archive,launch,startServer,client} from '../2026-12-16-task-prototypes/fixtures.mjs';
import {manifest} from '../2026-12-16-task-prototypes/lock.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
const verify=()=>manifest().sha;
const report={source:'Offline replay of archived designs at the final code revision. First design reply for each exact input and clarification, no fallback or view model. No model-generated quality scores. This diagnoses available controls only.',lock:verify(),started:new Date().toISOString(),cases:[],errors:[],builds:[],remote:[]};
const browser=await launch();
const source=archive('accounting').records.filter(r=>['first','retest','fresh','targeted'].includes(r.taskId.split('/')[0]));
async function replay(task){
 const files=source.filter(r=>r.taskId===task&&r.calls>0).map(r=>r.file),records=files.map(archive);
 const text=records[0].text,rec={task,files,first:text,designs:0,blockedAdditional:0,turns:[],notes:[]};
 const modelClient={defaultSelection:{model:'archive'},async chat(messages){
  const item=records[rec.designs];if(!item){rec.blockedAdditional++;throw Error('No fallback response in this diagnostic')}
  const user=messages.at(-1).content;
  const expected=item.answers?Object.values(item.answers):[text];if(!expected.every(s=>user.includes(s))){rec.blockedAdditional++;throw Error('Question path no longer matches the original prompt')}
  rec.designs++;return {content:item.requests[0].answer};
 }};
 const dataRoot=mkdtempSync(join(tmpdir(),'aisep-archive-check-'));
 const app=await startServer({port:0,dataRoot,env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
 const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(20000);
 page.on('pageerror',e=>report.errors.push([task,e.message]));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))report.builds.push(new URL(r.url()).pathname)});
 await page.route('**/*',r=>{if(r.request().url().startsWith(app.baseUrl+'/'))return r.continue();report.remote.push(new URL(r.request().url()).origin);return r.abort()});
 const get=s=>page.getByTestId(s),card=get('studio-intake-card');let id;
 async function submit(trigger){const p=page.waitForResponse(r=>r.url().endsWith('/conversation')&&r.request().method()==='POST');await trigger.click();const r=await p;id=r.url().split('/api/projects/')[1].split('/')[0];const {turn}=await r.json();rec.turns.push({status:turn?.status??null,http:r.status(),code:turn?.result?.code??null});return turn;}
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN');await get('studio-start-input').fill(text);
  let turn=await submit(get('studio-start-submit'));
  if(turn?.status==='intake-clarification'&&records[1]?.answers){
   const q=turn.result?.intake?.questions??turn.result?.questions;
   const labels=q.map(a=>a.text);rec.questionsMatch=JSON.stringify(labels)===JSON.stringify(records[0].questions?.map(a=>a.text));
   if(!rec.questionsMatch){rec.notes.push('Changed questions, no answer submitted.');return}
   const a=records[1].answers;await card.waitFor();
   for(const [i,question] of q.entries()){
    if(Array.isArray(a))await card.getByText(a[i],{exact:true}).filter({visible:true}).first().click();
    else{
     const option=card.getByText('自己填写',{exact:true}).filter({visible:true});if(await option.count())await option.first().click();
     const value=a[records[0].questions[i].id];assert.ok(value);await card.locator('textarea[data-question-id="'+question.id+'"]').fill(value);
    }
    if(i+1<q.length)await card.getByRole('button',{name:'下一题'}).click();
   }
   turn=await submit(get('studio-intake-submit'));
  }
  if(turn?.status!=='prototype')return;
  rec.workingKind=turn.result.readiness.working?.spaceId; 
  const host=page.locator('#studio-prototype');await page.locator('.studio-bp[aria-busy=false]').waitFor();
  const read=()=>client(app)(`/api/projects/${id}/requirement-space/trials`),t=await read(),plan=t.surface?.plan??{};
  rec.kind=plan.kind??t.surface?.kind??null;rec.title=t.title;rec.available=!!(await host.innerText()).trim();rec.commands=t.commands.map(c=>[c.name,c.inputs.map(i=>i.name)]);
  rec.projections=t.flowCheck.scenarios.flatMap(s=>s.steps?.filter(v=>v.kind==='projection').map(v=>v.stage)??[]);rec.flowStatus=t.flowCheck.status;
  rec.automaticCheckCount=t.flowCheck.scenarios.filter(s=>s.independent).length;
  rec.visible=(await host.innerText()).slice(0,430);rec.fields=plan.fields?.map(f=>f.label);rec.rules=Object.keys(plan).filter(k=>['share','elapsed','deadline','date','latest','log','calculation','formulas','signals','threshold','expressions','summary'].includes(k)&&!!plan[k]);
  await page.reload();await page.locator('.studio-bp[aria-busy=false]').waitFor();const again=await read();assert.deepEqual(again.working,t.working);assert.equal(again.worldHash,t.worldHash);rec.reopened=true;
  rec.business=t.flowCheck.business??[];
  const dir=join(dataRoot,'projects',id),before=readReleaseReview(dir);
  await get('studio-review-open').click();await get('studio-review-close').waitFor();
  await page.waitForFunction(()=>document.querySelector('#studio-release-host')?.innerText.length>28);
  const button=page.getByRole('button',{name:'按原型整理验收条件',exact:true});
  if(!await button.count()){rec.noLocalOption=true;return}
  const r=page.waitForResponse(r=>r.url().endsWith('/releases')&&r.request().method()==='POST');
  await button.click();const response=await r;rec.http=response.status();rec.reason=(await response.json()).error??null;
  const after=readReleaseReview(dir);assert.equal(after.contract,null);assert.deepEqual(after.versions,[]);assert.equal(before.suggestion,null);
  rec.criteria=after.suggestion?.contract?.acceptance?.map(a=>a.text);
  rec.draft=!!after.suggestion;assert.equal(rec.draft,response.ok());if(rec.draft)assert.equal(after.suggestion.model.calls,0);
  assert.equal(t.worldHash,(await read()).worldHash);rec.trialUnchanged=true;
 }catch(e){rec.scriptIssue=e.message.slice(0,310);console.log('diagnostic issue',task,rec.scriptIssue)}
 finally{await page.close();await app.close();report.cases.push(rec);console.log(task,rec.turns.map(t=>t.status),rec.designs,rec.blockedAdditional,rec.notes,rec.rules);}
}
try{for(const task of new Set(source.map(r=>r.taskId)))await replay(task);
 report.lockAfter=verify();report.finished=new Date().toISOString();assert.equal(report.lock,report.lockAfter);
 assert.equal(report.cases.length,11);assert.deepEqual(report.remote,[]);assert.deepEqual(report.builds,[]);assert.deepEqual(report.errors,[]);assert.equal(report.cases.filter(r=>r.scriptIssue).length,0);
 console.table(report.cases.map(r=>({task:r.task,prototype:r.available??false,extraBlocked:r.blockedAdditional,flow:r.flowStatus,localDraft:r.draft,reason:r.reason})));
 if(process.argv.includes('--record'))writeFileSync(join(import.meta.dirname,'archive-check.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}finally{await browser.close()}
