import {launch}from'./kit.mjs';import{read,file,put,now}from'./shared.mjs';import assert from'node:assert/strict';
const [tag]=process.argv.slice(2);const b=await launch(),projects=read('additional.json').projects;const r={started:now(),checks:[],errors:[],posts:[]};
try{for(const [width,height]of [[1280,800],[1440,900]])for(const k of ['H08','H05']){
 const p=await b.newPage({viewport:{width,height},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(8000);
 p.on('request',q=>{if(q.method()==='POST')r.posts.push(new URL(q.url()).pathname)});p.on('pageerror',e=>r.errors.push(e.message));
 const find=id=>p.getByTestId(id),ready=async()=>p.locator('.studio-bp[aria-busy=false]').first().waitFor();await p.goto(projects[k].url);await ready();
 const lang=async v=>{await find('studio-language').selectOption(v);await p.waitForURL(u=>u.searchParams.get('lang')===v);await ready();};
 if(k==='H08'){
 const lanes=p.locator('.sv-cal-row');assert.equal(await lanes.count(),2);assert.match(await find('cal-busy').innerText(),/甲车.*张三/);await lanes.first().focus();await p.keyboard.press('Enter');await find('cal-payments').waitFor();assert.match(await find('cal-amounts').innerText(),/889\.00/);await p.waitForTimeout(140);assert.ok(await lanes.first().evaluate(n=>n===document.activeElement));
 await lang('en');assert.match(await find('cal-selected').innerText(),/B-001/);await lanes.last().click();await find('cal-busy').waitFor();assert.match(await find('cal-selected').innerText(),/B-002/);await lang('zh-CN');await p.reload();await ready();assert.match(await find('cal-selected').innerText(),/B-002/);
 }else{
 const f=find('reg-filter');await f.selectOption({label:'未分组'});const v=await f.inputValue();assert.ok(v);await lang('en');assert.equal(await f.inputValue(),v);assert.match(await f.locator('option:checked').innerText(),/Ungrouped/);await lang('zh-CN');assert.equal(await f.inputValue(),v);assert.doesNotMatch(await find('reg-list').innerText(),/蚝油/);
 }
 const overflow=await p.locator('.sv-root').evaluate(n=>n.scrollWidth-n.clientWidth);assert.ok(overflow<=1);r.checks.push({width,height,k,overflow});await p.screenshot({path:file(`${tag}-${k}-${width}.png`)});await p.close();
}assert.deepEqual(r.posts,[]);assert.deepEqual(r.errors,[]);r.pass=true;}catch(e){r.error=e.message;console.error(e.message);process.exitCode=1;}finally{await b.close();r.end=now();put(tag+'.json',r);console.log(r.checks);}
