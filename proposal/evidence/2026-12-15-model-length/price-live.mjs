// Additional price-only pairs via the same Studio UI. No model requests allowed after the first extraction.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import {cases,route} from '../2026-12-15-probes/inputs.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const sha=x=>createHash('sha256').update(x).digest('hex');
const batch=process.argv[3];assert.ok(['q2','q3'].includes(batch));
const dir=path.join(import.meta.dirname,batch);
assert.deepEqual(process.argv.slice(2),['--live',batch]);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const selection={provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'};
const prompts=new Map();
try{
 mkdirSync(dir);
 for(const key of ['Q'])for(const arm of (batch==='q2'?['default','control']:['control','default'])){
  const name=arm+'-'+key, input=cases[key], dataDir='data/studio-length-'+batch+'-'+name;
  const {options,summary}=readStudioConfig({overrides:{port:0,dataDir}});
  assert.ok(!existsSync(options.dataRoot));
  const app=await startServer(options);
  const out=(suffix,value)=>writeFileSync(path.join(dir,name+suffix),typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  const report={arm,key,input,dataDir,selection,transportRequests:0,blocked:0,started:new Date().toISOString(),
    route:route({quickPrototype:true,intent:'requirements',text:input}),workflow:summary.workflow,gate:summary.narrativeGate,
    builds:null,humanApprovals:0,scriptHash:sha(readFileSync(import.meta.filename)),errors:[]};
  let page;
  try{
    const router=app.modelClient;
    assert.deepEqual(router.defaultSelection,selection);
    assert.equal(router.clients.size,0);
    router.config.maxRetries=0;
    router.config.fetchImpl=async(url,init)=>{
     assert.match(url,/^https:\/\/api\.deepseek\.com(\/v1)?\/chat\/completions$/);
     const body=JSON.parse(init.body);
     assert.equal(report.transportRequests,0);
     assert.equal(body.model,selection.model);assert.equal(body.reasoning_effort,'high');assert.equal(body.stream,false);
     assert.deepEqual(body.response_format,{type:'json_object'});assert.equal(body.temperature,0);
     assert.deepEqual(body.messages.map(m=>m.role),['system','user']);assert.equal(body.messages[1].content,input);
     assert.equal(body.max_tokens,arm==='control'?4096:undefined);
     const common=JSON.stringify({...body,max_tokens:undefined});
     if(prompts.has(key))assert.equal(common,prompts.get(key));else prompts.set(key,common);
     assert.equal(sha(common),JSON.parse(readFileSync(path.join(import.meta.dirname,'studio','default-Q.json'),'utf8')).commonHash);
     report.commonHash=sha(common);report.bodyHash=sha(init.body);report.maxTokens=body.max_tokens??null;
     out('-request.json',init.body);report.transportRequests++;
     const resp=await fetch(url,{...init,redirect:'error'});report.httpStatus=resp.status;
     if(resp.ok)report.responseModel=await resp.clone().json().then(x=>x.model??null);
     return resp;
    };
    const chat=router.chat.bind(router);
    router.chat=async(messages,tools,opts)=>{
      if(report.transportRequests){report.blocked++;throw Error('Single extraction only');}
      const options={...opts};assert.equal(options.maxTokens,4096);assert.equal(options.requestTimeoutMs,75000);
      report.requestTimeoutMs=options.requestTimeoutMs;
      if(arm==='default')delete options.maxTokens;
      const start=Date.now();const r=await chat(messages,tools,options);
      Object.assign(report,{elapsedMs:Date.now()-start,finishReason:r.finishReason,usage:r.usage,requestId:r.requestId,
        contentHash:sha(r.content),contentBytes:Buffer.byteLength(r.content),chars:r.content.length});
      out('-response.txt',r.content);return r;
    };
    page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(15000);
    page.on('pageerror',e=>report.errors.push(e.message.slice(0,150)));
    await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(input);
    const pending=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:95000});
    const start=Date.now();await page.getByTestId('studio-start-submit').click();const response=await pending;
    const data=await response.json();report.responseMs=Date.now()-start;
    report.id=response.url().split('/projects/')[1].split('/')[0];report.http=response.status();report.status=data.turn?.status;
    report.prompt=data.turn?.result?.meta?.promptVersion;report.turnCode=data.turn?.result?.code;
    report.builds=app.store.listRuns(report.id).filter(r=>r.scope!=='requirements_candidate_only').length;
    if(report.status==='prototype')await page.locator('.studio-bp[aria-busy=false]').first().waitFor();
    await page.screenshot({path:path.join(dir,name+'-first.png')});
  }catch(e){report.errors.push(e.name+' '+(e.code??'test'));process.exitCode=1;}
  finally{await page?.close();await app.close();report.finished=new Date().toISOString();out('.json',report);
    console.log(name,report.status,report.transportRequests,report.finishReason,report.usage?.total_tokens,report.elapsedMs,report.errors,report.blocked);}
  if(!report.usage)throw Error('Missing provider receipt, stopped subsequent calls');
 }
}finally{await browser.close();}
