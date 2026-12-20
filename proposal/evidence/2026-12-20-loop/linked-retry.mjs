// Unit-level browser exercise with a stub for the network, not a formal build.
// Check that the reusable linked client emits a valid action payload.
import {load,save,dir} from './common.mjs';import {createRequire} from 'node:module';import {join} from 'node:path';import {mkdirSync} from 'node:fs';import assert from 'node:assert/strict';
import {processApplicationFiles,processStyles,validateProcessInput} from '../../../code/agent-v1/server/harness/process-application.mjs';
import {linkedStyles} from '../../../code/agent-v1/server/harness/linked-browser.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');const [tag,sample,source='test-holdout']=process.argv.slice(2);
const {view,form}=load(sample).find(i=>i.source===source),files=processApplicationFiles(view);
const folder=join(dir,tag);mkdirSync(folder);const record={tag,sample,source,scope:'component fixture, synthetic role and data, no build',issues:[],steps:[]};save(tag+'-ui',record);
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(3500);page.on('pageerror',e=>record.issues.push(e.message));
 const role=view.roles[0].id;const fixture={id:'48b16d08-54a2-4127-9ad6-66fc182e250d',code:'Q-821',number:'Q-821',batchNo:'Q-821',madeOn:'2026-12-01',made:'2026-12-01',status:'晾制中'};
 const manual={...fixture,id:'OLD-112',batchNo:'OLD-81'};const fake=`let n=0;export const login=async()=>{},logout=async()=>{},loadSession=async()=>({ok:true,data:{principal:{roles:[${JSON.stringify(role)}]}}});export const request=async(path,opts)=>{if(!opts)return {ok:true,data:{rows:[${JSON.stringify(fixture)},${JSON.stringify(manual)}]}};await window.observed(path,opts.body);return n++?{ok:true}:{ok:false,status:503}}`;
 const calls=[];await page.exposeFunction('observed',(path,body)=>calls.push({path,body}));
 await page.route('**/*',route=>{const path=new URL(route.request().url()).pathname;
  const [contentType,body]=path==='/'?['text/html',files['public/index.html']]:path==='/styles.css'?['text/css',processStyles+linkedStyles]:['application/javascript',path==='/auth.js'?fake:files['public'+path]];
  return route.fulfill({contentType,body:body??''})});
 await page.goto('http://fixture.invalid/');record.secure=await page.evaluate(()=>window.isSecureContext);assert.equal(record.secure,false);await page.getByText('OLD-112',{exact:true}).waitFor();const dlg=page.locator('#action');await page.locator('#desk').waitFor();
 for(const [i,command] of view.commands.entries()){
  const entry=page.getByRole('button',{name:command.name,exact:true}).first();await entry.click();await dlg.waitFor();
  const inputs=await dlg.locator('input, select').evaluateAll(ns=>ns.map(n=>n.name));const step={name:command.name,inputs,labels:await dlg.innerText()};record.steps.push(step);
  await page.screenshot({path:join(folder,i+'.png')});const expected=form[i][1].filter(([k,managed])=>!managed).map(([k])=>k);
  if(inputs.length!==expected.length)record.issues.push({command:command.name,expected,inputs});
  if(inputs.length===expected.length&&i===0){for(const f of command.fields.filter(f=>inputs.includes(f.id)))await dlg.locator(`[name="${f.id}"]`).fill(f.name.includes('日期')?'2026-12-01':'Q-821')}
  if(inputs.length===expected.length){await dlg.locator('form button:not([type=button])').click();if(i===0){
    await dlg.getByRole('alert').waitFor();assert.equal(calls.length,1);await dlg.locator('form button:not([type=button])').click();
   }
   await dlg.waitFor({state:'hidden'});
   if(i===0){assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.match(calls[1].body[command.fields.find(f=>f.auto).id],/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu);record.retried=calls.slice(0,2)}step.submitted=calls.at(-1);step.declaration=validateProcessInput(view.commands,command.id,step.submitted.body);assert(step.declaration.ok)}else await page.keyboard.press('Escape');
 }
 record.ok=record.issues.length===0;console.log(record.ok,record.issues);
}catch(e){record.error=e.message.slice(0,300);throw e}finally{save(tag+'-ui',record,'w');await browser.close()}
