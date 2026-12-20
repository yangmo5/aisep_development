const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const origin=process.env.AISEP_PRACTICE_URL||'http://127.0.0.1:4335';
const art=process.argv[2]||'p_20261214_c2e11b',stock=process.argv[3]||'p_20261214_f95396';
const report={origin,projects:[art,stock],checks:[],posts:[],errors:[]};
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(6500);
 const loc=s=>page.locator(s),id=n=>page.getByTestId(n),pass=msg=>{console.log(msg);report.checks.push(msg)};
 const shot=name=>page.screenshot({path:path.join(__dirname,name+'.png')});
 const open=async(project,lang='zh-CN')=>{await page.goto(`${origin}/?lang=${lang}&project=${project}`);await loc('.cp-app,.rb-app').first().waitFor();await page.evaluate(()=>document.fonts.ready)};
 const trial=async project=>(await page.request.get(`${origin}/api/projects/${project}/requirement-space/trials`)).json();
 const submit=async cb=>{const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/trials'));await cb();const r=await result;assert.ok(r.ok());return r.json()};
 const review=async()=>{if(await loc('#studio-project-mode').isVisible())await loc('#studio-project-mode').click();await loc('#studio-review-open').click();await id('practice-checks').locator('summary').click();};
 page.on('pageerror',e=>report.errors.push(e.message));
 page.on('request',r=>{if(r.method()==='POST')report.posts.push(new URL(r.url()).pathname)});
 try{
  await open(art);const prior=await trial(art);
  assert.deepEqual(prior.practices.map(p=>p.origin),['pinned','pinned']);
  await loc('.cp-app [name=f2]').fill('小叶');await loc('.cp-app [name=f3]').fill('2027-01-18');
  await loc('.cp-app .cp-primary').first().click();
  const input=loc('.cp-app [name=f1]');assert.ok(await input.evaluate(el=>el===document.activeElement&&el.getAttribute('aria-invalid')==='true'&&document.getElementById(el.getAttribute('aria-describedby')).textContent.includes('作品名称')));
  assert.equal(await loc('.cp-app [name=f2]').inputValue(),'小叶');assert.equal((await trial(art)).revision,prior.revision);pass('Validation identifies the missing field, preserves input and leaves the revision unchanged');
  if(!await loc('.cp-row').count()){
   await input.fill('湖畔写生');await submit(()=>loc('.cp-app .cp-primary').first().click());
   await loc('.cp-stage').waitFor();await submit(()=>loc('.cp-stage').first().selectOption({label:'绘制中'}));
  }
  await open(art);await loc('.cp-row').first().waitFor();
  assert.equal(await loc('.cp-row[draggable=true]').count(),0);assert.equal(await loc('.cp-row [aria-label*=删除]').count(),0);
  assert.equal(await loc('.cp-stage').first().inputValue(),'绘制中');assert.ok(await loc('.cp-row [aria-label*=编辑]').count());await shot('board');pass('Editing available, no delete or drag controls, status persists after reload');
  await review();assert.match(await id('practice-checks').innerText(),/不用拖动也能移卡/);await shot('board-review');pass('Review contains the original two practice versions');
  await open(stock);const start=await trial(stock);
  if(!start.practices[0].retry){
   await loc('.rb-row[data-record="T-99"]').click();const reason=loc('.rb-form input[name$=".postingRationale"]');await reason.fill('送往 B 仓');
   const res=await submit(()=>id('record-submit').click());assert.equal(res.revision,start.revision+1);assert.equal(res.history.length,start.history.length+1);
  }
  const done=await trial(stock);report.retry=done.practices[0].retry;report.balances=done.recordBoard.related[0].rows;
  assert.equal(report.retry.passed,true);assert.equal(report.retry.expected,'reject');assert.deepEqual(report.balances.map(r=>r.availableBalance),[201,99]);
  await review();assert.match(await id('retry-outcome').innerText(),/状态不变.*通过/);await shot('retry');pass('One posting, one history entry, local duplicate refused with unchanged balances');
  await open(art);await loc('[data-action=knowledge]').click();await loc('[data-kp-nav="practice:stock-retry"]').click();await loc('.kp-detail h2').getByText('同一单据重试').waitFor();
  assert.equal(await loc('.kp-detail a').count(),2);await shot('library');pass('Chinese library displays practice scope, verification and both primary sources');
  await loc('.studio-library-tools summary').click();await page.getByRole('button',{name:'检索模板条款'}).click();await id('rag-dialog').locator('input').fill('库存对账与批次追溯');await id('rag-dialog').locator('input').press('Enter');
  await loc('.rag-result').first().waitFor();assert.match(await loc('.rag-result strong').first().innerText(),/库存对账与批次追溯/);await loc('.rag-result summary').first().click();
  assert.equal(await id('rag-apply').count(),await loc('.rag-result').count());await id('rag-apply').first().click();await loc('.hci-material-remove').waitFor();assert.equal(await loc('.hci-material-remove').count(),1);pass('Only the selected clause is attached, no message submitted');
  await page.setViewportSize({width:1280,height:800});await open(art,'en');await loc('[data-action=knowledge]').click();await loc('[data-kp-nav="practice:board-move"]').click();
  assert.match(await loc('.kp-detail').innerText(),/Move cards without dragging/);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await shot('library-en');pass('English library opens at 1280 by 800');
  assert.deepEqual(report.posts.filter(p=>!p.endsWith('/trials')),[]);assert.deepEqual(report.errors,[]);pass('No non-trial POSTs and no uncaught page errors');
 }catch(e){console.log((await loc('body').innerText()).slice(-540));await shot('last-screen');throw e;}
 finally{fs.writeFileSync(path.join(__dirname,process.env.AISEP_RECHECK?'browser-recheck.json':'browser.json'),JSON.stringify(report,null,2)+'\n');await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,540),e.stack.split('\n').filter(l=>l.includes('browser.cjs')).slice(-2));process.exitCode=1});
