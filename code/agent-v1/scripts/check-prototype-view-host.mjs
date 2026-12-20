// Independent desktop check. No Studio data, server credentials, model client or build entry.
// node agent-v1/scripts/check-prototype-view-host.mjs [--output NEW_DIRECTORY] [--replay-rejection ARCHIVE]
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {generateViewFragment,validateViewFragment} from '../server/requirements/space/agents/workflow/view-fragment.mjs';

const require = createRequire(import.meta.url);
const moduleFile = new URL('../ui/studio/prototype-view-host.js',import.meta.url);
export const request = '把两段录音的标记放在同一时间轴，点某个标记从对应片段试听。';
const context = {version:'timeline.1',projectId:'synthetic',roleId:'editor',actorId:'member1'};
export const declaration = {version:context.version,scope:{projectId:'synthetic',roleId:'editor',actorId:'member1'},
  queries:{markers:{input:{},output:[{id:'string',track:'string',at:'number',duration:'number',label:'string'}]}},
  effects:{play:{input:{id:'string'},output:{label:'string'}}},
  commands:{pin:{input:{id:'string'},output:{saved:'boolean'}}}};
const candidate = {version:declaration.version,
  html:`<section><header><h2>对照试听</h2><span>仅本次试用</span></header>
    <div class="lane"><strong>录音甲</strong><div class="rail" id="a"></div></div>
    <div class="lane"><strong>录音乙</strong><div class="rail" id="b"></div></div>
    <div class="scale"><small>0 秒</small><small>1 秒</small><small>2 秒</small></div>
    <footer><output id="playing" aria-live="polite">选择标记开始试听</output><button id="pin">记下当前标记</button></footer></section>`,
  css:`body{margin:0;font:14px system-ui;color:#223646}section{border:1px solid #dbe4ef;border-radius:14px;padding:16px 22px}
    header,footer,.lane,.scale{display:flex;align-items:center;justify-content:space-between}h2{margin:0;font-size:18px}
    small,header span{color:#536979;font-size:13px}.lane{height:52px;gap:14px;padding-right:20px}
    .rail{position:relative;flex:1;height:5px;background:#e4edf2;border-radius:4px}
    .scale{margin:-4px 7px 18px 52px}button{border:0;background:#e6eef5;color:#143655;cursor:pointer;padding:8px 13px;border-radius:7px;font:inherit}
    .point{position:absolute;top:50%;transform:translate(-50%,-50%);background:#176752;color:white;white-space:nowrap}
    #b .point{background:#335c9d}button:focus-visible{outline:3px solid #dc8d31;outline-offset:3px}
    footer{border-top:1px solid #e7edf3;padding-top:13px;gap:10px}`,
  js:`const points = await view.query("markers", {});
    let current = "";
    for (const point of points) {
      ui.add(point.track, "button", point.id, point.label, "point");
      ui.style(point.id, "left", String(100 * point.at / point.duration) + "%");
      ui.on(point.id, async () => {
        const played = await view.emit("play", {id:point.id});
        current = point.id;
        ui.text("playing", "已开始试听 · " + played.label);
      });
    }
    ui.on("pin", async () => {
      if (!current) { ui.text("playing", "请先选择一个标记"); return; }
      const result = await view.command("pin", {id:current});
      ui.text("playing", result.saved ? "已记下标记" : "未记下，请重试");
    });`};

// Two independently synthesized mono PCM tones. Only the adapter ever sees these samples.
function wav(hz) {
  const rate=16000, length=2*rate;
  const bytes=Buffer.alloc(44+2*length);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length-8,4); bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16); bytes.writeUInt16LE(1,20); bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(rate,24); bytes.writeUInt32LE(rate*2,28); bytes.writeUInt16LE(2,32);
  bytes.writeUInt16LE(16,34); bytes.write('data',36); bytes.writeUInt32LE(2*length,40);
  for(let i=0;i<length;i++) bytes.writeInt16LE(Math.round(5500*Math.sin(2*Math.PI*hz*i/rate)),44+i*2);
  return bytes;
}

