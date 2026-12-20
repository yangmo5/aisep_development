// Offline diagnostic with one CSS property mapping on an in-memory host copy and unmodified model output. All network requests stay local.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {request,declaration} from '../../../code/agent-v1/scripts/check-prototype-view-host.mjs';
import {generateViewFragment} from '../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs';
import {wav,install,observePlayer,pageText} from './fixture.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=import.meta.dirname, read=n=>readFileSync(path.join(root,n),'utf8');
const hash=x=>createHash('sha256').update(x).digest('hex');
const hostPath='/ui/studio/prototype-view-host.js', original=readFileSync(path.join(root,'../../../code/agent-v1',hostPath));
const src=original.toString('utf8'),before='CSS.supports(property,value)',after="CSS.supports(property==='backgroundColor'?'background-color':property,value)";
assert.equal(src.split(before).length,2);const source=Buffer.from(src.replace(before,after));
const context={version:declaration.version,...declaration.scope};
const tones={a:wav(440),b:wav(660)},samples=Object.fromEntries(Object.entries(tones).map(([k,b])=>[k,b.toString('base64')]));
const dest=path.resolve(process.argv[2]??path.join(root,'host-copy'));mkdirSync(dest);
const server=createServer((req,res)=>{
  if(req.method!=='GET'||![hostPath,'/'].includes(req.url)){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':req.url===hostPath?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store'});
  res.end(req.url===hostPath?source:pageText);
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
let browser;
const items=['semantics/s1','semantics/s2'];
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 for(const item of items){
  const gen=JSON.parse(read(item+'/generation.json')),content=read(item+'/response.txt');
  assert.equal(hash(content),gen.contentHash);assert.equal(hash(original),gen.hostHash);
  assert.equal(gen.toolCalls,0);
  const result=await generateViewFragment({request,declaration,generate:()=>({content,finishReason:gen.finishReason,model:gen.responseModel,usage:gen.usage})});
  assert.equal(result.ok,gen.validation.ok);assert.deepEqual(result.error,gen.validation.error);
  assert.equal(result.fragment?.sourceHash??null,gen.validation.sourceHash);
  const id=item.replace('/','-');
  const report={item,browser:browser.version(),started:new Date().toISOString(),modelCalls:0,builds:0,humanApprovals:0,hearing:'untested',
    diagnosticOnly:true,originalHostHash:hash(original),before,after,hostHash:hash(source),contentHash:hash(content),fixtureHash:hash(read('fixture.mjs')),scriptHash:hash(read('host-copy.mjs')),
    media:{a:hash(tones.a),b:hash(tones.b)},validation:gen.validation,runs:[]};
  for(const width of [1440,1280]){
    const run={width,height:width===1440?900:800,errors:[],externalRequests:[],played:[],core:false};report.runs.push(run);
    const page=await browser.newPage({viewport:{width,height:run.height}});page.setDefaultTimeout(4500);
    page.on('pageerror',e=>run.errors.push(e.message.slice(0,130)));
    await page.context().route('**/*',route=>{
      const r=route.request();if(r.method()==='GET'&&[base+'/',base+hostPath].includes(r.url()))return route.continue();
      run.externalRequests.push(new URL(r.url()).protocol);return route.abort();
    });
    const setup=async()=>{await page.evaluate(install,{declaration,context,fragment:result.fragment,samples});return page.evaluate(()=>demo.mount({}));};
    const native=page.getByRole('textbox');
    const frame=page.frameLocator('#slot iframe');
    const btn=label=>frame.getByRole('button',{name:label});
    const position=async(label,expected)=>{
      const p=await btn(label).evaluate(node=>{
        const parent=node.parentElement,box=node.getBoundingClientRect(),rail=parent.getBoundingClientRect(),left=rail.x+parent.clientLeft;
        const start=(box.x-left)/parent.clientWidth,center=(box.x+box.width/2-left)/parent.clientWidth;
        return {cssLeft:node.style.left,railX:left,railWidth:parent.clientWidth,width:box.width,start,center};
      });
      return {label,expected,...p,centerMatches:Math.abs(p.center-expected)<0.005,startMatches:Math.abs(p.start-expected)<0.005};
    };
    const shot=kind=>page.screenshot({path:path.join(dest,`${id}-${width}-${kind}.png`)});
    try{
      await page.goto(base);await native.fill('未提交的原生记录');run.mount=await setup();
      run.queries=await page.evaluate(()=>demo.queries);
      if(!run.mount.ok){
        await shot('fallback');
        assert.equal(await page.locator('#slot iframe').count(),0);
        assert.equal(await native.inputValue(),'未提交的原生记录');
        await native.press('End');await native.press('1');await page.getByRole('button',{name:'保存原生记录'}).click();
        run.fallbackWorking=(await page.locator('form output').innerText())==='未提交的原生记录1';
        run.effects=await page.evaluate(()=>({queries:demo.queries,writes:demo.writes,plays:demo.plays,errors:demo.errors}));
        continue;
      }
      run.sandbox=await page.locator('#slot iframe').getAttribute('sandbox');assert.equal(run.sandbox,'allow-scripts');
      await btn('甲 0.50 秒').waitFor();await btn('乙 1.25 秒').waitFor();
      run.layout=await frame.locator('body').evaluate(el=>({text:el.innerText,width:innerWidth,height:innerHeight,
        scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight}));
      run.positions=[await position('甲 0.50 秒',0.25),await position('乙 1.25 秒',0.625)];
      run.sameRuler=run.positions[0].railX===run.positions[1].railX&&run.positions[0].railWidth===run.positions[1].railWidth;
      run.positionOK=run.sameRuler&&run.positions.every(p=>p.centerMatches);
      await shot('initial');
      await btn('甲 0.50 秒').click();await page.waitForFunction(()=>demo.plays.length===1&&demo.progress().time>0.61&&demo.progress().playing);
      const a={...await page.evaluate(()=>demo.plays[0]),...await observePlayer(page)};run.played.push(a);
      await btn('乙 1.25 秒').press('Enter');await page.waitForFunction(()=>demo.plays[1]?.ended);
      const b={...await page.evaluate(()=>demo.plays[1]),...await observePlayer(page)};run.played.push(b);
      run.playbackOK=a.sourceHash===report.media.a&&b.sourceHash===report.media.b&&a.track==='a'&&b.track==='b'&&
        Math.abs(a.start-0.5)<0.03&&Math.abs(b.start-1.25)<0.03&&a.time>0.61&&b.ended&&b.duration===2&&Math.abs(b.endTime-2)<0.03;
      run.colorB=await btn('乙 1.25 秒').evaluate(el=>getComputedStyle(el).backgroundColor);
      run.afterPlay=await frame.locator('body').innerText();run.objectText=run.afterPlay.includes('[object Object]');await shot('play');
      run.draftRetained=await native.inputValue()==='未提交的原生记录';
      run.cleanup=await page.evaluate(async()=>{demo.context.roleId='reader';demo.handle.refresh();await demo.handle.destroy();return {active:demo.active,revoked:demo.revoked,cleared:demo.progress().cleared,writes:demo.writes};});
      assert.deepEqual(run.cleanup,{active:0,revoked:2,cleared:true,writes:[]});
      await page.reload();const again=await setup();assert.ok(again.ok);await btn('乙 1.25 秒').waitFor();run.reloaded=true;
      const moved=await page.evaluate(()=>{demo.rows[0].at=0.875;demo.rows[0].label='甲 0.875 秒';return demo.mount({});});
      assert.ok(moved.ok);run.moved=await position('甲 0.875 秒',0.4375);
      const empty=await page.evaluate(()=>{demo.rows=[];return demo.mount({});});
      run.empty=empty.ok?{text:await frame.locator('body').innerText(),buttons:await frame.getByRole('button').count()}:{error:empty.error};
      await page.evaluate(()=>demo.handle.destroy());
      run.core=run.positionOK&&run.playbackOK&&run.moved.centerMatches&&run.queries===1&&run.draftRetained&&run.reloaded&&run.empty.buttons===0&&run.errors.length===0&&run.externalRequests.length===0;
    }catch(error){run.errors.push(error.message.slice(0,400));await shot('error').catch(()=>{});}
    finally{await page.context().close();}
  }
  report.finished=new Date().toISOString();
  writeFileSync(path.join(dest,id+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(item,report.runs.map(r=>({width:r.width,mount:r.mount.ok,core:r.core,pos:r.positions?.map(p=>p.center.toFixed(3)),play:r.playbackOK,objectText:r.objectText,scroll:r.layout?.scrollWidth,errors:r.errors})));
 }
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
