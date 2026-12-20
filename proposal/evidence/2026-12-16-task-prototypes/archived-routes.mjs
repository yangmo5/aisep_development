const delivery=process.argv.includes('--delivery'),lockName=delivery?'delivery-lock':'final-lock';
// Local diagnostic. A newer runtime receives old design replies and exact
// answers to matching questions. It cannot call a provider. This is NOT a
// measurement of live generation or an assertion that a task was completed.
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {archive,launch,startServer,client,save,file} from './fixtures.mjs';
import {verify} from './lock.mjs';
const report={source:'Offline replay of archived designs at the final code revision. First design reply for each exact input and clarification, no fallback or view model. No model-generated quality scores. This diagnoses available controls only.',lock:verify(lockName),started:new Date().toISOString(),cases:[],errors:[],builds:[],remote:[]};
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
 const app=await startServer({port:0,dataRoot:mkdtempSync(join(tmpdir(),'aisep-archive-check-')),env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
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
  const host=page.locator('#studio-prototype');await page.locator('.studio-bp[aria-busy=false]').waitFor();
  const read=()=>client(app)(`/api/projects/${id}/requirement-space/trials`),t=await read(),plan=t.surface?.plan??{};
  rec.kind=plan.kind??t.surface?.kind??null;rec.title=t.title;rec.available=!!(await host.innerText()).trim();rec.commands=t.commands.map(c=>[c.name,c.inputs.map(i=>i.name)]);
  rec.projections=t.flowCheck.scenarios.flatMap(s=>s.steps?.filter(v=>v.kind==='projection').map(v=>v.stage)??[]);rec.flowStatus=t.flowCheck.status;
  rec.automaticCheckCount=t.flowCheck.scenarios.filter(s=>s.independent).length;
  rec.visible=(await host.innerText()).slice(0,430);rec.fields=plan.fields?.map(f=>f.label);rec.rules=Object.keys(plan).filter(k=>['share','elapsed','deadline','date','latest','log','calculation','formulas','signals','threshold','expressions','summary'].includes(k)&&!!plan[k]);
  await page.reload();await page.locator('.studio-bp[aria-busy=false]').waitFor();const again=await read();assert.deepEqual(again.working,t.working);assert.equal(again.worldHash,t.worldHash);rec.reopened=true;
  if(delivery&&['first/personal','first/shared','fresh/volume','targeted/volume'].includes(task)){
   const expected={'first/personal':/上次联系日期.*到期日.*提前 90 天/,'first/shared':/签字意见/,'fresh/volume':/更换日期.*不参与数值计算/,'targeted/volume':/满 7 天/}[task];
   await page.locator('[data-tab=understanding]').click();await get('doc-trial-inputs').waitFor();await get('doc-trial-steps').waitFor();
   const fields=await get('doc-trial-inputs').innerText(),steps=await get('doc-trial-steps').innerText();
   const rules=await get('doc-trial-rules').count()?await get('doc-trial-rules').innerText():'';
   assert.match([rules,fields,steps].join(' '),expected);assert.doesNotMatch(fields+rules,/undefined|null|\[object Object\]/);
   if(task==='fresh/volume'){
    assert.match(fields,/已用天数\s+手动输入/);assert.match(fields,/每周期用量\s+自动计算/);assert.match(rules,/取较大值/);
   }
   rec.guide={fields,steps,rules};await get('doc-trial-steps').scrollIntoViewIfNeeded();await page.screenshot({path:file('readback-'+task.replace('/','-')+'.png')});
   await get('studio-review-open').click();await get('studio-review-close').waitFor();await page.waitForFunction(()=>document.querySelector('#studio-release-host')?.innerText.length>28);
   const panel=await page.locator('#studio-release-panel').innerText();assert.match(panel,expected);if(!rec.automaticCheckCount)assert.match(panel,/未独立核对业务结果/);
   await get('studio-review-close').click();await page.goto(`${app.baseUrl}/?lang=en&project=${id}`);await page.locator('.studio-bp[aria-busy=false]').waitFor();
   await page.locator('[data-tab=understanding]').click();await get('doc-trial-inputs').waitFor();const english=await get('doc-trial-inputs').innerText();assert.match(english,/Required/);
   if(task==='fresh/volume')assert.match(english,/Manual input/);rec.guide.english=true;
   assert.equal((await read()).worldHash,t.worldHash);
  }
 }catch(e){rec.scriptIssue=e.message.slice(0,310);console.log('diagnostic issue',task,rec.scriptIssue)}
 finally{await page.close();await app.close();report.cases.push(rec);console.log(task,rec.turns.map(t=>t.status),rec.designs,rec.blockedAdditional,rec.notes,rec.rules);}
}
try{for(const task of new Set(source.map(r=>r.taskId)))await replay(task);
 report.lockAfter=verify(lockName);report.finished=new Date().toISOString();save(delivery?'archived-routes-delivery':'archived-routes',report);
 assert.equal(report.cases.length,11);assert.deepEqual(report.remote,[]);assert.deepEqual(report.builds,[]);assert.deepEqual(report.errors,[]);assert.equal(report.cases.filter(r=>r.scriptIssue).length,0);
}finally{await browser.close()}
