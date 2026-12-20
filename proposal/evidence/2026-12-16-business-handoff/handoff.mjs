// Desktop reproduction from the eight archived source projects. Only copies are passed to Studio.
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,cpSync,readFileSync,readdirSync,mkdirSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {archive,launch,startServer} from '../2026-12-16-task-prototypes/fixtures.mjs';
import {sha,manifest} from '../2026-12-16-task-prototypes/lock.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {suggestProcessReview,compileDirectReleaseContract} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
const report={scope:'Click the local acceptance proposal button only, on private copies of the recorded origins of the eight delivery projects. No actual approval. Do not call an AI fallback.',lock:manifest().sha,started:new Date().toISOString(),projects:[],blocked:[],errors:[],modelAttempts:0};
function fingerprint(dir){
 const listing=readdirSync(dir,{recursive:true,withFileTypes:true});assert.ok(listing.every(f=>!f.isSymbolicLink()));
 const files=listing.filter(f=>f.isFile()).map(f=>relative(dir,join(f.parentPath,f.name))).sort();
 return sha(JSON.stringify(files.map(file=>[file,sha(readFileSync(join(dir,file)))])));
}
const archived=archive('studio-projects').projects;
const dataRoot=mkdtempSync(join(tmpdir(),'aisep-handoff-check-'));mkdirSync(join(dataRoot,'projects'));
const original=t=>resolve(t.origin,'projects',t.id),copy=t=>join(dataRoot,'projects',t.id);
for(const a of archived){assert.match(a.id,/^p_20261216_[a-z0-9]{6}$/);assert.match(a.origin,/^code\/data\/studio-task-1216(?:-retest|-targeted)?$/);assert.equal(fingerprint(original(a)),a.originalFiles);cpSync(original(a),copy(a),{recursive:true,errorOnExist:true,force:false});assert.equal(fingerprint(copy(a)),a.originalFiles)}
const app=await startServer({port:0,dataRoot,env:{},unifiedIntake:true,loadEnv:false,modelClient:{defaultSelection:{model:'offline'},async chat(){report.modelAttempts++;throw Error('No model allowed')}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const browser=await launch();
try{for(const a of archived){
 const dir=copy(a),before=readPrototypeTrial(dir),initial=readReleaseReview(dir),space=readSpaceRecord(dir).space;
 assert.equal(before.working.hash,a.working.hash);assert.equal(before.worldHash,a.worldHash);assert.equal(initial.contract,null);assert.equal(initial.suggestion,null);
 const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(20000);
 const api=`/api/projects/${a.id}/requirement-space/releases`;
 const rec={source:a.source,id:a.id,title:a.title,layout:a.layout,workingHash:a.working.hash,trial:before.flowCheck.status,rolesUnchangedFromArchive:true,actions:space.base.model.actions.map(op=>op.id),allowedInTrajectories:[...new Set(space.trajectories.flatMap(t=>t.steps.filter(s=>s.expect?.status==='allowed'&&s.actionId).map(s=>s.actionId)))],extraReadback:before.flowCheck.scenarios.filter(s=>s.independent).flatMap(s=>s.steps.map(p=>p.stage)),posts:[]};
 rec.notInAllowedSteps=rec.actions.filter(id=>!rec.allowedInTrajectories.includes(id));
 page.on('pageerror',e=>report.errors.push(e.message));
 await page.route('**/*',route=>{const r=route.request(),url=new URL(r.url());if(r.url().startsWith(app.baseUrl+'/')){if(r.method()==='GET')return route.continue();if(r.method()==='POST'&&url.pathname===api&&r.postDataJSON().action==='suggest-process-review'){rec.posts.push('suggest-process-review');return route.continue()}}
 report.blocked.push(url.pathname);return route.abort()});
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN&project='+a.id);await page.locator('.studio-bp[aria-busy=false]').waitFor();await page.getByTestId('studio-review-open').click();
  const button=page.getByRole('button',{name:'按原型整理验收条件',exact:true});await button.waitFor();const drafting=performance.now();const p=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(api));await button.click();const response=await p,body=await response.json();rec.http=response.status();rec.error=body.error??null;rec.message=body.message??null;
  if(!response.ok()){
   console.log('error',a.source,body.diagnostics);
   await button.waitFor();await page.waitForFunction(()=>!!document.querySelector('#studio-release-host [role=status]')?.textContent?.trim(),null,{timeout:2200}).catch(()=>{});
   rec.statusText=(await page.locator('#studio-release-host [role=status]').allTextContents()).filter(Boolean).map(s=>s.slice(0,280));
   if(process.argv.includes('--record')&&a.source==='blind-retest-numeric')await page.screenshot({path:join(import.meta.dirname,'draft-error.png')});
   // Preserve specific preflight codes on a failed run.
   try{suggestProcessReview(dir,{workingRevision:initial.working.revision,workingHash:initial.working.hash});throw Error('Inconsistent preflight')}
   catch(e){assert.equal(e.code,rec.error);rec.details=(e.diagnostics??[]).map(d=>({code:d.code,id:d.objectId,message:d.message}));}
  }else{
   const {suggestion,candidate}=compileDirectReleaseContract(dir);rec.criteria=suggestion.acceptance.map(o=>o.text);rec.scenarios=suggestion.specification.scenarios.map(sc=>({name:sc.name,steps:sc.steps.map(s=>[s.actionId??s.queryId,s.expect.status])}));
   const steps=suggestion.specification.scenarios.flatMap(s=>s.steps);
   for(const op of [...rec.actions,...candidate.queryModule.queries.map(q=>q.id)])assert.ok(steps.some(s=>(s.queryId??s.actionId)===op&&s.expect.status==='allowed'),op);
   const reads=steps.filter(s=>s.queryId&&s.expect.status==='allowed');
   rec.identifiedReads=reads.filter(s=>s.actorId&&s.actorRoles.length===1).length;
   if(space.presentation.surface.kind==='flow'){
    assert.equal(rec.identifiedReads,reads.length);assert.ok(reads.some(s=>s.expect.rows.length===0)&&reads.some(s=>s.expect.rows.length>0));
    rec.participants=[...new Set(reads.map(s=>s.actorId))];assert.ok(rec.participants.length>=3);
   }
   const criteria=page.locator('#studio-release-host .review-proposal textarea');await criteria.first().waitFor();assert.deepEqual(await criteria.evaluateAll(els=>els.map(el=>el.value)),rec.criteria);
   rec.draftVisibleMs=Math.round(performance.now()-drafting);
   if(a.source==='blind-retest-numeric'){
     const target=criteria.last();await target.scrollIntoViewIfNeeded();
     await page.screenshot({path:process.argv.includes('--record')?join(import.meta.dirname,'draft.png'):'tmp/business-draft.png'});
   }
   await page.reload();await criteria.first().or(page.getByTestId('studio-review-open')).first().waitFor({timeout:3000}).catch(()=>{});if(!await criteria.first().isVisible()&&await page.getByTestId('studio-review-open').isVisible())await page.getByTestId('studio-review-open').click();
   await criteria.first().waitFor();assert.deepEqual(await criteria.evaluateAll(els=>els.map(el=>el.value)),rec.criteria);rec.reopened=true;
  }
  const after=readReleaseReview(dir);rec.hasSuggestion=!!after.suggestion;rec.worldUnchanged=readPrototypeTrial(dir).worldHash===before.worldHash;rec.confirmations=after.versions.length;
  assert.equal(after.contract,null);assert.equal(rec.confirmations,0);assert.equal(rec.worldUnchanged,true);assert.equal(rec.hasSuggestion,response.ok());assert.equal(rec.posts.length,1);
  console.log(a.source,rec.http,rec.notInAllowedSteps,rec.details?.map(d=>[d.code,d.id]),rec.statusText);report.projects.push(rec);
 }finally{await page.close()}
}}finally{await browser.close();await app.close()}
report.originalFilesUnchanged=archived.every(a=>fingerprint(original(a))===a.originalFiles);assert.ok(report.originalFilesUnchanged);
report.finished=new Date().toISOString();report.lockAfter=manifest().sha;assert.equal(report.modelAttempts,0);assert.deepEqual(report.blocked,[]);assert.deepEqual(report.errors,[]);
assert.equal(report.lock,report.lockAfter);assert.equal(report.projects.filter(p=>p.http===200&&p.hasSuggestion).length,8);
if(process.argv.includes('--record'))writeFileSync(join(import.meta.dirname,'handoff.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});else console.log(JSON.stringify(report,null,2));



