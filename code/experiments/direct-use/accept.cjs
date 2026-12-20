const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const origin = 'http://127.0.0.1:'+Number(process.argv[2] || 4332);
const out = path.resolve(process.argv[3]);
fs.mkdirSync(path.join(out,'screens'),{recursive:true});
const chrome=process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const replay = process.argv.includes('--replay');
const request = '做一个花店订单看板，记录顾客姓名、花束和取花日期。从待制作、待取花到已完成，支持拖动、搜索、编辑和删除。';
(async()=>{
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(6500);
  const errors=[],checks=[],earlyReads=[],handoffPosts=[];
  if(replay) page.on('request',r=>{
    if(r.method()==='POST' && /\/(messages|releases|application-environment)(?:\/|$)/.test(new URL(r.url()).pathname))
      handoffPosts.push(r.postDataJSON()?.action || new URL(r.url()).pathname.split('/').pop());
  });
  page.on('request',r=>{if(/\/(?:build-inspection|dsl|knowledge)$/.test(r.url()))earlyReads.push(new URL(r.url()).pathname.split('/').pop());});
  const pass=label=>{checks.push(label);console.log('PASS',label);};
  const lang=async value=>{await loc('#studio-language').selectOption(value);await loc(`html[lang="${value}"] .cp-app`).waitFor();await ready();};
  page.on('pageerror',error=>errors.push(error.message));
  const id=name=>page.getByTestId(name), loc=s=>page.locator(s);
  const save=(name,data)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(data,null,2)+'\n');
  const shot=name=>page.screenshot({path:path.join(out,'screens',name+'.png')});
  const checkReview=async name=>{
    const draft=loc('#studio-release-host').getByRole('button',{name});
    await draft.waitFor();
    await page.waitForFunction(()=>!document.querySelector('#studio-release-host .hci-card-body').closest('[inert]'));
    const inView=await draft.evaluate(button=>{
      const log=document.querySelector('#hci-conversation-log').getBoundingClientRect();
      const title=document.querySelector('#studio-release-title').getBoundingClientRect();
      return title.top>=log.top-1 && button.getBoundingClientRect().bottom<=log.bottom+1;
    });
    assert.ok(inView,'Show the workflow and the explicit AI action without scrolling past chat history');
  };
  const ready=async()=>{await loc('.cp-app input[name=f1]:enabled').waitFor({timeout:30000});await page.waitForTimeout(350);};
  try {
    if(process.argv.includes('--generate')){
      assert.ok(!fs.existsSync(path.join(out,'generation.json')),'Use a new output directory');
      await page.goto(origin+'/?lang=zh-CN');
      if(replay){
        assert.match(await id('studio-start-submit').innerText(),/开始设计原型/);
        assert.match(await loc('.studio-intro').innerText(),/先用原型.*确认后再生成/);
      }
      await id('studio-start-input').fill(request);
      const start=Date.now();
      await id('studio-start-submit').click();
      await ready();
      const project=new URL(page.url()).searchParams.get('project');
      const ms=Date.now()-start;
      const resp=await page.request.get(`${origin}/api/projects/${project}/requirement-space/conversation`);
      const {turns}=await resp.json();
      const {status,result}=turns.at(-1);
      save('generation',{project,request,status,ms,meta:result?.meta,hash:result?.draftHash});
      console.log({project,ms,status,labels:await loc('.cp-input').evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-label')))});
      await shot('fresh');
    }else{
      const {project}=JSON.parse(fs.readFileSync(path.join(out,'generation.json')));
      await page.goto(origin+'/?project='+project+'&lang=zh-CN');await ready();
    }
    assert.equal(await loc('#studio-conversation-pane').isVisible(),false,'Show only the tool by default');
    assert.equal(await loc('.studio-canvas-tabs').isVisible(),false,'Hide the engineering tabs');
    assert.equal(await id('studio-project-mode').isVisible(),true,'Keep access to the full project');
    assert.equal(await id('collection-customize').isVisible(),true,'Allow changes from the tool');
    pass('Open on a usable board with project and customization controls');
    if(!process.argv.includes('--exercise'))return;
    const count=async n=>{await page.waitForFunction(n=>document.querySelectorAll('.cp-app .cp-row').length===n && document.querySelector('.cp-app :is(input,textarea):enabled'),n);};
    const fill=async (f,v)=>loc(`[name=${f}]`).fill(v);
    const value=async f=>loc(`[name=${f}]`).inputValue();
    const project=new URL(page.url()).searchParams.get('project');
    const base=`${origin}/api/projects/${project}/requirement-space`;
    const trial=async()=>await (await page.request.get(base+'/trials')).json();
    assert.equal(await loc('.cp-row').count(),0,'Use a fresh isolated project');
    const original=await trial();
    assert.deepEqual(earlyReads,[],'Open the personal tool without preparing technical tabs');
    pass('No premature requests for build inspection, DSL or the knowledge panel');
    if(replay) {
      await fill('f1','小林');await id('collection-example').click();
      assert.equal(await value('f1'),'小林');assert.equal(await value('f2'),'示例花束');
      assert.match(await value('f3'),/^\d{4}-\d{2}-\d{2}$/);await count(0);
      assert.match(await loc('.cp-notice').textContent(),/未保存/);
      const preview=await trial();assert.equal(preview.worldHash,original.worldHash);
      assert.deepEqual(preview.history,original.history);await shot('example');
      for(const f of ['f1','f2','f3'])await fill(f,'');
      assert.equal(await loc('.cp-notice').textContent(),'');
      pass('An example fills only blank fields. The project trial and its history stay unchanged');
      // The regular project review must be read-only even when no suggestion has been saved yet.
      await id('studio-project-mode').click();await id('studio-review-open').click();
      await checkReview('用 AI 起草验收条件');
      assert.deepEqual(handoffPosts,[],'Opening review must not ask a model for a proposal');
      await id('studio-review-close').click();await id('studio-project-mode').click();await ready();
      pass('Opening project review sends no acceptance request or build request');
    }
    await fill('f1','美美');await id('collection-customize').click();
    assert.ok(await loc('[name=message]').evaluate(n=>document.activeElement===n));
    if(replay){
      const rules=loc('.studio-message-details').filter({hasText:'查看首版规则'});
      assert.equal(await rules.locator('ul').isVisible(),false);
      assert.match(await loc('.requirement-reply').first().innerText(),/允许跳过中间步骤/);await shot('brief');
      await rules.locator('summary').press('Enter');assert.match(await rules.innerText(),/必填/);
      await rules.locator('summary').click();pass('A single suggested task leads the flower reply. Original constraints remain accessible by keyboard');
    }
    await fill('message','保留草稿');await id('tool-limit').click();await fill('max','3');
    await id('rule-apply').waitFor();assert.equal(await loc('.rule-preview table').isVisible(),false);
    await loc('.rule-preview summary').click();assert.equal(await loc('.rule-preview tbody').count(),2);
    await page.keyboard.press('Escape');await loc('[name=message]').press('Escape');
    assert.equal((await trial()).working.hash,original.working.hash);
    await page.reload();await ready();assert.equal(await value('f1'),'美美');
    await id('collection-customize').click();assert.equal(await value('message'),'保留草稿');
    await id('studio-project-mode').click();await id('studio-tab-understanding').click();
    assert.ok(await id('studio-review-open').isVisible());
    await page.reload();await loc('#studio-pane-understanding').waitFor();
    await loc('.doc-section-title').first().waitFor();assert.ok(earlyReads.includes('knowledge'));
    await id('studio-tab-dsl').click();await page.waitForFunction(()=>document.querySelector('#studio-pane-dsl').innerText.includes('语义视图'));assert.ok(earlyReads.includes('dsl'));
    await id('studio-project-mode').click();await ready();assert.equal(await value('f1'),'美美');
    pass('Auto-preview, cancel, refresh, open details and return without losing either draft');
    const batch='顾客姓名\t花束\t取花日期\n林小满\t白芍药\t2026-12-16\n山茶花工作室\t冬青与松枝\t2026-12-20\n顾女士\t郁金香\t2026-12-18\n安安\t向日葵\t2026-12-17\n周先生\t白玫瑰\t2026-12-16';
    await id('collection-paste').click();await fill('paste',batch.replace('12-20','02-30'));
    assert.match(await loc('.cp-batch-feedback').innerText(),/第 3 行/);assert.ok(await id('collection-add-all').isDisabled());
    assert.equal((await trial()).worldHash,original.worldHash);
    await fill('paste',batch);await shot('paste');await id('collection-add-all').click();await count(5);
    assert.equal(await value('f1'),'美美');
    assert.equal((await trial()).history.filter(a=>a.kind==='command').length,1);
    pass('Invalid date identified at line 3. One valid batch saved 5 records and kept the separate form');
    await fill('f1','');
    for(const [index,status] of [[1,'待取花'],[2,'已完成'],[3,'待取花']]){
      await loc(`.cp-row[data-key="${index}"] select`).selectOption(status);
      await loc(`.cp-lane[aria-label="${status}"] [data-key="${index}"]`).waitFor();await ready();
    }
    await shot('tool');await loc('.cp-search input').fill('芍药');await count(1);
    const download=async (button,file)=>{
      await id('collection-export-menu').click();
      assert.match(await id('collection-with-records').innerText(),/5/);
      if(file==='copy')await shot('download');
      const pending=page.waitForEvent('download');await id(button).click();
      const res=await pending;await res.saveAs(path.join(out,file+'.html'));
    };
    await download('collection-with-records','copy');await download('collection-download','empty');
    assert.doesNotMatch(fs.readFileSync(path.join(out,'empty.html'),'utf8'),/冬青与松枝/);
    await lang('en');await count(1);assert.equal(await loc('.cp-search input').inputValue(),'芍药');
    await lang('zh-CN');await count(1);await page.reload();await ready();await count(5);
    assert.equal(await loc('.cp-search input').inputValue(),'');
    pass('Filtered download offers all 5 rows, blank HTML excludes them. Language keeps the search, reload shows the whole board');
    const beforeEdit=await trial();
    await fill('f1','小北');await id('collection-customize').click();
    const message='把顾客姓名上限改成 4 字。';await fill('message',message);await loc('.studio-send').click();
    await id('rule-apply').waitFor();assert.match(await loc('.rule-impact').innerText(),/1 条/);await shot('rule-review');
    await page.keyboard.press('Escape');assert.equal(await value('message'),message);
    await loc('.studio-send').click();await id('rule-apply').click();
    await loc('.cp-limit').filter({hasText:'/ 4'}).waitFor({timeout:20000});await ready();
    await count(5);assert.equal(await value('message'),'');assert.equal(await value('f1'),'小北');
    assert.ok(await id('collection-customize').isVisible());assert.equal(await loc('#studio-conversation-pane').isVisible(),false);
    const modified=await trial();assert.equal(modified.worldHash,beforeEdit.worldHash);
    await fill('f1','超过四个字');await loc('.cp-primary').click();assert.match(await loc('.cp-problem').first().innerText(),/4/);
    assert.equal((await trial()).worldHash,modified.worldHash);await fill('f1','');
    pass('A sentence previews one affected old value. Adoption retains the form, all 5 rows and rejects a new overlong name');
    if(replay) {
      await fill('f1','阿竹');await fill('f2','百合');await fill('f3','2026-12-21');
      await id('studio-flow-review').click();
      const flow=id('prototype-flow');await flow.waitFor();
      assert.match(await flow.innerText(),/顾客姓名.*4/);
      assert.match(await flow.innerText(),/待制作.*待取花.*已完成/);
      assert.match(await flow.innerText(),/自由切换/);
      await checkReview('用 AI 起草验收条件');
      await shot('review');await page.keyboard.press('Escape');await ready();
      assert.equal(await value('f1'),'阿竹');assert.equal((await trial()).worldHash,modified.worldHash);
      assert.equal(await id('studio-flow-review').evaluate(b=>document.activeElement===b),true);
      assert.deepEqual(handoffPosts,[]);
      pass('Review reads the updated prototype rules, Escape returns with five trial rows and the unsaved form');
      for(const f of ['f1','f2','f3'])await fill(f,'');
      await loc('.cp-row[data-key="1"]').getByRole('button',{name:'编辑',exact:true}).click();
      await id('collection-customize').click();
      const ref=id('trial-reference');await id('trial-reference-toggle').waitFor();
      assert.match(await ref.innerText(),/编辑记录 · 1/);assert.doesNotMatch(await ref.innerText(),/林小满|白芍药|2026-/);
      await page.reload();await ready();await id('trial-reference-toggle').waitFor();
      assert.match(await ref.innerText(),/编辑记录 · 1/);assert.equal(await value('f1'),'林小满');await shot('edit-reference');
      await loc('.cp-commands').getByRole('button',{name:'取消',exact:true}).click();assert.equal(await ref.innerText(),'');
      await id('studio-tool-return').click();await ready();assert.equal((await trial()).worldHash,modified.worldHash);
      pass('Editing a flower order references the row number only. Reload restores the edit and cancel removes the reference without writing.');
    }
    for(const language of ['en','zh-CN']){
      await lang(language);
      if(replay && language==='en'){
        await page.setViewportSize({width:1280,height:800});
        await id('studio-flow-review').click();await id('prototype-flow').waitFor();
        assert.match(await id('prototype-flow').innerText(),/待制作/);
        await checkReview('Draft acceptance criteria with AI');await shot('review-en');
        await id('studio-review-close').click();await ready();assert.deepEqual(handoffPosts,[]);
        pass('English flow review preserves original business labels and does not start generation');
      }
      for(const [width,height] of [[1280,800],[1440,900]]){
        await page.setViewportSize({width,height});await page.waitForTimeout(170);
        const bad=await page.evaluate(()=>[...document.querySelectorAll('.studio-topbar,.studio-bp-host,.cp-app,.studio-canvas-content')].filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className));
        assert.deepEqual(bad,[],`${language} at ${width} ${bad}`);
        await shot(`${language}-${width}`);
        if(width===1280){await id('collection-customize').click();assert.ok(await loc('[name=message]').isVisible());await id('studio-tool-return').click();await count(5);}
      }
    }
    pass('Chinese and English at 1280×800 and 1440×900, with return to the board');
    await id('collection-focus').click();await loc('dialog.studio-focus').waitFor();await count(5);await page.keyboard.press('Escape');await ready();
    await page.reload();await ready();await count(5);
    pass('Fullscreen, Escape and refresh retain all five rows');
    await page.context().setOffline(true);
    const offline=async file=>{await page.goto(require('node:url').pathToFileURL(path.join(out,file+'.html')).href);await ready();};
    await offline('copy');await count(5);assert.match(await loc('[data-lane="2"]').innerText(),/山茶花工作室/);
    await id('collection-paste').click();await fill('paste','晓云\t花环\t2026-12-21\n西西\t桔梗\t2026-12-22');await id('collection-add-all').click();await count(7);
    await page.reload();await ready();await count(7);await loc('#offline-language').selectOption('en');await shot('offline');
    await offline('empty');await count(0);assert.equal(await id('collection-example').count(),0);
    await loc('[name=f1]').evaluate((node,txt)=>{
      const transfer=new DataTransfer();transfer.setData('text/plain',txt);
      node.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}));
    },batch);
    assert.equal(await value('paste'),batch);await count(0);await loc('[name=paste]').press('Escape');await count(0);
    await offline('copy');await count(7);
    await page.context().setOffline(false);assert.equal((await trial()).worldHash,modified.worldHash);
    pass('Disconnected copy retained states and offline changes across reloads. Empty HTML and Studio stayed independent');
    let requestChecks;
    if(replay){
      await page.goto(origin+'/?project='+project+'&lang=zh-CN');await ready();await count(5);
      assert.equal(await id('collection-example').count(),0);
      await id('studio-flow-review').click();await checkReview('用 AI 起草验收条件');
      assert.deepEqual(handoffPosts,[]);
      const automaticPosts=[...handoffPosts];
      // Verify the explicit action separately without sending a proposal request to the model.
      let payload;
      await page.route(base+'/releases',async route=>{
        if(route.request().method()!=='POST')return route.continue();
        payload=route.request().postDataJSON();
        await route.fulfill({json:{ok:false,blockers:[{message:'模拟起草失败'}]}});
      });
      const draft=loc('#studio-release-host').getByRole('button',{name:'用 AI 起草验收条件'});
      await draft.click();await loc('#studio-release-host').getByText('模拟起草失败').waitFor();
      assert.deepEqual(handoffPosts,['suggest-review']);assert.ok(await draft.isEnabled());
      assert.equal(payload.workingRevision,modified.working.revision);assert.equal(payload.workingHash,modified.working.hash);
      assert.equal((await trial()).worldHash,modified.worldHash);
      requestChecks={automaticPosts,explicitInterceptedPosts:handoffPosts,matchingWorkingVersion:true};
      pass('Only an explicit click requests criteria for the current revision. A simulated failure allows retry');
    }
    assert.deepEqual(errors,[]);
    save('checks',{project,checks,errors,requestChecks,initialVersion:original.working.revision,adoptedVersion:modified.working.revision,history:modified.history.map(({kind,status,batch})=>({kind,status,batch}))});
  } catch(error) {
    console.log(page.url(),(await loc('body').innerText()).slice(-950),errors);
    await shot('interrupted');throw error;
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
