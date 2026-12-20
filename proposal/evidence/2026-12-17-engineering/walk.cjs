// Drives the actual Studio in the isolated experiment, including real /messages, deployment and app launch.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const [tag,id,...opts]=process.argv.slice(2),base='http://127.0.0.1:'+(process.env.STUDY_PORT||'4367'),api=base+'/api/projects/'+id;
assert.match(id,/^p_[0-9]+_[a-f0-9]+$/);assert.match(tag,/^[a-z0-9-]+$/);
const folder=path.join(__dirname,tag);fs.mkdirSync(folder);
const meta={id,tag,base,begin:new Date().toISOString(),simulation:true,humanApproval:false,posts:[],steps:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(folder,'walk.json'),JSON.stringify(meta,null,2));save();
const note=(action,extra={})=>{console.log(new Date().toLocaleTimeString(),action);meta.steps.push({at:new Date().toISOString(),action,...extra});save()};
const get=async p=>{const r=await fetch(api+p);assert.ok(r.ok,'status '+r.status);return r.json()};
const test=async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true}),ctx=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'}),p=await ctx.newPage();p.setDefaultTimeout(150000);
 meta.readbacks=[];p.on('response',async response=>{
   const at=new Date().toISOString(),path=new URL(response.url()).pathname;
   if(!/(lifecycle|deployment)$/.test(path))return;
   const data=await response.json().catch(()=>null);const dep=data?.deployment||data;
   meta.readbacks.push({at,path:path.split('/').at(-1),method:response.request().method(),http:response.status(),status:dep?.status,revision:dep?.revision,open:data?.permittedActions?.openSystem});save();
 });
 p.on('requestfailed',r=>{if(/(deployment|lifecycle)$/.test(r.url()))meta.errors.push({event:'network',cause:r.failure()?.errorText,at:new Date().toISOString()})});
 const by=x=>p.getByTestId(x),bt=name=>p.getByRole('button',{name,exact:true}),panel=p.locator('#studio-release-host'),shot=name=>p.screenshot({path:path.join(folder,name+'.png')}),screen=async()=> (await p.locator('button:visible,a:visible').allTextContents()).map(t=>t.trim().slice(0,50)).filter(Boolean).slice(-22);
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const idle=async()=>{await p.waitForTimeout(130);await panel.getByText('正在处理…',{exact:true}).first().waitFor({state:'hidden',timeout:150000});await panel.locator('[inert]').first().waitFor({state:'hidden',timeout:150000});await p.waitForTimeout(350)};
 const click=async name=>{note(name);await bt(name).click();await idle()};
 p.on('pageerror',e=>{meta.errors.push(e.message.slice(0,150));save()});
 p.on('request',r=>{if(r.method()==='POST'){const route=new URL(r.url()).pathname,action=r.postDataJSON()?.action;meta.posts.push({route,action,at:new Date().toISOString()});if(route.endsWith('/messages'))meta.inputHash=r.postDataJSON()?.expectedDevelopmentInputHash;save()}});
 p.on('response',async r=>{if(!r.ok()&&r.request().method()==='POST'){const j=await r.json().catch(()=>({}));meta.errors.push({status:r.status(),route:new URL(r.url()).pathname,code:j.error??j.code,message:j.message?.slice(0,230),diagnostics:j.diagnostics?.map(d=>d.code)?.slice(0,10)});save()}});
 try{
  const review=()=>get('/requirement-space/releases'),trial=()=>get('/requirement-space/trials');const start=await trial();meta.initial=start.worldHash;
  await p.goto(base+'/?lang=zh-CN&project='+id);await p.locator('.project-summary').first().waitFor();await p.waitForLoadState('networkidle',{timeout:90000});await shot('initial');
  const show=async()=>{note('生成应用');await by('studio-review-open').click();await panel.waitFor();await idle()};
  if(!opts.includes('--deploy')){
   if(opts.includes('--change')&&await p.locator('#studio-new-iteration').isVisible())await p.locator('#studio-new-iteration').click();
   await show();
   for(let i=1;i<=12;i++){
    await idle();const state=await review();const labels=await panel.locator('button:visible').allTextContents(); console.log(labels.join(' / ').slice(0,250));
    await shot('step-'+i);if(i>1&&labels.length&&meta.previous===labels.join('|'))throw Error('No progress after review action');meta.previous=labels.join('|');
    if(await bt('确认并生成应用').isVisible())break;
    if(await by('review-environment-continuation').isVisible()){
     assert.ok(state.continuation?.hash);assert.equal(state.contract,null);
     meta.reviewedContinuation={queries:state.continuation.queries.length,acceptance:state.continuation.acceptance.length,sources:state.continuation.sources.length};
     note('沿用验收和范围并授权查询');await by('review-environment-continuation').click();await bt('确认并生成应用').waitFor();continue;
    }
    if(await bt('按原型整理验收条件').isVisible()){
     await click('按原型整理验收条件');await bt('确认验收条件').waitFor();assert.equal((await review()).suggestion.model.calls,0);continue;
    }
    if(await bt('确认验收条件').isVisible()){
     if(opts.includes('--change')&&id==='p_20261216_08b8b7'){
       const text=(await panel.locator('textarea:visible').evaluateAll(a=>a.map(e=>e.value))).join('\n');
       meta.updatedCriteria={reserve:/20\s*g/.test(text),reason:/失败原因/.test(text),approval:/提交人可执行「批准下次重打」/.test(text),limit:/2 次/.test(text),verifiedText:text};save();
       assert.ok(Object.values(meta.updatedCriteria).every(Boolean),'Missing printing criteria');
     }else if(opts.includes('--change')&&id==='p_20261216_541567'){
       const text=(await panel.locator('textarea:visible').evaluateAll(a=>a.map(e=>e.value))).join('\n');
       meta.updatedCriteria={fields:['总页数','备注','搁置'].every(s=>text.includes(s)),bound:/不能超过总页数|当前页 ≤ 总页数/.test(text),text};save();
       assert.ok(meta.updatedCriteria.fields&&meta.updatedCriteria.bound,'Missing revised list fields or limit');
     }else if(opts.includes('--change')&&id==='p_20261216_f4faa7'){
       const text=(await panel.locator('textarea:visible').evaluateAll(a=>a.map(e=>e.value))).join('\n');
       meta.updatedCriteria={day:text.includes('2027-01-01'),basis:text.includes('录音开始日'),old:text.includes('35'),rate:text.includes('40'),fixed:text.includes('保持原金额'),text};save();
       assert.ok(Object.values(meta.updatedCriteria).every(Boolean),'Missing day or rate');
     }else if(opts.includes('--change')&&id==='p_20261216_4a183e'){
       const text=(await panel.locator('textarea:visible').evaluateAll(a=>a.map(e=>e.value))).join('\n');
       meta.updatedCriteria={dimensions:text.includes('款号')&&text.includes('尺码'),transit:text.includes('在途'),receipt:text.includes('收货')&&text.includes('重复'),text};save();
       assert.ok(Object.values(meta.updatedCriteria).every(Boolean),'Missing warehouse or receipt rules');
     }else if(opts.includes('--change')&&id==='p_20261216_7ac2c1'){
       const text=(await panel.locator('textarea:visible').evaluateAll(a=>a.map(e=>e.value))).join('\n');
       meta.updatedCriteria={body:text.includes('正文'),recheck:/重新.*(复核|校对|送审|提交)|重审/.test(text),text};save();
       assert.ok(Object.values(meta.updatedCriteria).every(Boolean),'Missing changed review condition');
     }else if(opts.includes('--change')){
       if(opts.includes('--review-edit')){
        const areas=panel.locator('textarea:visible');
        for(const a of await areas.all())if((await a.inputValue()).includes('+ 20 元')){
         await a.fill('护士按单号确认接种，填写开封时间与操作时间。从开封起满 4 小时失效，不允许操作时间早于开封。应收金额 = 每剂单价 × 剂次 + 25 元。剩余剂数须大于零，每单只扣一剂。已收旧单金额不变。');
         meta.manualReviewEdit=true;note('测试身份修正旧草稿，不能计作自动更新');
        }
       }
       const text=(await panel.locator('textarea:visible').evaluateAll(a=>a.map(e=>e.value))).join('\n');
       meta.updatedCriteria={newPrice:text.includes('25'),expiry:text.includes('4 小时'),oldPrice:text.includes('+ 20 元')};save();
       assert.ok(meta.updatedCriteria.newPrice&&meta.updatedCriteria.expiry&&!meta.updatedCriteria.oldPrice,'Stale review criteria');
     }
     await click('确认验收条件');await bt('确认验收条件').waitFor({state:'hidden',timeout:90000});continue;}
    if(await bt('确认来源').isVisible()||await bt('授权查询访问').isVisible()){
     if(await bt('授权查询访问').isVisible()){
       const reasons=panel.locator('.hci-subcard input[required]:visible');
       if(await reasons.count()){
         const personal=id==='p_20261216_541567',sound=id==='p_20261216_f4faa7';assert.ok(personal||sound||id==='p_20261216_08b8b7');assert.ok(opts.includes('--change'));assert.equal(await reasons.count(),1);
         meta.accessNotice=(await panel.innerText()).split('\n').filter(l=>/查看角色和记录范围|新增可见字段/.test(l));
         assert.ok(meta.accessNotice.some(l=>(sound?['计价版本']:personal?['总页数','备注','搁置']:['重打次数','最近失败原因','下次已获准']).every(v=>l.includes(v))));
         const policyReason=sound?'模拟验收，原使用者沿用同一账本查询权限，可查本笔结算的计价版本。':personal?'模拟验收，仅个人使用者可查看自己的总页数、备注和搁置状态。':'模拟验收，原三类角色须在同一任务查看重打次数、最近失败原因和批准状态。';
         await reasons.fill(policyReason);meta.simulatedPolicyReason=policyReason;note('测试身份说明新增字段的授权依据');
       }
       await click('授权查询访问');
       if(await bt('授权查询访问').isVisible())throw Error('Query access still needs a decision: '+(await panel.innerText()).slice(-280));
     }
     if(await bt('将待选原文填为本次范围').isVisible())await click('将待选原文填为本次范围');
     for(const select of await panel.locator('.hci-subcard select:visible').all())if(!await select.inputValue())await select.selectOption('confirmed');
     await click('确认来源');continue;
    }
    if(await bt('按原型更新应用方案').isVisible()){
      const notice=await panel.innerText();assert.match(notice,/继续使用原来的技术方案和数据库/);meta.planUpdate=notice.slice(0,360);
      if(id==='p_20261216_08b8b7'&&opts.includes('--change')){assert.match(notice,/重打/);assert.match(notice,/批准下次重打/)}
      await click('按原型更新应用方案');await bt('采用应用方案').waitFor();continue;
    }
    if(await bt('按原型整理应用方案').isVisible()){await click('按原型整理应用方案');await bt('采用应用方案').waitFor();continue;}
    if(await bt('采用应用方案').isVisible()){await click('采用应用方案');await bt('采用应用方案').waitFor({state:'hidden',timeout:120000});await wait(800);if(await by('studio-review-open').isVisible())await show();await bt('按原型整理验收条件').or(by('review-environment-continuation')).waitFor();continue;}
    throw Error('Unresolved review step');
   }
   await bt('确认并生成应用').waitFor();assert.equal((await trial()).worldHash,meta.initial);assert.ok(!meta.inputHash);
   const mapping=by('review-mapping');if(await mapping.isVisible()){meta.mapping=await mapping.innerText();await shot('mapping');save();}
   if(opts.includes('--mapping')){
     assert.ok(meta.mapping);assert.match(meta.mapping,id==='p_20261215_0649e1'?/公开注册/:/本机生成方案/);
     if(id==='p_20261216_c94444'){assert.match(meta.mapping,/联系码/);assert.match(await panel.innerText(),/个人转账/);}
   }
   if(!opts.includes('--live')){note('review only');return;}
   const admission=p.waitForResponse(r=>r.request().method()==='POST'&&(r.url()===api+'/messages'||(!r.ok()&&r.url().startsWith(api+'/requirement-space/'))),{timeout:360000});
   note('确认并生成应用');await bt('确认并生成应用').click();const r=await admission;const j=await r.json();assert.ok(r.ok(),j.error);assert.ok(j.runId);meta.runId=j.runId;note('admitted',{runId:j.runId});
   const startLife=await get('/lifecycle');assert.equal(meta.inputHash,startLife.development.inputHash);assert.equal(meta.posts.filter(e=>e.route.endsWith('/messages')).length,1);
   await wait(1300);await shot('running');
   const until=Date.now()+5900000;let reload=false;
   while(Date.now()<until){await wait(12000);const life=await get('/lifecycle');
    if(!life.execution?.activeRun&&!life.execution?.busy){meta.after={deploy:life.permittedActions?.deploy,status:life.deployment?.status,phase:life.phase};note('finished',meta.after);break;}
    if(!reload&&Date.now()>Date.parse(meta.steps.at(-1).at)+32000){await p.reload({timeout:180000});await p.waitForLoadState('networkidle',{timeout:150000});await shot('resume');note('reload',{clock:await p.locator('.progress-time:visible').textContent({timeout:800}).catch(()=>null)});reload=true;}
   }
   await wait(1500);
   const progress=by('build-progress');
   if(await progress.isVisible()){
     await progress.locator('button:visible, a:visible').first().waitFor({timeout:90000}).catch(()=>{});
     meta.progress={phase:await progress.getAttribute('data-phase'),elapsed:await progress.locator('.progress-time').textContent({timeout:600}).catch(()=>null),steps:await progress.locator('li').allTextContents()};save();
   }
   await shot('finished');if(opts.includes('--expect-block')){
     assert.equal(meta.after?.deploy,false);assert.ok(!meta.posts.some(row=>row.route.includes('deploy')));meta.prevented=true;meta.controls=await screen();note('未发布候选');return;
   }assert.ok(meta.after?.deploy||meta.after?.status==='running','No deployable version');
  }
  const deployButton=p.locator('[data-testid=studio-deploy-app]:visible,[data-testid=progress-deploy]:visible');
  const appButton=p.locator('[data-testid=studio-open-app]:visible,[data-testid=progress-open]:visible');
  if(!await deployButton.isVisible()&&!await appButton.isVisible()){
   if(await by('progress-details').isVisible())await shot('unavailable');
   if(await bt('部署应用').isVisible()){note('进入部署');await bt('部署应用').click();}
   else {
    const appTab=by('studio-tab-app');
    if(await appTab.isVisible())await appTab.click();
    else {await p.locator('#studio-more').click();await p.locator('#studio-views [data-view="app"]').click();}
    await p.locator('#studio-pane-app').waitFor();
   }
  }
  await deployButton.or(appButton).waitFor({timeout:210000});
  if(opts.includes('--expect-precheck')){
    assert.ok(['http://127.0.0.1:4393','http://127.0.0.1:4394','http://127.0.0.1:4395'].includes(base));assert.equal(id,'p_20261216_9c0f43');
    const before=await get('/lifecycle'),old=before.deployment.previous;assert.ok(old?.url&&old.revision==='rev_001');
    assert.equal((await fetch(new URL('/health',old.url))).status,200);
    note('模拟候选启动失败');const [resp]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url()===api+'/deployment'),deployButton.click()]);
    const body=await resp.json();meta.precheck={http:resp.status(),code:body.code||body.error?.code||body.error,old:old.url};save();assert.ok(!resp.ok());
    await p.waitForLoadState('networkidle');await wait(750);await shot('interrupted');meta.notice=(await p.locator('body').innerText()).slice(-600);save();
    const life=await get('/lifecycle');assert.equal(life.deployment.previous?.url,old.url);assert.equal(life.permittedActions.deploy,true);
    assert.equal((await fetch(new URL('/health',old.url))).status,200);meta.retained=true;save();
    const prior=p.getByRole('link',{name:/打开运行版/}).first();await prior.waitFor({timeout:6000});assert.equal(await prior.getAttribute('href'),new URL(old.url).href);
    const [active]=await Promise.all([ctx.waitForEvent('page'),prior.click()]);await active.waitForLoadState('networkidle');assert.equal(active.url(),new URL(old.url).href);await active.close();
    await p.reload();await p.waitForLoadState('networkidle');await shot('reopened');meta.afterRefresh=(await p.locator('body').innerText()).slice(-510);
    meta.controls=await screen();meta.precheckDisplayed=/副本试运行/.test(meta.notice);meta.remembered=/副本试运行/.test(meta.afterRefresh);note('刷新后检查运行版和重试');if(base.endsWith(':4395')){assert.ok(meta.remembered);assert.ok(meta.controls.includes('重试部署'));assert.equal(life.deployment.status,'failed');}return;
  }
  if(await deployButton.isVisible()){note('部署',{entry:await deployButton.getAttribute('data-testid')});await deployButton.click();}
  for(const i of [1,2,3,4,5,6]){
    if(await appButton.isVisible())break;
    await appButton.waitFor({timeout:18000}).catch(()=>{});
    if(!await appButton.isVisible()){
      await shot('after-deploy-'+i);note('等待应用状态 '+i,{controls:await screen(),url:p.url(),phase:await by('build-progress').getAttribute('data-phase',{timeout:500}).catch(()=>null)});
    }
  }
  await appButton.waitFor({timeout:2000});meta.url=await appButton.getAttribute('href');await shot('deployed');
  const [app]=await Promise.all([ctx.waitForEvent('page'),appButton.click()]);await app.waitForLoadState('networkidle');await app.screenshot({path:path.join(folder,'application.png')});meta.app=app.url();meta.title=await app.title();assert.equal(new URL(meta.app).origin,new URL(meta.url).origin);meta.opened=true;note('打开应用');
 }catch(e){meta.failure=e.message.slice(0,420);meta.controls=await screen().catch(()=>[]);meta.panel=await panel.innerText({timeout:1500}).then(t=>t.slice(-1100)).catch(()=>null);await shot('failed').catch(()=>{});console.log(meta.failure,meta.controls,meta.panel?.slice(-280));process.exitCode=1;}
 finally{meta.end=new Date().toISOString();save();await browser.close();}
};test().catch(e=>{console.error(e.message.slice(0,180));process.exitCode=1});




