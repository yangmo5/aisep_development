const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const folder=path.join(__dirname,process.argv[2]);fs.mkdirSync(folder);const r={posts:[],errors:[],history:[],revisits:[]};
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});const p=await b.newPage({viewport:{width:1280,height:800}});p.setDefaultTimeout(7000);const shot=name=>p.screenshot({path:path.join(folder,name+'.png')});
const sidebar=p.locator('#studio-project-sidebar'),main=p.getByTestId('studio-prototype'),summary=p.getByTestId('project-understanding'),hist=p.getByTestId('understanding-history');
const link=key=>require(`./live-${key}/receipt.json`).url.replace('4363',process.argv[3]||'4363');
async function change(key,name){await sidebar.getByText(name,{exact:true}).first().click();await p.waitForURL(link(key));await p.waitForTimeout(400);r.revisits.push(p.url());}
try{
 p.on('pageerror',e=>r.errors.push(e.message));p.on('request',q=>{if(q.method()==='POST')r.posts.push(q.url().split('/').at(-1));});
 await p.goto(link('discount'));await summary.waitFor();await hist.first().waitFor();assert.equal(await hist.count(),2);assert.match(await summary.innerText(),/V3/);
 const x=main.locator('input[name=price]');await x.fill('10');const preview=main.locator('.ws-preview');assert.match(await preview.innerText(),/8.00/);
 for(const box of await hist.all()){
 const heading=box.locator('summary');await heading.focus();await p.keyboard.press('Enter');await box.locator('dl').waitFor();r.history.push(await box.innerText());await shot('v'+r.history.length);assert.match(await preview.innerText(),/8.00/);await p.keyboard.press('Escape');assert.equal(await box.getAttribute('open'),null);
 }
 await change('price','花束取货结算');await main.getByTestId('ws-edit0').click();const dates=main.locator('input[type=date]');assert.equal(await dates.count(),3);r.dates=await dates.evaluateAll(ns=>ns.map(x=>x.value));assert.equal(await main.locator('select[name=paid]').inputValue(),'1');assert.match(await preview.innerText(),/80.00/);
 await change('discount','折扣计算器');await preview.waitFor();assert.equal(await x.inputValue(),'10');assert.match(await summary.innerText(),/V3/);await shot('return');
 await change('price','花束取货结算');await main.locator('input[name=effective]').waitFor();assert.match(await preview.innerText(),/80.00/);
 for(const lang of ['en','zh-CN']){await p.locator('#studio-language').selectOption(lang);await p.waitForFunction(lang=>document.documentElement.lang===lang,lang);await preview.waitFor();await p.waitForTimeout(250);assert.match(await preview.innerText(),/80.00/);assert.deepEqual(await dates.evaluateAll(ns=>ns.map(x=>x.value)),r.dates);}
 await p.reload();await preview.waitFor();assert.match(await preview.innerText(),/80.00/);assert.deepEqual(r.posts,[]);assert.deepEqual(r.errors,[]);await shot('reload');r.ok=true;
}catch(e){r.failure=e.message.slice(0,300);r.sidebar=(await p.locator('body').innerText()).slice(0,250);await shot('error');process.exitCode=1;}finally{console.log(r);fs.writeFileSync(path.join(folder,'receipt.json'),JSON.stringify(r,null,2));await b.close();}})();
