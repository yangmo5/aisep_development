import {launch}from'./kit.mjs';import{read,now,put,file}from'./shared.mjs';import assert from'node:assert/strict';
const b=await launch(),projects=read('editors.json').projects,tag=process.argv[2],r={started:now(),posts:[],errors:[],checks:[]};
try{for(const key of ['H02','Y02','Y03','Y04','Y01','H06']){const p=await b.newPage({viewport:{width:1280,height:800}});p.setDefaultTimeout(7000);const find=k=>p.getByTestId(k),ready=()=>p.locator('.studio-bp[aria-busy=false]').first().waitFor();p.on('pageerror',e=>r.errors.push(e.message));p.on('request',e=>{if(e.method()==='POST')r.posts.push(new URL(e.url()).pathname);});
 const row={key,pass:false};r.checks.push(row);try{await p.goto(projects[key].url);await ready();
 if(key==='H02'){assert.equal(await find('geo-readout').count(),1,'Saved cursor needs a readout');assert.match(await find('geo-readout').innerText(),/139.*5\.8%/);}
 if(key==='Y02'){assert.ok(await find('geo-canvas').locator('[data-shared]').count(),'Shared portions of the two routes need to display both strokes');}
 if(key==='Y03'){assert.match(await find('duty-current').innerText(),/小周/);}
 for(const [lang,width] of [['zh-CN',1280],['en',1440],['zh-CN',1440]]){if(lang==='en')await p.setViewportSize({width,height:900});if(!p.url().includes('lang='+lang)){await find('studio-language').selectOption(lang);await p.waitForURL(u=>u.searchParams.get('lang')===lang);await ready();}
 const host=p.locator('.sv-root').first();assert.ok(await host.evaluate(el=>el.scrollWidth<=el.clientWidth+1));if(key==='H02')assert.match(await find('geo-summary').innerText(),/4800/);
 if(lang==='zh-CN'&&width===1440)await p.screenshot({path:file(`${tag}-${key}.png`)});}
 row.pass=true;}catch(e){row.error=e.message.slice(0,170);process.exitCode=1;}finally{console.log(row);await p.close();}}
 assert.deepEqual(r.posts,[]);assert.deepEqual(r.errors,[]);}finally{r.end=now();put(tag+'.json',r);await b.close();}
