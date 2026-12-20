import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {DEVELOPMENT_PROMPT} from '../../agent-v1/ui/shared/development-request.js';
import {Store} from '../../agent-v1/server/store.mjs';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const live=process.argv.includes('--live');
const recorded=process.argv.find(a=>a.startsWith('--replay='))?.slice(9);
const exampleDir=process.argv.find(a=>a.startsWith('--example-dir='))?.slice(14);
const engineering=process.argv.includes('--engineering');
const desktop=process.argv.includes('--desktop');
if(desktop)assert.ok(engineering,'Desktop check needs temporary engineering replay.');
if(engineering)assert.ok(recorded&&!live,'Engineering is simulated in the temporary replay only.');
if(exampleDir)assert.ok(!live&&recorded&&!fs.existsSync(exampleDir),'An example requires a replay and a new directory.');
const dir=path.resolve(process.argv.find(a=>a.startsWith('--out='))?.slice(6)??'business-understanding-results');
fs.mkdirSync(dir,{recursive:true});
const handoff=process.argv.includes('--handoff'),question=process.argv.includes('--question');
if(question)assert.ok(!live&&!recorded&&!handoff,'Question tests use fixed answers.');
assert.ok(!live||!recorded,'Choose one source for the first turn.');
const input=question?'给班级用，老师能管理留言。':handoff?'组员提交的换班申请要组长审核通过，其他组员才能看到。':'我想做一个轻量的留言板软件。';
const feedback=handoff||question?null:'我们班用的，学生发的留言要老师审核通过，其他同学才能看到。';
const roles=['成员'],field=label=>({label,kind:'text',required:true});
const workspace=handoff?{title:'换班申请',summary:input,roles:['组员','组长'],trackAuthor:true,records:[{
 name:'换班申请',read:['组员','组长'],add:{label:'提交换班申请',roles:['组员']},fields:[field('换班说明')],
 flags:[{label:'已通过',set:'审核通过',roles:['组长']}]}]}:{title:'轻量留言板',summary:'发布、查看留言和回复。',roles,layout:'cards',trackAuthor:true,records:[
 {name:'留言',read:roles,add:{label:'发布留言',roles},fields:[field('内容')]},
 {name:'回复',parent:'留言',read:roles,add:{label:'回复',roles},fields:[field('正文')]}]};
