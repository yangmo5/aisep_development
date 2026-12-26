import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from '../../../code/node_modules/playwright/index.mjs';
import {createKernelHttp} from '../../../code/kernel/http.mjs';
import {openKernel} from '../../../code/kernel/runtime/runtime.mjs';
const root=import.meta.dirname;
const json=f=>JSON.parse(readFileSync(join(root,f),'utf8'));
for(const name of ['view','author']) assert.equal(json(`${name}-low/input-0.json`).digest,json(`${name}-high/input-0.json`).digest);
for(const mode of ['low','high']){
 const dir=`author-${mode}`;const c=json(dir+'/contract.json');const k=openKernel(c);const who={id:'person',roles:['scorer']};const high=mode==='high';
 const list=()=>k.query(high?'gameState':'currentGame',who).rows;
 const states=[];const attempt=(id,input={})=>k.command(id,who,input);
 const score=(side,l,r)=>{const cmd=list().length?(high?'score':'add')+side:'start'+side;assert.equal(attempt(cmd,list().length?{id:1}:{}).status,'ok');const after=list();assert.equal(after.length,1);assert.deepEqual([after[0].left,after[0].right],[l,r]);};
 try{
  assert.deepEqual(list(),[]); for(let n=1;n<=8;n++){score('Left',n,n-1);score('Right',n,n);}states.push(list());score('Right',8,9);const final=list(); states.push(final);
  for(const side of ['Left','Right']){const result=attempt((high?'score':'add')+side,{id:1}); assert.equal(result.status,'denied');assert.deepEqual(list(),final);}
  assert.equal(attempt('restart',{id:1}).status,'ok');assert.deepEqual(list().map(m=>[m.left,m.right]),[[0,0]]);states.push(list());for(let n=1;n<=9;n++)score('Left',n,0);states.push(list());assert.equal(attempt('restart',{id:1}).status,'ok');score('Right',0,1);states.push(list());
  writeFileSync(join(root,dir,'execution.json'),JSON.stringify({mode,states,deniedBoth:true,passed:true},null,2));console.log(dir,'OK');
 }finally{k.close();}
}
const contract=json('../2026-12-22-understanding-first/studio/contract.json');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const mode of ['low','high']){
 const actor={id:'person',roles:['Player']},dir=join(root,'view-'+mode);
 const http=createKernelHttp({contract,uiFile:join(dir,'ui/index.html'),actors:{person:actor}});
 await http.listen();const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(6500);
 const errors=[],states=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.url().includes('/api/'))requests.push([new URL(r.url()).pathname,r.status()]);});
 const f=page.frameLocator('iframe').first(),left=f.locator('#btnLeft'),right=f.locator('#btnRight'),reset=f.locator('#btnReset');
 async function check(l,r,locked=false){await Promise.all(['Left','Right'].map((s,i)=>f.locator('#score'+s).filter({hasText:new RegExp('^'+[l,r][i]+'$')}).waitFor()));await f.locator('#btnLeft:'+(locked?'disabled':'enabled')).waitFor();assert.equal(await right.isDisabled(),locked);}
 async function mark(l,r,locked=false){await check(l,r,locked);const text=await f.locator('body').innerText();states.push({l,r,locked,text});}
 try{
  const [name,value]=http.sessionCookie(actor).split('=');await page.context().addCookies([{name,value,url:http.url()}]);await page.goto(http.url());await mark(0,0);
  for(let i=1;i<=10;i++){await left.click();await check(i,i-1);await right.click();await check(i,i);}
  await mark(10,10);await left.click();await mark(11,10);await page.reload();await mark(11,10);await left.click();await mark(12,10,true);await page.screenshot({path:join(dir,'win.png')});
  await reset.click();await mark(0,0);await right.click();await mark(0,1);assert.equal(requests.filter(([p,s])=>p.startsWith('/api/cmd/')&&s===200).length,24);assert.deepEqual(errors,[]);
  writeFileSync(join(dir,'execution.json'),JSON.stringify({mode,states,requests,errors,passed:true},null,2));console.log('view',mode,'OK');
 }catch(e){console.log('view',mode,e.message);writeFileSync(join(dir,'execution-failure.json'),JSON.stringify({mode,states,requests,errors,passed:false,error:e.message,body:await f.locator('body').innerText()},null,2));process.exitCode=1;}
 finally{await page.close();await http.close();}
}}finally{await browser.close();}
