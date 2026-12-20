import {read,launch,file} from './kit.mjs';import fs from 'node:fs';import assert from 'node:assert/strict';
const {projects}=read('showcase.json'),browser=await launch(),label=process.argv[2]??'desktop';
const report={browser:browser.version(),health:{},views:[],errors:[],modelOrBuildPosts:[]};
try{
 for(const port of [4343,4344,4345]){try{const result=await fetch(`http://127.0.0.1:${port}/api/health`);report.health[port]=(await result.json()).ok===true}catch{report.health[port]=false}}
 assert.equal(report.health[4345],true);
 for(const width of [1440,1280]){const p=await browser.newPage({viewport:{width,height:width===1440?900:800}});p.setDefaultTimeout(14000);p.on('pageerror',e=>report.errors.push(e.message.slice(0,130)));
 p.on('request',r=>{if(r.method()==='POST'&&/(conversation|linked-display|collection-view|optional-column|\/build|\/generate)/.test(r.url()))report.modelOrBuildPosts.push(r.url())});
 for(const [key,{url}] of Object.entries(projects)){
  const check={key,width};report.views.push(check);const pane=p.locator('.studio-bp'),rows=pane.locator('.lr-row');const shot=async suffix=>p.screenshot({path:file(`${label}-${width}-${key}${suffix}.png`)});
  try{await p.goto(url);await p.locator('.studio-bp[aria-busy=false]').waitFor();await p.waitForTimeout(350);
   if('LRFG'.includes(key)){await rows.nth(1).waitFor();assert.equal(await rows.count(),2);check.rows=await rows.allInnerTexts();}
   if(key==='L'){assert.deepEqual((await rows.locator('.lr-count').allInnerTexts()).map(s=>Number(s.slice(-1))),[3,2]);await rows.first().press('Enter');await pane.locator('.lr-child').nth(2).waitFor();check.detail=await pane.locator('.lr-child').allInnerTexts();assert.ok(check.detail.every(x=>/[春冬雨]$/u.test(x)));await shot('-detail');await pane.getByRole('button',{name:'← 返回列表'}).click()}
   if(key==='R'){
     const picker=pane.locator('select[aria-label="试用角色"]');assert.equal(check.rows.filter(s=>s.includes('已领走')).length,1);const select=async label=>{await picker.selectOption({label});await p.waitForFunction(name=>document.querySelector('.studio-bp[aria-busy=false] select')?.selectedOptions[0]?.textContent===name,label);await pane.locator('.lr-body').waitFor()};
     await select('访客');check.visitor=await rows.allInnerTexts();assert.equal(check.visitor.length,1);assert.equal(await pane.locator('[data-op-id]').count(),0);assert.equal(await pane.getByTestId('list-filter-toggle').count(),0);await shot('-visitor');await select('值班员');await rows.nth(1).waitFor();}
   if(key==='C'){const body=p.frameLocator('.cp-visual iframe').locator('body');await body.getByText('抽一位上台',{exact:true}).waitFor();await body.getByRole('button',{name:'抽一位上台'}).press('Enter');await body.getByText('本轮抽中',{exact:true}).waitFor();check.draw=(await body.innerText()).slice(-90);assert.match(check.draw,/剩余 2/)}
   if(key==='D'){assert.match(await pane.innerText(),/数量 · 4/);assert.match(await pane.innerText(),/白鹭/)}
   if(key==='G')assert.equal(check.rows.filter(s=>s.includes('已讨论')).length,1);
   if(key==='F')assert.match(check.rows[0],/二号窑[\s\S]*1/);
   check.overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);assert.equal(check.overflow,0);await shot('');check.pass=true;console.log(width,key,'OK');
  }catch(e){check.error=e.message.slice(0,180);console.log(width,key,check.error);await shot('-error');process.exitCode=1}
 }
 await p.close();
 }
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.modelOrBuildPosts,[]);
}finally{await browser.close();fs.writeFileSync(file(label+'.json'),JSON.stringify(report,null,2))}