async function install({declaration,context,fragment,samples}) {
  const {mountPrototypeView}=await import('/ui/studio/prototype-view-host.js');
  const rows=[{id:'m1',track:'a',at:0.5,label:'甲 0.50 秒',duration:2,privateNote:'internal'},
    {id:'m2',track:'b',at:1.25,label:'乙 1.25 秒',duration:2,privateNote:'internal'}];
  const state=window.demo={context,fragment,declaration,rows,writes:[],plays:[],queries:0,errors:[],active:0,revoked:0};
  const media={};
  let current;
  const options={container:document.querySelector('#slot'),fragment,declaration,title:'双录音时间轴',
    getContext:()=>state.context,
    query(id){if (id!=='markers') throw Error();state.queries++;return state.rows;},
    command(id,{id:marker},{signal}){
      if(signal.aborted||id!=='pin'||!state.rows.some(row=>row.id===marker))throw Error();
      if(state.declinePin)return {saved:false};
      state.writes.push(marker);return {saved:true};
    },
    async emit(id,{id:marker},{signal,onDispose}){
      const row=state.rows.find(item=>item.id===marker);
      if(signal.aborted||id!=='play'||!row)throw Error();
      current?.pause();
      if (!media[row.track]) {
        const bytes=Uint8Array.from(atob(samples[row.track]),ch=>ch.charCodeAt(0));
        const url=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
        const player=new Audio(url);
        state.active++; media[row.track]=player;
        onDispose(()=>{
          player.pause();player.removeAttribute('src');player.load();URL.revokeObjectURL(url);
          delete media[row.track];state.active--;state.revoked++;
        });
      }
      const audio=current=media[row.track];
      audio.currentTime=row.at;
      const event={track:row.track,start:audio.currentTime,ended:false};
      audio.addEventListener('ended',()=>{event.ended=true;event.endTime=audio.currentTime;},{once:true});
      await audio.play();
      if(signal.aborted)throw Error();
      state.plays.push(event);
      return {label:row.label};
    },
    onFallback:err=>state.errors.push(err.code)};
  state.player=()=>current;
  state.progress=()=>({time:current?.currentTime,playing:current && !current.paused,cleared:!current?.hasAttribute('src')});
  state.mount=async overrides=>{
    await state.handle?.destroy();
    state.handle=mountPrototypeView({...options,...overrides});
    return await state.handle.ready;
  };
}

