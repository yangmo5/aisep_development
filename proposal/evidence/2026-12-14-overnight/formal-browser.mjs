// Independent desktop checks against the generated V3 app, in a fresh SQLite
// directory with synthetic operator-created accounts. No Studio trial data.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {dir,code,read,digest} from './meter.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{for(const run of process.argv.slice(2))await verify(run);}finally{await browser.close();}
async function verify(run){
 const built=run.startsWith('build-'),candidate=!built&&(process.env.LOCAL_CANDIDATE==='1'||process.env.HANDOFF==='1'),prefix=candidate?(process.env.HANDOFF==='1'?'handoff-':'candidate-'):'',sample=read(built?run:prefix+'scaffold-'+run),source=built?sample.source:run;
 const managed=process.env.CHECK_DEPLOYMENT==='1';
 const base=built?path.join(code,'data',sample.dataDir,'projects',sample.project,'workspace'):path.join(code,'data',sample.local);
 const app=path.join(base,'application'),dbRoot=managed?process.env.DEPLOYED_DB_PATH:fs.mkdtempSync(path.join(os.tmpdir(),'aisep-synthetic-'));
 if(managed){assert.match(sample.dataDir,/^overnight-release-[A-Za-z0-9]+$/);assert.ok(fs.realpathSync(dbRoot).startsWith(fs.realpathSync(path.dirname(base))+path.sep));assert.equal(new URL(process.env.DEPLOYED_URL).hostname,'127.0.0.1');}

 const result={run,source,scope:managed?'managed deployment from published revision':built?'published workspace':'local seeded workspace',application:digest(fs.readFileSync(path.join(app,'public/app.js'))),checks:[],requests:[],errors:[],started:Date.now(),modelCalls:0};
 const from=rel=>import(pathToFileURL(path.join(app,rel)).href);
 const {openDatabase,migrate}=await from('lib/db.mjs'),{createUserAccount,DECLARED_ROLES}=await from('lib/auth.mjs');
 if(!managed)migrate(dbRoot,path.join(app,'migrations'));
 const accounts=DECLARED_ROLES.map((role,i)=>({roles:[role],username:`operator${i+1}-${randomUUID().slice(0,5)}`,password:randomUUID()}));
 const db=openDatabase(dbRoot);try{for(const account of accounts)await createUserAccount(db,account);}finally{db.close();}
 const child=managed?null:spawn(process.execPath,['server.mjs','--host','127.0.0.1','--port','0','--data-dir',dbRoot],{cwd:app,stdio:['ignore','pipe','ignore'],windowsHide:true,env:{SystemRoot:process.env.SystemRoot}});
 const ctx=await browser.newContext({viewport:{width:1440,height:900}});
 const page=await ctx.newPage();page.setDefaultTimeout(4500);
 const loc=s=>page.locator(s),pass=text=>{result.checks.push(text);console.log(source,text);};
 const shot=name=>page.screenshot({path:path.join(dir,`${prefix}app-${run}-${name}.png`)});
 page.on('pageerror',err=>result.errors.push(err.message));
 page.on('response',r=>{const url=new URL(r.url());if(url.pathname.startsWith('/api/'))result.requests.push([r.request().method(),url.pathname,r.status()]);});
 try{
  let url=process.env.DEPLOYED_URL;
  if(!managed){const [line]=await once(createInterface({input:child.stdout}),'line',{signal:AbortSignal.timeout(12000)});
  url='http://127.0.0.1:'+JSON.parse(line).port;}
  await page.goto(url);
  const role=async index=>{
   if(await loc('#exit').isVisible()){await loc('#exit').click();await loc('#sign').waitFor();}
   const a=accounts[index-1];await loc('[name=username]').fill(a.username);await loc('[name=password]').fill(a.password);
   await loc('#login button').click();await loc('[data-query]').first().waitFor();
  };
  const table=id=>loc(`[data-query$=".${id}"]`), row=(id,key)=>table(id).locator('tbody tr').filter({hasText:key});
  async function send(op,values={},ok=true){
   const selector=`[data-operation$=".${op}"]`,form=loc(selector);
   for(const [key,value] of Object.entries(values)){
    if(key==='select')await form.locator('select').selectOption(String(value));else await form.locator(`[name$=".${key}"]`).fill(String(value));
   }
   const oldList=await loc('[data-query]').first().elementHandle();
   const answer=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/'));
   await form.locator('[type=submit]').click();const res=await answer;
   if(res.ok()!==ok)throw Error(`${op} ${res.status()} ${JSON.stringify((await res.json()).error)}`);
   if(ok){await loc('dialog[open]').waitFor({state:'hidden'});await page.waitForFunction(el=>!el.isConnected,oldList);await oldList.dispose();}
   else await loc('.state.error').first().waitFor();return res.json();
  }
  const action=async(key,name,op,values={},ok=true,tableId='requests')=>{await row(tableId,key).getByRole('button',{name,exact:true}).click();return send(op,values,ok);};
  const entry=key=>row('requests',key);
  const noActions=async key=>assert.equal(await entry(key).locator('button').count(),0);
  async function required(key,name,op,field,valid){
    await entry(key).getByRole('button',{name,exact:true}).click();
    const input=loc(`[name="${op}.${field}"]`);await input.fill('   ');
    const before=result.requests.length;
    await loc('dialog [type=submit]').click();await loc('dialog .error').waitFor();
    assert.equal(await input.inputValue(),'   ');assert.equal(result.requests.length,before);
    await send(op,{[field]:valid});
  }
  const fresh=async()=>{await page.reload();await loc('[data-query]').first().waitFor();};
  await role(1);assert.equal(await loc('[data-query] tbody tr').count(),0);pass('Fresh SQLite application starts empty. Role-specific sign-in works.');
  if(source==='expense-final-edited'){
   const purpose=loc('[name="submit.f2"]');
   for(const [id,amount] of [['E5','4999.99'],['E6','5000.00']]){
    const form={requestId:id,f1:amount,f2:'四字超长',f3:'2026-08-18'};
    for(const [key,value] of Object.entries(form))await loc(`[name="submit.${key}"]`).fill(value);
    await loc('[data-operation$=".submit"] [type=submit]').click();await loc('#notice.error').waitFor();assert.equal(await purpose.inputValue(),form.f2);assert.equal(await row('requests',id).count(),0);
    await send('submit',{f2:'差旅费'});
   }
   assert.match(await row('requests','E5').innerText(),/待付款/);assert.match(await row('requests','E6').innerText(),/待审批/);await role(2);await action('E6','批准','approve');await role(3);await action('E6','付款','finish');await fresh();
   assert.deepEqual((await loc('#monthly tbody tr').innerText()).split('\t'),['2026-08','2','¥9,999.99','1','¥5,000.00']);await shot('revised');pass('Edited workflow starts with no samples. Four-character purpose refused, three accepted. CNY 4999.99 below, CNY 5000 at threshold, payment and monthly totals verified after reload.');
  }else if(source.startsWith('expense')){
   for(const [id,amount,date] of [['E1','999.99','2026-06-12'],['E2','1000','2026-06-13'],['E3','2800.01','2026-07-01']]){
    const out=await send('submit',{requestId:id,f1:amount,f2:'差旅交通',f3:date});const rs=out.row['field.process.requests'];assert.equal(rs.at(-1).f1,Math.round(Number(amount)*100));
   }
   assert.match(await row('requests','E1').innerText(),/待付款/);assert.match(await row('requests','E2').innerText(),/待审批/);assert.equal(await loc('td button').count(),0);await shot('submitted');
   pass('CNY 999.99, 1000 and 2800.01 persisted as 99999, 100000 and 280001 cents. Exact threshold routes. Employee has no review controls.');
   await role(2);assert.equal(await row('requests','E1').locator('button').count(),0);
   if(candidate){
    const block=table('requests'),pending=block.locator('[data-pending]'),find=block.locator('[type=search]');
    const initial=await loc('#monthly').innerText(),n=result.requests.length;
    await pending.check();assert.equal(await block.locator('tbody tr').count(),2);
    await find.fill('e3');assert.equal(await block.locator('tbody tr').count(),1);
    assert.equal(await loc('#monthly').innerText(),initial);assert.equal(result.requests.length,n);await shot('filtered');
    await find.fill('no-such-request');assert.equal(await block.locator('tbody tr').count(),0);
    await block.getByRole('button',{name:'清除筛选'}).click();assert.equal(await block.locator('tbody tr').count(),3);
    await block.locator('select').selectOption({label:'待审批'});assert.equal(await block.locator('tbody tr').count(),2);
    await loc('#refresh').click();await page.waitForLoadState('networkidle');assert.equal(await block.locator('tbody tr').count(),2);
    pass('Local search, status filter and pending-only view preserve unfiltered totals, clear empty results, and survive data refresh.');
   }
   await row('requests','E3').getByRole('button',{name:'驳回'}).click();await loc('[name="reject.reason"]').fill('   ');await loc('dialog [type=submit]').click();await loc('dialog .error').waitFor();assert.equal(await loc('[name="reject.reason"]').inputValue(),'   ');
   await send('reject',{reason:'缺附件'});await action('E2','批准','approve');await role(3);
   assert.equal(await row('requests','E3').locator('button').count(),0);
   await action('E2','付款','finish');await fresh();assert.equal(await row('requests','E2').locator('button').count(),0);assert.match(await row('requests','E3').innerText(),/缺附件/);
   const monthly=await loc('#monthly tbody tr').allInnerTexts();assert.deepEqual(monthly.map(s=>s.split('\t')), [['2026-07','1','¥2,800.01','0','¥0.00'],['2026-06','2','¥1,999.99','1','¥1,000.00']]);
   await shot('paid');pass('Rejection requires a reason. Approval and single payment persisted on reload. Two independent months matched, excluding rejected and unpaid amounts from completed totals.');
  }else if(source.startsWith('loan')){
   await send('register',{itemId:'A',itemName:'投影仪',available:3});await send('register',{itemId:'B',itemName:'相机',available:2});await role(2);
   for(const requestId of ['L1','L2'])await send('submit',{requestId,select:0,borrower:'小明',quantity:2});
   await role(1);assert.match(await row('items','投影仪').innerText(),/3$/);
   const partial=loc('[name="register.itemName"]');
   if(candidate)await partial.fill('会议音箱');
   await action('L1','确认借出','issue');
   if(candidate){
    assert.equal(await partial.inputValue(),'会议音箱');await loc('#refresh').click();await page.waitForLoadState('networkidle');assert.equal(await partial.inputValue(),'会议音箱');
    await shot('draft');pass('Issuing a loan and reloading quantities preserve the unsent equipment draft.');
   }
   await action('L2','确认借出','issue',{},false);await shot('insufficient');await page.keyboard.press('Escape');await fresh();
   assert.match(await row('items','投影仪').innerText(),/1$/);assert.match(await row('items','相机').innerText(),/2$/);assert.match(await row('requests','L2').innerText(),/待借出/);
   await action('L1','确认归还','return');await fresh();assert.match(await row('items','投影仪').innerText(),/3$/);assert.equal(await row('requests','L1').locator('button').count(),0);await shot('returned');pass('3 + 2 units across two items. Requests do not reserve. Issue 2, reject another 2 with no write, return once and reload to verify both tables.');
  }else if(source.startsWith('receiving')){
   for(const org of ['A','B'])await send('order',{organization:org,orderId:'O1',material:'纸',limit:100});
   await role(2);const first={select:0,receiptId:'S1',quantity:60};await send('receive',first);const response=await loc('#notice').innerText();await send('receive',first);assert.equal(await loc('#notice').innerText(),response);
   await send('receive',{...first,quantity:61},false);assert.equal(await loc('[name="receive.quantity"]').inputValue(),'61');await role(3);
   assert.deepEqual((await row('orders','A').innerText()).split('\t').slice(-3),['60','0','60']);assert.match(await row('stock','A').innerText(),/0$/);
   await action('S1','质检','inspect',{released:54,rejected:7},false,'receipts');await send('inspect',{released:54,rejected:6});await fresh();
   assert.deepEqual((await row('orders','A').innerText()).split('\t').slice(-3),['0','54','54']);assert.match(await row('stock','A').innerText(),/54$/);assert.equal(await row('receipts','S1').locator('button').count(),0);
   await role(2);await send('receive',first);assert.equal(await loc('#notice').innerText(),response);await send('receive',{select:0,receiptId:'S2',quantity:47},false);await send('receive',{quantity:46});await send('receive',{...first,select:1});await fresh();
   assert.equal(await table('receipts').locator('tbody tr').count(),3);assert.match(await row('orders','A').innerText(),/100$/);assert.match(await row('orders','B').innerText(),/60$/);assert.match(await row('stock','A').innerText(),/54$/);assert.match(await row('stock','B').innerText(),/0$/);await shot('checked');pass('Two organizations, same identifiers. Exact resend returns the original receipt before and after inspection. Conflicts, inconsistent quantities and excess delivery refused. Released 54, rejected 6, accepted 46 replacement. Reloaded all three tables.');
  }else if(source==='repair-v1'){
   await send('submit',{requestId:'W1',f1:'3A',f2:'2026-07-02',f3:'漏水'});await noActions('W1');
   await role(2);assert.equal(await entry('W1').locator('button').count(),1);await action('W1','接单','move1');
   await required('W1','完工','move2','f4','重新密封');await role(1);await required('W1','退回返修','move4','f5','仍漏水');
   await role(2);await action('W1','完工','move2',{f4:'更换零件'});await role(1);await action('W1','确认解决','move3');
   await fresh();await noActions('W1');const text=await entry('W1').innerText();for(const word of ['已解决','仍漏水','更换零件'])assert.ok(text.includes(word));
   await shot('resolved');pass('Repair worker claims before completing. Both completion and return require text. Rework, confirmation and a terminal status persist.');
  }else if(source==='content-v2'){
   for(const id of ['N1','N2'])await send('submit',{requestId:id,f1:'Lighting '+id,f2:'Weekend edition'});
   await role(4);await noActions('N1');await role(2);await required('N2','decline','move1','f3','Missing source');
   await action('N1','accept','move2');await role(3);await noActions('N2');await required('N1','mark ready','move3','f4','Layout 12');
   await role(4);await action('N1','publish','move4');await fresh();await noActions('N1');
   assert.match(await entry('N1').innerText(),/Layout 12.*Published/);assert.match(await entry('N2').innerText(),/Missing source.*Declined/);
   await shot('published');pass('Four roles, parallel acceptance and decline. Required reason, layout and single publication verified.');
  }else if(source==='visitor-second'){
   for(const id of ['V1','V2'])await send('submit',{requestId:id,f1:id+'访客',f2:'2026-07-01',f3:'演讲'});
   await role(3);await noActions('V1');await role(2);await required('V2','拒绝预约','move1','f4','闭馆');
   await action('V1','确认预约','move2');await role(3);await noActions('V2');await action('V1','登记入场','move3');
   await action('V1','登记离场','move4');await fresh();await noActions('V1');assert.match(await entry('V1').innerText(),/已离场/);
   assert.match(await entry('V2').innerText(),/闭馆.*已拒绝/);await shot('left');pass('Guard cannot admit before confirmation or after refusal. Check-in and one checkout persist.');
  }else if(['proof-first','proof-replay'].includes(source)){
   await send('submit',{requestId:'P1',f1:'A winter walk',f2:'https://example.org/v1'});await role(3);await noActions('P1');
   await role(2);await required('P1','return a draft','move2','f3','Check place names');await noActions('P1');
   await role(1);
   if(source==='proof-replay'){
     await action('P1','submit a revised draft','move3',{f4:'https://example.org/v1'},false);
     assert.equal(await loc('[name="move3.f4"]').inputValue(),'https://example.org/v1');
     assert.match(await entry('P1').innerText(),/Returned/);await shot('same-link');
     await send('move3',{f4:'https://example.org/v2'});pass('Original link refused, revision draft retained and corrected in place.');
   }else await required('P1','submit a revised draft','move3','f4','https://example.org/v2');
   await role(2);
   await action('P1','accept a revision','move4');await role(3);await action('P1','publish an accepted draft','move5');
   await fresh();await noActions('P1');assert.match(await entry('P1').innerText(),/Check place names.*example.org\/v2.*Published/);
   await shot('revised');pass('Return reason and revision input required. Revised work passes review before publishing.');
  }else if(['holdout-first','leave-first'].includes(source)){
   const print=source==='holdout-first',limit=print?50:30;
   for(const [id,n] of [['D1',limit-1],['D2',limit],['D3',limit+1]])await send('submit',{requestId:id,f1:id+'画展',f2:'2026-07-09',f3:n});
   await role(2);await noActions('D1');await required('D3','退回','reject','reason','重新核对');await action('D2','同意','approve');
   await role(3);await noActions('D3');await action('D2',print?'标为已印好':'标记完成','finish');await fresh();await noActions('D2');
   assert.deepEqual((await loc('#monthly tbody tr').innerText()).split('\t'),['2026-07','3',String(limit*3),'1',String(limit)]);
   await shot('monthly');pass(`Counts below ${limit}, equal and above. Returned work excluded from completed monthly totals after reload.`);
  }else throw Error('No independent scenario for '+source);
  assert.deepEqual(result.errors,[]);result.ok=true;
 }catch(e){result.ok=false;result.error=e.message.slice(0,480);console.error(run,result.error,result.errors);await shot('failure').catch(()=>{});process.exitCode=1;}
 finally{await ctx.close();if(child){child.kill();if(child.exitCode==null)await once(child,'exit').catch(()=>{});fs.rmSync(dbRoot,{recursive:true,force:true,maxRetries:4,retryDelay:100});}result.elapsedMs=Date.now()-result.started;fs.writeFileSync(path.join(dir,prefix+'app-'+run+'.json'),JSON.stringify(result,null,2)+'\n');}
}
