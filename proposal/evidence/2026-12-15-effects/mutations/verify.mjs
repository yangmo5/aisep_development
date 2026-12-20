// node verify.mjs <fresh-directory-name> with the workspace runtime on NODE_PATH.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {readStudioConfig} from '../../../../code/studio-config.mjs';
import {startServer} from '../../../../code/agent-v1/server/index.mjs';
import {exercise} from './actions.mjs';
import {assess} from './assertions.mjs';
import {fault,predicted} from './faults.mjs';

const here=fs.realpathSync(import.meta.dirname),req=createRequire(import.meta.url),{chromium}=req('playwright');
const name=process.argv[2]||'replay';assert.match(name,/^[a-z0-9][a-z0-9-]*$/);
const out=path.join(here,name);fs.mkdirSync(out);
const now=()=>new Date().toISOString();
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fileHash=file=>sha(fs.readFileSync(file));
const read=file=>JSON.parse(fs.readFileSync(path.resolve(here,file),'utf8'));
const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
const viewport={width:1440,height:900};const timezoneId='Asia/Shanghai';
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:timezoneId}).format(new Date());
const calendar=Array.from({length:7},(_,i)=>new Date(Date.parse(today)+(i-6)*86400000).toISOString().slice(0,10));
const questions=read('../../2026-12-15-probes/cases.json');
const prior=read('../relations/desktop-1440/checks.json').cases.find(c=>c.code==='M'&&c.passed);
const current=read('../trial-M.json');
const sourceFiles=['verify.mjs','actions.mjs','assertions.mjs','faults.mjs','../../2026-12-15-probes/checks.md','../../2026-12-15-probes/cases.json'];
const report={started:now(),node:process.version,playwright:req('playwright/package.json').version,viewport,timezoneId,calendar,
  fingerprints:Object.fromEntries(sourceFiles.map(f=>[f,fileHash(path.resolve(here,f))])),
  newMArchiveOnly:{file:'../trial-M.json',sha256:fileHash(path.join(here,'../trial-M.json')),id:current.id,status:current.status,stage:current.stage,trial:current.trial},
  predicted,modelAttempts:0,pairs:[]};
