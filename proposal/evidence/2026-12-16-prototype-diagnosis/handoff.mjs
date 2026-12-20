// Desktop reproduction from the eight archived source projects. Only copies are passed to Studio.
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,cpSync,readFileSync,readdirSync,mkdirSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {archive,launch,startServer} from '../2026-12-16-task-prototypes/fixtures.mjs';
import {sha,verify} from '../2026-12-16-task-prototypes/lock.mjs';
import {readPrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {suggestProcessReview,compileDirectReleaseContract} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
const report={scope:'Click the local acceptance proposal button only, on private copies of the recorded origins of the eight delivery projects. No actual approval. Do not call an AI fallback.',lock:verify('delivery-lock'),started:new Date().toISOString(),projects:[],blocked:[],errors:[],modelAttempts:0};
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
 const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(7500);
 const api=`/api/projects/${a.id}/requirement-space/releases`;
 const rec={source:a.source,id:a.id,title:a.title,layout:a.layout,workingHash:a.working.hash,trial:before.flowCheck.status,rolesUnchangedFromArchive:true,actions:space.base.model.actions.map(op=>op.id),allowedInTrajectories:[...new Set(space.trajectories.flatMap(t=>t.steps.filter(s=>s.expect?.status==='allowed'&&s.actionId).map(s=>s.actionId)))],extraReadback:before.flowCheck.scenarios.filter(s=>s.independent).flatMap(s=>s.steps.map(p=>p.stage)),posts:[]};
 rec.notInAllowedSteps=rec.actions.filter(id=>!rec.allowedInTrajectories.includes(id));
 page.on('pageerror',e=>report.errors.push(e.message));
 await page.route('**/*',route=>{const r=route.request(),url=new URL(r.url());if(r.url().startsWith(app.baseUrl+'/')){if(r.method()==='GET')return route.continue();if(r.method()==='POST'&&url.pathname===api&&r.postDataJSON().action==='suggest-process-review'){rec.posts.push('suggest-process-review');return route.continue()}}
 report.blocked.push(url.pathname);return route.abort()});
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN&project='+a.id);await page.locator('.studio-bp[aria-busy=false]').waitFor();await page.getByTestId('studio-review-open').click();
  const button=page.getByRole('button',{name:'按原型整理验收条件',exact:true});await button.waitFor();const p=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(api));await button.click();const response=await p,body=await response.json();rec.http=response.status();rec.error=body.error??null;rec.message=body.message??null;
  if(!response.ok()){
   await button.waitFor();await page.waitForFunction(()=>!!document.querySelector('#studio-release-host [role=status]')?.textContent?.trim(),null,{timeout:2200}).catch(()=>{});
   rec.statusText=(await page.locator('#studio-release-host [role=status]').allTextContents()).filter(Boolean).map(s=>s.slice(0,280));
   if(process.argv.includes('--record')&&a.source==='blind-retest-numeric')await page.screenshot({path:join(import.meta.dirname,'draft-error.png')});
   // The HTTP handler omits the inner preflight detail. Repeat only the local draft operation in this same disposable copy to recover diagnostic codes.
   try{suggestProcessReview(dir,{workingRevision:initial.working.revision,workingHash:initial.working.hash});throw Error('Inconsistent preflight')}
   catch(e){assert.equal(e.code,rec.error);rec.details=(e.diagnostics??[]).map(d=>({code:d.code,id:d.objectId,message:d.message}));}
  }else{
   const {suggestion}=compileDirectReleaseContract(dir);rec.criteria=suggestion.acceptance.map(o=>o.text);rec.scenarios=suggestion.specification.scenarios.map(sc=>({name:sc.name,steps:sc.steps.map(s=>[s.actionId??s.queryId,s.expect.status])}));
  }
  const after=readReleaseReview(dir);rec.hasSuggestion=!!after.suggestion;rec.worldUnchanged=readPrototypeTrial(dir).worldHash===before.worldHash;rec.confirmations=after.versions.length;
  assert.equal(after.contract,null);assert.equal(rec.confirmations,0);assert.equal(rec.worldUnchanged,true);assert.equal(rec.hasSuggestion,response.ok());assert.equal(rec.posts.length,1);
  console.log(a.source,rec.http,rec.notInAllowedSteps,rec.details?.map(d=>[d.code,d.id]),rec.statusText);report.projects.push(rec);
 }finally{await page.close()}
}}finally{await browser.close();await app.close()}
report.originalFilesUnchanged=archived.every(a=>fingerprint(original(a))===a.originalFiles);assert.ok(report.originalFilesUnchanged);
report.finished=new Date().toISOString();report.lockAfter=verify('delivery-lock');assert.equal(report.modelAttempts,0);assert.deepEqual(report.blocked,[]);assert.deepEqual(report.errors,[]);
if(process.argv.includes('--record'))writeFileSync(join(import.meta.dirname,'handoff.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});else console.log(JSON.stringify(report,null,2));