const dataRoot=createTempDir('studio-business-');
const evidence={mode:live?'live':recorded?'replay':'fixture',input,feedback,calls:[],turns:[],observations:[],errors:[]};
let app,browser,page,phase='start';
const originalFetch=globalThis.fetch;
const mock={defaultSelection:{},async chat(messages){
  evidence.calls.push({phase});
  if(question){
    const review=phase==='review';
    assert.equal(messages.at(-1).content,input+'\n'+(review?'老师审核通过后可见':'发出后立即可见'));
    return {content:JSON.stringify({workspace:{title:'班级留言',summary:input,roles:['学生','老师'],trackAuthor:true,records:[{
      name:'留言',read:['学生','老师'],add:{label:'发布留言',roles:['学生']},fields:[field('内容')],
      flags:review?[{label:'已通过',set:'审核通过',roles:['老师']}]:[]}]}})};
  }
  assert.equal(messages.at(-1).content,input);
  return {content:recorded?fs.readFileSync(recorded,'utf8'):JSON.stringify({workspace})};
}};
if(live)globalThis.fetch=async(url,init)=>{
  const location=new URL(typeof url==='string'?url:url.url??url);
  if(['localhost','127.0.0.1','::1'].includes(location.hostname))return originalFetch(url,init);
  const call={phase,start:Date.now()};evidence.calls.push(call);
  if(evidence.calls.length>1)throw Error('Experiment limited to one live call.');
  try{const body=JSON.parse(init?.body??'{}');call.model=body.model;call.effort=body.reasoning_effort;call.userMessageMatches=body.messages?.at(-1)?.content===input;}catch{}
  const response=await originalFetch(url,init);call.status=response.status;call.elapsed=Date.now()-call.start;
  if(response.ok&&response.headers.get('content-type')?.includes('application/json')){
    const reply=await response.clone().json();call.usage=reply.usage;const answer=reply.choices?.[0]?.message?.content;
    if(answer&&call.userMessageMatches)fs.writeFileSync(path.join(dir,'answer.json'),answer);
  }
  return response;
};
try{
 const config=live?readStudioConfig({overrides:{port:0,dataDir:dataRoot}}).options:
  {host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient:mock,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}};
 app=await startServer({...config,enableTitleGeneration:false});assert.ok(app.modelConfigured);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
 evidence.browser=browser.version();
 const other=await originalFetch(`${app.baseUrl}/api/projects`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'对照空项目'})});
 const alternate=(await other.json()).project.id;
 evidence.browsingWrites=[];
 const widths=live?[1440]:[1440,1280];
 for(const width of widths){
  const viewport={width,height:width===1440?900:800};
  page=await browser.newPage({viewport});page.setDefaultTimeout(7500);
  page.on('pageerror',e=>evidence.errors.push(e.message));
  page.on('request',req=>{
    if(phase==='browse'&&!['GET','HEAD','OPTIONS'].includes(req.method()))evidence.browsingWrites.push({method:req.method(),path:new URL(req.url()).pathname});
  });
  page.on('response',async response=>{
    const url=new URL(response.url());if(response.request().method()!=='POST')return;
    if(url.pathname.endsWith('/conversation')){
      const body=await response.json().catch(()=>({}));const meta=body?.turn?.result?.meta;
      evidence.turns.push({status:body.turn?.status,calls:meta?.calls,usage:meta?.usage,prompt:meta?.promptVersion,elapsed:meta?.elapsedMs});
    }
    if(response.status()>=400)console.log('http',response.status(),url.pathname);
  });
  await page.route('**/*',route=>new URL(route.request().url()).origin===app.baseUrl?route.continue():route.abort());
  phase='first';await page.goto(app.baseUrl+'/?lang=zh-CN');
  const start=page.getByTestId('studio-start-input');await start.fill(input);const clock=Date.now();await start.press('Control+Enter');
  const panel=page.getByTestId('project-understanding'),proto=page.getByTestId('studio-prototype'),preview=page.getByTestId('rule-preview');
  const rows=root=>root.locator('.lr-row');
  if(question){
    const card=page.getByTestId('studio-intake-card');await card.waitFor();assert.equal(await card.locator('fieldset').count(),1);
    assert.equal(evidence.calls.length,viewport.width===1440?0:1);phase=width===1440?'review':'immediate';
    await card.locator('[data-option-id=option-'+(width===1440?'2':'1')+']').check();
    await page.getByTestId('studio-intake-submit').click();
  }
  await proto.getByTestId('linked-records').waitFor({timeout:live?180000:12000});await panel.waitFor();
  const record=async(stage,root=proto)=>{
    const text=await panel.innerText();assert.doesNotMatch(text,/技术建议|内部标识|actor\.|\.flag1|Node\.js|SQLite/);
    assert.equal(await panel.count(),1);assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    const info={width,stage,count:await rows(root).count(),summary:text,people:await root.locator('.studio-bp-role option').allTextContents()};
    if(stage==='first')info.ms=Date.now()-clock;
    evidence.observations.push(info);console.log(stage,info.count,info.people.join(','));
  };
  await record('first');const callCount=evidence.calls.length;phase='trial';
  if(!handoff&&!question)assert.doesNotMatch(await panel.innerText(),/审核|游客|无需登录/);
  const post=async(root,title,count)=>{
    await root.locator('.lr-actions button.primary').first().click();const form=root.locator('form.lr-form');await form.waitFor();
    const editors=form.locator('input:not([type=hidden]),textarea');assert.ok(await editors.count());
    for(const editor of await editors.all())await editor.fill(title);
    await form.locator('[type=submit]').press('Enter');await rows(root).nth(count-1).waitFor();
  };
  const switchTo=async(root,name,n)=>{
    const select=root.locator('.studio-bp-role select');const options=await select.locator('option').allTextContents();
    const index=options.map((s,i)=>s.includes(name)?i:-1).filter(i=>i>=0)[n-1];assert.ok(index>=0,options.join(' '));
    const written=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));
    await select.selectOption({index});assert.ok((await written).ok());
    await page.waitForFunction(([key,index])=>document.querySelector(`[data-testid="${key}"] .studio-bp-role select`)?.selectedIndex===index,[root===proto?'studio-prototype':'rule-preview',index]);
  };
  if(question){
    await panel.getByText('已核对',{exact:true}).waitFor();
    await post(proto,'课后活动',1);await switchTo(proto,'学生',2);
    if(width===1440)await rows(proto).first().waitFor({state:'detached'});
    else await rows(proto).first().waitFor();
    await page.reload();await panel.getByText('已核对',{exact:true}).waitFor();await proto.getByTestId('linked-records').waitFor();
    assert.equal(await rows(proto).count(),width===1440?0:1);
    assert.equal(await page.getByTestId('studio-intake-card').count(),0);
    await record('answer-reload');await page.screenshot({path:path.join(dir,`${width}-answer.png`)});
    assert.equal(evidence.calls.length,callCount);assert.deepEqual(evidence.errors,[]);await page.close();page=null;continue;
  }
  if(handoff){
    assert.equal(await page.getByTestId('studio-feedback-question-card').count(),0);
    await panel.getByText('已核对',{exact:true}).waitFor();
    await post(proto,'周五改周一',1);await post(proto,'周三改周四',2);
    await switchTo(proto,'组员',2);await rows(proto).first().waitFor({state:'detached'});await record('before');
    await switchTo(proto,'组长',1);await rows(proto).nth(1).waitFor();
    await rows(proto).filter({hasText:'周三改周四'}).click();await proto.getByRole('button',{name:/审核通过|审批通过|批准|通过审核|^通过$/u}).click();
    await proto.locator('form.lr-form [type=submit]').click();await proto.locator('form.lr-form').waitFor({state:'detached'});
    await switchTo(proto,'组员',2);await rows(proto).filter({hasText:'周三改周四'}).waitFor();assert.equal(await rows(proto).count(),1);
    phase='browse';await page.reload();await rows(proto).filter({hasText:'周三改周四'}).waitFor();assert.equal(await rows(proto).count(),1);
    await record('after-refresh');await page.screenshot({path:path.join(dir,`${width}-handoff.png`)});
    assert.equal(evidence.calls.length,callCount);assert.deepEqual(evidence.browsingWrites,[]);assert.deepEqual(evidence.errors,[]);
    await page.close();page=null;continue;
  }
  await post(proto,'第一条 · 周五有空吗',1);await post(proto,'第二条 · 图书馆见',2);
  await page.reload();await rows(proto).nth(1).waitFor();await record('refresh');
  const choose=proto.locator('.studio-bp-select-element:visible');await choose.click();
  const target=rows(proto).filter({hasText:'第二条'});await target.click();
  await page.getByRole('button',{name:'移除引用'}).waitFor();assert.equal(await rows(proto).count(),2);
  await page.getByRole('button',{name:'移除引用'}).click();
  const send=async text=>{const chat=page.locator('textarea[name=message]');await chat.fill(text);await page.locator('button.studio-send').click();await preview.getByTestId('linked-records').waitFor();await panel.getByText('已核对',{exact:true}).waitFor();};
  phase='decision';
  const chat=page.locator('textarea[name=message]');
  await chat.fill('给班级用，老师能管理留言。');await page.locator('button.studio-send').click();
  const card=page.getByTestId('studio-feedback-question-card');await card.waitFor();
  assert.equal(await card.locator('fieldset').count(),1);
  if(process.argv.includes('--rapid-reload')){
    // A radio change and a reload can share the same event loop turn. Never
    // wait for a draft save here: doing so hides queued IndexedDB writes.
    await Promise.all([page.waitForEvent('domcontentloaded'),page.evaluate(()=>{
      // Keep a write in flight while the final change is being queued.
      const tx=IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction=function(...args){
        const t=tx.apply(this,args);
        if(args[1]==='readwrite')Object.defineProperty(t,'oncomplete',{set(f){t.addEventListener('complete',()=>setTimeout(f,600));}});
        return t;
      };
      document.querySelector('[data-option-id=answer-1]').click();
      document.querySelector('[data-option-id=answer-0]').click();
      location.reload();
    })]);
  }else{
    await card.locator('[data-option-id=answer-1]').check();await card.locator('[data-option-id=answer-0]').check();
    await page.reload();
  }
  await card.waitFor();assert.ok(await card.locator('[data-option-id=answer-0]').isChecked());
  await page.getByTestId('studio-feedback-submit').click();await preview.getByTestId('linked-records').waitFor();
  await panel.getByText('已核对',{exact:true}).waitFor();await switchTo(preview,'学生',2);await rows(preview).nth(1).waitFor();
  await record('immediate',preview);await page.getByTestId('discard-rule').click();await rows(proto).nth(1).waitFor();
  phase='preview';await send(feedback);await record('preview',preview);
  await switchTo(preview,'学生',2);await rows(preview).first().waitFor({state:'detached'});await record('before',preview);
  await switchTo(preview,'老师',1);await rows(preview).nth(1).waitFor();
  await rows(preview).filter({hasText:'第二条'}).click();await preview.getByRole('button',{name:'审核通过',exact:true}).click();
  await preview.locator('form.lr-form [type=submit]').click();await preview.locator('form.lr-form').waitFor({state:'detached'});
  await switchTo(preview,'学生',2);await rows(preview).filter({hasText:'第二条'}).waitFor();assert.equal(await rows(preview).count(),1);
  await record('after',preview);await page.screenshot({path:path.join(dir,`${width}-preview.png`)});
  await page.getByTestId('discard-rule').click();await rows(proto).nth(1).waitFor();await record('discard');assert.doesNotMatch(await panel.innerText(),/审核/);
  await send(feedback);await page.reload();await preview.getByTestId('linked-records').waitFor();await record('restored',preview);
  await page.getByTestId('apply-rule').click();await preview.waitFor({state:'detached'});await proto.locator('.lr-row').filter({hasText:'待审核'}).first().waitFor();
  await switchTo(proto,'学生',2);await rows(proto).first().waitFor({state:'detached'});await record('applied');
  phase='browse';
  await page.locator('#studio-language').selectOption('en');await panel.getByText('Verified',{exact:true}).waitFor();await record('en');
  await page.reload();await panel.getByText('Verified',{exact:true}).waitFor();await record('en-refresh');
  await page.locator('#studio-language').selectOption('zh-CN');await panel.getByText('已核对',{exact:true}).waitFor();
  const here=new URL(page.url()).searchParams.get('project');assert.ok(here);
  const selectProject=id=>page.locator(`button[data-action=select][data-project-id="${id}"]`);
  await selectProject(alternate).click();await page.waitForURL(u=>u.searchParams.get('project')===alternate);
  await panel.waitFor({state:'detached'});await selectProject(here).click();
  await page.waitForURL(u=>u.searchParams.get('project')===here);await panel.getByText('已核对',{exact:true}).waitFor();
  await proto.getByTestId('linked-records').waitFor();assert.equal(await rows(proto).count(),0);await record('switch-back');
  assert.deepEqual(evidence.browsingWrites,[]);phase='teacher';
  await switchTo(proto,'老师',1);await rows(proto).nth(1).waitFor();await record('teacher');await page.screenshot({path:path.join(dir,`${width}-teacher.png`)});
  phase='reviewer-policy';
  await chat.fill('老师自己也能发。');await page.locator('button.studio-send').click();await card.waitFor();
  assert.equal(await card.locator('fieldset').count(),1);assert.match(await card.innerText(),/允许本人审核/);
  await card.locator('[data-option-id=answer-1]').check();await page.getByTestId('studio-feedback-submit').click();
  await preview.getByTestId('linked-records').waitFor();await panel.getByText('已核对',{exact:true}).waitFor();
  assert.match(await panel.innerText(),/允许本人审核/);await record('reviewer-pending',preview);
  await page.getByTestId('discard-rule').click();await rows(proto).nth(1).waitFor();
  phase='direct';await send(width===1280?'老师自己也能发。老师发的直接给全班看，之前排队的学生留言照旧。':'老师自己发的留言直接发布，学生发的仍然要审核。');
  await record('direct-preview',preview);
  await page.getByTestId('apply-rule').click();await preview.waitFor({state:'detached'});
  await proto.getByTestId('linked-records').waitFor();await panel.getByText('已核对',{exact:true}).waitFor();
  const person=proto.locator('.studio-bp-role select option:checked');
  if(!(await person.innerText()).includes('老师'))await switchTo(proto,'老师',1);
  await post(proto,'老师的通知',3);await switchTo(proto,'学生',1);await rows(proto).nth(2).waitFor();
  await post(proto,'新的待审留言',4);await switchTo(proto,'学生',2);await rows(proto).nth(1).waitFor({state:'detached'});
  await rows(proto).filter({hasText:'老师的通知'}).waitFor();assert.equal(await rows(proto).count(),1);
  await record('direct-peer');
  if(process.argv.includes('--versions')){
    phase='browse';await page.reload();await panel.getByText('已核对',{exact:true}).waitFor();await rows(proto).first().waitFor();
    assert.match(await panel.innerText(),/项目理解 V3/);
    const historic=page.getByTestId('understanding-history');assert.equal(await historic.count(),2);
    const before=await proto.innerText();
    for(const [i,version] of ['V1','V2'].entries()){
      const item=historic.nth(i);await item.locator('summary').press('Enter');await item.locator('dl').waitFor();
      const text=await item.innerText();assert.ok(text.includes(version));
      if(i===0)assert.doesNotMatch(text,/审核/);else {assert.match(text,/审核/);assert.doesNotMatch(text,/老师新发|老师直发/);}
      assert.equal(await proto.innerText(),before);assert.equal(await panel.count(),1);
      evidence.observations.push({width,stage:'history-'+version,summary:text});
      if(i)await page.screenshot({path:path.join(dir,`${width}-history.png`)});
      await item.locator('summary').click();
    }
    assert.deepEqual(evidence.browsingWrites,[]);phase='done';
  }
  if(exampleDir&&width===1440){
    // Preserve only this synthetic project after the two adopted rule changes.
    // It has no user approvals for an engineering plan, generation or release.
    const store=new Store({dataRoot:exampleDir});
    fs.cpSync(new Store({dataRoot}).projectDir(here),store.projectDir(here),{recursive:true,force:false,errorOnExist:true});
    store.updateProject(here,p=>({...p,title:'班级留言板 · 试用样例',titleSource:'user'}));
    evidence.example={project:here,recordedFrom:'direct-peer',simulatedAdoption:true};
  }
  await page.screenshot({path:path.join(dir,`${width}-direct.png`)});
  assert.deepEqual(evidence.observations.find(o=>o.width===width&&o.stage==='en-refresh').people,['Student A','Student B','Teacher']);
  assert.equal(evidence.calls.length,callCount);assert.deepEqual(evidence.errors,[]);
  assert.equal(evidence.observations.find(o=>o.width===width&&o.stage==='direct-peer').count,1);
  if(engineering&&width===1440){
    // Use only the temporary project. An optional demo above is frozen before
    // these synthetic approvals and remains available for unapproved review.
    phase='engineering';const api=app.baseUrl+'/api/projects/'+here;
    const req=async(endpoint,body)=>{
      const r=await originalFetch(api+endpoint,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
      const data=await r.json();if(!r.ok)throw Error(r.status+' '+JSON.stringify(data).slice(0,380));return data;
    };
    const before=await req('/requirement-space/releases'),work=before.working;
    const confirm=await req('/requirement-space/releases',{action:'fast-confirm',requestId:'isolated.engineering',workingRevision:work.revision,workingHash:work.hash,confirmed:true,includeApplicationEnvironment:true});
    assert.ok(confirm.inputHash);
    const generated=await req('/messages',{text:DEVELOPMENT_PROMPT+'\nDevelopment input: '+confirm.inputHash,expectedDevelopmentInputHash:confirm.inputHash});
    assert.ok(generated.accepted);const start=Date.now();let run;
    while(Date.now()-start<160000){
      run=app.store.readRun(here,generated.runId);
      if(['failed','completed','stopped'].includes(run?.status))break;
      await new Promise(resolve=>setTimeout(resolve,400));
    }
    const attemptDir=path.join(app.store.projectDir(here),'runs',generated.runId,'harness','attempt-1');
    const read=name=>{try{return JSON.parse(fs.readFileSync(path.join(attemptDir,name+'.json'),'utf8'));}catch{return null;}};
    const attempt=read('attempt'),dispatch=read('application-dispatch');
    evidence.engineering={simulated:true,userApproval:false,ms:Date.now()-start,inputHash:confirm.inputHash,status:run?.status,executor:run?.executor,
      calls:run?.calls,published:attempt?.published,applicationCertified:attempt?.applicationCertified,verified:attempt?.verified,
      checks:dispatch?.business?.checks,reasons:dispatch?.reasons,error:run?.error?.code};
    console.log('generated',run?.status,run?.executor,attempt?.published,attempt?.applicationCertified,dispatch?.reasons);
    if(run?.status!=='completed'){
      console.log('blocked',JSON.stringify([run?.error,attempt?.error,attempt?.diagnostics,read('staged-checks')?.checks?.filter(c=>c.level==='fail')]).slice(0,800));
      console.log('files',fs.existsSync(attemptDir)?fs.readdirSync(attemptDir):[]);
    }
    assert.equal(run?.status,'completed');assert.equal(attempt?.applicationCertified,true);assert.equal(attempt?.published,true);
    assert.equal(dispatch?.business?.checks.length,5);assert.ok(dispatch.business.checks.every(c=>c.status==='passed'&&c.inputHash===confirm.inputHash));
    if(desktop){
      // The example was copied BEFORE confirmation. Install only in the
      // disposable replay server and re-check the download in a fresh directory.
      phase='temporary-deploy';
      const {readDevelopmentInput}=await import('../../agent-v1/server/engine2/requirements-package-adapter.mjs');
      const {readReleaseBasis}=await import('../../agent-v1/server/engine2/business-release.mjs');
      const {verifyBoardArchive}=await import('./observe-board.mjs');
      const project=app.store.readProject(here),directory=app.store.projectDir(here);
      const {input,sha256}=readDevelopmentInput(directory);
      const basis=readReleaseBasis(directory,input,sha256);assert.equal(basis.inputHash,confirm.inputHash);
      const {previewRevision:revision,previewBuildHash:buildHash}=project;
      const deployment=await req('/deployment',{expectedInputHash:confirm.inputHash,expectedRevision:revision,expectedBuildHash:buildHash});
      assert.equal(deployment.status,'running');assert.equal(deployment.inputHash,basis.inputHash);
      evidence.installation={status:deployment.status,temporary:true,revision,buildHash};
      phase='desktop-download';
      const download=await originalFetch(api+'/desktop-package?'+new URLSearchParams({revision,build:buildHash,input:basis.inputHash}));
      assert.equal(download.status,200);assert.equal(download.headers.get('content-type').split(';')[0],'application/zip');
      const archive=Buffer.from(await download.arrayBuffer());
      const out=path.join(dir,'installation');fs.mkdirSync(out,{recursive:false});
      fs.writeFileSync(path.join(out,'basis.json'),JSON.stringify(basis,null,2));
      fs.writeFileSync(path.join(out,'dispatch.json'),JSON.stringify(dispatch.business,null,2));
      phase='independent-install';
      const installed=await verifyBoardArchive({archive,basis,projectId:here,dispatch:dispatch.business,out,revision,buildHash});
      evidence.installation.sha256=installed.package.sha256;evidence.installation.passed=installed.passed;
    }
    assert.equal(evidence.calls.length,callCount);
  }
  await page.close();page=null;
 }
 evidence.passed=true;
}catch(e){
 evidence.failedAt=phase;evidence.failure=e.message.slice(0,400);
 if(page){console.log((await page.locator('body').innerText()).slice(-1100));await page.screenshot({path:path.join(dir,'failure.png')});}
 console.log(evidence.calls,evidence.errors);throw e;
}finally{
 fs.writeFileSync(path.join(dir,'receipt.json'),JSON.stringify(evidence,null,2));
 await browser?.close();await app?.close();globalThis.fetch=originalFetch;removeTempDir(dataRoot);
}

