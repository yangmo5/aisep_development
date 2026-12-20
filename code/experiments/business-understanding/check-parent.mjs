// Replay public intake answers with isolated test accounts. The Studio and the
// standalone server execute the actual commands. No existing project is opened.
// node experiments/business-understanding/check-parent.mjs NEW_DIRECTORY [--small] [--release] [--leads]
import fs from 'node:fs';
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
const root=createTempDir('isolated-parent-'),dataRoot=path.join(root,'studio');
const receipt={node:process.version,simulatedApprovals:true,humanApproval:false,externalCalls:0,replays:0,checks:[],releases:[],errors:[]};
const round='r31',sample=process.argv.includes('--ticket')?'crates':'contacts';
const origin=JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname,`../../../proposal/evidence/2026-12-19-loop/r31/${sample}/receipt.json`),'utf8'));
const plan=JSON.parse(origin.calls[0].answer).workspace;receipt.sample=sample;
const input=origin.input, answer=origin.calls.map(c=>c.answer);
const mock={defaultSelection:{},async chat(messages){const next=answer[receipt.replays++];assert.ok(next,'unexpected call '+receipt.replays);assert.ok(messages.at(-1).content.includes(input));return {content:next};}};
let app,browser,baseUrl,here,dir,phase,studio,page,child,cwd,data;
const accounts=new Map(['alpha','bravo','charlie'].map(name=>[name,randomBytes(18).toString('hex')]));
const step=s=>{phase=s;console.log(s);};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const run=(cwd,args)=>{const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8',windowsHide:true,timeout:25000});if(r.status!==0)throw Error('Generated management command failed: '+r.stderr.slice(0,250));return r.stdout;};
async function req(endpoint,body){
 const r=await fetch(app.baseUrl+'/api/projects/'+here+endpoint,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
 const result=await r.json();if(!r.ok)throw Error(r.status+' '+JSON.stringify(result).slice(0,380));return result;
}
async function build(version){
 step('release-'+version);const work=(await req('/requirement-space/releases')).working;
 const confirm=await req('/requirement-space/releases',{action:'fast-confirm',requestId:'isolated.parent.'+version,workingRevision:work.revision,workingHash:work.hash,confirmed:true,includeApplicationEnvironment:true,replaceApplicationEnvironment:false});
 const {input:dev}=readDevelopmentInput(dir);assert.equal(dev.businessVersion.id,version);assert.equal(dev.inputHash,confirm.inputHash);
 const generated=await req('/messages',{text:DEVELOPMENT_PROMPT+'\nDevelopment input: '+confirm.inputHash,expectedDevelopmentInputHash:confirm.inputHash});
 assert.ok(generated.accepted);const start=Date.now();let run;step('build-'+version);
 while(Date.now()-start<200000){run=app.store.readRun(here,generated.runId);if(['failed','completed','stopped'].includes(run?.status))break;await new Promise(resolve=>setTimeout(resolve,500));}
 const project=app.store.readProject(here),{previewRevision:revision,previewBuildHash:buildHash}=project;
 const record={version,revision,buildHash,inputHash:confirm.inputHash,ms:Date.now()-start,calls:run?.calls,status:run?.status,error:run?.error?.code};receipt.releases.push(record);save();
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
const cards=p=>p.locator('.records .work-row');
async function login(name){
 const p=page=await browser.newPage({viewport:{width:name==='bravo'?1280:1440,height:name==='bravo'?800:900}});p.setDefaultTimeout(10000);
 p.on('response',r=>{if(r.url().includes('/auth/')){(receipt.logins??=[]).push({phase,account:name,op:new URL(r.url()).pathname,status:r.status()});save();}});
 p.on('pageerror',e=>receipt.errors.push(e.message));await p.goto(baseUrl);
 await p.locator('input[name=username]').fill(name);await p.locator('input[name=password]').fill(accounts.get(name));await buttons(p,'登录').click();
 await p.locator('#lists .records').waitFor();return p;
}
async function refresh(p){page=p;await buttons(p,'刷新数据').click();await p.locator('#notice').getByText(/^已刷新/u).waitFor();}
const openStudio=()=>startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient:mock,canonicalNarrative:true,
  unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
try{
 app=await openStudio();
 step('start');browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});receipt.browser=browser.version();
 studio=page=await browser.newPage({viewport:process.argv.includes('--small')?{width:1280,height:800}:{width:1440,height:900}});studio.setDefaultTimeout(8500);studio.on('pageerror',e=>receipt.errors.push(e.message));
 receipt.lifecycle=[];const requests=new WeakMap();
 studio.on('request',r=>requests.set(r,Date.now()));
 studio.on('response',async r=>{
   if(!r.url().endsWith('/lifecycle') && !r.url().includes('/trials') && r.status()<400)return;
   const entry={phase,api:new URL(r.url()).pathname.split('/').at(-1),status:r.status(),ms:Date.now()-requests.get(r.request())};receipt.lifecycle.push(entry);
   const j=await r.json().catch(()=>null);entry.state=j?.deployment?.status;entry.active=j?.execution?.activeRun?.status;entry.error=j?.code;entry.check=j?.businessCheck?.status;
   save();
 });
 await studio.goto(app.baseUrl+'/?lang=zh-CN');const start=studio.getByTestId('studio-start-input');await start.fill(input);await start.press('Control+Enter');
 const main=studio.getByTestId('linked-records');await main.waitFor();here=new URL(studio.url()).searchParams.get('project');dir=app.store.projectDir(here);
 const [parent,child]=plan.records,remove='删除'+parent.name;const item=sample==='contacts'?'陈晨':'光谱计',number=sample==='contacts'?'13812345678':'000394',name=sample==='contacts'?'球友':'主箱';
 const rows=main.locator('.lr-row');const photo=async (p,name)=>p.screenshot({path:path.join(out,name+'.png')});
 const trial=async(action,values=[],decline=false)=>{
   const form=main.locator('form.lr-form');await buttons(main,action).first().click();await form.waitFor();const fields=form.locator('input:not([type=hidden]),textarea');
   assert.equal(await fields.count(),values.length,action);for(const [i,value] of values.entries())await fields.nth(i).fill(value);
   const wait=studio.waitForResponse(r=>r.url().endsWith('/trials')&&r.request().method()==='POST'&&r.request().postDataJSON().kind==='command');await form.locator('[type=submit]').click();const r=await wait,body=await r.json();const result=body.trial??body;assert.equal(result.last.status,decline?'denied':'allowed');
   receipt.checks.push({host:'trial',action,status:result.last.status,hash:result.worldHash});save();await studio.waitForTimeout(200);
   if(!decline)await form.waitFor({state:'detached'});return result;
 };
 const values=parent.fields.map((f,i)=>i?'三层':name),detail=[item,number];
 step('same-name');assert.equal(await buttons(main,remove).count(),0);await trial(parent.add.label,values);await rows.first().waitFor();const first=await rows.first().getAttribute('data-row-key');
 await trial(parent.add.label,values);await rows.nth(1).waitFor();const other=await rows.first().getAttribute('data-row-key');assert.notEqual(first,other);await photo(studio,'two');
 await main.locator(`[data-row-key="${first}"]`).click();const inserted=await trial(child.add.label,detail);await main.getByText(new RegExp(item)).first().waitFor();
 const back=()=>buttons(main,'← 返回列表').click();step('occupied');const refused=await trial(remove,[],true);assert.equal(refused.worldHash,inserted.worldHash);await photo(studio,'refused');
 assert.match(await main.innerText(),/未删除/);await buttons(main,'取消').click();await back();await main.locator(`[data-row-key="${other}"]`).click();
 step('empty');await trial(remove);await rows.first().waitFor();assert.equal(await rows.count(),1);assert.equal(await rows.first().getAttribute('data-row-key'),first);
 await studio.reload();await rows.first().click();await main.getByText(new RegExp(item)).first().waitFor();await photo(studio,'preserved');assert.ok((await main.innerText()).includes(number));
 const panel=studio.getByTestId('project-understanding');receipt.understanding=await panel.innerText();assert.match(receipt.understanding,/不能删除/);
 if(process.argv.includes('--release')){
 const current=await build('V1'),launch=await install(current);cwd=launch.packageDirectory;data=launch.dataDirectory;
 run(cwd,['manage.mjs','user','add','--username','alpha','--password',accounts.get('alpha'),'--roles','role.r1','--data-dir',data]);
 const p=await login('alpha');const records=p.locator('.records .work-items .work-row'),side=p.locator('.work-detail');assert.equal(await records.count(),0);
 const op=async(scope,label,values=[],blocked=false)=>{
  await buttons(scope,label).first().click();const dlg=p.locator('dialog[open]');await dlg.waitFor();const inputs=dlg.locator('input:not([type=hidden]),textarea');assert.equal(await inputs.count(),values.length);
  for(const [i,v] of values.entries())await inputs.nth(i).fill(v);const wait=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/'));await buttons(dlg,label).click();const response=await wait;
  receipt.checks.push({host:'application',label,http:response.status()});save();assert.equal(response.status(),blocked?409:200);if(blocked){await dlg.getByText(/未删除/).waitFor();await photo(p,'app-refused');await dlg.press('Escape');}
  await dlg.waitFor({state:'hidden'});await p.waitForTimeout(260);
 };
 step('installed');await op(p,parent.add.label,values);await op(p,parent.add.label,values);await records.nth(1).waitFor();await records.nth(1).locator('.read-record').click();await op(side,child.add.label,detail);await side.getByText(new RegExp(item)).first().waitFor();await photo(p,'app-detail');
 await op(side,remove,[],true);await op(records.first(),remove);await records.first().waitFor();assert.equal(await records.count(),1);
 step('restart');await app.close();app=null;await boot();const aa=await login('alpha');assert.equal(await aa.locator('.work-items .work-row').count(),1);await aa.locator('.read-record').first().click();await aa.locator('.work-detail').getByText(new RegExp(item)).first().waitFor();assert.ok((await aa.locator('.work-detail').innerText()).includes(number));await photo(aa,'app-restart');receipt.restart=true;
 }
 assert.equal(receipt.replays,1);assert.deepEqual(receipt.errors,[]);receipt.passed=true;step('done');
}catch(e){receipt.failedAt=phase;receipt.failure=e.message.slice(0,400);console.log(receipt.failure);if(page&&!page.isClosed()){fs.writeFileSync(path.join(out,'failure.txt'),(await page.locator('body').innerText()).slice(-2500));}if(page&&!page.isClosed())await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw e;}
finally{save();await stop();await browser?.close();await app?.close();removeTempDir(root);}


