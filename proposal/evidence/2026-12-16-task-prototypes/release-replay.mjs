const delivery=process.argv.includes('--delivery'),lockName=delivery?'delivery-lock':'final-lock';
// Offline end-to-end exercise of the final Studio entry with three unmodified
// recorded designs. The reviewer is synthetic and held until after actual use.
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {archive,launch,client,startServer,file,save} from './fixtures.mjs';
import {verify} from './lock.mjs';
const receipt={source:'Fresh local Studio, one untouched recorded design per run. Synthetic asynchronous reviewer withheld until both users exchange messages. Only disposable projects. Timing is deliberately not used as live evidence.',lock:verify(lockName),started:new Date().toISOString(),runs:[],remote:[],builds:[],errors:[]};
const browser=await launch();
async function run(name,width,height){
 const original=archive(name),dataRoot=mkdtempSync(join(tmpdir(),'aisep-cold-play-'));
 const rec={name,width,height,fixtureCalls:[],checks:[]},mark=text=>rec.checks.push(text);
 const {promise,resolve}=Promise.withResolvers();let packet;
 const modelClient={defaultSelection:{model:'archive',reasoningEffort:'high'},async chat(messages){
  if(messages[0].content.includes('AISEP_TASK_REVIEW')){
   rec.fixtureCalls.push('review');packet=JSON.parse(messages.at(-1).content);await promise;
   if(name==='talk-first')throw Error('Deliberate unavailability of the local reviewer');
   return {content:JSON.stringify({observations:['这是本地复核演练。'],gaps:[]})};
  }
  rec.fixtureCalls.push('design');assert.equal(rec.fixtureCalls.length,1);
  assert.equal(messages.at(-1).content,original.text);return {content:original.requests[0].answer};
 }};
 const init=()=>startServer({port:0,dataRoot,env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
 let app=await init();const page=await browser.newPage({viewport:{width,height},locale:'zh-CN'});page.setDefaultTimeout(10000);
 const get=s=>page.getByTestId(s),loc=s=>page.locator(s),idle=()=>loc('.studio-bp[aria-busy=false] .tf-app').waitFor();
 page.on('pageerror',e=>receipt.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))receipt.builds.push(new URL(r.url()).pathname)});
 await page.route('**/*',r=>{if(r.request().url().startsWith(app.baseUrl+'/'))return r.continue();receipt.remote.push(new URL(r.request().url()).origin);return r.abort()});
 const log=loc('.tf-messages'),draft=loc('.tf-compose textarea');
 const choose=async p=>{await loc('.studio-bp-host select').selectOption(p.roleId+(p.number===1?'':'#'+p.number));await idle()};
 const contact=p=>loc('.tf-contact').filter({hasText:p.display}).first().click();
 const seen=text=>log.getByText(text,{exact:true}).waitFor();
 const post=async text=>{await draft.fill(text);await draft.press('Enter');await seen(text);await idle()};
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN');await get('studio-start-input').fill(original.text);
  const turn=page.waitForResponse(r=>r.url().endsWith('/conversation')&&r.request().method()==='POST');await get('studio-start-submit').click();
  const r=await turn;assert.equal((await r.json()).turn.status,'prototype');await idle();
  const project=r.url().split('/api/projects/')[1].split('/')[0],base=`/api/projects/${project}/requirement-space`;
  const trial=()=>client(app)(base+'/trials'),data=await trial();assert.equal(data.flowCheck.status,'passed');
  const [a,b,c,d]=data.surface.people,review=()=>client(app)(base+`/conversation?taskReview=${data.working.hash}&revision=${data.working.revision}`);
  const key=randomUUID().slice(-8),m1=`今天带了两本新书，给你留一本？ ${key}`,m2=`好啊，下午见 ${key}`,side=`明天见 ${key}`;
  await contact(b);await post(m1);await choose(b);await contact(a);await seen(m1);await post(m2);await choose(a);await contact(b);await seen(m2);
  assert.equal((await review()).status,'pending');assert.ok(packet.operations.some(o=>o.kind==='query'&&o.matchesExpected));assert.deepEqual(packet.messages,[original.text]);assert.ok(!JSON.stringify(packet).includes(key));
  mark('Empty project submitted from the welcome screen. Two-way readback with new words while the reviewer is pending. No trial messages in the review packet.');
  await contact(c);await post(side);await choose(b);await contact(a);assert.ok(!(await loc('.tf-app').innerText()).includes(side));assert.equal((await trial()).surface.rows.length,2);
  await choose(c);await contact(a);await seen(side);assert.ok(!(await loc('.tf-app').innerText()).includes(m1));assert.equal((await trial()).surface.rows.length,1);await choose(a);
  mark('Separate third contact sees its own message only, and cannot see the first exchange.');
  if(name==='talk-scope'){
   await loc('.tf-new-group').click();await loc('.tf-group-form input[name=name]').fill('一起借书');
   for(const i of [0,1])await loc('.tf-group-form input[type=checkbox]').nth(i).check();await loc('.tf-group-form button[type=submit]').click();await idle();
   await post('都拿到了吗？');await choose(c);await loc('.tf-contact').filter({hasText:'一起借书'}).click();await seen('都拿到了吗？');await post('拿到了');await choose(d);
   assert.equal(await loc('.tf-contact').filter({hasText:'一起借书'}).count(),0);assert.deepEqual((await trial()).surface.posts,[]);await choose(a);await loc('.tf-contact').filter({hasText:'一起借书'}).click();await seen('拿到了');mark('Three selected members exchanged group messages, fourth user had no group or posts.');
  }
  const before=await trial();resolve();await page.waitForFunction(()=>{const e=document.querySelector('[data-testid=review-status]');return e&&!e.textContent.includes('正在')});
  const result=await review();rec.review=result.status;assert.equal(result.status,name==='talk-first'?'unverified':'reviewed');if(name!=='talk-first')assert.equal(result.evidenceStatus,'current');
  assert.equal(before.worldHash,(await trial()).worldHash);mark('Reviewer completion or intentional failure leaves data unchanged.');
  await page.goto('about:blank');await app.close();app=await init();const url=()=>`${app.baseUrl}/?lang=zh-CN&project=${project}`;await page.goto(url());await idle();
  assert.equal((await trial()).worldHash,before.worldHash);await contact(b);await seen(m1);await seen(m2);assert.ok(!(await log.innerText()).includes(side));mark('Server process reopened on another port. The same two messages remain under the selected contact.');
  if(name==='talk-retest'){
   const folder=join(dataRoot,'projects',project,'dsl','requirement-space','task-reviews');const files=readdirSync(folder);assert.equal(files.length,1);
   const path=join(folder,files[0]),saved=readFileSync(path,'utf8');const obj=JSON.parse(saved);assert.ok(obj.probeHash);
   try{
    writeFileSync(path,JSON.stringify({...obj,probeHash:'0'.repeat(64)}));await page.reload();await idle();assert.equal((await review()).evidenceStatus,'changed');
    await get('flow-check').locator('summary').click();await get('task-review').getByText(/回放步骤已更新/).waitFor();await page.screenshot({path:file(delivery?'release-replay-delivery-stale.png':'release-replay-stale.png')});
   }finally{writeFileSync(path,saved)}
   assert.equal((await review()).evidenceStatus,'current');mark('Temporary mismatched evidence fingerprint renders a historical warning. Original receipt restored in the fixture.');
  }
  assert.deepEqual(rec.fixtureCalls,['design','review']);rec.finalRows=(await trial()).surface.rows.length;assert.equal(rec.finalRows,3);assert.equal(before.worldHash,(await trial()).worldHash);
  receipt.runs.push(rec);console.log(name,rec.checks.length,'checks',rec.review);
 }catch(error){console.error(name,rec,receipt.errors,receipt.remote);await page.screenshot({path:file('release-replay-debug.png')});throw error}
 finally{resolve();await page.close();await app.close()}
}
try{
 for(const args of [['talk-first',1280,800],['talk-retest',1440,900],['talk-scope',1280,800]])await run(...args);
 assert.deepEqual(receipt.errors,[]);assert.deepEqual(receipt.remote,[]);assert.deepEqual(receipt.builds,[]);receipt.lockAfter=verify(lockName);receipt.finished=new Date().toISOString();save(delivery?'release-replay-delivery':'release-replay',receipt);
}finally{await browser.close()}
