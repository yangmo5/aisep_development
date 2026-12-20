import {launch,open,meter,pick} from './kit.mjs';import {file,put,read,now} from './shared.mjs';import path from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
export async function trial({tag,key,arm,source='0',browser,width=1440,height=900,live=false,copy=true,timeout=6500,sourceRoot,archive=process.env.AISEP_TRIAL_ARCHIVE},check){
 if(process.env.AISEP_TRIAL_RELEASE){
   assert.match(process.env.AISEP_TRIAL_RELEASE,/^[A-Za-z0-9-]+$/);sourceRoot='tmp/cross-'+process.env.AISEP_TRIAL_RELEASE+'/code';
   if(live)assert.ok(archive,'Suite replays never issue live requests');
   if(process.env.AISEP_TRIAL_ARM){arm=process.env.AISEP_TRIAL_ARM;assert.match(arm,/^[A-Za-z0-9-]+$/);}
   timeout=Math.max(18000,timeout);
 }
 const original=read(`${arm}/${key}-${source}.json`);const id=original.id;assert.match(id,/^p_\d+_[0-9a-f]+$/);const label=tag+'/'+key;const dst=file(`../../../code/data/cross-${tag}-${key}/projects/${id}`);assert.ok(!fs.existsSync(file(label+'.json')));if(copy){assert.match(tag,/^[A-Za-z0-9-]+$/);assert.ok(!fs.existsSync(dst));fs.cpSync(file(`../../../code/data/cross-${arm}-${key}/projects/${id}`),dst,{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});}
 const {app,model}=await open(tag,key,true,sourceRoot);const p=await browser.newPage({viewport:{width,height},timezoneId:'Asia/Shanghai',serviceWorkers:'block'});p.setDefaultTimeout(timeout);const start=Date.now();const r={key,id,tag,arm,source,sourceRoot,archive,started:now(),calls:0,posts:[],errors:[],steps:[],width,height,simulated:true};put(label+'.json',r);const save=()=>put(label+'.json',r,true);
 const url=app.baseUrl+'/?lang=zh-CN&project='+id,api=app.baseUrl+`/api/projects/${id}/requirement-space/trials`;
 const offline=()=>{model.config.fetchImpl=async()=>{r.calls++;throw Error('Unplanned model request');};};offline();
 p.on('pageerror',e=>r.errors.push(e.message.slice(0,240)));p.on('request',req=>{if(req.method()==='POST')r.posts.push(new URL(req.url()).pathname.split('/').at(-1));});
 const state=async()=>{const res=await p.request.get(api);assert.ok(res.ok());return res.json()};const shot=async n=>{await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:file(label+'-'+n+'.png')});};const loc=s=>p.locator(s),find=id=>p.getByTestId(id),ready=async()=>loc('.studio-bp[aria-busy=false]').first().waitFor();
 const submit=async cb=>{const pending=p.waitForResponse(s=>s.url()===api&&s.request().method()==='POST');const [,res]=await Promise.all([cb(),pending]);assert.ok(res.ok());await ready();return res.json();};
 const counts={click:0,drag:0,enter:0,file:0,input:0};let readyAt;
 await p.exposeFunction('countUserEvent',type=>{if(readyAt)counts[type]++});
 await p.addInitScript(()=>{let from;addEventListener('pointerdown',e=>{from=[e.clientX,e.clientY]},true);addEventListener('pointerup',e=>{if(!from)return;window.countUserEvent(Math.hypot(e.clientX-from[0],e.clientY-from[1])>=4?'drag':'click');from=null},true);addEventListener('keydown',e=>{if(e.key==='Enter')window.countUserEvent('enter')},true);addEventListener('change',e=>{if(e.target.type==='file')window.countUserEvent('file')},true);addEventListener('input',e=>{if(e.target.type!=='file')window.countUserEvent('input')},true)});
 const step=(name,values)=>{r.steps.push({name,values,ms:Date.now()-start,sinceReady:Date.now()-readyAt,counts:{...counts}});save();};
 const feedback=async (text,cb,n='feedback')=>{assert.ok(live);const m=archive?{r:{replay:true},finish(){}}:meter(model,tag,key,n,text);
   if(archive){assert.match(archive,/^[a-zA-Z0-9-]+$/);const label=archive+'/'+key+'-'+n;const receipt=read(label+'.json');assert.equal(receipt.text,text);let calls=0;
    model.config.fetchImpl=async()=>{const event=receipt.events[calls++];assert.ok(event?.answerHash);const fn=label+'-'+event.call+'.txt',raw=fs.readFileSync(file(fn),'utf8');const {sha}=await import('./shared.mjs');assert.equal(sha(raw),event.answerHash);(r.replays??=[]).push({fn,hash:event.answerHash});return Response.json({model:'deepseek-flash',choices:[{message:{role:'assistant',content:raw},finish_reason:'stop'}]});};
   }try{const message=loc('textarea[name=message]:visible');await message.fill(text);await message.press('Enter');await cb(m.r);m.r.status=m.r.cancelled?'preview-cancelled':'adopted-in-simulation';}finally{m.finish();offline();}};
 try{await p.goto(url);await ready();r.readyMs=Date.now()-start;readyAt=Date.now();await check({p,r,loc,find,ready,state,shot,submit,step,feedback,id,api,url,app,c:pick(key)});assert.equal(r.calls,0);assert.deepEqual(r.errors,[]);r.builds=app.store.listRuns(id).filter(x=>x.scope!=='requirements_candidate_only').length;assert.equal(r.builds,0);r.pass=true;}
 catch(e){r.pass=false;r.failure=e.stack.slice(0,750);r.screen=(await loc('body').innerText()).slice(-800);await shot('failed');console.error(key,r.failure.slice(0,350));process.exitCode=1;}
 finally{r.end=now();save();console.log(tag,key,r.pass,r.steps.map(s=>s.name));await p.close();await app.close();}
}
