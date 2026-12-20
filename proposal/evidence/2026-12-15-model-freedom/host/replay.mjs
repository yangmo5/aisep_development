// Offline Chrome replay. Run with a fresh child directory name. No model client or Studio config.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';
import {request,declaration} from '../../../../code/agent-v1/scripts/check-prototype-view-host.mjs';
import {generateViewFragment} from '../../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs';
import {wav,install,observePlayer,pageText} from '../../2026-12-15-model-length/fixture.mjs';

const {chromium}=createRequire(import.meta.url)('playwright');
const root=import.meta.dirname, archive=path.resolve(root,'../../2026-12-15-model-length');
const dir=process.argv[2];
assert.match(dir??'',/^[\w-]+$/,'Pass a new output name, e.g. replay-01');
const dest=path.join(root,dir);
mkdirSync(dest);
const read=file=>readFileSync(path.join(archive,file),'utf8');
const hash=data=>createHash('sha256').update(data).digest('hex');
const save=(name,data)=>writeFileSync(path.join(dest,name+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const file='/ui/studio/prototype-view-host.js';
const source=readFileSync(path.join(root,'../../../../code/agent-v1',file));
const workflow=readFileSync(path.resolve(root,'../../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs'));
const context={version:declaration.version,...declaration.scope};
const tones={a:wav(440),b:wav(660)};
const media=Object.fromEntries(Object.entries(tones).map(([k,bytes])=>[k,bytes.toString('base64')]));
// These public examples illustrate the new prompt only. Neither the old responses nor runtime rows use them.
const semantics={fields:{'markers.id':'标记标识','markers.track':'所属录音','markers.label':'标记名称',
  'markers.at':{meaning:'相对所属录音起点的偏移',unit:'秒'},'markers.duration':{meaning:'所属录音总时长',unit:'秒'}},
  relations:['一个标记是一个时间点，同一录音具有相同总时长，两轨共用零点和时间刻度。','play.id 与 pin.id 引用 markers.id。'],
  completion:{play:'返回的 label 表示已开始试听该标记。没有播放结束通知。',pin:'saved 为 true 才算记下。'}};
const samples={markers:[{id:'demo1',track:'一',label:'开头',at:1,duration:4},{id:'demo2',track:'二',label:'过渡',at:3,duration:4}]};
const report={started:new Date().toISOString(),mode:'offline archived reply, synthetic PCM and rows',modelCalls:0,
  transportRequests:0,retries:0,builds:0,humanApprovals:0,hearing:'untested',hostHash:hash(source),workflowHash:hash(workflow),
  scriptHash:hash(readFileSync(import.meta.filename)),fixtureHash:hash(read('fixture.mjs')),media:{a:hash(tones.a),b:hash(tones.b)},items:[]};
const server=createServer((req,res)=>{
  if(req.method!=='GET'||!['/',file].includes(req.url)) return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':(req.url===file?'text/javascript':'text/html')+'; charset=utf-8','Cache-Control':'no-store'});
  res.end(req.url===file?source:pageText);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
let browser;

async function replay(item,fragment,width) {
  const height=width===1440?900:800;
  const run={width,height,errors:[],externalRequests:[],interactionPassed:false};
  item.runs.push(run);
  const page=await browser.newPage({viewport:{width,height}});
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>run.errors.push(e.message.slice(0,150)));
  await page.context().route('**/*',route=>{
    const r=route.request();
    if(r.method()==='GET'&&[base+'/',base+file].includes(r.url())) return route.continue();
    run.externalRequests.push(new URL(r.url()).protocol);
    return route.abort();
  });
  const setup=async()=>{
    await page.evaluate(install,{declaration,context,fragment,samples:media});
    return page.evaluate(()=>demo.mount({}));
  };
  const native=page.getByRole('textbox'), frame=page.frameLocator('#slot iframe');
  const marker=label=>frame.getByRole('button',{name:label,exact:true});
  const shot=async stage=>{
    const name=`${item.id}-${width}-${stage}.png`;
    await page.screenshot({path:path.join(dest,name)});
    return name;
  };
  const layout=async()=>{
    await page.locator('#slot iframe').waitFor({state:'visible'});
    await marker(b).waitFor();
    return frame.locator('body').evaluate(el=>({text:el.innerText,width:innerWidth,height:innerHeight,
      scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight,
      outputBottom:el.querySelector('output')?.getBoundingClientRect().bottom}));
  };
  const position=async(label,expected)=>{
    const p=await marker(label).evaluate(node=>{
      const parent=node.ownerDocument.getElementById('ruler')??node.parentElement,box=node.getBoundingClientRect(),rail=parent.getBoundingClientRect();
      const railX=rail.x+parent.clientLeft,railWidth=parent.clientWidth;
      return {cssLeft:node.style.left,background:getComputedStyle(node).backgroundColor,railX,railWidth,
        start:(box.x-railX)/railWidth,center:(box.x+box.width/2-railX)/railWidth};
    });
    return {label,expected,...p,centerMatches:Math.abs(p.center-expected)<0.005};
  };
  const player=async i=>({...await page.evaluate(i=>({...demo.plays[i],playing:demo.progress().playing}),i),...await observePlayer(page)});
  const draft='未提交的原生记录', a='甲 0.50 秒', b='乙 1.25 秒';
  try {
    await page.goto(base);await native.fill(draft);
    run.mount=await setup();
    run.queries=await page.evaluate(()=>demo.queries);
    if(!run.mount.ok){
      await page.locator('#slot iframe').waitFor({state:'detached'});
      run.fallback=await shot('fallback');
      run.draftRetained=await native.inputValue()===draft;
      await native.press('End');await native.press('1');await page.getByRole('button',{name:'保存原生记录'}).click();
      run.nativeWorking=(await page.locator('form output').innerText())===draft+'1';
      run.effects=await page.evaluate(()=>({writes:demo.writes,plays:demo.plays,errors:demo.errors}));
      return;
    }
    run.sandbox=await page.locator('#slot iframe').getAttribute('sandbox');
    assert.equal(run.sandbox,'allow-scripts');
    run.initial=await layout();
    run.positions=[await position(a,0.25),await position(b,0.625)];
    const [first,second]=run.positions;
    run.sameRuler=first.railX===second.railX&&first.railWidth===second.railWidth;
    run.initialImage=await shot('initial');
    await marker(a).click();
    await page.waitForFunction(()=>demo.plays.length===1&&demo.progress().time>0.61&&demo.progress().playing);
    run.mouse=await player(0);
    await marker(b).press('Enter');
    await page.waitForFunction(()=>demo.plays.length===2&&demo.progress().time>1.32&&demo.progress().playing);
    run.keyboard=await player(1);
    run.during=await layout();
    await page.waitForFunction(()=>demo.plays[1]?.ended);
    run.end=await player(1);
    run.afterEnd=await layout();
    run.feedback={unchanged:run.during.text===run.afterEnd.text,stillSaysPlaying:run.afterEnd.text.includes('正在试听'),
      objectText:run.afterEnd.text.includes('[object Object]')};
    run.endedImage=await shot('ended');
    run.playbackOK=run.mouse.sourceHash===report.media.a&&run.keyboard.sourceHash===report.media.b&&run.end.sourceHash===report.media.b&&
      run.mouse.playing&&run.keyboard.playing&&run.mouse.time>0.61&&run.keyboard.time>1.32&&
      Math.abs(run.mouse.start-0.5)<0.03&&Math.abs(run.keyboard.start-1.25)<0.03&&
      run.end.ended&&!run.end.playing&&run.end.duration===2&&Math.abs(run.end.endTime-2)<0.03;
    run.draftRetained=await native.inputValue()===draft;
    run.cleanup=await page.evaluate(async()=>{
      demo.context.roleId='reader';const live=demo.handle.refresh();await demo.handle.destroy();
      return {live,active:demo.active,revoked:demo.revoked,cleared:demo.progress().cleared,writes:demo.writes};
    });
    assert.deepEqual(run.cleanup,{live:false,active:0,revoked:2,cleared:true,writes:[]});
    await page.reload();assert.ok((await setup()).ok);await marker(b).waitFor();run.reloaded=true;
    assert.ok((await page.evaluate(()=>demo.mount({height:360}))).ok);
    run.taller=await layout();
    const moved=await page.evaluate(()=>{demo.rows[0].at=0.875;demo.rows[0].label='甲 0.875 秒';return demo.mount({});});
    assert.ok(moved.ok);await marker('甲 0.875 秒').waitFor();run.moved=await position('甲 0.875 秒',0.4375);
    const empty=await page.evaluate(()=>{demo.rows=[];return demo.mount({});});
    assert.ok(empty.ok);run.empty={text:await frame.locator('body').innerText(),buttons:await frame.getByRole('button').count()};
    await page.evaluate(()=>demo.handle.destroy());
    run.positionOK=run.sameRuler&&run.positions.every(p=>p.centerMatches)&&run.moved.centerMatches;
    run.fits=[run.initial,run.during,run.afterEnd].every(l=>l.width===660&&l.height===300&&l.scrollHeight<=l.height&&l.scrollWidth<=l.width);
    run.interactionPassed=run.queries===1&&run.playbackOK&&run.draftRetained&&run.reloaded&&run.empty.buttons===0&&
      run.positionOK&&!run.errors.length&&!run.externalRequests.length;
  }catch(e){run.errors.push(e.message.slice(0,450));}
  finally{await page.context().close();}
}

try {
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  report.browser=browser.version();
  for(const key of ['semantics/s1','semantics/s2','r2/relaxed']){
    const old=JSON.parse(read(key+'/generation.json')),body=read(key+'/request.json'),content=read(key+'/response.txt');
    assert.equal(hash(body),old.bodyHash);assert.equal(hash(content),old.contentHash);
    assert.equal(old.toolCalls,0);assert.equal(old.finishReason,'stop');
    const previous=JSON.parse(JSON.parse(body).messages.at(-1).content);
    let prompt;
    const result=await generateViewFragment({request,declaration,semantics,samples,generate:({messages})=>{
      prompt=messages;
      return {content,model:old.responseModel,finishReason:old.finishReason};
    }});
    const input=JSON.parse(prompt.at(-1).content);
    assert.equal(input.request,previous.request);assert.deepEqual(input.declaration,previous.declaration);
    if(key==='semantics/s1')save('prompt-preview',prompt);
    const item={id:key.replace('/','-'),archive:key,contentHash:old.contentHash,bodyHash:old.bodyHash,previousHostHash:old.hostHash,
      previousWorkflowHash:old.workflowHash,previousValidation:old.validation,validation:{ok:result.ok,error:result.error,
        sourceHash:result.fragment?.sourceHash,declarationHash:result.fragment?.declarationHash},
      offlineCallback:result.meta,promptHash:hash(JSON.stringify(prompt)),runs:[]};
    report.items.push(item);
    if(result.ok){
      assert.equal(result.fragment.sourceHash,old.contentHash);
      if(old.validation.ok)assert.equal(result.fragment.declarationHash,old.validation.declarationHash);
      for(const width of key==='r2/relaxed'?[1440]:[1440,1280]) await replay(item,result.fragment,width);
    }
    console.log(key,item.validation.ok||item.validation.error,item.runs.map(r=>({width:r.width,mount:r.mount?.ok,
      position:r.positionOK,play:r.playbackOK,feedback:r.feedback,scrollHeight:r.initial?.scrollHeight,errors:r.errors})));
  }
  const [s1,s2,extra]=report.items;
  report.archivedPlaybackAndPosition=[s1,s2].every(item=>item.runs.length===2&&item.runs.every(run=>run.interactionPassed));
  report.localTopCompatible=extra.runs.length===1&&extra.runs[0].mount?.ok&&extra.runs[0].playbackOK&&extra.runs[0].errors.length===0;
  report.fitsDefaultPanel=[s1,s2].every(item=>item.runs.length===2&&item.runs.every(run=>run.fits));
  assert.ok(report.archivedPlaybackAndPosition&&report.localTopCompatible&&report.fitsDefaultPanel,'See report.json for separate interaction and feedback checks');
} finally {
  await browser?.close();await new Promise(resolve=>server.close(resolve));
  report.finished=new Date().toISOString();save('report',report);
}