const pageText=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>局部视图独立试验</title>
<link rel="icon" href="data:,"><style>body{font:15px system-ui;color:#233645;margin:40px auto;max-width:660px}
h1{font-size:22px}#slot{margin-top:26px}input,button{font:inherit;padding:7px}input{margin:0 8px;width:265px}</style>
<h1>录音标记 · 原生记录</h1><form><label>草稿<input></label><button>保存原生记录</button><output></output></form>
<div id="slot"></div><script>document.querySelector('form').onsubmit=e=>{e.preventDefault();document.querySelector('output').textContent=document.querySelector('input').value}</script></html>`;

const raw = changes=>validateViewFragment({candidate:{...candidate,...changes},declaration});
function checked(changes) {
  const result=raw(changes);assert.ok(result.ok,JSON.stringify(result.error));return result.fragment;
}
// Read the actual selected audio resource in the native test page. The worker never
// receives this URL. Compare against the source buffers independently of the marker id.
async function observePlayer(page) {
  return page.evaluate(async()=>{
    const audio=demo.player();
    const bytes=await (await fetch(audio.currentSrc)).arrayBuffer();
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return {sourceHash:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join(''),
      time:audio.currentTime,duration:audio.duration,ended:audio.ended};
  });
}
const hash = bytes=>createHash('sha256').update(bytes).digest('hex');
// Replay an actual rejected response without loading Studio settings or a model client.
// Never swap in the prewritten candidate for a failed generation.
async function replayRejection(directory,report) {
  const read=name=>readFile(path.join(directory,name),'utf8');
  const original=JSON.parse(await read('generation.json'));
  const body=await read('request.json'), content=await read('response.txt');
  assert.equal(hash(body),original.bodyHash);
  assert.equal(hash(content),original.contentHash);
  const historicalMessages=JSON.parse(body).messages;
  const previous=JSON.parse(historicalMessages.at(-1).content);
  const sameWorkflow=original.workflowHash===report.workflowHash;
  assert.equal(original.validation.ok,false);
  assert.equal(original.toolCalls,0);
  const archived=await generateViewFragment({request,declaration,generate:({messages})=>{
    // Keep the archived input pinned across prompt revisions. Neither the current
    // prompt nor the current host produced this historical response.
    if(sameWorkflow)assert.deepEqual(messages,historicalMessages);
    const current=JSON.parse(messages.at(-1).content);
    assert.equal(current.request,previous.request);
    assert.deepEqual(current.declaration,previous.declaration);
    assert.deepEqual(current.samples,previous.samples);
    return {content,model:original.responseModel,finishReason:original.finishReason,usage:original.usage};
  }});
  assert.equal(archived.ok,false);
  assert.equal(archived.fragment,null);
  assert.deepEqual(archived.error,original.validation.error);
  report.archive={bodyHash:original.bodyHash,contentHash:original.contentHash,contentBytes:Buffer.byteLength(content),
    workflowHash:original.workflowHash,hostHash:original.hostHash,sameWorkflow,sameHost:original.hostHash===report.hostHash,
    finishReason:original.finishReason,validationError:archived.error,offlineCallbacks:archived.meta.calls};
  return archived;
}

async function verifyRejectedMount(page,run,output) {
  const native=page.getByRole('textbox');
  const save=page.getByRole('button',{name:'保存原生记录'});
  let frames=0,workers=0;
  page.on('frameattached',()=>frames++);
  page.on('worker',()=>workers++);
  // Exercise the host's defensive fallback with the exact null fragment returned by validation.
  run.mount=await page.evaluate(()=>demo.mount({}));
  assert.equal(run.mount.ok,false);
  assert.equal(run.mount.error.code,'source');
  assert.match(await page.locator('#slot [role="status"]').innerText(),/可继续使用原生视图/);
  assert.equal(await native.inputValue(),'未提交的原生记录');
  run.draftRetained=true;
  await native.press('End');
  await native.press('1');
  run.input=run.width===1440?'mouse':'keyboard';
  if(run.input==='mouse')await save.click();
  else {await native.press('Tab');assert.ok(await save.evaluate(el=>el===document.activeElement));await page.keyboard.press('Enter');}
  assert.equal(await page.locator('form output').innerText(),'未提交的原生记录1');
  run.nativeSurvived=true;
  if(output)await page.screenshot({path:path.join(output,'fallback-'+run.width+'.png')});
  const state=await page.evaluate(async()=>{
    const live=demo.handle.refresh();
    await demo.handle.destroy();
    return {live,queries:demo.queries,writes:demo.writes,plays:demo.plays,active:demo.active,errors:demo.errors,
      slotCleared:!document.querySelector('#slot').childElementCount};
  });
  run.effects={...state,frames,workers};
  assert.deepEqual(run.effects,{live:false,queries:0,writes:[],plays:[],active:0,errors:['source'],slotCleared:true,frames:0,workers:0});
  assert.equal(await native.inputValue(),'未提交的原生记录1');
}

export async function runFragmentExperiment({output,widths=[1440,1280],replayRejected}={}) {
  const {chromium}=require('playwright');
  const report={started:new Date().toISOString(),request,mode:replayRejected?'archived-rejection':'synthetic',modelCalls:0,retries:0,builds:0,
    humanApprovals:0,hearing:'untested',externalRequests:[],pageErrors:[],runs:[]};
  const source=await readFile(moduleFile);
  report.hostHash=hash(source);
  report.workflowHash=hash(await readFile(new URL('../server/requirements/space/agents/workflow/view-fragment.mjs',import.meta.url)));
  report.scriptHash=hash(await readFile(new URL(import.meta.url)));
  const recording={a:wav(440),b:wav(660)};
  report.media=Object.fromEntries(Object.entries(recording).map(([key,bytes])=>[key,{sha256:hash(bytes),bytes:bytes.length}]));
  const samples={a:recording.a.toString('base64'),b:recording.b.toString('base64')};
  const server=createServer((req,res)=>{
    const script=req.url==='/ui/studio/prototype-view-host.js';
    if(req.method!=='GET'||(!script&&req.url!=='/')){res.writeHead(404).end();return;}
    res.writeHead(200,{'Content-Type':script?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store'});
    res.end(script?source:pageText);
  });
  let browser;
  if(output)await mkdir(output,{recursive:false});
  try {
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const base=`http://127.0.0.1:${server.address().port}`;
    const generated=replayRejected ? await replayRejection(replayRejected,report) :
      await generateViewFragment({request,declaration,generate:async()=>({model:'synthetic',content:JSON.stringify(candidate)})});
    const {fragment,meta}=generated;
    if(!replayRejected){
      assert.ok(generated.ok,JSON.stringify(generated.error));
      report.mockGeneration=meta;report.sourceHash=fragment.sourceHash;report.declarationHash=fragment.declarationHash;
      if(output)await writeFile(path.join(output,'synthetic.json'),JSON.stringify({request,declaration,candidate},null,2));
    }
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
    report.browser=browser.version();
    for(const width of widths){
      const run={width,height:width===1440?900:800,steps:[]};report.runs.push(run);
      const page=await browser.newPage({viewport:{width,height:run.height}});
      page.setDefaultTimeout(5000);
      page.on('pageerror',e=>report.pageErrors.push(e.message.slice(0,120)));
      await page.context().route('**/*',route=>{
        const req=route.request();
        if(req.method()==='GET'&&[base+'/',base+'/ui/studio/prototype-view-host.js'].includes(req.url()))return route.continue();
        report.externalRequests.push(new URL(req.url()).protocol);return route.abort();
      });
      await page.goto(base);
      await page.evaluate(install,{declaration,context,fragment,samples});
      const native=page.getByRole('textbox');
      await native.fill('未提交的原生记录');
      if(replayRejected){
        await verifyRejectedMount(page,run,output);
        await page.close();
        continue;
      }
      const result=await page.evaluate(()=>demo.mount({}));
      assert.equal(result.ok,true,JSON.stringify(result));
      const frame=page.frameLocator('#slot iframe');
      const button=label=>frame.getByRole('button',{name:label});
      const axis=frame.locator('#a');
      await axis.waitFor({state:'visible'});
      const [worker]=page.workers();
      assert.ok(worker,'Expected an isolated worker for the JS candidate');
      const isolation=await worker.evaluate(async url=>{
        let connected=false;
        try { await fetch(url);connected=true; } catch { /* CSP should reject this local check. */ }
        return {origin:self.origin,connected,dom:typeof document,localStorage:typeof localStorage};
      },base+'/offline-check');
      assert.deepEqual(isolation,{origin:'null',connected:false,dom:'undefined',localStorage:'undefined'});
      assert.deepEqual(await page.evaluate(()=>demo.errors),[]);
      assert.equal(await page.locator('#slot iframe').getAttribute('sandbox'),'allow-scripts');
      run.isolation=isolation;
      const rail=await axis.boundingBox();
      for(const [key,label,fraction] of [['m1','甲 0.50 秒',0.25],['m2','乙 1.25 秒',0.625]]){
        const position=await button(label).boundingBox();
        const actual=(position.x+position.width/2-rail.x)/rail.width;
        assert.ok(Math.abs(actual-fraction)<0.005);run.steps.push({marker:key,fraction:actual});
      }
      await button('甲 0.50 秒').click();
      await page.waitForFunction(()=>demo.plays.length===1&&demo.progress().time>0.61&&demo.progress().playing);
      const first={...await page.evaluate(()=>demo.plays[0]),...await observePlayer(page)};
      assert.equal(first.sourceHash,report.media.a.sha256);
      assert.ok(first.time>0.61 && first.time<=2);
      assert.equal(first.track,'a');assert.ok(Math.abs(first.start-0.5)<0.03);run.steps.push(first);
      await button('乙 1.25 秒').press('Enter');
      await page.waitForFunction(()=>demo.plays[1]?.ended);
      const second={...await page.evaluate(()=>demo.plays[1]),...await observePlayer(page)};
      assert.equal(second.sourceHash,report.media.b.sha256);
      assert.ok(second.ended && second.duration===2);
      assert.equal(second.track,'b');assert.ok(Math.abs(second.start-1.25)<0.03);
      assert.ok(Math.abs(second.endTime-2)<0.03);run.steps.push(second);
      const status=frame.locator('#playing');
      run.feedback={afterEnd:await status.innerText()};
      assert.equal(run.feedback.afterEnd,'已开始试听 · 乙 1.25 秒');
      await page.evaluate(()=>{demo.declinePin=true;});
      await button('记下当前标记').press('Space');
      await frame.getByText('未记下，请重试').waitFor();
      run.feedback.declined=await status.innerText();
      assert.deepEqual(await page.evaluate(()=>demo.writes),[]);
      await page.evaluate(()=>{demo.declinePin=false;});
      await button('记下当前标记').press('Space');
      await frame.getByText('已记下标记').waitFor();
      run.feedback.saved=await status.innerText();
      assert.deepEqual(await page.evaluate(()=>demo.writes),['m2']);
      if(output)await page.screenshot({path:path.join(output,`timeline-${width}.png`)});
      const closed=worker.waitForEvent('close',{timeout:3000});
      await page.evaluate(async()=>{demo.context.roleId='reader';demo.handle.refresh();await demo.handle.destroy();});
      await page.locator('#slot iframe').waitFor({state:'detached'});
      await closed;run.workerClosed=true;
      const cleanup=await page.evaluate(()=>({active:demo.active,revoked:demo.revoked,playerCleared:demo.progress().cleared}));
      assert.deepEqual(cleanup,{active:0,revoked:2,playerCleared:true});run.steps.push(cleanup);
      await page.evaluate(()=>{demo.context.roleId='editor';});
      await verifyFallbacks(page,run,fragment,output);
      assert.equal(await native.inputValue(),'未提交的原生记录');
      await page.getByRole('button',{name:'保存原生记录'}).click();
      assert.equal(await page.locator('form output').innerText(),'未提交的原生记录');
      assert.deepEqual(await page.evaluate(()=>demo.writes),['m2']);
      run.nativeSurvived=true;
      await page.reload();await page.evaluate(install,{declaration,context,fragment,samples});
      assert.equal((await page.evaluate(()=>demo.mount({}))).ok,true);
      await button('甲 0.50 秒').waitFor();
      run.reloaded=true;
      // Check the storage boundary on the disposable remount; never create a database.
      const [restoredWorker]=page.workers();
      run.indexedDB=await restoredWorker.evaluate(async()=>{
        try {
          const check=indexedDB.open('aisep-local-check');
          check.onupgradeneeded=()=>check.transaction.abort();
          return 'available';
        } catch (e) {return e.name;}
      });
      assert.equal(run.indexedDB,'SecurityError');
      await page.evaluate(()=>demo.handle.destroy());
      await page.close();
    }
    assert.deepEqual(report.externalRequests,[]);assert.deepEqual(report.pageErrors,[]);
    if(replayRejected){
      report.fallbackOk=true;
      report.candidateTest='not-run-no-candidate';
    }
    report.ok=!replayRejected;
    return report;
  } catch(e) {report.ok=false;report.error=e.message.slice(0,450);throw e;}
  finally {
    await browser?.close();await new Promise(resolve=>server.close(resolve));
    report.finished=new Date().toISOString();
    if(output)await writeFile(path.join(output,'receipt.json'),JSON.stringify(report,null,2));
  }
}

