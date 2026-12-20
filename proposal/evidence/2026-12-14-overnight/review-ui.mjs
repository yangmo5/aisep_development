// All reviews are synthetic on temporary copies. In HANDOFF mode intercept the build after native adoption.
import {checkStudio} from './studio-helper.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {dir,code} from './meter.mjs';
const cases=process.argv.slice(2),handoff=process.env.HANDOFF==='1';
for(const run of cases.length?cases:['expense-final','receiving-final','proof-first']){
 const en=run.startsWith('proof-')||run==='content-v2';
 await checkStudio((handoff?'handoff-':'review-')+run,run,async({page,loc,find,pass,shot,trial,submit,open,report,app,meta})=>{
  page.setDefaultTimeout(14000);const tr=(zh,eng)=>en?eng:zh;
  let buildAttempts=[];
  await page.route('**/api/projects/*/messages',async route=>{
   if(route.request().method()!=='POST')return route.continue();
   buildAttempts.push(route.request().postDataJSON().expectedDevelopmentInputHash);
   return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'TEST_END',message:'Simulated build boundary reached. No model started.'})});
  });
  if(en)await open('en');
  const review=async()=>{const r=await page.request.get(`${app.baseUrl}/api/projects/${meta.id}/requirement-space/releases`);assert.ok(r.ok());return r.json()};
  report.syntheticReview=true;report.actions=[];
  page.on('request',req=>{if(req.method()==='POST' && /\/(?:conversation|releases)$/u.test(req.url())){const body=req.postDataJSON();report.actions.push(body.action??body.intent)}});
  page.on('response',async r=>{if(r.url().endsWith('/conversation')&&r.request().method()==='POST'){const {turn}=await r.json();console.log(turn?.status);if(turn?.status==='blocked')console.log(JSON.stringify(turn.result).slice(0,1300));}if(!r.ok()&&r.url().includes('/api/'))console.error(r.status(),r.url(),(await r.text()).slice(0,300))});
  const b=(zh,eng)=>page.getByRole('button',{name:tr(zh,eng),exact:true});
  const click=async(zh,eng)=>{const label=tr(zh,eng);console.log('click',label);await b(zh,eng).click();await page.waitForLoadState('networkidle')};
  const show=async()=>{if(await loc('#studio-project-mode').isVisible())await loc('#studio-project-mode').click();await loc('#studio-review-open').click();};
  await submit(()=>find('record-samples').click());const t=await trial();await show();
  const before=await review();assert.ok(!before.contract&&!before.suggestion);assert.equal(before.versions.length,0);
  for(const i of [1,2]){
   await click('按原型整理验收条件','Prepare criteria from prototype');
   const draft=await review();assert.equal(draft.suggestion.model.calls,0);assert.equal(draft.contract,null);
   assert.equal((await trial()).worldHash,t.worldHash);
   const criteria=loc('.process-criteria textarea').first();await criteria.waitFor();
   if(i===1){await criteria.fill((await criteria.inputValue())+tr(' 核对单号。',' Check the ID.'));await shot('criteria');}
   else assert.match(await criteria.inputValue(),/核对单号|Check the ID/u);
   await click('确认验收条件','Confirm acceptance');
   const grant=b('授权查询访问','Authorize query access');
   await loc('.studio-release .hci-subcard select:visible').first().waitFor();
   if(await grant.isVisible())await click('授权查询访问','Authorize query access');
   const sel=loc('.studio-release .hci-subcard select:visible');
   assert.equal(await sel.first().inputValue(),'');
   if(await sel.count()>1){
     await sel.first().selectOption('deferred');await click('将待选原文填为本次范围','Include pending sources in scope');
     assert.equal(await sel.first().inputValue(),'deferred');assert.equal(await sel.last().inputValue(),'confirmed');
   }
   await sel.first().selectOption('confirmed');if(!handoff)await shot('sources-'+i);
   await click('确认来源','Confirm sources');
   const sealed=await review();assert.ok(sealed.contract);assert.equal(sealed.versions.length,0);
   pass('Scope '+i+' reviewed by test gestures. Draft did not authorize the user, overwrite edits or source deferrals, or change trial data.');
   if(i===1){
    await click('按原型整理应用方案','Prepare app from prototype');
    await b('采用应用方案','Adopt app proposal').waitFor();assert.deepEqual((await review()).working,sealed.working);
    await shot('proposal');await click('采用应用方案','Adopt app proposal');
    assert.ok((await review()).working.revision>sealed.working.revision);
    if(!await loc('.studio-release').isVisible())await show();
   }
  }
  await b('确认并生成应用','Confirm and build app').waitFor();await shot('ready');
  assert.equal(report.calls,0);assert.equal((await trial()).worldHash,t.worldHash);assert.deepEqual((await review()).versions,[]);
  assert.equal(report.actions.some(a=>['fast-confirm','confirm','suggest-review'].includes(a)),false);
  assert.deepEqual(buildAttempts,[]);
  pass('Local application proposed, adopted and re-reviewed. No generation or model call up to the last control.');
  if(handoff){
   const attempted=page.waitForRequest(r=>r.method()==='POST' && r.url().endsWith('/messages'),{timeout:30000});
   await click('确认并生成应用','Confirm and build app');await attempted;
   const releases=await review();assert.equal(releases.versions.length,1);
   const life=await(await page.request.get(`${app.baseUrl}/api/projects/${meta.id}/lifecycle`)).json();
   assert.ok(life.development.current);assert.equal(life.permittedActions.start,true);
   assert.deepEqual(buildAttempts,[life.development.inputHash]);
   const dataDir=fs.mkdtempSync(path.join(code,'data','overnight-release-'));
   fs.cpSync(app.store.projectDir(meta.id),path.join(dataDir,'projects',meta.id),{recursive:true,errorOnExist:true,force:false});
   const record={run,id:meta.id,dataDir:path.basename(dataDir),approval:'simulated browser review and confirmation on disposable clone',modelCalls:report.calls,ok:true,
     baselineId:releases.versions[0].confirmation.id,developmentInputHash:life.development.inputHash,synthetic:true,submittedBuildIntercepted:true,actions:report.actions};
   fs.writeFileSync(path.join(dir,'handoff-release-'+run+'.json'),JSON.stringify(record,null,2)+'\n');
   pass('Simulated click confirmed the exact release and adopted it for engineering. One matching request intercepted before server generation.');
  }
 },{width:en?1280:1440,height:en?800:900});
}



