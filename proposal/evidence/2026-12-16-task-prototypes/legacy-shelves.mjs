import {replay} from '../2026-12-16-studio-workspace/replay.mjs';
import {file,launch,save} from './fixtures.mjs';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const id='legacy-shelves';
const {app,use,calls}=await replay(mkdtempSync(join(tmpdir(),'aisep-shelves-')));
const text=use('shelves'),browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});
const record={text,source:'archived response, real Studio UI and trial service',checks:[],builds:0,errors:[],calls};
let started;page.setDefaultTimeout(10000);
try{
 await page.route('**/*',r=>r.request().url().startsWith(app.baseUrl+'/')?r.continue():r.abort());
 page.on('pageerror',e=>record.errors.push(e.message));
 page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))record.builds++});
 await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(text);
 const host=page.locator('#studio-prototype'),ui=s=>host.locator(s);
 const turn=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'),{timeout:100000});
 started=Date.now();await page.getByTestId('studio-start-submit').click();
 const response=await turn;record.prototypeMs=Date.now()-started;const info=(await response.json()).turn;
 record.turn={status:info?.status,readiness:info?.result?.readiness,workspace:info?.result?.meta?.workspace,display:info?.result?.meta?.display};assert.equal(info?.status,'prototype');
 await ui('.lr-app').waitFor();record.visibleMs=Date.now()-started;record.timer=await page.locator('.studio-work-receipt summary').first().innerText();
 const path=app.baseUrl+'/api/projects/'+new URL(page.url()).searchParams.get('project')+'/requirement-space/trials';const get=async()=>await (await fetch(path)).json();
 const add=async (idx,name,room,allowed=true)=>{
  await ui(`button[data-op-id="action.work.add${idx}"]`).first().click();const inputs=ui('.lr-form :is(input,textarea)');await inputs.first().waitFor();
  for(const el of await inputs.all()){const label=await el.evaluate(e=>e.parentElement.innerText);await el.fill(label.includes('房间')?room:name);}
  await ui('.lr-form [type=submit]').click();if(allowed)await ui('.lr-feedback:not(.has-issue)').waitFor();else{await ui('.lr-feedback.has-issue').waitFor();assert.equal(await inputs.first().inputValue(),name);}
 };
 record.flows=(await get()).flowCheck.scenarios.map(s=>[s.name,s.status]);
 await add(0,'榉木架','书房');await add(0,'展览架','客厅');await ui('[data-row-key]').filter({hasText:'榉木架'}).click();
 await add(1,'边城');await add(1,'繁星');const before=await get();await add(1,'不应写入',null,false);assert.equal((await get()).worldHash,before.worldHash);record.checks.push('two accepted, third rejected, draft preserved and world unchanged');
 await page.screenshot({path:file(id+'-denied.png')});await host.getByRole('button',{name:'取消',exact:true}).click();await host.getByText('← 返回列表').click();await ui('[data-row-key]').filter({hasText:'展览架'}).click();await add(1,'春水');await host.getByText('← 返回列表').click();await page.reload();await ui('.lr-app').waitFor();
 await page.screenshot({path:file(id+'.png')});assert.match(await ui('[data-row-key]').filter({hasText:'展览架'}).innerText(),/剩余 1/);assert.match(await ui('[data-row-key]').filter({hasText:'榉木架'}).innerText(),/已满/);record.checks.push('another shelf remains independent after reload');
 assert.equal(await ui('.lr-group').count(),2);assert.equal(await ui('.lr-app').getAttribute('data-accent'),'blue');record.checks.push('two room groups and blue design');
 assert.deepEqual(calls,['shelves']);assert.equal(record.builds,0);assert.deepEqual(record.errors,[]);record.ok=true;
}catch(e){record.error=e.message.slice(0,340);await page.screenshot({path:file(id+'-failure.png')});process.exitCode=1;}
finally{record.ms=Date.now()-started;save(id,record);console.log(record.ok,record.checks,record.error,record.ms);await browser.close();await app.close();}
