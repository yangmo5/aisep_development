// Load only the existing isolated fixtures. A load must not submit a choice or request work.
import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(import.meta.dirname,'../../..'),ev=join(root,'proposal/evidence/2026-12-20-audience'),tmp=join(root,'tmp/audience');
const tag=process.argv[2];assert.match(tag,/^\w+$/);
const load=name=>JSON.parse(readFileSync(join(ev,name+'.json'),'utf8'));
const entries=[load('open-question'),...load('release').projects,...load('live-fixtures').projects];
const {chromium}=createRequire(import.meta.url)('playwright'),browser=await chromium.launch({channel:'chrome'}),results=[];
try{for(const width of [1280,1440]){
 const page=await browser.newPage({viewport:{width,height:width===1280?800:900}});page.setDefaultTimeout(11000);
 let row;page.on('pageerror',e=>row.errors.push(e.message));page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))row.writes.push(new URL(r.url()).pathname);});
 for(const {pid,title,question} of entries){
  row={pid,title,width,writes:[],errors:[]};results.push(row);
  try{
   await page.goto('http://127.0.0.1:4398/?project='+pid);
   if(question){await page.getByText(question.text,{exact:false}).first().waitFor();const text=await page.locator('body').innerText();for(const opt of question.options)assert.ok(text.includes(opt.text));row.pending=true;}
   else{await page.locator('.lr-app').waitFor();await page.getByTestId('project-understanding').waitFor();row.summary=(await page.getByTestId('project-understanding').innerText()).slice(0,270);}
   const text=await page.locator('body').innerText();assert.ok(text.includes(title));assert.ok(await page.locator('#hci-conversation-form').count());
   if(question||pid.endsWith('9dbc0a')||pid.endsWith('09441d'))await page.screenshot({path:join(tmp,tag+'-'+width+'-'+pid+'.png')});
   assert.deepEqual(row.errors,[]);assert.deepEqual(row.writes,[]);row.status='passed';
  }catch(e){row.status='failed';row.error=e.message.slice(0,230);console.log(pid,row.error);await page.screenshot({path:join(tmp,tag+'-'+width+'-fail.png')});process.exitCode=1;}
 }
 await page.close();
}}finally{await browser.close();writeFileSync(join(ev,tag+'.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});console.log(results.length,results.filter(r=>r.status==='passed').length);}
