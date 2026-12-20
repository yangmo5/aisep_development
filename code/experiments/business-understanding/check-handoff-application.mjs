// Replay public intake answers with isolated test accounts. The Studio and the
// standalone server execute the actual commands. No existing project is opened.
// node experiments/business-understanding/check-handoff.mjs NEW_DIRECTORY [--small] [--release] [--leads]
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
const root=createTempDir('isolated-handoff-'),dataRoot=path.join(root,'studio');
const receipt={node:process.version,simulatedApprovals:true,humanApproval:false,externalCalls:0,replays:0,checks:[],releases:[],errors:[]};
const round='r29',sample=process.argv.includes('--ticket')?'ticket':'live';
const origin=JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname,`../../../proposal/evidence/2026-12-19-loop/r29/${sample}/receipt.json`),'utf8'));
const plan=JSON.parse(origin.calls[0].answer).tool;receipt.sample=sample;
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
 const confirm=await req('/requirement-space/releases',{action:'fast-confirm',requestId:'isolated.handoff.'+version,workingRevision:work.revision,workingHash:work.hash,confirmed:true,includeApplicationEnvironment:true,replaceApplicationEnvironment:false});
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
 await p.locator('#lists .ho-app').waitFor();return p;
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
 const main=studio.getByTestId('handoff');await main.waitFor();here=new URL(studio.url()).searchParams.get('project');dir=app.store.projectDir(here);
 const fill=async(p,code,name)=>{page=p;await p.locator('.ho-form [name=code]').fill(code);if(name){for(let i=0;i<plan.fields.length;i++)await p.locator(`.ho-form [name=f${i+1}]`).fill(i?'二层':name);}};
 await fill(studio,'1234','试用记录');await main.locator('button').click();await main.locator('article').waitFor();
 const current=await build('V1'),launch=await install(current);cwd=launch.packageDirectory;data=launch.dataDirectory;
 step('add-accounts');for(const [name,password] of accounts)run(cwd,['manage.mjs','user','add','--username',name,'--password',password,'--roles',name==='alpha'?'role.owner':'role.receiver','--data-dir',data]);
 const a=await login('alpha'),b=await login('bravo'),c=await login('charlie');
 const inspect=async(p,yes,no)=>{page=p;const wait=p.waitForResponse(r=>r.url().includes('/api/queries/'));await refresh(p);
   const raw=JSON.stringify(await (await wait).json()),visible=await p.locator('#lists').innerText();
   for(const s of yes)assert.ok(raw.includes(s)&&visible.includes(s),s+' missing');
   for(const s of no)assert.ok(!raw.includes(s)&&!visible.includes(s),s+' unexpected');};
 const operate=async(p,code,ok,name)=>{await fill(p,code,name);const wait=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/'));
   await p.locator('.ho-submit').click();const response=await wait;const body=await response.json();receipt.checks.push({code,http:response.status(),status:body.status,error:body.error?.code??body.code,expected:ok});save();
   if(ok){assert.ok(response.ok(),JSON.stringify(body).slice(0,140));await p.locator('.ho-record').getByText(code,{exact:true}).waitFor();}else{assert.equal(response.status(),409);assert.equal(body.error?.code??body.code,'GUARD_DENIED');await p.locator('.ho-message.bad').waitFor();assert.match(await p.locator('.ho-message.bad').innerText(),/核对|已登记|重复/);assert.equal(await p.locator('.ho-form [name=code]').inputValue(),code);}};
 step('unique');await inspect(a,[],['试用记录']);await operate(a,'08806',true,'蓝信封');await operate(a,'8806',true,'红票据');await operate(a,'8806',false,'黄卡片');
 await inspect(a,['蓝信封','红票据'],['黄卡片']);await inspect(b,[],['08806','蓝信封','红票据']);await b.screenshot({path:path.join(out,'before.png')});
 step('wrong');await operate(b,'8807',false);await inspect(b,[],['蓝信封','红票据']);
 step('once');await operate(b,'8806',true);await operate(b,'8806',false);await inspect(b,['红票据'],['蓝信封']);await b.screenshot({path:path.join(out,'mine.png')});
 step('second');await operate(c,'8806',false);await inspect(c,[],['红票据','蓝信封']);await operate(c,'08806',true);await inspect(c,['蓝信封'],['红票据']);
 await inspect(a,['蓝信封','红票据'],['黄卡片']);assert.equal(await a.locator('.ho-done').count(),2);await a.screenshot({path:path.join(out,'completed.png')});
 step('restart');await app.close();app=null;await boot();const aa=await login('alpha'),bb=await login('bravo'),cc=await login('charlie');
 await inspect(aa,['红票据','蓝信封'],['试用记录','黄卡片']);await inspect(bb,['红票据'],['蓝信封']);await inspect(cc,['蓝信封'],['红票据']);await operate(bb,'08806',false);
 receipt.restart=true;assert.equal(receipt.replays,1);assert.deepEqual(receipt.errors,[]);receipt.passed=true;step('done');
}catch(e){receipt.failedAt=phase;receipt.failure=e.message.slice(0,400);console.log(receipt.failure);if(page&&!page.isClosed()){fs.writeFileSync(path.join(out,'failure.txt'),(await page.locator('body').innerText()).slice(-2500));}if(page&&!page.isClosed())await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw e;}
finally{save();await stop();await browser?.close();await app?.close();removeTempDir(root);}


