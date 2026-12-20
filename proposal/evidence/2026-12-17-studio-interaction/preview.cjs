// Only isolated Studio. No model route, adoption or build is allowed in this replay.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const base='http://127.0.0.1:4362',project='p_20261216_9c0f43',url=base+'/api/projects/'+project+'/requirement-space/trials';
const text='护士长说以后开封后4小时就作废，别按6小时；诊查费也涨到25元。';
async function run(){const b=await chromium.launch({channel:'chrome',headless:true});const logs=[];
try{for(const which of ['nurse','none','auto','manual']){
 const p=await b.newPage({viewport:{width:1440,height:900}});p.setDefaultTimeout(7000);const result={which,requests:[],errors:[]};logs.push(result);
 const r=p.locator('#studio-pane-prototype'),pick=r.locator('.studio-bp-select-element'),role=r.locator('.studio-bp-role select'),summary=p.locator('.project-summary'),chip=p.locator('#hci-conversation-reference'),message=p.locator('textarea[name=message]');
 p.on('pageerror',e=>result.errors.push(e.message));
 await p.route('**/api/**',async route=>{const q=route.request();if(q.method()==='POST'){
  const body=q.postDataJSON(),name=new URL(q.url()).pathname.split('/').at(-1);result.requests.push([name,body.kind??body.mode]);
  if(!(name==='trials'&&body.kind==='role'||name==='linked-display'&&body.mode==='preview'&&body.text===text))return route.abort()
 }return route.continue()});
 const snap=async()=>{const v=await (await p.request.get(url)).json();return [v.working.hash,v.worldHash]};
 try{
 const after=await snap();await p.goto(`${base}/?lang=zh-CN&project=${project}`);await summary.waitFor();await pick.waitFor();
 if(await r.locator('[data-testid=trial-no-access]').count()){await role.selectOption('role.nurse');await r.locator('.lr-search').waitFor()}
 if(which==='none'){await r.locator('[data-testid=trial-options]').click();await r.locator('[data-testid=inspect-unassigned]').click();await r.locator('[data-testid=trial-no-access]').waitFor()}
 if(which==='auto'){await r.locator('[data-query-id="query.receivables.current"]').click();await r.locator('[data-row-key=X0]').click();await p.locator('#studio-trial-reference span').waitFor()}
 if(which==='manual'){await r.locator('[data-query-id="query.orders.read"]').click();await r.locator('[data-row-key=X2]').click();await pick.click();await r.getByRole('button',{name:'确认接种',exact:true}).press('Enter');await chip.locator('span').waitFor()}
 await message.fill(text);await p.locator('.studio-send:visible').click();await r.locator('[data-testid=apply-rule]:enabled').waitFor();
 result.summary=await summary.innerText();assert.match(result.summary,/25 元/);assert.match(result.summary,/4 小时/);assert.equal(await summary.locator('.summary-change').count(),2);
 if(which==='none'){
  const preview=r.locator('.lr-preview');assert.equal(await preview.locator('.lr-row').count(),0);await preview.locator('.studio-bp-role select').selectOption('role.nurse');await preview.locator('.lr-search').waitFor();
 }
 await p.screenshot({path:__dirname+'/preview-'+which+'.png'});await r.locator('[data-testid=discard-rule]').click();await p.locator('.project-summary[data-preview=false]').waitFor();
 assert.equal(await message.inputValue(),text);assert.deepEqual(await snap(),after);assert.equal(result.requests.filter(([n])=>n==='linked-display').length,1);assert.ok(result.requests.every(([n])=>['trials','linked-display'].includes(n)));result.pass=true;
 }catch(err){result.fail=err.message.slice(0,300);await p.screenshot({path:__dirname+'/preview-error-'+which+'.png'})}finally{
 if(which==='none'&&await r.locator('.studio-prototype [data-testid=trial-no-access]').isVisible()){await r.locator('.studio-prototype .studio-bp-role select').selectOption('role.nurse');await r.locator('.lr-search').first().waitFor()}
 console.log(which,result.pass,result.requests,result.errors,result.fail);await p.close()}
}
assert.ok(logs.every(x=>x.pass&&!x.errors.length));}finally{fs.writeFileSync(__dirname+'/preview.json',JSON.stringify(logs,null,2));await b.close()}}
run().catch(e=>{console.error(e.message);process.exitCode=1});
