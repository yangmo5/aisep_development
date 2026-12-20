import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {startServer} from '../../../../../code/agent-v1/server/index.mjs';
import {readStudioConfig} from '../../../../../code/studio-config.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const dir=import.meta.dirname,root=path.resolve(dir,'../../../../../code');
const json=name=>JSON.parse(fs.readFileSync(path.join("E:\\AISEP_New\\proposal\\evidence\\2026-12-14-overnight",name+'.json'),'utf8').replace(/^\ufeff/,''));
export async function checkStudio(label,run,test,{width=1440,height=900,answer=false,expectedPrompt}={}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-product-'));
 const meta=json(run),id=meta.id,report={label,run,project:id,started:new Date().toISOString(),checks:[],errors:[],posts:[],calls:0,viewport:{width,height}};
 const client={defaultSelection:{},async chat(messages){report.calls++; if(answer&&report.calls===1){assert.equal(messages.at(-1).content,expectedPrompt??meta.request);return {content:JSON.parse(fs.readFileSync(path.join("E:\\AISEP_New\\proposal\\evidence\\2026-12-14-overnight",run+'-answers.jsonl'),'utf8').trim().split('\n')[0]).text};}throw Error('Unexpected model call');}};
 const {options}=readStudioConfig({overrides:{dataDir:tmp,port:0},env:{}});
 if(!answer)fs.cpSync(path.join(root,'data/studio-overnight/projects',id),path.join(tmp,'projects',id),{recursive:true});
 const app=await startServer({...options,modelClient:client,enableTitleGeneration:false,loadEnv:false});
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const page=await browser.newPage({viewport:report.viewport});page.setDefaultTimeout(6500);
 const loc=s=>page.locator(s),find=n=>page.getByTestId(n),pass=msg=>{console.log(msg);report.checks.push(msg)};
 const shot=async name=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:path.join(dir,label+'-'+name+'.png')});};
 const open=async(lang='zh-CN')=>{await page.goto(`${app.baseUrl}/?lang=${lang}${answer?'':'&project='+id}`);if(!answer)await loc('.cp-app,.rb-app').first().waitFor();};
 const trial=async()=>(await page.request.get(`${app.baseUrl}/api/projects/${id}/requirement-space/trials`)).json();
 const submit=async cb=>{const pending=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/trials'));await cb();const r=await pending;const result=await r.json();assert.ok(r.ok(),JSON.stringify(result).slice(0,256));await loc('.rb-saving').waitFor({state:'hidden'});await loc('.rb-app[inert]').waitFor({state:'hidden'});return result;};
 const role=async name=>submit(()=>loc('.rb-toolbar .studio-bp-role select').selectOption({label:name}));
 const load=async (op,key,value)=>loc(`[data-operation$=".${op}"] [name$=".${key}"]`).fill(String(value));
 const send=op=>submit(()=>loc(`[data-operation$=".${op}"] [type=submit]`).click());
 page.on('pageerror',error=>report.errors.push(error.message));page.on('request',r=>{if(r.method()==='POST')report.posts.push(new URL(r.url()).pathname)});
 try{
  await open();await test({page,loc,find,pass,shot,open,trial,submit,role,load,send,meta,report,app});
  assert.deepEqual(report.errors,[]);assert.equal(report.calls,answer?1:0);
  if(!answer)assert.equal(app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length,0);
  report.ok=true;
 }catch(e){report.ok=false;report.error=e.message;await shot('failure');console.error(e);process.exitCode=1;}
 finally{
  await browser.close();await app.close();report.finished=new Date().toISOString();fs.writeFileSync(path.join(dir,label+'-browser.json'),JSON.stringify(report,null,2)+'\n');fs.rmSync(tmp,{recursive:true,force:true});
 }
}
