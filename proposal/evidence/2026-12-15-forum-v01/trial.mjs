// Operate only a disposable copy of the submitted short request. No new model work.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const f=name=>path.join(import.meta.dirname,name),read=name=>JSON.parse(fs.readFileSync(f(name),'utf8'));
const {id,status}=read('short.json');assert.equal(status,'prototype');
const source=f('../../../code/data/studio-forum-v01-short/projects/'+id);
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-forum-v01-'));
fs.cpSync(source,path.join(dataDir,'projects',id),{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
const {options}=readStudioConfig({overrides:{port:0,dataDir}}),app=await startServer(options);
const out={id,started:new Date().toISOString(),modelAttempts:0,steps:[],unexpected:[],errors:[],notes:'Studio desktop trial with disposable synthetic records. Only role and business commands use native trial service. No real accounts.'};
app.modelClient.chat=async()=>{out.modelAttempts++;throw Error('No model in trial')};
const base=app.baseUrl+'/api/projects/'+id+'/requirement-space/trials';
const state=async()=>{const res=await fetch(base);assert.equal(res.status,200);return res.json()};
const listCheck=process.argv.includes('--list');
const store=()=>fs.writeFileSync(f(listCheck?'list.json':'trial.json'),JSON.stringify(out,null,2)+'\n');
let browser,page;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 page=await browser.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(6500);
 page.on('pageerror',e=>out.errors.push(e.message));page.on('dialog',d=>d.dismiss());
 await page.route('**/api/**',route=>{const req=route.request();if(req.method()==='GET'||req.url()===base)return route.continue();out.unexpected.push(new URL(req.url()).pathname);return route.abort()});
 const nav=page.locator('.studio-bp-business-nav'),form=page.locator('.studio-bp form.studio-bp-form'),select=page.locator('.studio-bp-role select');
 const idle=async()=>{await page.waitForTimeout(160);await page.locator('.studio-bp[aria-busy=true]').waitFor({state:'hidden'});};
 const shot=async name=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:f('trial-'+name+'.png'),mask:[page.locator('input[name$=".credential"]')]});};
 const post=async(kind,act)=>{const pending=page.waitForResponse(r=>r.url()===base&&r.request().method()==='POST'&&r.request().postDataJSON().kind===kind);await act();const result=await pending;await idle();return {http:result.status(),body:await result.json()}};
 function log(o){out.steps.push(o);store();if(!listCheck)console.log(o);}
 async function role(v){await idle();if((await select.inputValue())===v)return;const {body}=await post('role',()=>select.selectOption(v));assert.equal(body.roleId,v||null);log({role:body.roleId});}
 async function command(name,action,values){
   await idle();await nav.locator(`[data-op-id="action.${action}"]`).click();await form.waitFor();
   for(const [key,v] of Object.entries(values)){
     const field=form.locator(`[name$=".${key}"]`);
     if(typeof v==='boolean')await field.selectOption(String(v));else await field.fill(v);
   }
   const {http,body}=await post('command',()=>form.locator('[type=submit]').click());
   const {status,before,after,reasonCodes}=body.last??{};
   log({name,action,role:body.roleId,http,status,changed:before!==after,reasonCodes,code:body.error?.code});return body;
 }
 async function browse(name,label='Browse active forum messages'){
   await idle();await nav.getByText(label,{exact:true}).first().click();await idle();
   const {body}=await post('query',()=>page.locator('.studio-bp').getByRole('button',{name:'刷新',exact:true}).first().click());
   const rows=body.last?.rows??[];
   const result=rows.map(row=>Object.fromEntries(Object.entries(row).filter(([k])=>!/(user|credential|password)/i.test(k))));
   log({name,role:body.roleId,op:body.last?.operationId,status:body.last?.status,rows:result});return result;
 }
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await nav.waitFor();await idle();
 const first=await state();out.mode=first.mode;out.roles=first.roles.map(r=>r.name);out.personaCount=first.personas?.length??0;out.working=first.working;out.operations=first.commands.map(op=>op.id);
 await role('role.member');
 if(listCheck){
   const sample={username:'list-sample',credential:randomUUID()};await command('register list author','account.register',sample);await command('login list author','account.login',sample);
   for(let n=1;n<=21;n++)await command('topic '+n,'messages.publishTopic',{messageId:'M'+String(n).padStart(2,'0'),title:'周报 '+n,body:n===7?'本周一起看星星':'本周项目进展'});
   await role('');const rows=await browse('visitor sees 21 published topics');assert.equal(rows.length,21);
   const visible=page.locator('.studio-bp-table tbody tr:visible');
   const ids=()=>visible.evaluateAll(trs=>trs.map(tr=>tr.cells[0].textContent));
   out.firstPage=await ids();await shot('list');
   const search=page.locator('.studio-bp-search');
   await search.fill('看星星');out.bodySearch=await ids();await shot('body-search');
   await search.fill('周报 19');out.titleSearch=await ids();
   await search.fill('不存在的关键字');out.noHit=await ids();
   console.log({firstPage:out.firstPage,bodySearch:out.bodySearch,titleSearch:out.titleSearch,noHit:out.noHit});
 }else{
 // Throwaway test values used only by this native trial, never stored in the evidence file.
 const demoA={username:'demo-writer',credential:randomUUID()},demoB={username:'demo-reader',credential:randomUUID()};
 await command('register A','account.register',demoA);
 await command('sign in A','account.login',demoA);
 await command('publish topic','messages.publishTopic',{messageId:'T01',title:'周五读书会',body:'大家想读哪本书？'});
 const list=await browse('member sees topic');await shot('published');
 const accountId=Object.entries(list[0]??{}).find(([k])=>/authorId/i.test(k))?.[1];
 await role('');await browse('visitor sees topic');await shot('visitor');
 await role('role.member');
 const second=await command('register B using the same member role','account.register',demoB);
 if(second.last?.status==='allowed')await command('sign in B','account.login',demoB);
 await command('try to reply from available member identity','messages.reply',{messageId:'R01',parentMessageId:'T01',body:'我想读小说。'});await shot('reply');
 await browse('after reply attempt');
 await role('role.admin');
 if(accountId){await command('disable member','admin.setAccountDisabled',{accountId,disabled:true});await command('enable member','admin.setAccountDisabled',{accountId,disabled:false});}
 await command('mark topic removed','admin.setMessageRemoved',{messageId:'T01',removed:true});
 await browse('admin sees removed record','All messages');await shot('removed');
 await role('');await browse('visitor after removal');
 await page.reload();await nav.waitFor();await idle();await browse('after refresh');
 }
 const last=await state();assert.deepEqual(first.working,last.working);
 out.workingUnchanged=true;out.engineeringRuns=app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;
 assert.equal(out.engineeringRuns,0);assert.equal(out.modelAttempts,0);assert.deepEqual(out.errors,[]);assert.deepEqual(out.unexpected,[]);out.completed=true;
}catch(e){out.failure=e.message.slice(0,550);console.error(out.failure);process.exitCode=1;}finally{await browser?.close();await app.close();out.finished=new Date().toISOString();store();}
