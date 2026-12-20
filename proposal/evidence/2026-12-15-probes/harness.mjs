import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {read,write,f,sha} from './inputs.mjs';import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
export async function visit(src,label,fn,{width=1440,dir=null}={}){
 const r=read(src+'.json');assert.ok(r.finished&&!r.cut&&r.status==='prototype');assert.ok(!fs.existsSync(f(label+'.json')),'Keep earlier evidence');
 const root=dir||fs.mkdtempSync(path.join(os.tmpdir(),'aisep-probes-'));
 const rel=`projects/${r.id}`,origin=f(`../../../code/${r.dataDir}/${rel}`),target=path.join(root,rel);
 fs.cpSync(origin,target,{recursive:true,force:false,errorOnExist:true,filter:n=>!fs.lstatSync(n).isSymbolicLink()&&!path.basename(n).startsWith('.env')});
 const s={src,key:r.key,id:r.id,hash:sha(fs.readFileSync(f(src+'.json'))),started:new Date().toISOString(),width,errors:[],modelAttempts:0,posts:[],outside:[],steps:[]};
 const save=()=>write(label+'.json',s);save();
 const app=await startServer(readStudioConfig({overrides:{port:0,dataDir:root}}).options);let browser,page;
 app.modelClient.chat=async()=>{s.modelAttempts++;throw Error('No model calls in replay')};
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  page=await browser.newPage({viewport:{width,height:width===1440?900:800},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(5000);
  const url=app.baseUrl+'/?lang=zh-CN&project='+r.id,api=app.baseUrl+'/api/projects/'+r.id+'/requirement-space/trials';
  page.on('pageerror',e=>s.errors.push(e.message));page.on('request',req=>{if(req.method()==='POST'){const b=req.postDataJSON();s.posts.push({url:new URL(req.url()).pathname,kind:b.kind,op:b.actionId??b.queryId})}});
  await page.context().route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===app.baseUrl){if(u.pathname==='/bookmark-sample')return route.fulfill({contentType:'text/plain',body:'AISEP local sample'});if(route.request().method()==='POST'&&u.href!==api)return route.abort();return route.continue();}s.outside.push(u.origin);return route.abort();});
  const bp=page.locator('.studio-bp').first(),ready=async()=>{await page.locator('.studio-bp[aria-busy=false]').first().waitFor();await page.waitForTimeout(120)};
  const shot=async id=>{await page.screenshot({path:f(label+'-'+id+'.png')});};
  const record=(name,details)=>{s.steps.push({name,...details});save()};
  const trial=async()=>{const t=await fetch(api);assert.equal(t.status,200);return t.json()};
  const reload=async()=>{await page.reload();await ready()};
  const send=async act=>{const wait=page.waitForResponse(r=>r.url()===api&&r.request().method()==='POST');await act();const res=await wait;const body=await res.json();await ready();return {http:res.status(),revision:body.revision,outcome:body.last?.status,error:body.error}};
  const controls=async()=>bp.locator('button:visible,input:visible,select:visible,textarea:visible,a:visible').evaluateAll(els=>els.map(e=>[e.tagName,e.type,e.getAttribute('aria-label')||e.textContent||e.placeholder||e.name,e.value||null]));
  await page.goto(url);await ready();const init=await trial();s.working=init.working?.hash;s.flow=init.flowCheck?.status;s.initial=await bp.innerText();
  await fn({page,bp,ready,s,trial,reload,shot,send,record,controls,base:app.baseUrl});
  const after=await trial();s.flowAfter=after.flowCheck?.status;s.finalRevision=after.revision;s.unchanged=after.working?.hash===s.working;
  s.engineeringRuns=app.store.listRuns(r.id).filter(x=>x.scope!=='requirements_candidate_only').length;
  assert.equal(s.modelAttempts,0);assert.equal(s.engineeringRuns,0);assert.deepEqual(s.errors,[]);assert.deepEqual(s.outside,[]);assert.ok(s.unchanged);s.completed=true;
 }catch(e){s.errors.push(e.stack?.slice(0,500));console.error(label,s.errors);await page?.screenshot({path:f(label+'-interrupted.png')}).catch(()=>{});process.exitCode=1}
 finally{await browser?.close();await app.close();s.finished=new Date().toISOString();save();console.log(label,s.completed,s.steps.length,s.flow,s.finding);}
}
