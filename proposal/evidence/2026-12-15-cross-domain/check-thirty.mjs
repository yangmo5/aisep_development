import {launch} from './kit.mjs';import {read,file,put,now}from'./shared.mjs';import fs from'node:fs';import assert from'node:assert/strict';
const [tag,filter='all']=process.argv.slice(2),out=`showcase-studio-${tag}.json`;assert.ok(!fs.existsSync(file(out)));
const projects={...read('showcase.json').projects,...read('additional.json').projects,...read('editors.json').projects},browser=await launch(),report={started:now(),rows:[]};
try{for(const [i,[key,{name,url,id}]] of Object.entries(projects).entries()){
 if(filter!=='all'&&!filter.split(',').includes(key))continue;
 const width=i%2?1440:1280,height=i%2?900:800;const page=await browser.newPage({viewport:{width,height},serviceWorkers:'block',timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(12000);
 const row={key,id,width,height,started:now(),errors:[],posts:[]};report.rows.push(row);const start=Date.now();page.on('pageerror',e=>row.errors.push(e.name));page.on('request',r=>{if(r.method()==='POST')row.posts.push(new URL(r.url()).pathname)});
 try{await page.goto(url);await page.locator('.studio-bp[aria-busy=false]').first().waitFor();row.ms=Date.now()-start;assert.equal(await page.locator('#studio-chat-project').innerText(),name);assert.equal(await page.locator('.project-sidebar-row[data-current=true]').count(),1);
 const data=await (await page.request.get(`http://127.0.0.1:4346/api/projects/${id}/requirement-space/trials`)).json();row.kind=data.surface?.plan?.kind;row.records=data.surface?.rows?.length;row.world=data.worldHash;row.role=data.roleId;
 row.display=await page.locator('.studio-bp').first().innerText();row.widthOK=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);assert.ok(row.widthOK);assert.equal(row.posts.length+row.errors.length,0);assert.ok(row.display.trim().length>25);row.pass=true;
 }catch(e){row.pass=false;row.error=e.message.slice(0,200);process.exitCode=1;}
 await page.screenshot({path:file(`showcase-${tag}-${key}.png`)});await page.close();console.log(key,row.kind,row.records,row.ms,row.pass,row.error??'');
}}finally{await browser.close();report.end=now();put(out,report);}

