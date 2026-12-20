// Roll forward a real, running *test* installation. No user projects or credentials.
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {DEVELOPMENT_PROMPT} from '../../agent-v1/ui/shared/development-request.js';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readDevelopmentInput} from '../../agent-v1/server/engine2/requirements-package-adapter.mjs';
import {restoreUpgradeCopy} from '../../agent-v1/server/core/application-upgrade-backup.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const out=path.resolve(process.argv[2]);fs.mkdirSync(out,{recursive:false});
const root=createTempDir('isolated-upgrade-'),dataRoot=path.join(root,'studio');
const receipt={node:process.version,simulatedApprovals:true,humanApproval:false,externalCalls:0,replays:0,checks:[],releases:[],errors:[]};
const input='我想做一个轻量的留言板软件。';
const answer=fs.readFileSync(path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-18-business-bridge/live/answer.json'),'utf8');
const mock={defaultSelection:{},async chat(messages){assert.equal(messages.at(-1).content,input);assert.equal(++receipt.replays,1);return {content:answer};}};
let app,browser,baseUrl,here,dir,phase,studio,page,child,cwd,data;
const accounts=new Map(['studentA','studentB','teacher'].map(name=>[name,randomBytes(18).toString('hex')]));
const step=s=>{phase=s;console.log(s);};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const run=(cwd,args)=>{const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8',windowsHide:true,timeout:25000});if(r.status!==0)throw Error('Generated management command failed: '+r.stderr.slice(0,250));return r.stdout;};
async function req(endpoint,body){
 const r=await fetch(app.baseUrl+'/api/projects/'+here+endpoint,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
 const result=await r.json();if(!r.ok)throw Error(r.status+' '+JSON.stringify(result).slice(0,380));return result;
}
async function change(text,version){
 step('adopt-'+version);const preview=studio.getByTestId('rule-preview');
 await studio.locator('textarea[name=message]').fill(text);await studio.locator('button.studio-send').click();
 await preview.getByTestId('linked-records').waitFor();await studio.getByTestId('apply-rule').click();await preview.waitFor({state:'detached'});
 const panel=studio.getByTestId('project-understanding');await panel.getByText('已核对',{exact:true}).first().waitFor();
 assert.ok((await panel.innerText()).includes(version));
}
async function tryRemoval(){
 const proto=studio.getByTestId('studio-prototype'),preview=studio.getByTestId('rule-preview'),panel=studio.getByTestId('project-understanding');
 const rows=proto.locator('.lr-row'),select=proto.locator('.studio-bp-role select');
 const screen=async label=>{step(label);await studio.screenshot({path:path.join(out,label+'.png')});};
 const submit=async(target,value)=>{const form=target.locator('form.lr-form');await form.waitFor();
  if(value)await form.locator('textarea,input:not([type=hidden])').first().fill(value);
  await form.locator('[type=submit]').click();await form.waitFor({state:'detached'});};
 const use=async(name,index=0)=>{const labels=await select.locator('option').allTextContents();const at=labels.flatMap((s,i)=>s.includes(name)?[i]:[])[index];assert.ok(at>=0,labels.join());
  if(await select.evaluate(n=>n.selectedIndex)===at)return;
  const update=studio.waitForResponse(r=>r.url().endsWith('/trials')&&r.request().method()==='POST');await select.selectOption({index:at});assert.ok((await update).ok());
  await studio.reload();await proto.getByTestId('linked-records').waitFor();};
 const keys=list=>list.evaluateAll(nodes=>nodes.map(n=>n.dataset.rowKey));
 const propose=async()=>{await studio.locator('textarea[name=message]').fill('只有作者能删除自己的留言。');await studio.locator('button.studio-send').click();
  await preview.getByTestId('linked-records').waitFor();await preview.locator('.lr-row').nth(1).waitFor();};
 const remove=async target=>{
  const list=target.locator('.lr-row');await list.nth(1).waitFor();assert.deepEqual(await keys(list),receipt.ids);
  const approved=list.filter({hasText:'已通过'});assert.equal(await approved.count(),1);assert.equal(await approved.getAttribute('data-row-key'),receipt.ids[1]);
  const title=await approved.locator('.lr-headline strong').innerText();assert.match(title,/周五读书会 · /);await approved.click();
  await target.getByText('我带两本书来。',{exact:true}).waitFor();await buttons(target,'删除留言').click();
  assert.equal(await target.locator('form.lr-form .lr-context').innerText(),title);
  await screen(target===preview?'copy-remove':'author-remove');await submit(target);await list.first().waitFor();
  assert.deepEqual(await keys(list),[receipt.ids[0]]);assert.match(await list.first().innerText(),/待审核/);
 };
 step('write-twins');for(let i=0;i<2;i++){await buttons(proto,'发布留言').click();await submit(proto,'周五读书会');await rows.nth(i).waitFor();}
 receipt.ids=await keys(rows);assert.equal(new Set(receipt.ids).size,2);await use('老师');await rows.nth(1).click();await buttons(proto,'审核通过').click();await submit(proto);
 await use('学生',1);await rows.first().waitFor();assert.deepEqual(await keys(rows),[receipt.ids[1]]);
 await buttons(proto,'我的').click();assert.equal(await rows.count(),0);await buttons(proto,'显示全部').click();
 assert.deepEqual(await keys(rows),[receipt.ids[1]]);await rows.first().click();await buttons(proto,'回复').first().click();await submit(proto,'我带两本书来。');await proto.getByText('我带两本书来。',{exact:true}).waitFor();
 await use('学生');await buttons(proto,'我的').click();assert.deepEqual(await keys(rows),receipt.ids);
 await buttons(proto,'待审核').click();assert.deepEqual(await keys(rows),[receipt.ids[0]]);await screen('mine-pending');
 await buttons(proto,'全部').click();assert.deepEqual(await keys(rows),receipt.ids);
 receipt.checks.push('Mine and pending narrow the current participant’s visible rows by identity and state');await screen('v2');await propose();await screen('copy');await remove(preview);await studio.getByTestId('discard-rule').click();await preview.waitFor({state:'detached'});
 await rows.nth(1).waitFor();assert.deepEqual(await keys(rows),receipt.ids);assert.match(await panel.innerText(),/V2/);receipt.checks.push('discard restores both records, approval and reply');
 await propose();await studio.getByTestId('apply-rule').click();await preview.waitFor({state:'detached'});await rows.nth(1).waitFor();
 await studio.reload();await rows.nth(1).waitFor();await panel.getByText('已核对',{exact:true}).first().waitFor();receipt.summary=await panel.innerText();assert.match(receipt.summary,/V3/);assert.match(receipt.summary,/仅作者能删除/);assert.match(receipt.summary,/经老师审核通过/);await screen('v3');
 for(const [name,which] of [['老师',0],['学生',1]]){await use(name,which);await rows.filter({hasText:'已通过'}).click();await proto.locator('.lr-detail .lr-passed').waitFor();
  if(which)await proto.getByText('我带两本书来。',{exact:true}).waitFor();
  else {assert.equal(await proto.getByText('我带两本书来。',{exact:true}).count(),0);assert.equal(await buttons(proto,'审核通过').count(),0);}
  assert.equal(await buttons(proto,'删除留言').count(),0);await screen(which?'other':'reviewer');}
 await use('学生');await remove(proto);await studio.reload();await rows.first().waitFor();assert.deepEqual(await keys(rows),[receipt.ids[0]]);await screen('remaining');
 await use('学生',1);assert.equal(await rows.count(),0);await screen('hidden');await use('老师');await rows.first().waitFor();assert.deepEqual(await keys(rows),[receipt.ids[0]]);
 receipt.checks.push('pending and approved twins distinguished in confirmation and list','only author sees deletion. Deleting the approved one leaves just the pending one after reload','old reply and deleted record invisible to peer');
 assert.equal(receipt.replays,1);assert.deepEqual(receipt.errors,[]);receipt.passed=true;step('done');
}
// Pause the isolated controller just before publication to produce a repeatable
// overlap. Both the application checks and the eventual publication are real.
async function overlap(){
 step('concurrent-start');let work=(await req('/requirement-space/releases')).working;
 const approved=await req('/requirement-space/releases',{action:'fast-confirm',requestId:'isolated.overlap.V2',workingRevision:work.revision,
   workingHash:work.hash,confirmed:true,includeApplicationEnvironment:true});
 work=(await req('/requirement-space/releases')).working;
 const original=readDevelopmentInput(dir).input;assert.equal(original.businessVersion.id,'V2');assert.equal(approved.inputHash,original.inputHash);
 const admitted=await req('/messages',{text:DEVELOPMENT_PROMPT+'\nDevelopment input: '+approved.inputHash,expectedDevelopmentInputHash:approved.inputHash});
 const loop=app.activeRun.loop,release=Promise.withResolvers(),entered=Promise.withResolvers(),publish=loop.publishRunner;
 assert.equal(typeof publish,'function');let snapshots=0;
 loop.publishRunner=async args=>{snapshots++;entered.resolve();await release.promise;return publish(args);};
 const active=()=>app.store.readRun(here,admitted.runId);
 const summary=studio.getByTestId('project-understanding'),preview=studio.getByTestId('rule-preview'),apply=preview.getByTestId('apply-rule');
 const screenshot=label=>studio.screenshot({path:path.join(out,label+'.png')});
 const text='老师自己发的留言直接发布，学生发的仍然要审核。';
 const stillV2=async()=>{
   assert.equal(readDevelopmentInput(dir).input.inputHash,original.inputHash);assert.equal(active().status,'running');
   assert.equal((await req('/requirement-space/releases')).working.hash,work.hash);
 };
 let created;const timer=setTimeout(()=>entered.reject(Error('No application ready for publication')),95000);
 try{
   await entered.promise;clearTimeout(timer);step('concurrent-preview');
   await studio.reload();const next=studio.locator('#studio-new-iteration');await next.waitFor();await stillV2();await screenshot('building');
   await next.click({timeout:5000});const editor=studio.locator('textarea[name=message]');await editor.fill(text);
   const response=studio.waitForResponse(r=>r.url().endsWith('/linked-display')&&r.request().method()==='POST');await studio.locator('button.studio-send').click();
   const result=await response;assert.equal(result.status(),200);created=await result.json();
   await preview.getByTestId('linked-records').waitFor();await apply.waitFor();assert.ok(await apply.isDisabled());
   assert.match(await preview.locator('.lr-preview-info').innerText(),/V2/);await stillV2();await screenshot('copy');
   const blocks=await fetch(app.baseUrl+'/api/projects/'+here+'/requirement-space/linked-display',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({mode:'adopt',working:{revision:work.revision,hash:work.hash},receipt:created.receipt,text,requestId:'overlap.before'})});
   assert.equal(blocks.status,409);await stillV2();receipt.checks.push('preview only. Committing the draft cannot replace the active approved input');
   const choose=preview.locator('.studio-bp-role select');const match=(await choose.locator('option').allTextContents()).findIndex(x=>x.includes('老师'));assert.ok(match>=0);
   await choose.selectOption({index:match});await buttons(preview,'发布留言').click();const form=preview.locator('form.lr-form');
   await form.locator('textarea,input:not([type=hidden])').first().fill('只在副本直发');await form.locator('[type=submit]').click();
   await preview.getByText('只在副本直发',{exact:true}).first().waitFor();await screenshot('teacher');await stillV2();
   step('concurrent-refresh');await studio.reload();await preview.getByTestId('linked-records').waitFor();await preview.getByText('只在副本直发',{exact:true}).first().waitFor();
   assert.ok(await apply.isDisabled());await screenshot('reopened');await stillV2();
   if(process.argv.includes('--sync-failure'))await studio.route('**/lifecycle',route=>route.fulfill({status:503,json:{error:'SIMULATED_SYNC_LOSS'}}));
 }finally{clearTimeout(timer);release.resolve();}
 step('concurrent-finish');const start=Date.now();while(active().status==='running'&&Date.now()-start<90000)await new Promise(resolve=>setTimeout(resolve,350));
 assert.equal(active().status,'completed',active().error);assert.equal(snapshots,1);assert.equal(active().calls,0);
 if(process.argv.includes('--sync-failure')){
   const retry=preview.getByTestId('retry-preview-sync');await retry.waitFor();assert.ok(await apply.isDisabled());
   await preview.getByText('只在副本直发',{exact:true}).first().waitFor();await screenshot('sync-lost');
   await studio.unroute('**/lifecycle');await retry.click();await retry.waitFor({state:'hidden'});
   receipt.checks.push('unavailable lifecycle displays sync retry. Retried read preserves draft and never reissues build');
 }
 const generated=await req('/lifecycle');assert.equal(generated.development.publication.published.source.inputHash,approved.inputHash);
 assert.equal(generated.development.publication.published.source.businessReadback.businessVersion.id,'V2');assert.equal(generated.deployment.status,'ready');
 receipt.releases.push({version:'V2',inputHash:approved.inputHash,revision:generated.preview.revision,snapshots,calls:active().calls});
 await preview.getByText('只在副本直发',{exact:true}).first().waitFor();await apply.click({timeout:25000});await preview.waitFor({state:'detached'});
 await summary.getByText('已核对',{exact:true}).waitFor();assert.match(await summary.innerText(),/V3/);assert.equal(await studio.getByText('只在副本直发',{exact:true}).count(),0);
 await studio.getByText('V2 · 应用已生成，工程检查通过了。',{exact:true}).waitFor();
 await screenshot('adopted');const latest=await req('/lifecycle');assert.equal(latest.development.current,false);assert.equal(latest.permittedActions.deploy,false);
 assert.ok(!latest.development.publication?.published);assert.equal(app.store.listRuns(here).length,1);assert.equal(receipt.replays,1);assert.deepEqual(receipt.errors,[]);
 receipt.checks.push('teacher can post directly in next-version copy during V2 and after reload','a single V2 build finished with the original input',
   'V3 explicitly adopted later, copy data discarded. No deploy or build for V3.');receipt.passed=true;step('done');
}
async function build(version){
 step('release-'+version);const work=(await req('/requirement-space/releases')).working;
 const confirm=await req('/requirement-space/releases',{action:'fast-confirm',requestId:'isolated.upgrade.'+version,workingRevision:work.revision,workingHash:work.hash,confirmed:true,includeApplicationEnvironment:true,replaceApplicationEnvironment:version==='V3'});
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
 const p=page=await browser.newPage({viewport:{width:name==='studentB'?1280:1440,height:name==='studentB'?800:900}});p.setDefaultTimeout(5000);
 p.on('pageerror',e=>receipt.errors.push(e.message));await p.goto(baseUrl);
 await p.locator('input[name=username]').fill(name);await p.locator('input[name=password]').fill(accounts.get(name));await buttons(p,'登录').click();
 await p.locator('#lists .records').waitFor();return p;
}
async function refresh(p){page=p;await buttons(p,'刷新数据').click();await p.locator('#notice').getByText('已刷新',{exact:true}).waitFor();}
async function act(p,target,name,text){
 page=p;await buttons(target,name).click();const modal=p.locator('dialog[open]');await modal.waitFor();
 if(text)await modal.locator('textarea').fill(text);
 const response=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/'));
 await buttons(modal,name).click();const r=await response;assert.equal(r.status(),200);assert.equal((await r.json()).row,null);
 await modal.waitFor({state:'detached'});await p.locator('#notice').getByText(name+'成功',{exact:true}).waitFor();
}

// Use accounts created by this test and the application's ordinary transport.
// A hidden control alone does not establish that the business rule is enforced.
async function verifyRemoval(launch,file,author,peer,teacher){
 const database=path.join(launch.dataDirectory,file);assert.ok(database.startsWith(root+path.sep));
 const stored=()=>{const db=new DatabaseSync(database,{readOnly:true});try{
  return [0,1].map(n=>JSON.parse(db.prepare(`SELECT field_work_rows${n} AS rows FROM entity_work_r${n}`).get().rows));
 }finally{db.close();}};
 const {input}=readDevelopmentInput(dir),ops=input.applicationProfile.contract.http.operations;
 const command=ops.find(o=>o.operationId==='action.work.set0flag2'),append=ops.find(o=>o.operationId==='action.work.add1');
 const child=ops.find(o=>o.operationId==='query.work.q1');assert.ok(command&&append&&child);
 const before=stored(),[entries,replies]=before;
 const approved=entries.find(r=>r.flag1===true),pending=entries.find(r=>r.flag1===false);
 assert.ok(approved&&pending);assert.ok(entries.every(r=>r.flag2===false));assert.equal(replies[0].parentId,approved.id);
 const request=(p,route,body)=>p.evaluate(async({route,body})=>{
  const {request}=await import('/auth.js');const r=await request(route,body?{method:'POST',body}:{});
  return {status:r.status,rows:r.data?.rows?.length};
 },{route,body});
 const replyPath=child.path+'?'+new URLSearchParams({'query.work.q1.parentId':approved.id});
 const remove=p=>request(p,command.path,{'set0flag2.id':approved.id});
 const replyBody={'add1.id':'late-reply','add1.parentId':approved.id,'add1.f1':'晚到的回复'};
 assert.deepEqual(await request(peer,replyPath),{status:200,rows:1});
 step('other-person');const rejected=await remove(peer);assert.equal(rejected.status,409);assert.deepEqual(stored(),before);
 receipt.checks.push('peer cannot delete someone else’s post through the ordinary application command. Both stores unchanged');
 await peer.screenshot({path:path.join(out,'other-person.png')});
 step('delete-old-post');const target=cards(author).filter({hasText:'已通过'});await buttons(target,'删除留言').click();
 const dialog=author.locator('dialog[open]');assert.match(await dialog.innerText(),/同名记录/);await author.screenshot({path:path.join(out,'confirm.png')});
 const response=author.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(command.path));await buttons(dialog,'删除留言').click();
 assert.equal((await response).status(),200);await dialog.waitFor({state:'detached'});await target.waitFor({state:'detached'});
 assert.equal(await cards(author).count(),1);assert.match(await cards(author).innerText(),/待审核/);
 const expected=structuredClone(before);expected[0].find(r=>r.id===approved.id).flag2=true;assert.deepEqual(stored(),expected);
 await refresh(peer);await refresh(teacher);assert.equal(await cards(peer).count(),0);assert.equal(await cards(teacher).count(),1);
 assert.deepEqual(await request(peer,replyPath),{status:200,rows:0});assert.equal((await request(peer,append.path,replyBody)).status,409);
 assert.equal((await remove(author)).status,409);assert.deepEqual(stored(),expected);
 await author.screenshot({path:path.join(out,'remaining.png')});
 receipt.checks.push('author deletes only approved twin. Old pending twin, authors and reply retained. Child query empty. New reply and repeat removal refused');
 step('independent-restart');await app.close();app=null;cwd=launch.packageDirectory;data=launch.dataDirectory;await boot();
 const again=await login('studentA'),other=await login('studentB');assert.equal(await cards(again).count(),1);assert.equal(await cards(other).count(),0);
 assert.deepEqual(stored(),expected);assert.equal((await request(other,replyPath)).rows,0);
 await act(again,again,'发布留言','重启后发布');await cards(again).filter({hasText:'重启后发布'}).waitFor();await again.reload();await cards(again).filter({hasText:'重启后发布'}).waitFor();
 assert.equal(stored()[0].length,3);receipt.checks.push('restarted V3 independently with the upgraded DB after closing Studio. Hidden rows stay hidden, new write retained');await stop();
}
async function checkOldRecords(te,peer,author,count){
 await refresh(te);await refresh(peer);assert.equal(await cards(te).count(),count+1);assert.equal(await cards(peer).count(),count);
 await refresh(author);page=author;assert.equal(await cards(author).count(),count+1);
 const inspect=async(status,n)=>{
   await buttons(cards(author).filter({hasText:'同题'}).filter({hasText:status}),'查看详情').click();
   const detail=author.locator('.work-detail');await detail.getByText(`回复 · ${n}`,{exact:true}).waitFor();
   assert.equal(await detail.getByText('回到原来的那一条',{exact:true}).count(),n);
 };
 await inspect('已通过',1);await inspect('待审核',0);
}
const throughStudio=process.argv.includes('--studio'),compact=process.argv.includes('--compact'),interrupted=process.argv.includes('--interrupt'),lost=process.argv.includes('--lost');
// Follow the visible action in an isolated project. Every review choice here
// is a simulated decision by this test, never evidence of human approval.
async function reviewAndInstall(version){
 const second=version==='V3',started=Date.now();let number=0;
 const actions=[],review=studio.locator('#studio-release-panel');
 const record={version,actions,route:'Studio',calls:null};receipt.releases.push(record);page=studio;
 async function snap(stage){
   const file=`${version}-${String(++number).padStart(2,'0')}-${stage}`;
   await studio.getByTestId('project-understanding').getByText('已核对',{exact:true}).first().waitFor();
   const text=await studio.locator('body').innerText();
   fs.writeFileSync(path.join(out,file+'.txt'),text);await studio.screenshot({path:path.join(out,file+'.png')});
   assert.doesNotMatch(text,/暂未核实|"op":|flag1|query\.work\.q/);
   assert.ok(text.includes('项目理解 '+version));
 }
 const see=name=>buttons(studio,name).waitFor({timeout:25000});
 async function click(name,next,stage){
   step(version+' '+name);actions.push(name);await buttons(studio,name).click();
   if(next)await see(next);if(stage)await snap(stage);save();
 }
 const before=app.store.readProject(here).previewRevision;
 step('open-'+version);await studio.getByTestId('studio-review-open').click();await see('按原型整理验收条件');await snap('review');
 await click('按原型整理验收条件','确认验收条件','criteria');
 const plan=second?'按原型更新应用方案':'按原型整理应用方案';
 const authorize=ownerUpgrade&&second?'纳入原文并更新查看权限':'纳入原文并授权查看',startBuild='沿用授权并生成应用';
 let finalAction='确认并生成应用';
 const replacing=ownerUpgrade&&second&&(!compact||process.argv.includes('--itemized-change'));
 await click('确认验收条件',compact?authorize:'逐项处理','access');
 if(ownerUpgrade&&second){
   const change=review.getByTestId('access-change');await change.waitFor();
   assert.match(await change.innerText(),/留言.*回复一起隐藏。查看角色不变/);
   assert.equal(await review.getByRole('textbox',{name:'本次调整可见范围的原因'}).count(),0);
   if(replacing)await click('逐项处理','授权查询访问');
 }
 if(replacing){
   const reasons=review.getByRole('textbox',{name:'本次调整可见范围的原因'});assert.equal(await reasons.count(),2);
   const details=['作者删除后不显示该留言。','主留言删除后，其回复不再可见。'];
   for(const [index,input] of (await reasons.all()).entries())await input.fill(details[index]);
   const granted=studio.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/releases')&&r.postDataJSON().action==='confirm-query-access');
   await click('授权查询访问');await buttons(studio,'授权查询访问').waitFor({state:'hidden'});
   assert.deepEqual((await granted).postDataJSON().policyDecisions.map(d=>d.reason),details);
   await click('将待选原文填为本次范围');await click('确认来源');
 }else if(compact){
   const panel=review.getByTestId('compact-scope');
   assert.match(await panel.innerText(),/学生、老师/);assert.match(await panel.innerText(),/通过/);
   assert.ok((await panel.innerText()).includes(input));
   assert.equal(await buttons(studio,'授权查询访问').isVisible(),false);
   if(interrupted&&!second){
     let intercepted=false,authorizations=0;
     await studio.route('**/releases',async route=>{
       const request=route.request();
       if(request.method()==='POST'&&request.postDataJSON().action==='confirm-query-access')authorizations++;
       if(!intercepted&&request.method()==='POST'&&request.postDataJSON().action==='capture-review'){
         intercepted=true;return route.fulfill({status:503,json:{message:'模拟中断',code:'TEST_PAUSE'}});
       }
       return route.continue();
     });
     await click(authorize);await see('纳入原文并继续');assert.ok(intercepted);
     await studio.reload();await see('纳入原文并继续');await snap('restored');
     assert.equal(app.store.readProject(here).previewRevision,before);
     await click('纳入原文并继续','采用应用方案');assert.equal(authorizations,1);record.authorizations=authorizations;record.recovered=true;
   }else if(second&&ownerUpgrade){
     const confirm=studio.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/releases')&&r.postDataJSON().action==='confirm-query-access');
     await click(authorize);const choices=(await confirm).postDataJSON().policyDecisions;
     assert.equal(new Set(choices.map(e=>e.supersedes)).size,2);assert.equal(choices.length,2);
     assert.ok(choices.every(e=>e.supersedes&&e.reason==='只有作者能删除自己的留言。'&&e.decision==='replace-policy'));
     record.policies=choices.map(e=>e.operationId);
   }else await click(authorize);
 }else{
   await click('逐项处理','授权查询访问');
   await click('授权查询访问','确认来源');await buttons(studio,'授权查询访问').waitFor({state:'hidden'});
   await click('将待选原文填为本次范围');await click('确认来源');
 }
 const simple=compact&&!replacing;
 const next=(simple?buttons(studio,'采用应用方案'):buttons(studio,plan)).or(buttons(studio,finalAction));
 await (simple&&second?next.or(buttons(studio,plan)):next).waitFor();await snap('sources');
 if(simple&&second&&await buttons(studio,plan).isVisible())await click(plan,'采用应用方案','plan');
 if(!await buttons(studio,finalAction).isVisible()){
   if(!simple)await click(plan,'采用应用方案','plan');
   await click('采用应用方案',simple?startBuild:'仅保存授权','adopted');
   if(simple&&lost&&!second){
     let requests=0,generated=0;
     await studio.route('**/releases',async route=>{
       const r=route.request();
       if(r.method()==='POST'&&r.postDataJSON().action==='confirm-environment-review'){
         requests++;const saved=await route.fetch();assert.equal(saved.status(),200);
         return route.fulfill({status:503,json:{message:'模拟回执丢失',code:'TEST_LOST'}});
       }
       return route.continue();
     });
     studio.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/messages'))generated++;});
     await click(startBuild,'确认并生成应用','recovered');assert.equal(requests,1);assert.equal(generated,0);record.restoredContract=true;
   }else if(simple)finalAction=startBuild;
   else await click('仅保存授权','确认并生成应用','ready');
 }else{assert.ok(second);record.reusedPlan=true;}
 assert.equal(app.store.readProject(here).previewRevision,before);
 assert.equal(await review.isVisible(),true);assert.equal(receipt.replays,1);
 const generation=studio.waitForResponse(r=>r.url().endsWith('/messages')&&r.request().method()==='POST',{timeout:45000});
 await click(finalAction);const runId=(await (await generation).json()).runId;
 await studio.getByTestId('progress-deploy').waitFor({timeout:140000});await snap('build');
 const run=app.store.readRun(here,runId),project=app.store.readProject(here);assert.equal(run.status,'completed');assert.equal(run.calls,0);
 const {input:dev}=readDevelopmentInput(dir);assert.equal(dev.businessVersion.id,version);
 Object.assign(record,{runId,status:run.status,revision:project.previewRevision,buildHash:project.previewBuildHash,inputHash:dev.inputHash,ms:Date.now()-started,calls:run.calls});
 if(process.argv.includes('--execution')){
   step('task-receipts-'+version);
   const state=await req('/lifecycle');const d=state.development;
   record.tasks=d?.taskExecutions??[];save();
   assert.equal(d?.taskPlan?.executionScheduled,false);
   assert.ok(record.tasks.length>=3);assert.ok(record.tasks.every(r=>r.status==='passed'&&r.runId===runId&&r.outputsHash&&r.inputsHash));
   assert.equal(record.tasks.filter(r=>r.taskId==='development.publication').length,1);
   assert.equal(record.tasks.filter(r=>r.taskId==='application.certificate').length,1);
   assert.equal(record.tasks.filter(r=>r.taskId.startsWith('verify.application.')).length,d.taskPlan.nodes.filter(n=>n.kind==='application-check').length);
   assert.equal(await studio.getByTestId('task-execution-receipts').count(),0);
   await studio.getByTestId('lifecycle-tab-tasks').click();
   const panel=studio.getByTestId('task-execution-receipts');await panel.locator('summary').first().click();
   assert.match(await panel.innerText(),/核对应用|独立检查/);assert.match(await panel.innerText(),/发布/);
   await studio.screenshot({path:path.join(out,version+'-receipts.png')});
   await studio.getByTestId('lifecycle-tab-progress').click();assert.equal(receipt.replays,1);
 }
 const deploy=studio.waitForResponse(r=>r.url().endsWith('/deployment')&&r.request().method()==='POST',{timeout:60000});
 await click('部署应用');const installed=await (await deploy).json();assert.equal(installed.status,'running');assert.equal(installed.revision,record.revision);
 const open=studio.getByTestId('studio-open-app');await open.waitFor({timeout:60000});await snap('installed');
 const popup=studio.waitForEvent('popup');await open.click();const login=await popup;await login.locator('input[name=username]').waitFor();
 assert.equal(new URL(login.url()).origin,new URL(installed.url).origin);await login.close();
 baseUrl=installed.url;const state=read(path.join(dir,'deployment-application-state.json')),launch=read(state.launchReceiptPath);
 assert.ok(launch.packageDirectory.startsWith(root+path.sep)&&launch.dataDirectory.startsWith(root+path.sep));
 record.running=true;record.operationId=state.operationId;save();
 return {record,launch,file:dev.applicationProfile.contract.database.file};
}

const ownerUpgrade=process.argv.includes('--owner-upgrade'),restart=process.argv.includes('--restart');
const openStudio=()=>startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient:mock,canonicalNarrative:true,
  unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
try{
 app=await openStudio();
 step('start');browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});receipt.browser=browser.version();
 studio=page=await browser.newPage({viewport:process.argv.includes('--small')?{width:1280,height:800}:{width:1440,height:900}});studio.setDefaultTimeout(25000);studio.on('pageerror',e=>receipt.errors.push(e.message));
 receipt.lifecycle=[];const requests=new WeakMap();
 studio.on('request',r=>requests.set(r,Date.now()));
 studio.on('response',async r=>{
   if(!r.url().endsWith('/lifecycle') && !r.url().includes('/trials') && r.status()<400)return;
   const entry={phase,api:new URL(r.url()).pathname.split('/').at(-1),status:r.status(),ms:Date.now()-requests.get(r.request())};receipt.lifecycle.push(entry);
   const j=await r.json().catch(()=>null);entry.state=j?.deployment?.status;entry.active=j?.execution?.activeRun?.status;entry.error=j?.code;entry.check=j?.businessCheck?.status;
   if(entry.api==='lifecycle')console.log('Lifecycle',entry);save();
 });
 await studio.goto(app.baseUrl+'/?lang=zh-CN');const start=studio.getByTestId('studio-start-input');await start.fill(input);await start.press('Control+Enter');
 await studio.getByTestId('studio-prototype').getByTestId('linked-records').waitFor();here=new URL(studio.url()).searchParams.get('project');dir=app.store.projectDir(here);
 await change('我们班用的，学生发的留言要老师审核通过，其他同学才能看到。','V2');
 if(process.argv.includes('--ownership'))await tryRemoval();else if(process.argv.includes('--overlap'))await overlap();else{
 const v2=throughStudio?await reviewAndInstall('V2'):await build('V2'),old=throughStudio?v2.launch:await install(v2);step('old-accounts');cwd=old.packageDirectory;data=old.dataDirectory;
 assert.ok(fs.existsSync(path.join(cwd,'manage.mjs')));
 for(const [name,password] of accounts)run(cwd,['manage.mjs','user','add','--username',name,'--password',password,'--roles',name==='teacher'?'role.r2':'role.r1','--data-dir',data]);
 const a=await login('studentA'),b=await login('studentB'),te=await login('teacher');
 step('write-old-data');assert.equal(await cards(a).count(),0);assert.equal(await buttons(te,'发布留言').count(),0);
 await act(a,a,'发布留言','同题');await act(a,a,'发布留言','同题');await refresh(b);assert.equal(await cards(b).count(),0);
 await refresh(te);await act(te,cards(te).nth(1),'审核通过');await refresh(b);assert.equal(await cards(b).count(),1);
 await buttons(cards(b).first(),'查看详情').click();await act(b,b.locator('.work-detail'),'回复','回到原来的那一条');
 await checkOldRecords(te,b,a,1);receipt.checks.push('V2 independent accounts, same-name pending and approved posts, one reply');
 await te.screenshot({path:path.join(out,'before.png')});page=studio;const loaded=studio.waitForResponse(r=>r.url().endsWith('/lifecycle')&&r.status()===200,{timeout:60000});await studio.reload();await studio.getByTestId('studio-prototype').getByTestId('linked-records').waitFor({state:'attached'});
 if(throughStudio){await studio.getByTestId('studio-open-app').waitFor();assert.equal(new URL(await studio.getByTestId('studio-open-app').getAttribute('href')).origin,baseUrl);receipt.checks.push('installed app view and link restored after reloading Studio');}
 step('reopen');await loaded;await studio.getByTestId('project-understanding').getByText('已核对',{exact:true}).first().waitFor();await studio.locator('#studio-new-iteration').click({timeout:18000});
 await studio.locator('#studio-new-iteration').waitFor({state:'hidden'});
 await change(ownerUpgrade?'只有作者能删除自己的留言。':'老师自己发的留言直接发布，学生发的仍然要审核。','V3');await checkOldRecords(te,b,a,1);receipt.checks.push('V2 available during revision');
 let v3,latest;
 if(throughStudio){v3=await reviewAndInstall('V3');latest=v3.launch;}else{
 v3=await build('V3');await checkOldRecords(te,b,a,1);receipt.checks.push('V2 available after build');
 // Deliberately damage one parent reference in this throwaway fixture. Only
 // the test knows the actual original. Never match the two identical titles.
 step('orphan-preflight');const localFile=path.join(old.dataDirectory,v2.file);assert.ok(localFile.startsWith(root+path.sep));
 const savedLink=(()=>{const db=new DatabaseSync(localFile);try{
   const {field_work_rows1:items}=db.prepare('SELECT field_work_rows1 FROM entity_work_r1').get();
   assert.equal(JSON.parse(items).length,1);
   db.prepare(`UPDATE entity_work_r1 SET field_work_rows1=json_set(field_work_rows1,'$[0].parentId','nonexistent')`).run();
   return items;
 }finally{db.close();}})();
 if(restart){
  step('restart-studio');await studio.close();await app.close();app=await openStudio();
  await assert.rejects(req('/deployment',v3.params),/DEPLOYMENT_STOPPED_RECHECK_FAILED/);
  const status=await req('/deployment');assert.equal(status.status,'failed');assert.ok(!status.previous);
  assert.equal(status.reasons[0].code,'DEPLOYMENT_STOPPED_RECHECK_FAILED');
  receipt.checks.push('stopped predecessor, orphan link blocked, no stale live URL');
 }else{
  await assert.rejects(req('/deployment',v3.params),/DEPLOYMENT_LINK_UNRESOLVED/);
  const status=await req('/deployment');assert.equal(status.status,'failed');assert.equal(status.previous.url,baseUrl);
  assert.equal(status.reasons[0].code,'DEPLOYMENT_LINK_UNRESOLVED');
  await refresh(b);assert.equal(await cards(b).count(),1);
 }
 const fix=new DatabaseSync(localFile);try{fix.prepare('UPDATE entity_work_r1 SET field_work_rows1=?').run(savedLink);}finally{fix.close();}
 if(!restart){await checkOldRecords(te,b,a,1);receipt.checks.push('orphan link rejected before switch, V2 serves requests; restore exact test fixture link');}
 latest=await install(v3);
 }
 assert.equal(latest.dataDirectory,old.dataDirectory);step('verify-upgrade');
 const a3=await login('studentA'),b3=await login('studentB'),te3=await login('teacher');await checkOldRecords(te3,b3,a3,1);
 assert.equal(await cards(a3).count(),2);
 if(ownerUpgrade){
  step('owner-controls');await a3.screenshot({path:path.join(out,'after.png')});
  assert.equal(await buttons(cards(a3),'删除留言').count(),2);assert.equal(await buttons(cards(b3),'删除留言').count(),0);assert.equal(await buttons(cards(te3),'删除留言').count(),0);
 }else{
 await act(te3,te3,'发布留言','直发通知');await checkOldRecords(te3,b3,a3,2);
 assert.ok((await cards(b3).first().innerText()).includes('直发通知'));await te3.screenshot({path:path.join(out,'after.png')});
 receipt.checks.push('same account credentials and old records retained in V3','teacher direct, old pending remains pending');
 }
 const id=v3.record.operationId,report=read(path.join(dir,'deployment-application-preflight',id+(restart?'-final':'')+'.json'));
 assert.equal(report.status,'passed');assert.equal(report.workspace.records,3);assert.equal(report.workspace.links,1);assert.equal(report.workspace.accounts,3);assert.equal(report.restoredCopy,true);receipt.preflight=report;
 const backup=read(path.join(dir,'deployment-application-backups',id+'.json'));assert.equal(backup.restoredCopy,true);assert.equal(backup.from,v2.record.revision);assert.equal(backup.to,v3.record.revision);
 step('restore-copy');data=path.join(root,'restored');fs.mkdirSync(data);const file=path.join(data,v2.file);
 const restored=await restoreUpgradeCopy(backup,file);assert.equal(restored.sha256,backup.sha256);receipt.recovery={sha256:backup.sha256,bytes:backup.bytes};
 await boot();const oldTeacher=await login('teacher'),oldPeer=await login('studentB'),oldAuthor=await login('studentA');await checkOldRecords(oldTeacher,oldPeer,oldAuthor,1);
 assert.equal(await buttons(oldTeacher,'发布留言').count(),0);await act(oldAuthor,oldAuthor,'发布留言','只写恢复副本');await refresh(oldTeacher);
 await cards(oldTeacher).getByText('只写恢复副本',{exact:true}).waitFor();
 await stop();await checkOldRecords(te3,b3,a3,ownerUpgrade?1:2);assert.equal(await cards(te3).filter({hasText:'只写恢复副本'}).count(),0);
 receipt.checks.push('backup reopens in V2; a fresh post can be read there and is absent on live V3');
 if(ownerUpgrade){assert.deepEqual(report.appended,[{store:'field.work.rows0',columns:['flag2']}]);await verifyRemoval(latest,v2.file,a3,b3,te3);}
 assert.equal(receipt.replays,1);assert.deepEqual(receipt.errors,[]);receipt.passed=true;step('done');
 }
}catch(e){receipt.failedAt=phase;receipt.failure=e.message.slice(0,400);console.log(receipt.failure);if(page&&!page.isClosed()){fs.writeFileSync(path.join(out,'failure.txt'),(await page.locator('body').innerText()).slice(-2500));}if(page&&!page.isClosed())await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw e;}
finally{save();await stop();await browser?.close();await app?.close();removeTempDir(root);}
