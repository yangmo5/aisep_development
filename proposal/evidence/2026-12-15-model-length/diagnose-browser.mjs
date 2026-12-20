// Two secondary, offline diagnostics. No changes to model archives or Studio code.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,cpSync,mkdtempSync,lstatSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {declaration} from '../../../code/agent-v1/scripts/check-prototype-view-host.mjs';
import {validateViewFragment} from '../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {wav,install,pageText,observePlayer} from './fixture.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=import.meta.dirname, read=n=>readFileSync(path.join(root,n),'utf8');
const hash=x=>createHash('sha256').update(x).digest('hex');
const hostPath='/ui/studio/prototype-view-host.js', source=readFileSync(path.join(root,'../../../code/agent-v1',hostPath));
const dest=path.resolve(process.argv[2]??path.join(root,'diagnostic'));mkdirSync(dest);
const save=(name,value)=>writeFileSync(path.join(dest,name),typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
async function marker(){
 const server=createServer((req,res)=>{
  if(req.method!=='GET'||![hostPath,'/'].includes(req.url)){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':req.url===hostPath?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});res.end(req.url===hostPath?source:pageText);
 });
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
 try{
  const base=`http://127.0.0.1:${server.address().port}`;
  const text=read('semantics/s2/response.txt');const expected=JSON.parse(read('semantics/s2/generation.json'));
  assert.equal(hash(text),expected.contentHash);assert.equal(hash(source),expected.hostHash);
  const target="ui.style(buttonId, 'backgroundColor', color);";
  const report={offline:true,modelCalls:0,builds:0,removedInCopy:target,runs:[]};
  for(const changed of [false,true]){
   const candidate=JSON.parse(text);assert.equal(candidate.js.split(target).length,2);
   if(changed)candidate.js=candidate.js.replace(target,'');
   const validation=validateViewFragment({candidate,declaration});assert.ok(validation.ok);
   const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(4000);
   await page.context().route('**/*',r=>r.request().method()==='GET'&&[base+'/',base+hostPath].includes(r.request().url())?r.continue():r.abort());
   await page.goto(base);
   const args={declaration,context:{version:declaration.version,...declaration.scope},samples:{a:wav(440).toString('base64'),b:wav(660).toString('base64')},fragment:validation.fragment};
   await page.evaluate(install,args);
   const run={changed,sourceHash:validation.fragment.sourceHash,supports:await page.evaluate(()=>({camel:CSS.supports('backgroundColor','#2563eb'),hyphen:CSS.supports('background-color','#2563eb')})),mount:await page.evaluate(()=>demo.mount({}))};
   report.runs.push(run);assert.equal(run.mount.ok,changed);
   if(changed){
    const frame=page.frameLocator('#slot iframe');await frame.getByRole('button',{name:'乙 1.25 秒'}).press('Enter');
    await page.waitForFunction(()=>demo.plays[0]?.ended);
    run.audio=await observePlayer(page);run.text=await frame.locator('body').innerText();run.writes=await page.evaluate(()=>demo.writes);
    await page.screenshot({path:path.join(dest,'s2-modified.png')});
   }
   await page.context().close();
  }
  save('s2.json',report);console.log(JSON.stringify(report));
 }finally{await new Promise(resolve=>server.close(resolve));}
}
async function price(){
 const r=JSON.parse(read('studio/control-Q.json'));assert.match(r.id,/^p_\d+_[a-f0-9]+$/);assert.equal(r.dataDir,'data/studio-length-control-Q');
 const dataDir=mkdtempSync(path.join(os.tmpdir(),'aisep-length-price-'));mkdirSync(path.join(dataDir,'projects'));
 cpSync(path.join(root,'../../../code',r.dataDir,'projects',r.id),path.join(dataDir,'projects',r.id),{recursive:true,filter:f=>!lstatSync(f).isSymbolicLink()&&!path.basename(f).startsWith('.env')});
 const app=await startServer(readStudioConfig({overrides:{port:0,dataDir}}).options);
 const report={id:r.id,offline:true,modelCalls:0,strictHeaderPassed:false,checks:[]};
 app.modelClient.chat=async()=>{report.modelCalls++;throw Error('No calls');};
 try{
  const url=app.baseUrl+'/api/projects/'+r.id+'/requirement-space/trials';
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(6000);
  await page.context().route('**/*',r=>{const q=r.request();return new URL(q.url()).origin===app.baseUrl&&(q.method()==='GET'||q.url()===url)?r.continue():r.abort();});
  await page.goto(app.baseUrl+'/?lang=zh-CN&project='+r.id);
  const cp=page.getByTestId('collection'),form=cp.locator('form.cp-form'),fields=form.locator('.cp-input');
  async function add(name,price){await fields.nth(0).fill(name);await fields.nth(1).fill(price);const res=page.waitForResponse(r=>r.url()===url&&r.request().method()==='POST');await form.locator('button[type=submit]').click();assert.equal((await (await res).json()).last.status,'allowed');await page.locator('.studio-bp[aria-busy=false]').first().waitFor();}
  await add('青釉杯','36.50');await add('碗,"春"','0.05');await page.reload();await cp.locator('.cp-row').nth(1).waitFor();
  for(const filter of ['', '青釉']){
   if(filter)await cp.getByRole('searchbox').fill(filter);
   const pending=page.waitForEvent('download');await cp.getByRole('button',{name:/导出 CSV/}).click();const d=await pending;assert.equal(await d.failure(),null);
   const payload=readFileSync(await d.path(),'utf8');assert.equal(payload,'\uFEFF作品名,价格（元）\r\n青釉杯,36.50\r\n'+(filter?'':'"碗,""春""",0.05\r\n'));
   const name=filter?'filtered.csv':'all.csv';save(name,payload);report.checks.push({filter,name,sha256:hash(payload)});
  }
  report.builds=app.store.listRuns(r.id).filter(x=>x.scope!=='requirements_candidate_only').length;
  assert.equal(report.builds,0);assert.equal(report.modelCalls,0);save('q.json',report);console.log(JSON.stringify(report));
  await page.context().close();
 }finally{await app.close();}
}
try{await marker();await price();}finally{await browser.close();}
