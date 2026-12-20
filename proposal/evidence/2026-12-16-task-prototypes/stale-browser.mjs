import assert from 'node:assert/strict';
import {synthetic,file,launch,save} from './fixtures.mjs';
const {seed,app,calls,send}=await synthetic(),browser=await launch(),context=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN'});
const a=await context.newPage(),b=await context.newPage(),errors=[],checks=[],builds=[];context.setDefaultTimeout(7000);
context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));for(const page of [a,b])page.on('pageerror',e=>errors.push(e.message));
context.on('request',r=>{if(r.method()==='POST'&&/build|delivery|generate/.test(r.url()))builds.push(r.url())});
const idle=p=>p.locator('.studio-bp[aria-busy=false] .tf-app').waitFor(),field=p=>p.locator('.tf-compose textarea'),select=p=>p.locator('.studio-bp-host select');
const change=async(p,n)=>{await select(p).selectOption('role.owner'+(n>1?'#'+n:''));await idle(p);};
const post=async(p,s)=>{await field(p).fill(s);await field(p).press('Enter');await idle(p);};
const open=async id=>{for(const p of [a,b]){await p.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle(p);}};
try{
 const id=await seed('thread'),trial=()=>send(`/api/projects/${id}/requirement-space/trials`);await open(id);const initial=calls.length;
 const first='下周一下午讨论原型。';await field(a).fill(first);await change(b,3);const third=await trial();await field(a).press('Enter');await idle(a);await a.locator('.tf-note.is-error').waitFor();
 assert.equal((await trial()).worldHash,third.worldHash);assert.equal(await select(a).inputValue(),'role.owner#3');assert.equal(await field(a).inputValue(),'');assert.doesNotMatch(await a.locator('.tf-app').innerText(),/下周一/);
 const conflict=await a.locator('.tf-note').innerText();console.log({conflict});await a.screenshot({path:file('stale-actor.png')});assert.match(conflict,/切回.*林夏/);assert.match(conflict,/未发送/);
 await change(a,1);assert.equal(await field(a).inputValue(),first);await field(a).press('Enter');await idle(a);
 let data=await trial();assert.equal(data.surface.rows.length,1);assert.equal(data.surface.rows[0].author,data.surface.me);assert.equal(data.surface.rows[0].f1,first);checks.push('Third person activated elsewhere. A pending message is rejected without changes or cross-person input. Switching back recovers the exact original and sends once.');
 await b.reload();await idle(b);await post(b,'林夏的另一条消息');data=await trial();const second='刚才这条需要补充';await post(a,second);await a.locator('.tf-note.is-error').waitFor();assert.equal((await trial()).worldHash,data.worldHash);assert.equal(await field(a).inputValue(),second);assert.match(await a.locator('.tf-note').innerText(),/未发送.*重试/);
 await field(a).press('Enter');await idle(a);assert.deepEqual((await trial()).surface.rows.map(r=>r.f1),[first,'林夏的另一条消息',second]);checks.push('Same person edited the trial elsewhere. Latest content is refreshed and a deliberate retry sends exactly once.');
 const waiting='慢请求只写一条';let release,signal;const until=new Promise(r=>release=r),started=new Promise(r=>signal=r);
 await a.route('**/requirement-space/trials',async route=>{if(route.request().method()!=='POST'||route.request().postDataJSON().kind!=='command')return route.continue();signal();await until;await route.continue();});
 await field(a).fill(waiting);await field(a).press('Enter');await started;await a.locator('.studio-bp[aria-busy=true] .tf-app[inert]').waitFor();await a.keyboard.press('Enter');await a.waitForTimeout(1100);release();await idle(a);
 assert.equal((await trial()).surface.rows.filter(r=>r.f1===waiting).length,1);await a.unroute('**/requirement-space/trials');assert.equal(calls.length,initial);checks.push('A delayed submit holds the composer, and a second Enter produces no extra row.');
 const reserve=await seed('reserve');await open(reserve);const r=()=>send(`/api/projects/${reserve}/requirement-space/trials`);
 await a.locator('[name=f1]').selectOption({label:'望山'});await a.locator('[name=f2]').fill('2030-04-15');await a.locator('[name=f3]').selectOption({label:'上午'});await a.locator('.tf-create button[type=submit]').click();await idle(a);await select(a).selectOption('role.receiver');await idle(a);await b.reload();await idle(b);
 const accept=async p=>{await p.locator('.tf-row button').click();await idle(p)};await accept(a);const done=await r();await accept(b);assert.equal((await r()).worldHash,done.worldHash);assert.equal(await b.locator('.tf-row button').count(),0);assert.match(await b.locator('.tf-note').innerText(),/已更新/);checks.push('A stale second attempt to confirm a reservation cannot reapply it and returns the current state.');
 assert.deepEqual(errors,[]);assert.deepEqual(builds,[]);assert.equal(calls.filter(r=>r.type==='fixture').length,2);assert.equal(calls.filter(r=>r.type==='unexpected').length,0);
 save('stale-browser',{source:'isolated projects, synthetic designs, two real Chrome tabs 1440x900',conflict,checks,calls,errors,builds});console.log(checks);
}catch(e){await a.screenshot({path:file('stale-debug.png')});throw e}finally{await browser.close();await app.close();}
