import {launch} from './kit.mjs';import {read,now,file,put,sha}from'./shared.mjs';import fs from'node:fs';import assert from'node:assert/strict';
const tag=process.argv[2],out=`showcase-app-check-${tag}.json`;assert.ok(!fs.existsSync(file(out)));const list=read('showcase-apps.json').apps;
const accounts=[...fs.readFileSync(file('../../../code/data/cross-showcase-apps/本机试用账号.txt'),'utf8').matchAll(/账号 (\S+) +密码 (\S+)/gu)].map(m=>[m[1],m[2]]);assert.equal(accounts.length,9);
const browser=await launch(),ctx=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});
const report={started:now(),rows:[],simulated:true};const tabs=[];
try{for(const app of list){const {run,url,roles}=app;const page=await ctx.newPage();page.setDefaultTimeout(5500);const loc=s=>page.locator(s),r={run,url,errors:[],actions:[],roles:[],started:now()};tabs.push([page,r]);report.rows.push(r);page.on('pageerror',e=>r.errors.push(e.name));page.on('request',req=>{if(req.url().includes('/api/commands'))r.actions.push(req.method())});
 try{await page.goto(url);for(const [index,role]of roles.entries()){
  const [name,password]=accounts.shift();if(index>0){await loc('#exit').click();await loc('#sign').waitFor();}
  await loc('[name=username]').fill(name);await loc('[name=password]').fill(password);await loc('#login button').click();await loc('[data-query]').first().waitFor();await page.reload();await loc('[data-query]').first().waitFor();
  const content=await loc('body').innerText();const visible=await loc('[data-query] tbody tr').count();r.roles.push({role,visible,body:sha(content)});
  if(!index){await page.screenshot({path:file(`live-${tag}-${run}.png`)});if(run==='price4'){for(const s of ['36.50','32.85','1.05','0.95'])assert.ok(content.includes(s));}
   if(run==='grid1'){const b2=loc('[data-cell="B2"]');assert.match(await b2.innerText(),/林同学/);await loc('.ax-sessions button').nth(1).click();assert.match(await b2.innerText(),/沈先生/);}
   if(run==='chain2'){await page.getByTestId('sv-tab-all').click();assert.equal(await loc('[data-testid^="sv-select-SH-"]').count(),6);}
  }
  if(run==='expense5'&&index===1)assert.match(content,/E[1-5]/);
 }
 assert.equal(r.errors.length+r.actions.length,0);r.pass=true;
 }catch(e){r.pass=false;r.error={name:e.name,code:e.code??null,line:e.stack.split('\n').filter(l=>l.includes('check-showcase-apps.mjs')).at(0)?.trim()};process.exitCode=1;}
 r.end=now();console.log(run,r.pass,r.roles.map(i=>i.visible),r.error??'');
}
for(const [page,r] of tabs){await page.reload();r.stillSignedIn=await page.locator('[data-query]').first().isVisible({timeout:3000});if(!r.stillSignedIn){await page.locator('[data-query]').first().waitFor({timeout:2500}).catch(()=>{});r.stillSignedIn=await page.locator('[data-query]').first().isVisible();}if(!r.stillSignedIn)process.exitCode=1;}
}finally{await browser.close();report.end=now();put(out,report);}
