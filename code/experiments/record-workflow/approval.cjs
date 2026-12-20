// This server exists only during the check. Production Studio uses its normal launcher.
const {chromium}=require('playwright');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const assert=require('node:assert/strict');
const out=path.resolve(process.argv[2] || 'results');
fs.mkdirSync(out,{recursive:true});
const store=(name,value)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(value,null,2)+'\n');
(async()=>{
  const {startServer}=await import('../../agent-v1/server/index.mjs');
  const {createPractice}=await import('./fixture.mjs');
  const temp=fs.realpathSync(os.tmpdir());
  const root=fs.mkdtempSync(path.join(temp,'aisep-rule-test-'));
  let calls=0;
  const server=await startServer({host:'127.0.0.1',port:0,dataRoot:root,env:{},loadEnv:false,enableTitleGeneration:false,
    engine:'v2',canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},
    modelClient:{defaultSelection:{},async chat(){calls++;throw Error('Unexpected model request');}}});
  const project=createPractice(server.store);
  const trial=()=>fetch(server.baseUrl+`/api/projects/${project}/requirement-space/trials`).then(r=>r.json());
  const checks=[],errors=[],posts=[],steps=[];
  const pass=message=>{checks.push(message);console.log('PASS',message);};
  let browser,page;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
    page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(30000);
    const loc=selector=>page.locator(selector),id=name=>page.getByTestId('record-'+name);
    const capture=name=>page.screenshot({path:path.join(out,name+'.png')});
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    page.on('request',request=>{if(request.method()==='POST'){
      const url=new URL(request.url()).pathname;
      posts.push({url,kind:url.endsWith('/trials')?request.postDataJSON().kind:undefined});
    }});
    page.on('response',r=>{if(r.status()>=400 && r.status()!==404)console.log('HTTP',r.status(),new URL(r.url()).pathname);});
    const ready=()=>loc('.studio-bp[aria-busy=false] .rb-app').waitFor({timeout:12000});
    const open=async(lang='zh-CN')=>{await page.goto(server.baseUrl+'/?project='+project+'&lang='+lang);await ready();await page.evaluate(()=>document.fonts.ready);};
    await open();

    const field=suffix=>loc(`.rb-form input[name$=".${suffix}"]`);
    const record=key=>loc(`.rb-row[data-record="${key}"]`);
    const selected=()=>id('id').innerText();
    const states=async()=>Object.fromEntries((await trial()).recordBoard.rows.map(r=>[r.transferId,r.transferStatus]));
    const stock=async()=>Object.fromEntries((await trial()).recordBoard.related[0].rows.map(r=>[r.warehouse,r.availableBalance]));
    const run=async(fn,expected=true)=>{
      const response=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/trials'));
      await fn();const r=await response;const result=await r.json();
      assert.equal(r.ok(),expected,JSON.stringify(result).slice(0,200));
      await ready();
      const {kind,actionId,input}=r.request().postDataJSON();
      const {roleId,revision,worldHash,recordBoard:board,last}=result;
      steps.push({kind,roleId,revision,actionId,input,worldHash,...(kind==='command'?{status:last.status,before:last.before,after:last.after,notices:last.notices}:{}),
        states:board.rows?.map(row=>[row.transferId,row.transferStatus]),stock:board.related?.[0]?.rows});
      return result;
    };
    const lang=async locale=>{
      await loc('#studio-language').selectOption(locale);
      await loc(`html[lang="${locale}"] .rb-app`).waitFor();await ready();
    };
    const fit=async()=>{
      const result=await page.evaluate(()=>{
        const rect=document.querySelector('.rb-app').getBoundingClientRect();
        const names=['.rb-header','.rb-body','.rb-detail','.rb-left','.rb-app','.rb-toolbar'];
        return {overflow:names.filter(name=>{const n=document.querySelector(name);return n && n.scrollWidth>n.clientWidth+1;}),
          right:rect.right,bottom:rect.bottom,width:innerWidth,height:innerHeight};
      });
      assert.deepEqual(result.overflow,[]);assert.ok(result.right<=result.width && result.bottom<=result.height+1,JSON.stringify(result));
    };
    const send=async (keyboard=false)=>run(()=>keyboard?id('submit').press('Enter'):id('submit').click());
    const handoff=async key=>{
      assert.equal(await selected(),key);await run(()=>id('handoff').click());assert.equal(await selected(),key);
      assert.equal(await field('transferId').count(),0,'No repeated ID input');
    };
    const newOrder=async (key,quantity)=>{
      await id('new').click();await id('example').click();
      await field('transferId').fill(key);await field('quantity').fill(String(quantity));
      await send();assert.equal(await selected(),key);
    };
    assert.deepEqual(await stock(),{A:300});
    const initial=await trial();await fit();
    await field('transferId').fill('T-99');
    await id('example').click();assert.equal(await field('transferId').inputValue(),'T-99');
    assert.equal((await trial()).revision,initial.revision);
    assert.equal(await field('quantity').inputValue(),'100');
    await field('quantity').fill('99');await send(true);
    assert.deepEqual(await states(),{'T-99':'approved'});assert.deepEqual(await stock(),{A:300});
    pass('Examples only fill blanks. A 99-unit request is approved without moving stock.');
    await newOrder('T-100',100);
    assert.deepEqual(await states(),{'T-99':'approved','T-100':'pending'});
    await fit();
    const test=name=>page.getByTestId(name);
    const chat=loc('#hci-conversation-form textarea[name=message]'),submit=loc('#hci-conversation-form button[type=submit]');
    const reference=test('trial-reference'),chip=test('trial-reference-toggle');
    const waitPreview=()=>test('approval-apply').waitFor();
    const snapshot=await trial();
    // Reproduce a saved source-only blocker using the native receipt format.
    const {recordReleaseSuggestion}=await import('../../agent-v1/server/requirements/space/hci/release-workbench.mjs');
    const {readSpaceRecord}=await import('../../agent-v1/server/requirements/space/space-store.mjs');
    const directory=server.store.projectDir(project);
    const source=readSpaceRecord(directory).space.sourceLedger.obligations.at(-1);
    recordReleaseSuggestion(directory,snapshot.working,null,{provider:'fixture',model:'fixture'},{sourceClassificationChecked:true,
      sourceCorrections:[{obligationId:source.id,kind:source.kind==='observation'?'behavior':'observation',reason:'Review the scope of this check.'}],
      diagnostics:[{code:'REVIEW_SOURCE_CATEGORIES_PENDING',message:'Review the proposed correction first.'}]});
    await id('customize').click();await chip.waitFor();
    assert.match(await reference.innerText(),/T-100 · 100 件 · 待审批/);
    assert.equal(await loc('#studio-requirement-tasks').isVisible(),false);
    await chip.click();assert.doesNotMatch(await reference.innerText(),/T-100/);
    await chip.press('Enter');assert.match(await reference.innerText(),/T-100/);
    await chat.fill('草稿');await record('T-99').click();assert.doesNotMatch(await reference.innerText(),/T-/);
    await chip.click();assert.match(await reference.innerText(),/T-99 · 99 件 · 已批准/);
    assert.equal(await chat.inputValue(),'草稿');await chat.fill('');
    await field('postingRationale').fill('暂存的过账说明');
    assert.match(await test('selection-note').innerText(),/低于 100 件/);await capture('context');
    pass('Current record chip follows the selected visible row and can be removed. Switching rows while typing detaches the reference.');
    const role=loc('.studio-bp-role select');await run(()=>role.selectOption(''));
    assert.equal(await reference.innerText(),'');assert.equal(await id('open').count(),0);
    await run(()=>role.selectOption({label:'仓管员'}));await record('T-99').click();
    assert.equal(await field('postingRationale').inputValue(),'暂存的过账说明');
    await loc('#studio-tool-return').click();await loc('#studio-project-mode').click();
    await loc('#studio-review-open').waitFor();assert.equal(await test('source-interpretations').isVisible(),false);
    await capture('chat');await loc('#studio-review-open').click();await test('prototype-flow').waitFor();
    const sources=test('source-interpretations'),buttons=sources.locator('li > button');
    assert.equal(await buttons.count(),13);assert.equal(await buttons.first().isVisible(),false);
    const correction=test('source-corrections');await correction.waitFor();
    assert.ok((await test('prototype-flow').boundingBox()).y<(await test('review-blocker').boundingBox()).y);
    assert.equal(await correction.locator('input').isVisible(),false);await capture('flow');
    await correction.locator('summary').press('Enter');const box=correction.locator('input');
    assert.equal(await box.isChecked(),false);assert.equal(await correction.locator('button').isDisabled(),true);
    await box.check();assert.equal(await correction.locator('button').isEnabled(),true);await box.uncheck();
    assert.equal((await trial()).working.revision,1);await correction.locator('summary').click();
    pass('An injected source-only suggestion shows the pause after the business flow. No check selected, no implicit confirmation.');
    await sources.locator('summary').press('Enter');
    assert.doesNotMatch((await buttons.allInnerTexts()).join(' '),/Review the interpretation/);
    await buttons.nth(6).click();await test('studio-source-note').fill('先留一条备注');
    await loc('#studio-review-close').click();await loc('#studio-review-open').click();
    assert.equal(await test('studio-source-note').inputValue(),'先留一条备注');
    await test('studio-source-note').scrollIntoViewIfNeeded();await capture('source');
    await loc('#studio-review-close').click();await loc('#studio-project-mode').click();await id('customize').click();
    assert.match(await reference.innerText(),/T-99/);assert.equal((await trial()).worldHash,snapshot.worldHash);
    pass('All 13 source interpretations remain accessible in workflow review, with editable unsent notes. No source tasks in the chat.');
    const request='100件太多了，改成50件就需要审批。';
    const before=await trial();await chat.fill(request);await submit.click();await waitPreview();
    const comparison=await test('approval-checks').locator('tbody tr').evaluateAll(rows=>rows.map(row=>Array.from(row.cells,c=>c.innerText)));
    assert.deepEqual(comparison,[['49 件','自动批准','自动批准'],['50 件','自动批准','待审批'],['99 件','自动批准','待审批'],['100 件','待审批','待审批']]);
    await capture('preview');await page.keyboard.press('Escape');
    assert.equal(await chat.inputValue(),request);assert.equal(await field('postingRationale').inputValue(),'暂存的过账说明');
    assert.deepEqual(await trial(),before);
    pass('Actual before and after status of 49, 50, 99 and 100 units. Escape preserves both drafts and the entire trial.');
    await submit.click();await waitPreview();
    await test('approval-number').fill('55');assert.equal(await test('approval-apply').isVisible(),false);
    await test('approval-number').fill('50');await test('approval-preview').press('Enter');await waitPreview();
    const response=page.waitForResponse(r=>r.url().endsWith('/approval-rule') && r.request().postDataJSON().mode==='adopt');
    await test('approval-apply').click();const adoption=await (await response).json();assert.equal(adoption.revision,2);
    await id('try-threshold').waitFor();await ready();assert.equal(await selected(),'T-99');
    assert.match(await id('origin').innerText(),/第 1 版/);assert.equal(await field('postingRationale').inputValue(),'暂存的过账说明');
    const adopted=await trial();assert.equal(adopted.worldHash,before.worldHash);assert.deepEqual(adopted.recordBoard.rows,before.recordBoard.rows);
    assert.equal(adopted.recordBoard.approval.threshold,50);assert.equal(adopted.working.revision,2);
    assert.match(await loc('.rb-header').innerText(),/满 50 件/);await capture('adopted');
    await page.reload();await ready();assert.equal(await selected(),'T-99');assert.equal(await field('postingRationale').inputValue(),'暂存的过账说明');
    await loc('#studio-flow-review').click();const flow=test('prototype-flow');await flow.waitFor();
    assert.match(await flow.innerText(),/满 50 件/);assert.doesNotMatch(await flow.innerText(),/100 件/);await loc('#studio-review-close').click();
    pass('Editing invalidates preview. Explicit test adoption and reload preserve the prior records, selection and unsent form. Workflow reads the new rule.');
    await id('try-threshold').click();assert.equal(await field('quantity').inputValue(),'50');assert.equal((await trial()).worldHash,before.worldHash);
    await send(true);const key=await selected();assert.equal((await states())[key],'pending');assert.equal(await id('origin').count(),0);
    assert.deepEqual(await stock(),{A:300});await capture('retest');
    await handoff(key);await id('example').click();await send();assert.equal((await states())[key],'approved');await handoff(key);
    assert.deepEqual(await stock(),{A:300});await id('example').click();await send(true);assert.deepEqual(await stock(),{A:250,B:50});
    assert.deepEqual(await states(),{'T-99':'approved','T-100':'pending',[key]:'posted'});
    pass('A new 50-unit trial request needs approval. Only posting moves the stock. Old requests stay approved and pending.');
    await page.setViewportSize({width:1280,height:800});await lang('en');await id('customize').click();await chip.waitFor();
    assert.equal(await chat.inputValue(),'');assert.match(await reference.innerText(),/50 units/);
    await test('tool-approval').click();await test('approval-number').fill('40');await test('approval-preview').click();await waitPreview();
    assert.match(await test('approval-checks').innerText(),/40–49 units/);await capture('english');
    await page.keyboard.press('Escape');assert.equal((await trial()).working.revision,2);
    pass('English keyboard and shortcut at 1280x800 also preview a different bound. No automatic adoption.');
    // Capture the composer payload only. Never let the free-text request reach a live provider.
    const intercepted=[];
    await page.route('**/requirement-space/conversation',async route=>{
      if(route.request().method()!=='POST')return route.continue();
      intercepted.push(route.request().postDataJSON());await route.fulfill({status:409,json:{message:'Test interception'}});
    });
    await chat.fill('Show more information for this request.');await submit.click();
    await loc('.studio-conversation-notice-summary').filter({hasText:'Test interception'}).waitFor();
    const ref=intercepted[0].reference;
    assert.equal(ref.workingRevision,2);assert.equal(ref.projectId,project);assert.equal(ref.objectId,adopted.recordBoard.queryId);
    assert.match(ref.quote,/TR-001/);assert.doesNotMatch(ref.quote,/SKU-01|T-99|received|Received/);
    assert.deepEqual(Object.keys(ref).sort(),['objectId','objectKind','projectId','quote','workingHash','workingRevision']);
    pass('Free-text draft uses a minimal versioned selection quote. Its outgoing request was intercepted before delivery.');
    store('comparison',{comparison,before:before.working,after:adopted.working,beforeHash:before.worldHash,adoptedHash:adopted.worldHash,adoption});
    assert.deepEqual(errors,[]);
    const end=await trial();
    const runs=server.store.listRuns(project);
    assert.equal(calls,0);assert.equal(runs.length,0);
    assert.deepEqual(posts.filter(x=>/\/(messages|releases|application-environment)(?:\/|$)/.test(x.url)),[]);
    store('steps',steps);
    store('checks',{project,working:end.working,checks,posts,errors,calls,engineeringRuns:runs.length});
  }catch(error){
    if(page){console.error((await page.locator('body').innerText()).slice(-1450));await page.screenshot({path:path.join(out,'failure.png')});}
    throw error;
  }finally{
    await browser?.close();await server.close();
    if(fs.realpathSync(root)===root && path.dirname(root)===temp && path.basename(root).startsWith('aisep-rule-test-'))fs.rmSync(root,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
