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
  const root=fs.mkdtempSync(path.join(temp,'aisep-role-test-'));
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
    page.setDefaultTimeout(6500);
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
    await capture('empty');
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
    await fit();await capture('handoff');
    const revision=(await trial()).revision;
    await loc('.rb-filter').selectOption('pending');
    assert.equal(await id('open').count(),1);assert.equal(await selected(),'T-100');
    await loc('.rb-filter').selectOption('');
    assert.equal(await id('open').count(),2);
    await loc('#studio-flow-review').click();
    const flow=page.getByTestId('prototype-flow');await flow.waitFor();
    const summary=await flow.innerText();
    for(const word of ['仓库主管','批准调拨','过账','可用库存','100'])assert.ok(summary.includes(word),summary);
    assert.doesNotMatch(summary,/T-100|T-99|300/);await capture('flow');
    await loc('#studio-review-close').click();await ready();
    assert.equal((await trial()).revision,revision);assert.equal(await selected(),'T-100');
    pass('Filtering and reviewing the current role and workflow preserve selection and trial revision.');
    await handoff('T-100');
    const atHandoff=await trial();assert.deepEqual(atHandoff.history,[]);
    let question='';
    page.once('dialog',async d=>{question=d.message();await d.dismiss();});
    await loc('.rb-toolbar').getByRole('button',{name:'重置'}).click();
    assert.match(question,/所有角色/);assert.equal((await trial()).revision,atHandoff.revision);
    assert.equal(await selected(),'T-100');assert.equal(await id('open').count(),2);
    pass('Reset warns even when the current role has no history. Cancelling preserves the shared trial.');
    assert.equal(await id('related').count(),0);
    assert.equal(await id('new').count(),0);assert.equal(await id('other').count(),0);
    await field('approvalRationale').fill('确认仓库及数量');
    await id('sort').click();assert.equal(await selected(),'T-100');
    await page.setViewportSize({width:1280,height:800});
    await lang('en');assert.equal(await selected(),'T-100');
    assert.equal(await field('approvalRationale').inputValue(),'确认仓库及数量');
    await fit();await capture('supervisor-en');
    await page.reload();await ready();assert.equal(await selected(),'T-100');
    assert.equal(await field('approvalRationale').inputValue(),'确认仓库及数量');
    await lang('zh-CN');await send(true);
    assert.equal((await states())['T-100'],'approved');
    pass('Supervisor sees only requests. Selected key and input survive sorting, language switches, and reload.');
    await handoff('T-100');assert.deepEqual(await stock(),{A:300});
    await id('example').click();await field('postingRationale').fill('确认收货');await send();
    assert.deepEqual(await stock(),{A:200,B:100});
    assert.deepEqual(await states(),{'T-99':'approved','T-100':'posted'});
    assert.match(await id('related').innerText(),/300 → 200/);
    assert.match(await id('related').innerText(),/新增 → 100/);
    await fit();await capture('posted');
    pass('Posting, not approval, creates the destination balance. The clerk can see the before and after quantities.');
    await newOrder('T1',100);await newOrder('T2',100);
    await record('T1').click();await id('sort').click();assert.equal(await selected(),'T1');
    await record('T2').press('Enter');await handoff('T2');
    await field('approvalRationale').fill('仅批 T2');
    await record('T1').click();assert.equal(await field('approvalRationale').inputValue(),'');
    await record('T2').click();assert.equal(await field('approvalRationale').inputValue(),'仅批 T2');
    await send();await handoff('T2');
    assert.equal(await field('postingRationale').inputValue(),'');
    await field('postingRationale').fill('仅过账 T2');await field('postingRationale').press('Tab');
    assert.equal(await id('submit').evaluate(n=>n===document.activeElement),true);await send(true);
    assert.deepEqual(await states(),{'T-99':'approved','T-100':'posted',T1:'pending',T2:'posted'});
    assert.deepEqual(await stock(),{A:100,B:200});
    assert.match(await id('related').innerText(),/200 → 100/);assert.match(await id('related').innerText(),/100 → 200/);
    await page.setViewportSize({width:1440,height:900});await fit();await capture('twins');
    pass('Two identical requests are handled independently. Only T2 was approved and posted. Keyboard routing works.');
    await id('new').click();await id('example').click();await field('transferId').fill('T2');
    const before=(await trial()).worldHash;
    const duplicate=await send();assert.equal(duplicate.last.status,'denied');assert.equal(duplicate.worldHash,before);
    assert.equal(await field('transferId').inputValue(),'T2');assert.match(await id('notice').innerText(),/编号已存在/);
    await id('cancel').click();
    await id('other').click();await field('warehouse').fill('A');await field('sku').fill('SKU-01');await field('availableBalance').fill('98');await send();
    await record('T-99').click();await field('postingRationale').fill('确认入库');
    const short=await send();assert.equal(short.last.status,'denied');assert.equal(short.last.before,short.last.after);
    assert.equal(await field('postingRationale').inputValue(),'确认入库');assert.equal((await states())['T-99'],'approved');
    assert.match(await id('notice').innerText(),/可用库存不足/);
    assert.deepEqual(await stock(),{A:98,B:200});await capture('shortage');
    pass('Duplicate ID and insufficient stock leave business data and recoverable form inputs intact.');
    await id('other').click();await field('warehouse').fill('A');await field('sku').fill('SKU-01');await field('availableBalance').fill('198');await send();
    assert.equal(await selected(),'T-99');assert.equal(await field('postingRationale').inputValue(),'确认入库');
    await send();assert.deepEqual(await stock(),{A:99,B:299});assert.equal((await states())['T-99'],'posted');
    await capture('retry');
    pass('Replenishing stock retains the original request and its rationale. One retry posts 99 units exactly once.');
    const role=loc('.studio-bp-role select');
    await run(()=>role.selectOption(''));assert.equal(await id('open').count(),0);assert.equal(await id('related').count(),0);
    await run(()=>role.selectOption({label:'仓管员'}));
    assert.equal(await id('open').count(),4);
    await id('inspect').click();await loc('.studio-bp-application').waitFor();
    await loc('.studio-bp[aria-busy=false] .rb-inspect:enabled').waitFor();
    await id('inspect').click();await ready();
    await id('customize').click();await loc('body[data-tool=edit]').waitFor();await loc('#studio-tool-return').click();
    await loc('body[data-tool=use]').waitFor();await ready();
    pass('Manual role selection hides unavailable rows. Detailed trial and conversation return to the board.');
    const final=await trial();store('before-reset',{working:final.working,rows:final.recordBoard.rows,balances:final.recordBoard.related[0].rows});
    page.once('dialog',d=>d.accept());await run(()=>loc('.rb-toolbar').getByRole('button',{name:'重置'}).click());
    assert.deepEqual(await stock(),{A:300});assert.deepEqual(await states(),{});
    assert.equal(await field('transferId').inputValue(),'');
    pass('Reset restores the trial seed and clears selected records and input drafts.');
    // Repeat the shortest path from an empty project, with no keystrokes and
    // no field values supplied by the browser driver.
    const from=steps.length;
    await id('example').click();assert.equal(await field('transferId').inputValue(),'TR-001');await send();
    await handoff('TR-001');await id('example').click();await send();
    await handoff('TR-001');await id('example').click();await send();
    assert.equal(steps.length-from,5);assert.deepEqual(await stock(),{A:200,B:100});
    assert.deepEqual(await states(),{'TR-001':'posted'});
    await id('new').click();await id('example').click();assert.equal(await field('transferId').inputValue(),'TR-002');
    assert.equal((await trial()).recordBoard.rows.length,1);
    pass('Eight clicks, zero typed fields: submit, approve and post the example. A new example picks the next free ID.');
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
    if(fs.realpathSync(root)===root && path.dirname(root)===temp && path.basename(root).startsWith('aisep-role-test-'))fs.rmSync(root,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
