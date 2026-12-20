import {launch,open} from './kit.mjs';import {read,file,put,now} from './shared.mjs';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
const [tag,key,source,release,phase='0']=process.argv.slice(2);
const meta=read(source+'/'+key+(phase==='existing'?'':'-'+phase)+'.json'),id=meta.id,label=tag+'/'+key;
assert.match(id,/^p_\d+_[a-f0-9]+$/);assert.match(tag+key+source+release,/^[A-Za-z0-9-]+$/);const dest=file(`../../../code/data/cross-${tag}-${key}/projects/${id}`);assert.ok(!fs.existsSync(dest));fs.cpSync(file(`../../../code/data/cross-${source}-${key}/projects/${id}`),dest,{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
const {app,model}=await open(tag,key,true,'tmp/cross-'+release+'/code');const browser=await launch(),p=await browser.newPage({viewport:{width:1440,height:900}});p.setDefaultTimeout(key==='D18'?245000:12500);const r={tag,key,source,release,id,started:now(),simulated:true,humanApproval:false,attemptedModelCalls:0,actions:[],clicks:[],dataDir:`cross-${tag}-${key}`};put(label+'.json',r);const save=()=>put(label+'.json',r,true);
model.config.fetchImpl=async()=>{r.attemptedModelCalls++;throw Error('No model expected in local review');};
const api=app.baseUrl+'/api/projects/'+id;const get=async path=>{const rr=await p.request.get(api+path);assert.ok(rr.ok());return rr.json();};const review=()=>get('/requirement-space/releases'),trial=()=>get('/requirement-space/trials');const loc=s=>p.locator(s),find=n=>p.getByTestId(n),shot=async n=>p.screenshot({path:file(label+'-'+n+'.png')});
p.on('response',async res=>{if(!res.ok()&&res.request().method()==='POST'&&!res.url().endsWith('/messages')){
 const v=await res.json().catch(()=>null);r.errors??=[];r.errors.push({code:res.status(),path:new URL(res.url()).pathname.split('/').at(-1),info:JSON.stringify(v)?.slice(0,1800)});save();console.error('Response',r.errors.at(-1).info?.slice(0,420));}});
const attempts=[];await p.route('**/api/projects/*/messages',async route=>{if(route.request().method()!=='POST')return route.continue();attempts.push(route.request().postDataJSON().expectedDevelopmentInputHash);return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'SYNTHETIC_HANDOFF',message:'Measured build starts separately.'})});});
p.on('request',req=>{if(req.method()==='POST'&&/\/(?:conversation|releases)$/.test(req.url())){const b=req.postDataJSON();r.actions.push(b.action??b.intent);save();}});
const b=name=>p.getByRole('button',{name,exact:true});const click=async name=>{console.log('click',name);r.clicks.push(name);save();await b(name).click();await p.waitForLoadState('networkidle');};
try{
 await p.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await loc('.studio-bp[aria-busy=false]').first().waitFor();
 if(key==='R-Q'&&phase!=='existing'){
 const values=[['青釉杯','36.50'],['杯垫','1.05']];for(const [name,price] of values){await loc('.cp-app input[name=f1]').fill(name);await loc('.cp-app input[name=f2]').fill(price);const wait=p.waitForResponse(x=>x.request().method()==='POST'&&x.url().endsWith('/trials'));await loc('.cp-app input[name=f2]').press('Enter');await wait;await loc('.studio-bp[aria-busy=false]').first().waitFor();}
 assert.equal(await loc('.cp-row').count(),2);await shot('two');}
 if(key==='R-expense'&&phase!=='existing'){await find('record-samples').click();await find('record-id').waitFor();}
 const state=await trial();r.initialData=state.worldHash;if(key==='D18')r.adoptedSurface=state.surface.plan;const show=async()=>{await find('studio-review-open').click();await find('prototype-flow').waitFor();};await show();
 for(const i of [1,2]){
  await click('按原型整理验收条件');await b('确认验收条件').waitFor();const draft=await review();assert.equal(draft.suggestion?.model.calls,0);assert.equal(draft.contract,null);await shot('criteria'+i);
  await click('确认验收条件');const selects=loc('.studio-release .hci-subcard select:visible');await selects.first().waitFor();
  if(await b('授权查询访问').isVisible())await click('授权查询访问');
  if(await b('将待选原文填为本次范围').isVisible())await click('将待选原文填为本次范围');
  for(const select of await selects.all())if(!await select.inputValue())await select.selectOption('confirmed');
  await click('确认来源');if(key==='D18')await p.getByRole('button',{name:/按原型整理应用方案|确认并生成应用/}).first().waitFor();const sealed=await review();assert.ok(sealed.contract);assert.equal(sealed.versions.length,0);
  if(i===1){await click('按原型整理应用方案');await b('采用应用方案').waitFor();await shot('proposal');await click('采用应用方案');assert.ok((await review()).working.revision>sealed.working.revision);if(await find('studio-review-open').isVisible())await show();else await find('prototype-flow').waitFor();}
 }
 await b('确认并生成应用').waitFor();await shot('ready');assert.equal(r.attemptedModelCalls,0);assert.equal((await trial()).worldHash,state.worldHash);assert.deepEqual(attempts,[]);
 const attempted=p.waitForRequest(req=>req.method()==='POST'&&req.url().endsWith('/messages'),{timeout:key==='D18'?240000:40000});await click('确认并生成应用');await attempted;
 const released=await review(),life=await get('/lifecycle');assert.equal(released.versions.length,1);assert.ok(life.development.current);assert.equal(life.permittedActions.start,true);assert.deepEqual(attempts,[life.development.inputHash]);
 r.developmentInputHash=life.development.inputHash;r.baselineId=released.versions[0].confirmation.id;r.ok=true;r.intercepted=attempts.length;
}catch(e){r.failure=e.stack.slice(0,550);r.screen=(await loc('body').innerText()).slice(-1400);await shot('failed');console.error(r.failure,r.screen.slice(-380));process.exitCode=1;}
finally{r.end=now();save();console.log(tag,key,r.ok);await browser.close();await app.close();}

