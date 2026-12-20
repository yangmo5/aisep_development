// Simulated approval in a separate Studio. Stop it before exercising the installed tool.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {probe} from './audio-probe.mjs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {DEVELOPMENT_PROMPT} from '../../agent-v1/ui/shared/development-request.js';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readDevelopmentInput} from '../../agent-v1/server/engine2/requirements-package-adapter.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const out=path.resolve(process.argv[2]);fs.mkdirSync(out,{recursive:false});
const root=createTempDir('isolated-tool-'),dataRoot=path.join(root,'studio');
const receipt={node:process.version,simulatedApprovals:true,humanApproval:false,externalCalls:0,replays:0,checks:[],releases:[],errors:[]};
const key=process.argv[3]??'savedBeat',quote=key==='offer',saved=key==='savedBeat';
const archive=JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop',quote?'r10/initial/receipt.json':'r9/live/'+key+'.json'),'utf8'));
const input=receipt.input=archive.input;receipt.case=key;
const mock={defaultSelection:{},async chat(messages){const index=receipt.replays++;assert.ok(messages.at(-1).content.includes(input));return {content:archive.calls[index].answer};}};
let app,browser,baseUrl,here,dir,phase,studio,page,child,cwd,data;
const password=randomBytes(24).toString('hex');
const step=s=>{phase=s;console.log(s);};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const run=(cwd,args)=>{const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8',windowsHide:true,timeout:25000});if(r.status!==0)throw Error('Generated management command failed: '+r.stderr.slice(0,250));return r.stdout;};
async function req(endpoint,body){
 const r=await fetch(app.baseUrl+'/api/projects/'+here+endpoint,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
 const result=await r.json();if(!r.ok)throw Error(r.status+' '+JSON.stringify(result).slice(0,380));return result;
}
async function build(){
 const version='first';
 step('release-'+version);const work=(await req('/requirement-space/releases')).working;
 const confirm=await req('/requirement-space/releases',{action:'fast-confirm',requestId:'isolated.upgrade.'+version,workingRevision:work.revision,workingHash:work.hash,confirmed:true,includeApplicationEnvironment:true,replaceApplicationEnvironment:false});
 const {input:dev}=readDevelopmentInput(dir);receipt.businessVersion=dev.businessVersion?.id??null;assert.equal(receipt.businessVersion,'V1');assert.equal(dev.inputHash,confirm.inputHash);
 const generated=await req('/messages',{text:DEVELOPMENT_PROMPT+'\nDevelopment input: '+confirm.inputHash,expectedDevelopmentInputHash:confirm.inputHash});
 assert.ok(generated.accepted);const start=Date.now();let run;step('build-'+version);
 while(Date.now()-start<200000){run=app.store.readRun(here,generated.runId);if(['failed','completed','stopped'].includes(run?.status))break;await new Promise(resolve=>setTimeout(resolve,500));}
 const project=app.store.readProject(here),{previewRevision:revision,previewBuildHash:buildHash}=project;
 const record={version:receipt.businessVersion,revision,buildHash,inputHash:confirm.inputHash,ms:Date.now()-start,calls:run?.calls,status:run?.status,error:run?.error?.code};receipt.releases.push(record);save();
 if(run?.status!=='completed'){
  const home=path.join(dir,'runs',generated.runId,'harness','attempt-1');
  if(fs.existsSync(home)){
   const files=fs.readdirSync(home);console.log('Attempt',files);
   for(const f of ['application-dispatch.json','staged-checks.json','attempt.json'])if(files.includes(f)){
    const o=read(path.join(home,f));const detail=JSON.stringify(o.reasons??o.checks?.filter?.(c=>c.level==='fail')??o.diagnostics??o.error??null);
    console.log(f,detail.slice(0,1470));
   }
  }
  throw Error(JSON.stringify(run?.error??{run:run?.status}).slice(0,320));
 }
 return {record,params:{expectedInputHash:confirm.inputHash,expectedRevision:revision,expectedBuildHash:buildHash},file:dev.applicationProfile.contract.database.file};
}
async function install({record,params}){
 step('deploy-'+record.version);const installed=await req('/deployment',params);
 assert.equal(installed.status,'running');assert.equal(installed.revision,record.revision);
 const state=read(path.join(dir,'deployment-application-state.json')),launch=read(state.launchReceiptPath);
 baseUrl=installed.url;record.running=true;record.operationId=state.operationId;save();
 assert.ok(launch.packageDirectory.startsWith(root+path.sep)&&launch.dataDirectory.startsWith(root+path.sep));
 return launch;
}
async function boot(){
 child=spawn(process.execPath,['server.mjs','--host','127.0.0.1','--port','0','--data-dir',data],{cwd,stdio:['ignore','pipe','pipe'],windowsHide:true});
 const lines=createInterface({input:child.stdout});let error='';child.stderr.on('data',bytes=>error+=bytes);
 const timer=setTimeout(()=>child.kill(),12000);
 try{for await(const line of lines){const r=JSON.parse(line);if(r.port){baseUrl=`http://127.0.0.1:${r.port}`;return;}}throw Error('Application startup failed '+error.slice(-380));}
 finally{clearTimeout(timer);lines.close();}
}
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const closed=once(child,'exit');child.kill();await closed;}child=null;}
const buttons=(locator,name)=>locator.getByRole('button',{name,exact:true});
const openStudio=()=>startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient:mock,canonicalNarrative:true,
  unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