async function verifyFallbacks(page,run,fragment,output) {
  const rejected=async (overrides,expected)=>{
    const result=await page.evaluate(overrides=>demo.mount(overrides),overrides);
    assert.equal(result.ok,false);assert.equal(result.error.code,expected,JSON.stringify(result));
    await page.locator('#slot iframe').waitFor({state:'detached'});
    assert.match(await page.locator('#slot').innerText(),/原生/);
    run.steps.push({fallback:expected});
  };
  await rejected({fragment:{...fragment,css:''}},'integrity');
  await rejected({declaration:{...declaration,commands:{}}},'binding');
  await rejected({declaration:{...declaration,commands:{pin:{input:{id:'number'},output:null}}}},'integrity');
  await rejected({fragment:checked({js:'throw Error("load");'})},'runtime');
  await rejected({fragment:checked({js:'await new Promise(() => {});'}),timeoutMs:350},'timeout');
  await rejected({fragment:checked({js:'await view.command("pin", {id:"m1"});'})},'gesture');
  await rejected({fragment:checked({js:'await view.query("markers", {privateNote:true});'})},'input');
  const fullHeight=checked({html:'<section>Full panel</section>',css:'section{height:300px}',js:'void 0;'});
  assert.ok((await page.evaluate(fragment=>demo.mount({fragment}),fullHeight)).ok);
  await page.locator('#slot iframe').waitFor({state:'visible'});
  const size=await page.frameLocator('#slot iframe').locator('section').evaluate(el=>({
    height:innerHeight,scrollHeight:document.documentElement.scrollHeight,top:el.getBoundingClientRect().top}));
  assert.deepEqual(size,{height:300,scrollHeight:300,top:0});
  run.steps.push({size});
  const colors=checked({js:`ui.style("a", "backgroundColor", "#2563eb");
    ui.style("b", "background-color", "rgb(13, 148, 136)");`});
  const painted=await page.evaluate(fragment=>demo.mount({fragment}),colors);
  assert.ok(painted.ok,`backgroundColor: ${JSON.stringify(painted.error)}`);
  const rails=page.frameLocator('#slot iframe').locator('.rail');
  const backgrounds=await rails.evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).backgroundColor));
  assert.deepEqual(backgrounds,['rgb(37, 99, 235)','rgb(13, 148, 136)']);
  run.steps.push({backgrounds});
  await rejected({fragment:checked({js:'ui.style("a", "backgroundColor", "notacolor");'})},'runtime');
  await rejected({fragment:checked({js:'ui.style("a", "position", "fixed");'})},'runtime');
  await rejected({fragment:checked({js:'for(let i=0;i<2049;i++) ui.text("a", "x");'})},'runtime');
  const late=await page.evaluate(async()=>{
    let resolveQuery;const started=Promise.withResolvers();
    const pending=demo.mount({query:()=>new Promise(resolve=>{resolveQuery=resolve;started.resolve();})});
    await started.promise;
    demo.context.actorId='member2';demo.handle.refresh();resolveQuery(demo.rows);
    const result=await pending;demo.context.actorId='member1';return result;
  });
  assert.equal(late.ok,false);run.steps.push({lateActorResponse:late.error.code});
  const broken=checked({js:'ui.on("pin",async()=>{throw Error("click");});'});
  assert.ok((await page.evaluate(fragment=>demo.mount({fragment}),broken)).ok);
  await page.frameLocator('#slot iframe').getByRole('button',{name:'记下当前标记'}).click();
  await page.locator('#slot iframe').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>demo.errors.at(-1)),'runtime');
  if(output && run.width===1280)await page.screenshot({path:path.join(output,'fallback-1280.png')});
  run.steps.push({clickFailure:true});
  await page.evaluate(()=>{demo.rows[0].at=0.875;demo.rows[0].label='甲 0.875 秒';});
  const restored=await page.evaluate(()=>demo.mount({}));assert.ok(restored.ok);
  const restoredFrame=page.frameLocator('#slot iframe');
  await restoredFrame.getByText('甲 0.875 秒').waitFor();
  const moved=await restoredFrame.locator('#m1').evaluate(node=>{
    const button=node.getBoundingClientRect(), rail=node.parentElement.getBoundingClientRect();
    return (button.x+button.width/2-rail.x)/rail.width;
  });
  assert.ok(Math.abs(moved-0.4375)<0.005);run.steps.push({restoredMarkerFraction:moved});
  await page.evaluate(()=>document.querySelector('#slot iframe').remove());
  assert.equal(await page.evaluate(()=>demo.handle.refresh()),false);
  run.steps.push({restored:true,detachedRevoked:true});
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  const index=process.argv.indexOf('--output');
  const output=index>=0 ? path.resolve(process.argv[index+1]) : path.join(await mkdtemp(path.join(os.tmpdir(),'aisep-fragment-')),'run');
  console.log('Evidence',output);
  const replay=process.argv.indexOf('--replay-rejection');
  const replayRejected=replay<0 ? undefined : path.resolve(process.argv[replay+1]);
  const result=await runFragmentExperiment({output,replayRejected});
  console.log(JSON.stringify(result,null,2));
}
