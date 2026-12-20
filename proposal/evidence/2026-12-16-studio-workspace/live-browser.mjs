import {join,resolve} from 'node:path';
import {mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const file=name=>join(import.meta.dirname,name);
const load=path=>import(pathToFileURL(resolve('code',path)).href);
const {readStudioConfig}=await load('studio-config.mjs');
const {startServer}=await load('agent-v1/server/index.mjs');
const {chromium}=createRequire(import.meta.url)('playwright');
const id=process.argv[3]??'shelves';
if(process.argv[2]!=='--live'||!/^shelves(?:-retest\d*)?$/.test(id)||existsSync(file(id+'.json')))throw Error('Specify --live and a new run id.');
const text='给各个书架登记图书。书架有名字和所属房间，选中哪个书架，就往里面加书名。每个书架最多两本，满了就不能再加。按房间分组，用蓝色卡片显示书架。';
const record={id,text,started:new Date().toISOString(),requests:[],checks:[],errors:[],builds:0};
const {options}=readStudioConfig({overrides:{port:0,dataDir:mkdtempSync(join(tmpdir(),'aisep-room-'))}});options.enableTitleGeneration=false;
const app=await startServer(options);const m=app.modelClient;m.config.maxRetries=0;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(10000);
let started;
try{
 assert.equal(m.defaultSelection.model,'deepseek-flash');assert.equal(m.defaultSelection.reasoningEffort,'high');
 m.config.fetchImpl=async(url,init)=>{
  assert.match(url,/^https:\/\/api\.deepseek\.com\/(?:v1\/)?chat\/completions$/);
  if(record.requests.length){record.stopped=true;throw Error('One request allowed for this experiment.');}
  const body=JSON.parse(init.body),q={model:body.model,effort:body.reasoning_effort};record.requests.push(q);const time=Date.now();
  const res=await fetch(url,{...init,redirect:'error',signal:AbortSignal.any([init.signal,AbortSignal.timeout(90000)].filter(Boolean))});q.http=res.status;
  if(res.ok){const d=await res.clone().json();q.usage=d.usage;q.answer=d.choices[0].message.content;}q.ms=Date.now()-time;return res;
 };
 await page.route('**/*',r=>r.request().url().startsWith(app.baseUrl+'/')?r.continue():r.abort());
 page.on('pageerror',e=>record.errors.push(e.message));
 page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))record.builds++});
 await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(text);
 const host=page.locator('#studio-prototype'),ui=s=>host.locator(s);
 const turn=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'),{timeout:100000});
 started=Date.now();await page.getByTestId('studio-start-submit').click();await page.locator('.studio-work-live').waitFor();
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
 assert.equal(record.requests.length,1);assert.equal(record.stopped,undefined);assert.equal(record.builds,0);assert.deepEqual(record.errors,[]);record.ok=true;
}catch(e){record.error=e.message.slice(0,340);await page.screenshot({path:file(id+'-failure.png')});process.exitCode=1;}
finally{record.ms=Date.now()-started;writeFileSync(file(id+'.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});console.log(record.ok,record.checks,record.error,record.ms);await browser.close();await app.close();}
