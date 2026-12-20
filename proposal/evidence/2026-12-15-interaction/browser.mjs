// Operate only a disposable copy of the submitted short request. No new model work.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const f=name=>path.join(import.meta.dirname,name),read=name=>JSON.parse(fs.readFileSync(f(name),'utf8'));
const {id,status}=read('../2026-12-15-forum-v01/short.json');assert.equal(status,'prototype');
const source=f('../../../code/data/studio-forum-v01-short/projects/'+id);
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-linked-'));
fs.cpSync(source,path.join(dataDir,'projects',id),{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
const {options}=readStudioConfig({overrides:{port:0,dataDir}}),app=await startServer(options);
const out={id,started:new Date().toISOString(),modelAttempts:0,steps:[],unexpected:[],errors:[],notes:'Studio desktop trial with disposable synthetic records. Only role and business commands use native trial service. No real accounts.'};
app.modelClient.chat=async()=>{out.modelAttempts++;throw Error('No model in trial')};
const base=app.baseUrl+'/api/projects/'+id+'/requirement-space/trials';
const state=async()=>{const res=await fetch(base);assert.equal(res.status,200);return res.json()};
const narrow=process.argv.includes('--narrow');
const stem=narrow?'desktop1280':'desktop1440';
const store=()=>fs.writeFileSync(f(stem+'.json'),JSON.stringify(out,null,2)+'\n');
let browser,page;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 page=await browser.newPage({viewport:narrow?{width:1280,height:800}:{width:1440,height:900},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(9500);
 page.on('pageerror',e=>out.errors.push(e.message));page.on('dialog',d=>d.dismiss());
 await page.route('**/api/**',route=>{const req=route.request();if(req.method()==='GET'||req.url()===base)return route.continue();out.unexpected.push(new URL(req.url()).pathname);return route.abort()});
 const appView=page.getByTestId('linked-records'),form=appView.locator('form'),select=page.locator('.studio-bp-role select');
 const idle=async()=>{await page.locator('.studio-bp[aria-busy=true]').waitFor({state:'hidden'});await appView.waitFor();};
 const shot=async name=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:f(stem+'-'+name+'.png'),mask:[page.locator('input[type=password]')]});};
 const post=async(kind,act)=>{const pending=page.waitForResponse(r=>r.url()===base&&r.request().method()==='POST'&&r.request().postDataJSON().kind===kind);await act();const response=await pending;const result=await response.json();assert.equal(response.status(),200,result.message);await idle();return result;};
 function log(o){out.steps.push(o);store();console.log(o.name??o.role,o.status??'');}
 async function role(v){await idle();if((await select.inputValue())===v)return;const body=await post('role',()=>select.selectOption(v));assert.equal((await select.inputValue()),v);log({role:body.roleId,person:body.participant});return body;}
 const start=async action=>{await appView.locator(`button[data-op-id="action.${action}"]`).first().click();await form.waitFor()};
 const field=key=>form.locator(`[name$=".${key}"]`);
 async function command(name,action,values,expected='allowed',already=false){
   if(!already)await start(action);
   for(const [key,v] of Object.entries(values)){
     if(typeof v==='boolean')await field(key).selectOption(String(v));else await field(key).fill(v);
   }
   assert.equal(await form.locator('input[name$=".messageId"],input[name$=".parentMessageId"],input[name$=".accountId"]').count(),0);
   const body=await post('command',()=>form.locator('[type=submit]').click());
   const {status,before,after,reasonCodes}=body.last??{};
   log({name,action,role:body.roleId,person:body.participant,status,changed:before!==after,reasonCodes});assert.equal(status,expected);return body;
 }
 const row=text=>appView.locator('.lr-row').filter({hasText:text}).first();
 const press=async text=>{const b=row(text);await b.focus();await b.press('Enter');await appView.locator('article').first().waitFor()};
 const back=async()=>appView.getByRole('button',{name:/返回列表|Back to list/}).click();
 const switchLang=async lang=>{await page.locator('#studio-language').selectOption(lang);await page.waitForURL(url=>url.searchParams.get('lang')===lang);await idle()};
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();
 const first=await state();out.working=first.working;out.check=first.flowCheck;assert.equal(first.flowCheck.status,'passed');assert.equal(first.flowCheck.scenarios.length,4);
 await shot('start');await page.getByTestId('flow-check').locator('summary').click();await shot('checks');await page.getByTestId('flow-check').locator('summary').click();
 const a='role.member',b='role.member#2',mod='role.admin';
 const demoA={username:'demo-writer',credential:randomUUID()},demoB={username:'demo-reader',credential:randomUUID()};
 await role(a);await command('甲注册','account.register',demoA);await command('甲登录','account.login',demoA);
 await start('messages.publishTopic');await field('title').fill('周五读书会');await field('body').fill('大家想读哪本书？');
 const second=await role(b);assert.deepEqual(second.inputs,{});assert.equal(await form.count(),0);
 await start('messages.publishTopic');assert.equal(await field('title').inputValue(),'');await field('title').fill('周六徒步');
 await role(a);assert.equal(await field('title').inputValue(),'周五读书会');await switchLang('en');assert.equal(await field('body').inputValue(),'大家想读哪本书？');await shot('english');
 await switchLang('zh-CN');await page.reload();await idle();assert.equal(await field('title').inputValue(),'周五读书会');
 await command('甲发布主题','messages.publishTopic',{},'allowed',true);
 await press('周五读书会');const denied=await command('同一人回复被工作版拒绝','messages.reply',{body:'试着回复自己'},'denied');
 assert.equal(denied.last.before,denied.last.after);assert.equal(await field('body').inputValue(),'试着回复自己');await shot('denied');
 await form.getByRole('button',{name:'取消'}).click();await role(b);assert.equal(await field('title').inputValue(),'周六徒步');await form.getByRole('button',{name:'取消'}).click();
 await command('乙注册','account.register',demoB);await command('乙登录','account.login',demoB);await press('周五读书会');
 const reply=await command('乙从详情回复','messages.reply',{body:'我想读小说。'});
 const table=reply.linkedRecords.tables[0],rows=table.rows;assert.equal(rows.length,2);assert.notEqual(rows[0].authorId,rows[1].authorId);assert.equal(rows[0].messageId,rows[1].parentMessageId);
 await role(a);assert.match(await appView.innerText(),/我想读小说/);await shot('thread');
 await role('');assert.equal(await appView.locator('button[data-op-id="action.messages.publishTopic"]').count(),0);await press('周五读书会');assert.equal(await appView.locator('.lr-detail button[data-op-id]').count(),0);await shot('visitor');
 await role(mod);await appView.locator('[data-query-id="query.admin.accounts"]').click();assert.equal(await appView.getByText(demoA.credential).count(),0);await press('demo-writer');
 await command('管理员从详情禁用成员','admin.setAccountDisabled',{disabled:true});await command('管理员恢复成员','admin.setAccountDisabled',{disabled:false});
 await appView.locator('[data-query-id="query.admin.messages"]').click();await press('周五读书会');await command('管理员标记移除','admin.setMessageRemoved',{removed:true});
 await role('');await page.reload();await idle();assert.doesNotMatch(await appView.innerText(),/我想读小说|周五读书会/);
 out.unfilteredOrphans=(await state()).linkedRecords.tables[0].rows.length;
 assert.equal(out.unfilteredOrphans,1);out.unlinkedWarning=await appView.getByTestId('unlinked-records').innerText();assert.match(out.unlinkedWarning,/1 条无法归入/);await shot('orphan');
 await role(mod);assert.equal(await appView.getByTestId('unlinked-records').count(),0);await command('管理员恢复主题','admin.setMessageRemoved',{removed:false});
 await role(a);await back();
 if(!narrow){
   for(let n=1;n<=20;n++)await command('新增 '+n,'messages.publishTopic',{title:'周报 '+n,body:n===7?'本周一起看星星':'本周项目进展'});
   await role('');await appView.locator('.lr-search').waitFor();const visible=appView.locator('.lr-row');assert.equal(await visible.count(),20);out.firstPage=await visible.locator('strong').allTextContents();assert.equal(out.firstPage[0],'周报 20');await shot('list');
   await appView.getByRole('button',{name:'下一页'}).click();assert.equal(await visible.count(),1);assert.match(await visible.innerText(),/周五读书会/);
   const search=appView.locator('.lr-search');for(const [text,expected] of [['周报 19','周报 19'],['看星星','周报 7'],['读小说','周五读书会'],['没有这样的内容',null]]){
     await search.fill(text);assert.equal(await visible.count(),expected?1:0);if(expected)assert.equal(await visible.locator('strong').innerText(),expected);
   }
   await search.fill('');await press('周报 20');await shot('after-search');
 }
 out.overflow=await appView.evaluate(e=>e.scrollWidth-e.clientWidth);assert.equal(out.overflow,0);
 const last=await state();assert.deepEqual(first.working,last.working);out.workingUnchanged=true;out.engineeringRuns=app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;
 assert.equal(out.engineeringRuns,0);assert.equal(out.modelAttempts,0);assert.deepEqual(out.errors,[]);assert.deepEqual(out.unexpected,[]);out.completed=true;
}catch(e){out.failure=e.message.slice(0,600);console.error(e.stack?.slice(0,950),out.errors,out.unexpected);await page?.screenshot({path:f(stem+'-failure.png'),mask:[page.locator('input[type=password]')]}).catch(()=>{});process.exitCode=1;}finally{await browser?.close();await app.close();out.finished=new Date().toISOString();store();}
