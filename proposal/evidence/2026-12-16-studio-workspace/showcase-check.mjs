import {join} from 'node:path';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const file=key=>join(import.meta.dirname,key), base='http://127.0.0.1:4348';
const {projects,liveBrowser}=JSON.parse(readFileSync(file('showcase.json'),'utf8'));
const get=async path=>{const r=await fetch(base+path);assert.equal(r.status,200);return r.json()};
const health=await get('/api/health');assert.equal(health.ok,true);
const current=(await get('/api/projects')).projects;
const check={checkedAt:new Date().toISOString(),base,health:health.ok,projects:[],errors:[],writes:[]};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});
 page.setDefaultTimeout(15000);
 page.on('pageerror',err=>check.errors.push(err.message));
 await page.route('**/*',r=>{const q=r.request();if(!q.url().startsWith(base+'/'))return r.abort();if(q.method()!=='GET'){check.writes.push(q.url());return r.abort()}return r.continue()});
 const host=page.locator('#studio-prototype');
 for(const [name,id] of Object.entries({...projects,...liveBrowser}).reverse()){
   const project=current.find(p=>p.id===id);assert.ok(project,name);
   const url=base+'/?lang='+(name.startsWith('english')?'en':'zh-CN')+'&project='+id;
   const path='/api/projects/'+id+'/requirement-space/trials';const t=await get(path);
   await page.goto(url);await host.locator('.lr-app').waitFor();await host.locator('[data-row-key]').first().waitFor();
   const rows=await host.locator('[data-row-key]').count();assert.equal(rows,t.linkedRecords.tables[0].rows.length);
   const data={name,id,title:project.title,url,rows};
   if(name==='shelves'){
     assert.equal(await host.locator('.lr-group').count(),2);
     assert.equal(await host.locator('.lr-app').getAttribute('data-accent'),'blue');
     data.shelfUse=t.linkedRecords.tables[0].capacity.rows.map(r=>r.used).sort();assert.deepEqual(data.shelfUse,[1,2]);
   }
   if(name==='plain'){

     data.detailCounts=[];
     for(const key of ['A01','B01']){
       assert.match(await host.locator(`[data-row-key=${key}]`).innerText(),/陶瓷展柜/);
       const query=new URLSearchParams({table:'query.work.q0',key:JSON.stringify(key),version:t.version,revision:t.revision});
       data.detailCounts.push((await get(path+'?'+query)).related[0].rows.length);
     }
     assert.deepEqual(data.detailCounts,[4,1]);assert.equal(await host.locator('.lr-capacity').count(),0);
   }
   if(name==='bubble-retest'){data.bubbles=await host.locator('.lr-plot g[data-x]').count();assert.equal(data.bubbles,5);}
   if(name==='focus'){
     const view=page.frameLocator('.lr-visual iframe');await view.locator('#nextBtn').click();await view.locator('#spotPosition').getByText('2 / 3').waitFor();data.next=await view.locator('#spotName').innerText();
   }
   if(name==='chart')assert.equal(await host.locator('.lr-bar-chart').count(),3);
   if(name==='classes-retest'||name==='english-retest')assert.equal(await host.locator('.lr-group').count(),2);
   if(['loans','orders','fresh'].includes(name))assert.equal(await host.locator('.lr-capacity').count(),rows);
   if(['plain','bubble-retest','focus','shelves'].includes(name)){await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:file('studio-'+name+'.png')});}
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   check.projects.push(data);console.log(name,rows);
 }
 assert.deepEqual(check.errors,[]);assert.deepEqual(check.writes,[]);
 writeFileSync(file('showcase-check.json'),JSON.stringify(check,null,2)+'\n');
}finally{await browser.close()}