const tool=p=>p.getByTestId(quote?'ws-view':'pulse');
const photo=label=>page.screenshot({path:path.join(out,label+'.png')});
const control=name=>tool(page).getByTestId('pulse-'+name);
const field=label=>tool(page).locator('.ws-field').filter({hasText:label}).locator('.ws-input');
const writeIds=[],payloads=[];
async function calculate(price,qty,rate,expected){
 await field(/单价/).fill(String(price));await field(/数量/).fill(String(qty));await field(/折扣|折率/).fill(String(rate));
 const outputs=await tool(page).locator('.ws-preview .ws-amount strong').allTextContents();
 if(expected===null)assert.equal(outputs.length,0);else assert.equal(outputs.at(-1),expected);
 receipt.checks.push({price,qty,rate,expected,outputs});
}
async function login(width){
 page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(6000);
 await page.addInitScript(probe);page.on('pageerror',e=>receipt.errors.push(e.message));
 page.on('request',r=>{const url=new URL(r.url());if(url.origin!==baseUrl)receipt.errors.push('unexpected network origin');
   if(url.pathname.includes('/api/commands/')&&r.method()==='POST'){const data=r.postDataJSON();payloads.push(data);writeIds.push(data['save.id']??data['run.id']??data['edit.id']??'unexpected');}
 });
 await page.goto(baseUrl);await page.locator('input[name=username]').fill('owner');await page.locator('input[name=password]').fill(password);
 await buttons(page,'登录').click();await tool(page).waitFor();
 assert.equal(await page.evaluate(()=>window.soundMeter.opened),0);
 assert.ok(await tool(page).evaluate(n=>n.scrollWidth-n.clientWidth<2));
}
async function pattern(){
 const step=n=>tool(page).locator(`[data-step="${n}"]`);
 await control('clear').click();await step(1).click();await step(3).click();
 if(await control('tempo').count()){await control('tempo').fill('120');await control('tempo').press('Enter');}
 await control('play').click();await page.waitForFunction(()=>window.soundMeter.lights.length>=2);
 if(key!=='signal')await page.waitForFunction(()=>window.soundMeter.signal.length>=2);
 await photo('play');await control('play').click();
 const sample=receipt.sample=await page.evaluate(()=>window.soundMeter);
 assert.deepEqual(sample.lights.slice(0,2).map(s=>s.step),[1,3]);
 if(key==='signal')assert.equal(sample.opened,0);
 else{const gap=receipt.gapMs=Math.round((sample.signal[1].t-sample.signal[0].t)*1000);assert.ok(Math.abs(gap-1000)<45);assert.equal(sample.closed,sample.opened);}
 assert.equal(writeIds.length,0);
 const duration=await step(3).evaluate(n=>getComputedStyle(n).transitionDuration);receipt.transition=duration;
 assert.equal(duration,'0s');
 if(!saved){assert.equal(await control('save').count(),0);return;}
 assert.ok(await control('save').evaluate(n=>n.offsetHeight<50));
 // A refresh that temporarily cannot read must be recoverable without a full reload.
 await control('name').fill('未保存的草稿');
 let dropped=0;await page.route('**/api/queries/**',route=>{dropped++;return route.abort();},{times:1});
 await page.locator('#refresh').click();await page.locator('#notice').waitFor();assert.equal(dropped,1);
 assert.equal(await control('name').inputValue(),'未保存的草稿');
 await control('play').click();await page.waitForFunction(()=>window.soundMeter.opened===2);await control('play').click();
 receipt.checks.push('immediate playback after failed read with unsaved draft');await control('name').fill('');
 await page.locator('#refresh').click();await page.locator('#notice').filter({hasText:'已刷新'}).waitFor();
 await control('play').click();await page.waitForFunction(()=>window.soundMeter.opened>=3);await control('play').click();
 assert.equal(writeIds.length,0);
 await control('save').click();assert.equal(writeIds.length,0);
 for(const i of [0,1]){
   if(i){
     await step(2).click();await page.route('**/api/queries/**',route=>route.fulfill({status:500,body:'{}'}),{times:1});
   }
   await control('name').fill('同名节奏');await control('save').click();
   if(i){
     await page.locator('#notice').filter({hasText:'已保存'}).waitFor();assert.equal(await control('save').count(),0);
     await page.locator('#refresh').click();receipt.checks.push('post-save failed read recovered without re-submission');
   }
   await control('load').nth(i).waitFor();assert.equal(writeIds.length,i+1);
 }
 assert.equal(new Set(writeIds).size,2);assert.ok(!writeIds.includes('unexpected'));
}
try{
 app=await openStudio();step('intake');browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});receipt.browser=browser.version();
 studio=page=await browser.newPage({viewport:{width:1440,height:900}});studio.setDefaultTimeout(8000);studio.on('pageerror',e=>receipt.errors.push(e.message));
 await studio.goto(app.baseUrl+'/?lang=zh-CN');const start=studio.getByTestId('studio-start-input');await start.fill(input);await start.press('Control+Enter');
 if(quote){const card=studio.getByTestId('studio-intake-card');await card.locator('[data-option-id=__other__]').check();await card.locator('textarea:visible').fill(archive.reply);await studio.getByTestId('studio-intake-submit').click();}
 await tool(studio).waitFor();here=new URL(studio.url()).searchParams.get('project');dir=app.store.projectDir(here);
 if(saved){await control('name').fill('只在试用中存在');await control('save').click();await control('load').waitFor();}
 if(quote){await calculate(8,2,90,'30.00');await tool(page).getByTestId('ws-save').click();await page.locator('.ws-entry').waitFor();}
 await studio.getByTestId('project-understanding').getByText('项目理解 V1',{exact:true}).waitFor();
 await photo('studio');const release=await build();const launch=await install(release);
 step('separate');cwd=launch.packageDirectory;data=launch.dataDirectory;
 await studio.close();await app.close();app=null;receipt.studioStopped=true;
 run(cwd,['manage.mjs','user','add','--username','owner','--password',password,'--roles','role.owner','--data-dir',data]);
 await boot();step('login');await login(1440);await photo('empty');
 assert.equal(await tool(page).locator('.ws-entry,[data-preset]').count(),0);receipt.checks.push('no prototype rows in application');
 if(quote){step('compute');await calculate(8,2,90,'30.00');assert.match(await page.locator('.ws-preview').innerText(),/下限|最低/);await photo('floor');
  await calculate(10,3,100,'30.00');await calculate(20,3,90,'54.00');await calculate(45,1,0,'30.00');
  for(const row of [[-1,1,50],[80,1.5,100],[8,2,101]]){await calculate(...row,null);const button=tool(page).getByTestId('ws-save');if(await button.isEnabled())await button.click();}
  await calculate(37.65,1,90,'33.89');assert.equal(writeIds.length,0);
  const named=tool(page).locator('[name=name]'),saveEstimate=tool(page).getByTestId('ws-save');
  await named.fill('同名报价');await saveEstimate.click();await page.locator('.ws-entry').waitFor();assert.equal(writeIds.length,1);
  await calculate(10,6,75,'45.00');await named.fill('同名报价');await saveEstimate.click();await page.locator('.ws-entry').nth(1).waitFor();
  await page.locator('.ws-entry').filter({hasText:'45.00'}).getByRole('button',{name:'修改'}).click();
  await calculate(10,6,80,'48.00');await saveEstimate.click();await page.locator('.ws-entry').filter({hasText:'48.00'}).waitFor();
  assert.equal(writeIds[2],writeIds[1]);assert.notEqual(writeIds[0],writeIds[1]);
 }else{step('play');await pattern();}
 step('restart');await page.close();await stop();
 const {openDatabase}=await import(pathToFileURL(path.join(cwd,'lib/db.mjs')).href);
 const {executeCommand,loadWorld}=await import(pathToFileURL(path.join(cwd,'lib/repository.mjs')).href);
 const db=openDatabase(data),actor={roles:['role.owner'],actorId:'test.owner'};
 try{
    const before=loadWorld(db),count=()=>db.prepare('SELECT total_changes() AS n').get().n,baseline=count();
    const call=(op,fields)=>executeCommand(db,'action.interaction.'+op,fields,actor).status;
    if(quote){
      const f=Object.keys(payloads[0]).find(k=>payloads[0][k]===90000);assert.ok(f);
      assert.equal(call('run',{...payloads[0],'run.id':'extra',[f]:101000}),'denied');
    }else if(saved)assert.equal(call('save',{'save.mask':16,'save.bpm':120,'save.id':'extra','save.name':'节奏'}),'denied');
    else{
      const valid={'play.id':'a','play.bpm':120,'play.mask':3};
      assert.equal(call('play',valid),'allowed');assert.equal(call('play',valid),'allowed');assert.equal(call('play',{...valid,'play.mask':-1}),'denied');
    }
    assert.equal(count(),baseline);assert.deepEqual(loadWorld(db),before);receipt.checks.push('repository unchanged including zero sqlite changes');
 }finally{db.close();}
 await boot();await login(1280);
 if(quote){await page.locator('.ws-entry').nth(1).waitFor();assert.equal(await page.locator('.ws-entry').count(),2);for(const n of ['33.89','48.00'])assert.equal(await page.locator('.ws-entry').filter({hasText:n}).count(),1);}
 else if(saved){
   for(const [i,id] of writeIds.entries()){
    await page.locator(`[data-preset="${id}"]`).click();
    const active=await tool(page).locator('[data-step][aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>+n.dataset.step));
    assert.deepEqual(active,i?[1,2,3]:[1,3]);receipt.checks.push({id,active});
   }
 }else assert.equal(await control('load').count(),0);
 receipt.writes=writeIds.length;await photo('restored');
 if(!quote){await control('play').click();await page.waitForFunction(()=>window.soundMeter.lights.length>0);}
 await page.locator('#exit').click();await page.locator('#login').waitFor();
 if(saved){
   await page.locator('input[name=username]').fill('owner');await page.locator('input[name=password]').fill(password);await buttons(page,'登录').click();
   await control('load').nth(1).waitFor();assert.equal(await control('name').inputValue(),'');
   await page.route('**/api/queries/**',route=>route.fulfill({status:401,body:'{}'}),{times:1});
   await control('name').fill('仅本次草稿');await control('play').click();await page.locator('#refresh').click();await page.locator('#login').waitFor();
   receipt.checks.push('sign out and expired sign-in close playback');
 }
 const end=await page.evaluate(()=>window.soundMeter);assert.equal(end.opened,end.closed);assert.deepEqual(receipt.errors,[]);
 assert.equal(receipt.replays,quote?2:1);receipt.passed=true;step('done');
}catch(e){receipt.failedAt=phase;receipt.failure=e.message.slice(0,380);console.log(receipt.failure);if(page&&!page.isClosed()){await photo('failure').catch(()=>{});console.log((await page.locator('body').innerText()).slice(-320));}throw e;}
finally{save();await stop();await browser?.close();await app?.close();removeTempDir(root);}