const save=()=>write(path.join(out,'results.json'),report);
function treeHash(src){
  const paths=fs.readdirSync(src,{recursive:true,withFileTypes:true});
  const files=paths.map(entry=>{
    assert.ok(!entry.isSymbolicLink()&&!entry.name.startsWith('.env'));
    if(entry.isFile())return path.relative(src,path.join(entry.parentPath,entry.name)).replaceAll('\\','/');
  }).filter(Boolean).sort();
  return sha(JSON.stringify(files.map(f=>[f,fileHash(path.join(src,f))])));
}
const dirs=fs.mkdtempSync(path.join(here,'temp-'));
function cleanup(){
  const real=fs.realpathSync(dirs);
  assert.equal(path.dirname(real),here);assert.match(path.basename(real),/^temp-[a-z0-9]+$/i);
  assert.equal(real,dirs);fs.rmSync(real,{recursive:true,maxRetries:4,retryDelay:250});
}
// Both paired runs use the same two real loopback endpoints. Record the document
// requests as a second observation alongside Chrome's final URL and visible heading.
const hits=[];
const targets=http.createServer((r,s)=>{
  const marker=({'/bookshop':'本地书店','/library':'本地图书馆'})[r.url];
  if(!marker){s.writeHead(204);s.end();return;}
  hits.push({path:r.url,time:now()});s.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
  s.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${marker}</title><link rel="icon" href="data:,"><style>body{font:22px system-ui;color:#182f49;padding:12vh 13vw;background:#f5f8fb}h1{font-size:48px;margin:15px 0}code{color:#245f59}p{color:#657488}</style><p>网址收藏夹 · 本机测试目标</p><h1>${marker}</h1><code>http://127.0.0.1:${targets.address().port}${r.url}</code></html>`);
});
let browser,localOrigin;
async function replay(pair,src,kind){
  const {code,id}=pair,folder=path.join(out,code+'-'+kind),dataDir=path.join(dirs,code+'-'+kind);
  fs.mkdirSync(folder);const dest=path.join(dataDir,'projects',id);
  const run=pair[kind]={started:now(),kind,actions:[],requests:[],detailResponses:[],uiResponses:[],screens:[],errors:[],blocked:[],observation:{}};
  let app,context,page;const documents=hits.length,background=[];
  const edit=fault(code,localOrigin);
  try{
    fs.cpSync(src,dest,{recursive:true,force:false,errorOnExist:true});assert.equal(treeHash(dest),pair.sourceBefore);
    const options=readStudioConfig({root:dataDir,env:{},overrides:{port:0,dataDir}}).options;
    app=await startServer({...options,host:'127.0.0.1',port:0,dataDir,modelClient:{chat:async()=>{report.modelAttempts++;throw Error('Offline playback');}}});
    const base=app.baseUrl,api=base+`/api/projects/${id}/requirement-space/trials`;
    const trial=async()=>{const r=await fetch(api);assert.equal(r.status,200);const v=await r.json();return {working:v.working.hash,revision:v.revision,world:v.worldHash};};
    const builds=()=>app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;
    run.initial=await trial();const oldBuilds=builds();if(code==='M')assert.equal(run.initial.working,prior.working);
    context=await browser.newContext({timezoneId,viewport,locale:'zh-CN',acceptDownloads:true,serviceWorkers:'block'});
    context.setDefaultTimeout(6500);
    context.on('page',p=>p.on('pageerror',e=>run.errors.push(e.message)));
    context.on('response',response=>{
      const u=new URL(response.url());
      if(response.status()>=400)run.errors.push(`${response.status()} ${u.pathname}`);
      if(u.origin!==base||!u.searchParams.has('table'))return;
      const key=JSON.parse(u.searchParams.get('key'));
      background.push(response.json().then(data=>{
        run.detailResponses.push({revision:data.revision,key,rows:data.related.flatMap(q=>q.rows??[])});
      }).catch(e=>run.errors.push(e.message)));
    });
    await context.route('**/*',async route=>{
      const r=route.request(),u=new URL(r.url());
      try{
        if(u.origin===base&&r.method()==='GET'){
          if(u.pathname.endsWith('/'+edit.filename)){
            const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),200);
            const original=await response.text(),body=kind==='mutant'?edit.edit(original):original;
            run.uiResponses.push({path:u.pathname,original:sha(original),delivered:sha(body)});
            return await route.fulfill({response,body});
          }
          return await route.continue();
        }
        if(r.method()==='POST'&&r.url()===api){
          const msg=r.postDataJSON();if(['query','command'].includes(msg.kind)){
            run.requests.push({kind:msg.kind,id:msg.actionId||msg.queryId});return await route.continue();
          }
        }
        if(code==='B'&&u.origin===localOrigin&&['/bookshop','/library'].includes(u.pathname)&&r.method()==='GET')return await route.continue();
        run.blocked.push([r.method(),u.pathname]);await route.abort();
      }catch(e){run.errors.push('route '+e.message);await route.abort().catch(()=>{});}
    });
    page=await context.newPage();await page.goto(base+'/?lang=zh-CN&project='+id);
    await exercise({code,page,api,localOrigin,calendar,folder,run});await Promise.all(background);
    run.localHits=hits.slice(documents);run.final=await trial();run.newBuilds=builds()-oldBuilds;
    run.verdict=assess(code,run.observation);
    assert.equal(run.initial.working,run.final.working);assert.equal(run.newBuilds,0);assert.equal(report.modelAttempts,0);
    assert.deepEqual(run.blocked,[]);assert.deepEqual(run.errors,[]);assert.ok(run.uiResponses.length>=2,'Expected browser load and reload');
    assert.ok(run.uiResponses.every(r=>(r.original!==r.delivered)===(kind==='mutant')));
    assert.equal(run.requests.filter(r=>r.kind==='command').length,run.actions.length);
    if(code==='B')assert.deepEqual(run.localHits.map(h=>h.path),run.observation.visits.map(v=>new URL(v.url).pathname));
    if(code==='Q')assert.match(run.observation.notice,/已请求下载/);
    if(code==='M'){
      assert.ok(run.detailResponses.every(d=>d.rows.every(row=>row.classId===d.key)));
      const promoted=run.detailResponses.filter(d=>d.key==='晚班'&&d.revision===run.final.revision);
      assert.ok(promoted.length>=2,'Missing the initial or refreshed class detail');
      for(const d of promoted)assert.deepEqual(d.rows.map(r=>[r.participant,r.status,r.waitOrder]),[['甲','withdrawn',0],['乙','enrolled',0],['丙','waitlisted',1]]);
      assert.equal(run.final.world,prior.steps.find(s=>s.name==='promoted').world);
    }
    run.complete=true;
  }catch(e){run.complete=false;run.interrupted=e.stack?.slice(0,1400)||String(e);console.error(code,kind,run.interrupted);
    if(page)await page.screenshot({path:path.join(folder,'interrupted.png')}).catch(()=>{});
  }finally{
    await context?.close();await app?.close();run.finished=now();
    write(path.join(folder,'observations.json'),run);save();
    console.log(code,kind,run.complete?'complete':'interrupted',run.verdict?.failed,run.errors,run.blocked);
  }
}
try{
  await new Promise((yes,no)=>{targets.once('error',no);targets.listen(0,'127.0.0.1',yes);});
  localOrigin=`http://127.0.0.1:${targets.address().port}`;report.localOrigin=localOrigin;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',downloadsPath:path.join(dirs,'downloads')});
  report.chrome=browser.version();save();
  for(const code of ['M','B','D','Q']){
    const origin=code==='M'?'../../2026-12-15-probes/next-M.json':`../trial-${code}.json`,{id,input,dataDir}=read(origin);
    assert.equal(input,questions[code]);assert.match(id,/^p_\d+_[a-z0-9]+$/);assert.match(dataDir,/^data\/studio-[a-zA-Z0-9-]+$/);
    const src=path.resolve(here,'../../../../code',dataDir,'projects',id),spaceHash=fileHash(path.join(src,'dsl/requirement-space/space.json'));
    if(code==='M'){assert.equal(id,prior.id);assert.equal(spaceHash,prior.sourceSpace);}
    const {filename,original,replacement}=fault(code,localOrigin);
    const pair={code,id,input,origin,originSha:fileHash(path.resolve(here,origin)),spaceHash,sourceBefore:treeHash(src),fault:{filename,original,replacement}};
    report.pairs.push(pair);
    for(const kind of ['normal','mutant'])await replay(pair,src,kind);
    pair.sourceAfter=treeHash(src);const a=pair.normal,b=pair.mutant;
    try{
      assert.equal(pair.sourceBefore,pair.sourceAfter);assert.ok(a.complete&&b.complete,'Incomplete browser run');
      assert.deepEqual(a.initial,b.initial);assert.deepEqual(a.final,b.final);assert.deepEqual(a.actions,b.actions);assert.deepEqual(a.requests,b.requests);
      assert.deepEqual(a.detailResponses,b.detailResponses);
      assert.equal(new Set([...a.uiResponses,...b.uiResponses].map(r=>r.original)).size,1,'UI source drift');
      assert.deepEqual(a.verdict.failed,[]);assert.deepEqual(b.verdict.failed,predicted[code]);
      pair.detected=true;
    }catch(e){pair.detected=false;pair.comparisonError=e.message.slice(0,900);console.error(code,pair.comparisonError);}
    console.log(code,'detected',pair.detected);save();
  }
}finally{
  await browser?.close();await new Promise(resolve=>targets.close(resolve));cleanup();
  report.finished=now();report.detected=report.pairs.filter(p=>p.detected).length;
  report.success=report.detected===4&&report.modelAttempts===0;save();if(!report.success)process.exitCode=1;
  console.log(name,report.detected,'/4','model attempts',report.modelAttempts);
}
