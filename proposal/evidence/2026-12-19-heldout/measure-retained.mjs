// Never open an original Studio store in a readback. Browser requests for the
// generated one-file prototype are answered only at the local test origin.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {open} from './studio.mjs';import {launch,file,read,check,hash,data,now} from './base.mjs';
export async function measure(run,attempt,work,options={}){
 const source=read(`runs/${run}.json`);assert.equal(source.code,check());
 const out=file('checks',run,attempt);fs.mkdirSync(path.dirname(out),{recursive:true});fs.mkdirSync(out);
 const record={run,at:now(),source:source.code,cut:Boolean(source.cut),copy:`${attempt}-${run}`,errors:[],snapshots:[],requests:[]};
 const save=()=>fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(record,null,2));
 let browser,page,end,scope;
 const snap=async label=>{
  await page.waitForTimeout(270);const visible=await scope.innerText({timeout:1500});
  fs.writeFileSync(path.join(out,label+'.txt'),visible);await page.screenshot({path:path.join(out,label+'.png')});
  const controls=await scope.locator('button,input,textarea,select,[role=button],canvas,svg:not([aria-hidden=true])').evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().width).slice(0,90).map(n=>[n.nodeName,n.id,n.getAttribute('aria-label')||n.getAttribute('name')||n.getAttribute('placeholder')||n.innerText?.trim()?.slice(0,60),n.getAttribute('type'),n.className?.baseVal||n.getAttribute('class')]));
  record.snapshots.push(label);fs.writeFileSync(path.join(out,label+'.json'),JSON.stringify(controls));save();return visible;
 };
 try{
  if(source.side==='A'){
   const r={...source,run:record.copy,from:run,requests:[],wait:0};
   assert.ok(!fs.existsSync(path.join(data,'studio',r.run)));
   const server=await open(r,true);({page,browser}=server);end=async()=>{await server.close();assert.ok(!r.offlineCall);};
   page.on('response',res=>{if(res.request().method()==='POST')record.requests.push({endpoint:new URL(res.url()).pathname.split('/').at(-1),http:res.status()});});
   await page.goto(server.app.baseUrl+'/?lang=zh-CN&project='+source.project);scope=page.getByTestId('studio-prototype');await scope.waitFor({timeout:7500});await server.settle();
  }else{
   const html=file('artifacts',run+'.html');assert.equal(hash(html),source.html);browser=await launch();end=()=>browser.close();
   const ctx=await browser.newContext({locale:'zh-CN',viewport:{width:1440,height:900},serviceWorkers:'block',acceptDownloads:false,...(options.from?{storageState:file('checks',options.from,'operate-stable','storage.json')}:{})});
   const url='http://127.0.0.1:34329/';await ctx.route('**/*',route=>route.request().url()===url&&route.request().isNavigationRequest()?route.fulfill({contentType:'text/html;charset=utf-8',path:html}):route.abort());
   page=await ctx.newPage();page.on('dialog',async d=>{(record.dialogs??=[]).push(d.message());await d.accept();});page.on('pageerror',e=>record.errors.push(e.message.slice(0,230)));
   await page.goto(url);scope=page.locator('body');
  }
  page.setDefaultTimeout(4200);await snap('initial');record.opened=true;
  if(work)await work({page,scope,snap,record,out});
  if(source.side==='D')await page.context().storageState({path:path.join(out,'storage.json')});
 }catch(e){record.error=e.message.slice(0,540);await snap('driver-error').catch(()=>{});}
 finally{await end?.();record.finished=now();save();console.log(run,attempt,record.opened,record.firstAction,record.counterexample,record.error?.slice(0,115));}
 return record;
}
if(process.argv[2]==='--inspect')for(const run of process.argv.slice(3))await measure(run,'inspect');

