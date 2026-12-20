// Check the ready-to-open project. Block every non-read API request in this browser.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const base='http://127.0.0.1:4356', project='p_20261216_9c0f43';
(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
 const p=await b.newPage({viewport:{width:1440,height:900}}),errors=[],writes=[];p.setDefaultTimeout(10000);
 p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/api/**',route=>{if(['GET','HEAD'].includes(route.request().method()))return route.continue();writes.push(route.request().method());return route.abort()});
 const read=async()=>{const v=await (await p.request.get(`${base}/api/projects/${project}/requirement-space/trials`)).json();const link=v.linkedRecords.tables[1].links[0];assert.equal(link.conditions[0].value,'未确认');assert.equal(link.dependencies[0].column,'remainingDoses');return {role:v.roleId,working:v.working.hash,world:v.worldHash,revision:v.revision}};
 const before=await read();await p.goto(`${base}/?lang=zh-CN&project=${project}`);
 const r=p.locator('#studio-pane-prototype'),btn=name=>r.getByRole('button',{name,exact:true}),row=x=>r.locator(`[data-row-key="${x}"]`),chip=p.locator('#hci-conversation-reference');
 await btn('选择元素').waitFor();assert.equal(await r.locator('.studio-bp-role option[value=""]').count(),0);await btn('接种单').click();
 await r.locator('.lr-search').fill('X0');await row('X0').click();await btn('查看应收明细').click();assert.match(await r.locator('article').innerText(),/80 元/);
 await btn('接种单').click();await row('X2').click();await btn('选择元素').click();await btn('确认接种').press('Enter');assert.match(await chip.innerText(),/X2/);
 await btn('批次库存').click();await p.reload();await btn('选择元素').waitFor();await chip.getByRole('button',{name:'定位引用对象'}).click();await r.locator('[data-feedback-located=true]').waitFor();
 assert.match(await r.innerText(),/XB51.*0/);await p.screenshot({path:__dirname+'/live-4356.png'});
 const after=await read();assert.deepEqual(after,before);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 const result={base,project,before,after,writes,errors,reference:await chip.locator('span').first().innerText(),pass:true};fs.writeFileSync(__dirname+'/live-4356.json',JSON.stringify(result,null,2));console.log(result);
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
