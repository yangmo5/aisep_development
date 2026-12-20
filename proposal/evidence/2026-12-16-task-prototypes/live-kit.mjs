import {existsSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {file,load,startServer,launch,client} from './fixtures.mjs';
const {readStudioConfig}=await load('studio-config.mjs');
export const root=resolve('code/data/studio-task-1216');
export async function experiment(id,text,{max=2,dataDir=root,maxKnown=Infinity}={}){
  if(process.argv[2]!=='--live'||!/^[a-z0-9-]+$/.test(id)||existsSync(file(id+'.json')))throw Error('Use --live and a fresh run name.');
  const record={id,text,started:new Date().toISOString(),requests:[],checks:[],errors:[],builds:0};
  const {options}=readStudioConfig({overrides:{port:0,dataDir}});
  const app=await startServer(options);const m=app.modelClient;
  assert.equal(m.defaultSelection.model,'deepseek-flash');assert.equal(m.defaultSelection.reasoningEffort,'high');
  m.config.maxRetries=0;
  m.config.fetchImpl=async(url,init)=>{
    assert.match(url,/^https:\/\/api\.deepseek\.com\/(?:v1\/)?chat\/completions$/);
    const body=JSON.parse(init.body),system=body.messages?.[0]?.content??'';
    const stage=system.includes('AISEP_TASK_REVIEW')?'review':system.includes('"flow"')?'design':'other';
    if(record.requests.reduce((n,q)=>n+(q.usage?.total_tokens??0),0)>=maxKnown||record.requests.length>=max||record.requests.length&&stage==='other'&&id.startsWith('talk')){
      record.stopped=true;throw Error('Stopped before additional calls outside this experiment.');
    }
    const q={stage,model:body.model,effort:body.reasoning_effort,startMs:Date.now()-start};record.requests.push(q);const time=Date.now();
    try{
      const res=await fetch(url,{...init,redirect:'error'});q.http=res.status;
      if(res.ok){const d=await res.clone().json();q.usage=d.usage;q.answer=d.choices[0].message.content;}
      return res;
    }catch(e){q.failure=e.name;throw e;}finally{q.ms=Date.now()-time;console.log(id,stage,q.http,q.usage?.total_tokens,q.ms);}
  };
  const browser=await launch();const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(10000);
  await page.route('**/*',r=>r.request().url().startsWith(app.baseUrl+'/')?r.continue():r.abort());
  page.on('pageerror',e=>record.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))record.builds++;});
  const send=client(app);const shot=async suffix=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:file(id+suffix+'.png')});};
  const trial=()=>send(`/api/projects/${record.project}/requirement-space/trials`);
  let start=Date.now();
  async function begin(){
    await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(text);
    const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'),{timeout:350000});
    start=Date.now();await page.getByTestId('studio-start-submit').click();
    const res=await response;record.serverRoundTripMs=Date.now()-start;
    const obj=await res.json(),turn=obj.turn;
    record.project=res.url().split('/api/projects/')[1].split('/')[0];
    record.turn={http:res.status(),status:turn?.status,code:turn?.result?.code,readiness:turn?.result?.readiness,elapsedMs:turn?.result?.meta?.elapsedMs,draftHash:turn?.result?.draftHash};
    console.log('New project',record.project,turn?.status);return turn;
  }
  const elapsed=()=>Date.now()-start;
  async function close(error){
    if(error){record.failure=error.message.slice(0,400);await shot('-failed').catch(()=>{});}
    await browser.close();await app.close();record.finished=new Date().toISOString();record.knownTokens=record.requests.reduce((sum,q)=>sum+(q.usage?.total_tokens??0),0);
    record.unknown=record.requests.filter(q=>!q.usage?.total_tokens).length;
    writeFileSync(file(id+'.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
    console.log(id,record.requests.length,record.knownTokens,'tokens',record.checks,record.failure);if(error)process.exitCode=1;
  }
  return {app,record,page,begin,close,send,trial,shot,elapsed};
}
