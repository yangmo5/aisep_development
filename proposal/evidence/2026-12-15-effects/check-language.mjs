// Replay an isolated copy of an archived, unmodified first turn. No model or generation calls.
import {pathToFileURL} from 'node:url';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const code=path.resolve(import.meta.dirname,'../../../code'),archive=path.join(code,'../proposal/evidence/2026-12-15-effects');
const option=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:null;
const keys=(option('--cases')??'Q').replace('A-R','ABCDEFGHIJKLMNOPQR').replaceAll(',','');
assert.match(keys,/^[A-RTX]+$/);const dest=option('--output')?path.resolve(option('--output')):fs.mkdtempSync(path.join(os.tmpdir(),'aisep-results-'));
fs.mkdirSync(dest,{recursive:true});console.log(dest);
const file=n=>path.join(dest,n),json=n=>JSON.parse(fs.readFileSync(n,'utf8').replace(/^\uFEFF/,''));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-replay-'));const dir=path.join(root,'projects');fs.mkdirSync(dir);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const app=await startServer(readStudioConfig({overrides:{port:0,dataDir:root}}).options);
let attempts=0;app.modelClient.chat=async()=>{attempts++;throw Error('Playback must remain offline');};
try{for(const key of keys){
 const label=`check-${key}`,result={key,started:new Date().toISOString(),events:[],errors:[]};
 assert.ok(!fs.existsSync(file(label+'.json')));const before=attempts;
 const page=await browser.newPage({viewport:'APREFHN'.includes(key)?{width:1280,height:800}:{width:1440,height:900},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(5000);
 try{
 page.setDefaultTimeout(10000);
 const historic='GHJL'.includes(key),batch=option('--batch')??({T:'timer',E:'fixed',M:'fast'}[key]??'trial');
 const source=historic?path.join(archive,`../2026-12-15-probes/${'GH'.includes(key)?'first':'next'}-${key}.json`):path.join(archive,`${batch}-${key}.json`);
 const r=json(source);result.historic=historic;
 assert.match(r.id,/^p_\d+_[a-f0-9]+$/);assert.equal(r.status,'prototype');assert.ok(!r.cut);
 const original=path.resolve(code,r.dataDir,'projects',r.id);assert.ok(original.startsWith(path.join(code,'data')+path.sep));
 fs.cpSync(original,path.join(dir,r.id),{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
 result.origin=path.basename(source);result.id=r.id;
 const api=app.baseUrl+'/api/projects/'+r.id+'/requirement-space/trials';const trial=async()=>{const resp=await fetch(api);assert.equal(resp.status,200);return resp.json();};
 page.on('pageerror',err=>result.errors.push(err.message.slice(0,260)));
 await page.context().route('**/*',route=>{const req=route.request(),u=new URL(req.url());
   if(u.origin!==app.baseUrl||req.method()==='POST'&&req.url()!==api&&!(process.argv.includes('--copy')&&req.url()===api.replace(/trials$/,'collection-export'))&&!(process.argv.includes('--change')&&req.url()===api.replace(/trials$/,'rate-column'))){result.errors.push(u.pathname);return route.abort();}
   if(u.pathname.startsWith('/test-page-'))return route.fulfill({contentType:'text/plain',body:u.pathname});return route.continue();});
 const ready=async()=>{await page.locator('.studio-bp[aria-busy=false]').first().waitFor();await page.waitForTimeout(120);};
 const send=async fn=>{const p=page.waitForResponse(res=>res.url()===api&&res.request().method()==='POST');await fn();const res=await p;const data=await res.json();await ready();result.events.push(data.last?.status??res.status());assert.equal(res.status(),200);return data;};
 const reload=async()=>{await page.reload();await ready();};
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+r.id);await ready();const init=await trial();result.hash=init.working?.hash;result.flow=init.flowCheck?.status;
 const cp=page.getByTestId('collection'),row=cp.locator('.cp-row'),form=cp.locator('form.cp-form'),field=n=>form.locator('.cp-input').nth(n);
 const test=id=>page.getByTestId(id),message=page.locator('textarea[name=message]:visible');
 const draft='保留我的问题 · draft',name='茶盏 · draft',price='36.50';
 await message.fill(draft);await field(0).fill(name);await field(1).fill(price);
 const verify=async step=>{
  await field(0).waitFor();await page.waitForTimeout(240);
  assert.deepEqual([await field(0).inputValue(),await field(1).inputValue(),await message.inputValue()],[name,price,draft]);
  assert.equal((await trial()).worldHash,init.worldHash);result.events.push(step);
 };
 for(const lang of ['en','zh-CN']){
  await test('studio-language').selectOption(lang);await page.waitForURL(u=>u.searchParams.get('lang')===lang);await ready();await verify(lang);
  await page.screenshot({path:file(lang+'.png')});
  await test('studio-review-open').click();await test('prototype-flow').waitFor();
  if(lang==='en')await page.keyboard.press('Escape');else {await page.reload();await test('prototype-flow').waitFor();await test('studio-review-close').click();}
  await verify(lang+' review return');
 }
 await page.screenshot({path:file(label+'.png')});result.text=await page.locator('.studio-bp').first().innerText();assert.equal((await trial()).working.hash,result.hash);result.builds=app.store.listRuns(r.id).filter(x=>x.scope!=='requirements_candidate_only').length;assert.equal(result.builds,0);assert.equal(attempts,before);assert.deepEqual(result.errors,[]);result.ok=true;
 }catch(e){result.errors.push(e.stack?.slice(0,580));await page.screenshot({path:file(label+'-failed.png')}).catch(()=>{});process.exitCode=1;}
 finally {result.ms=Date.now()-Date.parse(result.started);result.calls=attempts-before;fs.writeFileSync(file(label+'.json'),JSON.stringify(result,null,2));console.log(key,result.ok??false,...result.errors);await page.context().close();}
}}finally{await browser.close();await app.close();}
