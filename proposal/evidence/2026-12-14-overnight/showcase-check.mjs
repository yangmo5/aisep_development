import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {read,dir} from './meter.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const address='http://127.0.0.1:4336',subjects=read('showcase');
const api=async p=>{const res=await fetch(address+'/api/'+p);assert.ok(res.ok);return res.json()};
const {projects}=await api('projects');const {provider,model,reasoningEffort}= (await api('models')).defaultSelection;
const report={at:new Date().toISOString(),provider,model,reasoningEffort,projects:projects.length,views:[],errors:[],posts:[]};
assert.equal(model,'deepseek-flash');assert.equal(reasoningEffort,'high');assert.equal(projects.length,12);
assert.deepEqual(projects.map(p=>p.id),subjects.map(p=>p.id));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
 for(const [width,height] of [[1440,900],[1280,800]]){
  const page=await browser.newPage({viewport:{width,height}});page.setDefaultTimeout(13500);
  page.on('pageerror',error=>report.errors.push(error.message));
  await page.route('**/api/**',async route=>{
   const req=route.request();if(req.method()==='POST'){
    const kind=req.postDataJSON()?.kind,pathname=new URL(req.url()).pathname;report.posts.push({pathname,kind});
    if(!pathname.endsWith('/trials')||kind!=='query')return route.abort();
   }return route.continue();
  });
  for(const {url,id,key,run,samples,workingHash} of subjects){
   const root='projects/'+id+'/requirement-space/';
   await page.goto(url);await page.locator(samples?'.rb-app':'.cp-app').first().waitFor();
   if(samples)await page.getByTestId('record-sample-mark').waitFor();
   if(key==='expense'){assert.equal(await page.getByTestId('record-id').innerText(),'S-004');await page.getByTestId('record-handoff').waitFor()}
   await page.evaluate(()=>document.fonts.ready);const state=await api(root+'trials');assert.equal(state.working.hash,workingHash);
   assert.ok(state.history.every(h=>h.kind==='query'&&h.before===h.after));
   if(samples)assert.equal(state.recordBoard.samples.count,samples);
   const info={run,id,width,height,samples,screen:await page.evaluate(()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]),history:state.history.length};
   assert.equal(info.screen[0],info.screen[1]);report.views.push(info);
   if(['expense','receiving','loan','proof','board'].includes(key))await page.screenshot({path:path.join(dir,`showcase-${key}-${width}.png`)});
  }
  await page.close();
 }
 assert.equal(report.errors.length,0);assert.ok(report.posts.every(p=>p.kind==='query'));report.ok=true;
}finally{
 await browser.close();fs.writeFileSync(path.join(dir,'showcase-check.json'),JSON.stringify(report,null,2)+'\n');
 console.log(report.views.length,report.errors,report.posts.length,report.ok);
}

