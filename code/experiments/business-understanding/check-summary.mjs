// Replay public intake answers with isolated test accounts. The Studio and the
// standalone server execute the actual commands. No existing project is opened.
// node experiments/business-understanding/check-summary.mjs NEW_DIRECTORY [--small] [--release] [--leads]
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
const root=createTempDir('isolated-summary-'),dataRoot=path.join(root,'studio');
const receipt={node:process.version,simulatedApprovals:true,humanApproval:false,externalCalls:0,replays:0,checks:[],releases:[],errors:[]};
const leads=process.argv.includes('--leads'),round=leads?'r24':'r23';
const origin=JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname,`../../../proposal/evidence/2026-12-19-loop/${round}/asked/receipt.json`),'utf8'));
const lead=leads?'甲部门负责人':'统一审批人';receipt.assignment=leads?'group':'common';
const input=origin.input, answer=origin.calls.map(c=>c.answer);
const mock={defaultSelection:{},async chat(messages){const next=answer[receipt.replays++];assert.ok(next,'unexpected call '+receipt.replays);assert.ok(messages.at(-1).content.includes(input));return {content:next};}};
let app,browser,baseUrl,here,dir,phase,studio,page,child,cwd,data;
const accounts=new Map(['alpha','bravo','reviewer',...(leads?['second-lead']:[])].map(name=>[name,randomBytes(18).toString('hex')]));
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
 const confirm=await req('/requirement-space/releases',{action:'fast-confirm',requestId:'isolated.summary.'+version,workingRevision:work.revision,workingHash:work.hash,confirmed:true,includeApplicationEnvironment:true,replaceApplicationEnvironment:false});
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
 const p=page=await browser.newPage({viewport:{width:name==='bravo'?1280:1440,height:name==='bravo'?800:900}});p.setDefaultTimeout(5000);
 p.on('pageerror',e=>receipt.errors.push(e.message));await p.goto(baseUrl);
 await p.locator('input[name=username]').fill(name);await p.locator('input[name=password]').fill(accounts.get(name));await buttons(p,'登录').click();
 await p.locator('#lists .records').waitFor();return p;
}
async function refresh(p){page=p;await buttons(p,'刷新数据').click();await p.locator('#notice').getByText('已刷新',{exact:true}).waitFor();}
async function typeLines(p,form,detail){
 const rows=form.locator('.line-item');await rows.first().waitFor();
 assert.equal(await form.locator('[name="add0.f1"]').count(),0);
 const item=(i)=>rows.nth(i).locator('[data-column=name]');const money=(i)=>rows.nth(i).locator('[data-column=amount]');
 await item(0).fill(detail);await money(0).fill('0.10');await buttons(form,'添加一项').click();
 await item(1).fill('包装');await money(1).fill('0.20');assert.match(await form.locator('output').innerText(),/0\.30/);
 if(p===studio){
  await p.reload();await rows.nth(1).waitFor();assert.equal(await item(0).inputValue(),detail);assert.equal(await money(0).inputValue(),'0.10');
  await buttons(form,'添加一项').click();await item(2).fill('临时追加');await money(2).fill('3.00');assert.match(await form.locator('output').innerText(),/3\.30/);
  await rows.nth(2).getByRole('button').click();assert.match(await form.locator('output').innerText(),/0\.30/);
 }
 await buttons(form,'添加一项').click();await item(2).fill('免运费');await money(2).fill('0.00');
 await p.screenshot({path:path.join(out,(p===studio?'trial-':'desktop-')+'lines.png')});
}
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
 step('questions');const card=studio.getByTestId('studio-intake-card');
 for(const [index,option] of Array.from(leads?'2212':'2112').entries()){
  await card.locator('[data-option-id=option-'+option+']:visible').check();
  if(index<3)await buttons(card,'下一题').click();
 }
 await studio.getByTestId('studio-intake-submit').click();
 const proto=studio.getByTestId('studio-prototype'),panel=studio.getByTestId('project-understanding');
 const rows=proto.locator('.lr-row'),select=proto.locator('.studio-bp-role select');
 await proto.getByTestId('linked-records').waitFor();here=new URL(studio.url()).searchParams.get('project');dir=app.store.projectDir(here);
 const screen=async label=>{step(label);await studio.screenshot({path:path.join(out,label+'.png')});};
 await screen('intake');receipt.understanding=await panel.innerText();console.log(receipt.understanding);
 const use=async name=>{const labels=await select.locator('option').allTextContents();const at=labels.findIndex(s=>s.includes(name));assert.ok(at>=0,labels.join());
  if(await select.evaluate(n=>n.selectedIndex)===at)return;
  const update=studio.waitForResponse(r=>r.url().endsWith('/trials')&&r.request().method()==='POST');await select.selectOption({index:at});const response=await update;assert.ok(response.ok());
  const payload=await response.json();await studio.reload();await proto.getByTestId('linked-records').waitFor();return JSON.stringify(payload);};
 const submit=async detail=>{
  await buttons(proto,'提交采购单').first().click();const form=proto.locator('form.lr-form');await form.waitFor();
  await typeLines(studio,form,detail);
  await form.locator('[type=submit]').click();await form.waitFor({state:'detached'});
 };
 if(!process.argv.includes('--release')){
  step('trial');await submit('甲的仪器采购');await rows.first().waitFor();await screen('alpha');
  const outsider=await use('乙部门');assert.ok(!outsider.includes('甲的仪器采购'));await screen('restricted');
  assert.doesNotMatch(await proto.innerText(),/甲的仪器采购|[a-f0-9]{8}-[a-f0-9]{4}-/i);
  assert.match(await rows.first().innerText(),/仅.*总额/);
  assert.equal(await rows.locator('.sr-detail').count(),0);
  await proto.locator('.studio-bp-select-element:visible').click();await rows.locator('.sr-value').first().click();
  const remove=studio.getByRole('button',{name:'移除引用'});await remove.waitFor();assert.equal(await proto.locator('article.lr-detail').count(),0);
  await screen('selected-amount');await remove.click();
  await proto.locator('.lr-search-toggle').click();const search=proto.locator('.lr-filter input[type=search]');
  await search.fill('包装');assert.equal(await rows.count(),0);await search.fill('0.30');assert.equal(await rows.count(),1);
  await search.fill('仅总额可见');assert.equal(await rows.count(),1);await search.fill('');await rows.first().click();await screen('limited-detail');
  assert.doesNotMatch(await proto.innerText(),/待审|[a-f0-9]{8}-[a-f0-9]{4}-/i);await buttons(proto,'← 返回列表').click();
  assert.doesNotMatch(await proto.innerText(),/甲的仪器采购/);assert.match(await proto.innerText(),/0\.30/);
  await submit('乙的办公用品');await rows.nth(1).waitFor();await screen('bravo');
  await use(lead);await screen('reviewer');assert.match(await proto.innerText(),/甲的仪器采购/);
  assert.equal(await buttons(proto,'审批通过').count(),leads?1:2);
  if(leads){assert.doesNotMatch(await proto.innerText(),/乙的办公用品/);assert.match(receipt.understanding,/只审批本组/);}
  assert.match(receipt.understanding,/自动计算总额/);
  await buttons(proto.locator('.lr-object').filter({hasText:'甲的仪器采购'}),'审批通过').click();await screen('choose');
  assert.match(await proto.locator('form').innerText(),/甲部门/);assert.match(await proto.locator('form').innerText(),/甲的仪器采购/);
  const form=proto.locator('form.lr-form');
  if(await form.count())await form.locator('[type=submit]').click();
  await studio.waitForTimeout(550);await use('甲部门');await screen('still-private');assert.doesNotMatch(await proto.innerText(),/乙的办公用品/);
  await use('乙部门');await screen('approved');assert.match(await proto.innerText(),/甲的仪器采购/);
  await use(lead);assert.equal(await buttons(proto,'审批通过').count(),leads?0:1);
  if(leads){await use('乙部门负责人');assert.equal(await buttons(proto,'审批通过').count(),1);await screen('second-lead');}
  assert.match(receipt.understanding,/已核对/);assert.equal(receipt.understanding,await panel.innerText());
  receipt.checks.push('Cross-group, same total, one record approved, raw response, reload, unchanged project understanding.');
 }else{
  const current=await build('V1'),launch=await install(current);cwd=launch.packageDirectory;data=launch.dataDirectory;
  step('add-accounts');let ri=0;for(const [name,password] of accounts)run(cwd,['manage.mjs','user','add','--username',name,'--password',password,'--roles','role.r'+(++ri),'--data-dir',data]);
  const a=await login('alpha'),b=await login('bravo'),te=await login('reviewer');
  const member='charlie';accounts.set(member,randomBytes(18).toString('hex'));run(cwd,['manage.mjs','user','add','--username',member,'--password',accounts.get(member),'--roles','role.r1','--data-dir',data]);
  const c=await login(member),second=leads?await login('second-lead'):null;
  assert.equal(await cards(a).count(),0);await a.screenshot({path:path.join(out,'empty.png')});
  receipt.checks.push('Independent package opened with fresh accounts and no trial records');
  async function operation(p,scope,name,detail){
    page=p;await buttons(scope,name).click();const modal=p.locator('dialog[open]');await modal.waitFor();
    if(detail)await typeLines(p,modal,detail);
    const post=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/'));
    await buttons(modal,name).click();assert.ok((await post).ok());await modal.waitFor({state:'detached'});
    await p.locator('#notice').getByText(name+'成功',{exact:true}).waitFor();
  }
  const inspect=async(p,yes,no)=>{
    const wait=p.waitForResponse(r=>r.url().includes('/api/queries/'));await refresh(p);
    const raw=JSON.stringify(await (await wait).json()),visible=await p.locator('#lists').innerText();
    for(const s of yes)assert.ok(raw.includes(s)&&visible.includes(s),s+' missing');
    for(const s of no)assert.ok(!raw.includes(s)&&!visible.includes(s),s+' unexpected');
  };
  step('write-and-read');const A='仪器一批',B='办公物料';
  await operation(a,a,'提交采购单',A);await inspect(b,[],[A,'包装']);assert.match(await cards(b).first().innerText(),/0\.30/);await b.screenshot({path:path.join(out,'restricted.png')});
  assert.match(await cards(b).first().innerText(),/仅.*总额/);assert.doesNotMatch(await cards(b).first().innerText(),/待审|明细|部门/);
  await inspect(c,[A],[]);
  const detail=c.locator('.records .sr-detail').first();
  if(await buttons(c,'展开明细').count())await buttons(c,'展开明细').first().click();
  assert.ok(await detail.evaluate(node=>node.scrollHeight<=node.clientHeight+1),'third item clipped for the submitting group');
  assert.match(await detail.innerText(),/免运费/);await c.screenshot({path:path.join(out,'group-detail.png')});
  const search=b.locator('input[type=search]');await search.fill('包装');assert.equal(await cards(b).count(),0);
  await search.fill('0.30');assert.equal(await cards(b).count(),1);await search.fill('仅总额可见');assert.equal(await cards(b).count(),1);await search.fill('');
  await operation(b,b,'提交采购单',B);await inspect(a,[A],[B]);await inspect(te,leads?[A]:[A,B],leads?[B]:[]);
  if(leads){
    await inspect(second,[B],[A]);assert.equal(await buttons(second,'审批通过').count(),1);
    assert.equal(await buttons(te,'审批通过').count(),1);
  }
  await te.screenshot({path:path.join(out,'reviewer.png')});
  await inspect(c,[A],[B]);receipt.checks.push('A second independent account in the submitting group can read the original group detail. Other groups search only the visible summary.');
  assert.equal(await buttons(b,'审批通过').count(),0);await operation(te,cards(te).filter({hasText:A}),'审批通过');
  await inspect(b,[A,B],[]);await inspect(a,[A],[B]);assert.equal(await buttons(te,'审批通过').count(),leads?0:1);
  if(leads){await inspect(second,[A,B],[]);assert.equal(await buttons(second,'审批通过').count(),1);}
  await b.screenshot({path:path.join(out,'approved.png')});
  receipt.checks.push('Independent app checks API and UI with both writers and the reviewer. Equal totals, one approved.');
  step('independent-restart');await app.close();app=null;await boot();
  const aa=await login('alpha'),bb=await login('bravo'),rr=await login('reviewer');await inspect(aa,[A],[B]);await inspect(bb,[A,B],[]);await inspect(rr,leads?[A]:[A,B],leads?[B]:[]);
  receipt.checks.push('Stopped Studio and ran the installed server with its database and the same three accounts.');
 }
 assert.equal(receipt.replays,2);assert.deepEqual(receipt.errors,[]);receipt.passed=true;step('done');
}catch(e){receipt.failedAt=phase;receipt.failure=e.message.slice(0,400);console.log(receipt.failure);if(page&&!page.isClosed()){fs.writeFileSync(path.join(out,'failure.txt'),(await page.locator('body').innerText()).slice(-2500));}if(page&&!page.isClosed())await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw e;}
finally{save();await stop();await browser?.close();await app?.close();removeTempDir(root);}
