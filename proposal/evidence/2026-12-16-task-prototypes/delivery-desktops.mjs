import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {archive,launch,save} from './fixtures.mjs';
import {verify} from './lock.mjs';
const report={source:'Read-only check of launcher 4349. Both target widths for every delivery copy. No trial changes, no provider, no approvals.',lock:verify('delivery-lock'),started:new Date().toISOString(),matches:[],probes:[],posts:[],remote:[],errors:[]};
const origin='http://127.0.0.1:4349',projects=archive('studio-projects').projects;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
for(const path of ['studio/trial-guide.js','studio/trial-caption.js','studio/worksheet-view.js','studio/flow-view.js','studio/flow-view.css','studio/task-review.js','studio/register-view.js','shared/worksheet.mjs']){
 const f=await fetch(origin+'/ui/'+path,{cache:'no-store'});assert.equal(f.status,200,path);const response=Buffer.from(await f.arrayBuffer());assert.equal(hash(response),hash(readFileSync(resolve('code/agent-v1/ui',path))),path);report.matches.push(path);
}
const browser=await launch();
try{
 for(const [width,height]of [[1280,800],[1440,900]]){
  const page=await browser.newPage({viewport:{width,height},locale:'zh-CN'});page.setDefaultTimeout(12000);
  page.on('pageerror',e=>report.errors.push(e.message));page.on('response',r=>{if(r.status()>=400)report.errors.push(r.status()+' '+new URL(r.url()).pathname)});
  await page.route('**/*',r=>{
   const q=r.request();if(!q.url().startsWith(origin+'/')){report.remote.push(new URL(q.url()).origin);return r.abort()}
   if(q.method()!=='GET'){report.posts.push(new URL(q.url()).pathname);return r.abort()}
   return r.continue();
  });
  for(const p of projects){
   const {url,id,source}=p;assert.equal(new URL(url).origin,origin);await page.goto(url);
   const app=page.locator('.studio-bp[aria-busy=false] .tf-app,.studio-bp[aria-busy=false] [data-testid=reg-view]');await app.waitFor();await page.evaluate(()=>document.fonts.ready);
   const shell=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth}));assert.equal(shell.width,shell.viewport);
   const probe={source,id,width,height,visible:true};
   if(p.layout==='thread'){
    const draft=page.locator('.tf-compose textarea');assert.ok(await draft.isEnabled());const box=await draft.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=width+1&&box.y>=0&&box.y+box.height<=height+1,JSON.stringify({width,id,box}));
    probe.contacts=await page.locator('.tf-contact').count();probe.composerInViewport=true;
    if(source==='talk-scope'){assert.ok(probe.contacts>=5);assert.equal(await page.locator('.tf-contact').filter({hasText:'阿杰'}).count(),1);assert.equal(await page.locator('.tf-contact').filter({hasText:'周末去公园'}).count(),1)}
   }
   await page.locator('[data-tab=understanding]').click();const steps=page.getByTestId('doc-trial-steps');await steps.waitFor();assert.ok((await steps.innerText()).trim());probe.guide=true;
   const guide=await page.getByTestId('doc-trial-inputs').innerText();assert.doesNotMatch(guide,/undefined|null|\[object Object\]/);assert.match(guide,/必填/);
   await page.locator('[data-tab=prototype]').click();await app.waitFor();const trial=await (await fetch(`${origin}/api/projects/${id}/requirement-space/trials`)).json();assert.equal(trial.worldHash,p.worldHash);assert.equal(trial.working.hash,p.working.hash);probe.snapshot=true;report.probes.push(probe);
  }
  console.log(width,report.probes.length,'read-only checks');await page.close();
 }
 assert.deepEqual(report.posts,[]);assert.deepEqual(report.remote,[]);assert.deepEqual(report.errors,[]);assert.equal(report.probes.length,16);report.lockAfter=verify('delivery-lock');report.ended=new Date().toISOString();save('delivery-desktops',report);
}finally{await browser.close()}
