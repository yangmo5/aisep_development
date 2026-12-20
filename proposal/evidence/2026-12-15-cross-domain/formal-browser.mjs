import {checkPrices} from './check-prices.mjs';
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
try{await verify(process.argv[2]);}finally{await browser.close();}
async function verify(run){
 const tag=process.argv[3]??run;
 const built=run.startsWith('build-'),candidate=!built&&(process.env.LOCAL_CANDIDATE==='1'||process.env.HANDOFF==='1'),prefix=candidate?(process.env.HANDOFF==='1'?'handoff-':'candidate-'):'',sample=read(built?run:prefix+'scaffold-'+run),source=built?sample.source:run;
 const managed=process.env.CHECK_DEPLOYMENT==='1';
 const base=built?path.join(code,'data',sample.dataDir,'projects',sample.project,'workspace'):path.join(code,'data',sample.local);
 const app=path.join(base,'application'),dbRoot=managed?process.env.DEPLOYED_DB_PATH:fs.mkdtempSync(path.join(os.tmpdir(),'aisep-synthetic-'));
 if(managed){assert.match(sample.dataDir,/^cross-[A-Za-z0-9-]+$/);assert.ok(fs.realpathSync(dbRoot).startsWith(fs.realpathSync(path.dirname(base))+path.sep));assert.equal(new URL(process.env.DEPLOYED_URL).hostname,'127.0.0.1');}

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
 const shot=name=>page.screenshot({path:path.join(dir,`${prefix}app-${tag}-${name}.png`)});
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
  const first=process.argv[4]!=='existing',discount=process.argv[5]==='changed';
  await role(1);if(first){assert.equal(await loc('[data-query] tbody tr').count(),0);pass('Fresh SQLite application starts empty. Role-specific sign-in works.');}
  if(source.endsWith('D18')){
    const {checkChain}=await import('./check-chain.mjs');
    await checkChain({page,app,dbRoot,from,openDatabase,role,accounts,shot,first,discount,recheck:process.argv[5]==='recheck',fresh,result,pass,browser,url,managed,tag,dir});
  }else if(source.endsWith('D01')){
    const seat=(cell,tab=page)=>tab.locator(`[data-cell="${cell}"]`),select=(i,tab=page)=>tab.locator('.ax-sessions button').nth(i).click();
    const who=(cell,name,tab=page)=>seat(cell,tab).filter({hasText:name}).waitFor();
    const choose=async(cell,name,tab=page)=>{await seat(cell,tab).focus();await tab.keyboard.press('Enter');await tab.locator('[name=subject]').fill(name);};
    const save=async(tab=page)=>{const done=tab.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/'));await tab.getByTestId('reserve').click();return (await done).status();};
    const reserve=async(cell,name)=>{await choose(cell,name);assert.equal(await save(),200);await who(cell,name);};
    assert.equal(await loc('[data-cell]').count(),8);assert.equal(await loc('.ax-sessions button').count(),2);
    if(first){
      assert.equal(await loc('.taken').count(),0);const other=await browser.newPage({viewport:{width:1280,height:800}});other.setDefaultTimeout(5000);await other.goto(url);
      await other.locator('[name=username]').fill(accounts[0].username);await other.locator('[name=password]').fill(accounts[0].password);await other.locator('#login button').click();await choose('B2','候补客人',other);
      await reserve('B2','林同学');await reserve('A2','小陈');await shot('first');
      const blocked=await save(other);assert.ok(blocked>=400&&blocked<500,blocked);await other.locator('.ax-error').waitFor();assert.equal(await other.locator('[name=subject]').inputValue(),'候补客人');await other.locator('#refresh').click();await who('B2','林同学',other);await other.close();pass('An outdated second window could not replace B2, kept the typed name and recovered the actual holder on refresh.');
      await select(1);assert.equal(await loc('.taken').count(),0);await reserve('B2','沈先生');await select(0);await who('B2','林同学');
      await seat('A2').click();await page.getByTestId('release').click();await loc('.ax-past').waitFor();await reserve('A2','新客');pass('Same coordinate across two sessions stays independent. Released position can be reassigned.');
    }
    await fresh();await who('A2','新客');await who('B2','林同学');assert.equal(await loc('.taken').count(),2);await loc('.ax-past summary').click();assert.match(await loc('.ax-past').innerText(),/小陈/);await shot('history');
    await select(1);await who('B2','沈先生');assert.equal(await loc('.taken').count(),1);await shot('second');pass('First session contains two active bookings and one historical cancellation. The second has its own B2.');
  }else if(source.endsWith('R-Q')){await checkPrices({page,pass,tag,first,discount});await shot('prices');}else if(source.endsWith('R-expense')&&!first){
    const revised=discount||process.argv[5]==='recheck';
    if(discount){
      assert.equal(await table('requests').locator('tbody tr').count(),3);
      for(const [id,amount] of [['E4','1500'],['E5','2000']]){
        await send('submit',{requestId:id,f1:amount,f2:'交通费',f3:'2026-08-05'});
      }
    }
    if(revised){
      await fresh();
      assert.match(await entry('E4').innerText(),/待付款/);assert.match(await entry('E5').innerText(),/待审批/);
      await role(2);assert.equal(await entry('E4').locator('button').count(),0);assert.ok(await entry('E5').locator('button').count()>0);
      await shot('threshold');pass('New 1500 goes directly to payment. Exactly 2000 requires review. Only the latter can be approved.');
    }
    await role(3);await entry('E2').waitFor();assert.match(await entry('E3').innerText(),/缺附件/);assert.equal(await entry('E2').locator('button').count(),0);
    assert.equal(await entry('E1').locator('button').count(),1);assert.equal(await table('requests').locator('tbody tr').count(),revised?5:3);assert.match(await loc('#monthly').innerText(),/1,000.00/);if(revised){assert.equal(await entry('E4').locator('button').count(),1);assert.equal(await entry('E5').locator('button').count(),0);}await shot('after-restart');pass('Supervisor rejection, amount paid, and unpaid row persisted through deployment restart.');
  }else
  if(source.endsWith('R-expense')){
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
   await send('reject',{reason:'缺附件'});await action('E2','审批通过','approve');await role(3);
   assert.equal(await row('requests','E3').locator('button').count(),0);
   await action('E2','付款','finish');await fresh();assert.equal(await row('requests','E2').locator('button').count(),0);assert.match(await row('requests','E3').innerText(),/缺附件/);
   const monthly=await loc('#monthly tbody tr').allInnerTexts();assert.deepEqual(monthly.map(s=>s.split('\t')), [['2026-07','1','¥2,800.01','0','¥0.00'],['2026-06','2','¥1,999.99','1','¥1,000.00']]);
   await shot('paid');pass('Rejection requires a reason. Approval and single payment persisted on reload. Two independent months matched, excluding rejected and unpaid amounts from completed totals.');
  }else throw Error('No independent scenario for '+source);
  assert.deepEqual(result.errors,[]);result.ok=true;
 }catch(e){result.ok=false;result.error=e.stack.slice(0,660);console.error(run,result.error,result.errors);await shot('failure').catch(()=>{});process.exitCode=1;}
 finally{await ctx.close();if(child){child.kill();if(child.exitCode==null)await once(child,'exit').catch(()=>{});fs.rmSync(dbRoot,{recursive:true,force:true,maxRetries:4,retryDelay:100});}result.elapsedMs=Date.now()-result.started;fs.writeFileSync(path.join(dir,prefix+'app-'+tag+'.json'),JSON.stringify(result,null,2)+'\n');}
}
