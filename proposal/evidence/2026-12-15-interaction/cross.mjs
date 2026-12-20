// Operate only a disposable copy of the submitted short request. No new model work.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const f=name=>path.join(import.meta.dirname,name),read=name=>JSON.parse(fs.readFileSync(f(name),'utf8'));
const id='p_20261214_4c015d';
const source=f('../../../code/data/studio-semantics-20261214/projects/'+id);
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-linked-'));
fs.cpSync(source,path.join(dataDir,'projects',id),{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
const {options}=readStudioConfig({overrides:{port:0,dataDir}}),app=await startServer(options);
const out={id,started:new Date().toISOString(),modelAttempts:0,steps:[],unexpected:[],errors:[],notes:'Studio desktop trial with disposable synthetic records. Only role and business commands use native trial service. No real accounts.'};
const previousRuns=app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').map(r=>r.id);out.previousRuns=previousRuns.length;
app.modelClient.chat=async()=>{out.modelAttempts++;throw Error('No model in trial')};
const base=app.baseUrl+'/api/projects/'+id+'/requirement-space/trials';
const state=async()=>{const res=await fetch(base);assert.equal(res.status,200);return res.json()};
const stem='cross',narrow=false;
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
 const first=await state();out.working=first.working;
 assert.equal(first.flowCheck.status,'passed');assert.equal(first.linkedRecords.tables[0].related.length,1);
 await command('创建主记录','topic.create',{title:'独立分表试用',body:'周五一起排练。',authorName:'林同学'});
 await press('独立分表试用');await appView.locator('.lr-sub').waitFor();
 await start('reply.post');assert.equal(await field('topicId').count()+await field('replyId').count(),0);
 await command('关联新增','reply.post',{authorName:'陈同学',body:'我会带上吉他。'},'allowed',true);
 await appView.getByText('我会带上吉他。').waitFor();await shot('reply');
 await role('role.moderator');await press('独立分表试用');await appView.getByText('我会带上吉他。').waitFor();
 await start('reply.hide');assert.equal(await field('replyId').count(),0);
 await command('从子记录执行操作','reply.hide',{},'allowed',true);await appView.locator('.lr-sub').waitFor();
 assert.doesNotMatch(await appView.innerText(),/我会带上吉他/);await shot('hidden');
 const now=await state();
 const table=now.linkedRecords.tables[0],key=JSON.stringify(table.rows.find(r=>r.title==='独立分表试用')[table.key]);
 const detail=async changes=>fetch(base+'?'+new URLSearchParams({table:table.queryId,revision:now.revision,version:now.version,key,...changes}));
 const details=await (await detail({})).json();assert.equal(details.related[0].rows.length,0);
 assert.equal((await detail({revision:now.revision-1})).status,409);
 assert.equal((await detail({key:'"missing"'})).status,409);assert.equal((await state()).revision,now.revision);
 out.detail={stale:409,missing:409,rowsAfterHide:0,noWrites:true};
 out.overflow=await appView.evaluate(e=>e.scrollWidth-e.clientWidth);assert.equal(out.overflow,0);
 const last=await state();assert.deepEqual(first.working,last.working);out.workingUnchanged=true;const afterRuns=app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').map(r=>r.id);assert.deepEqual(afterRuns,previousRuns);out.engineeringRuns=afterRuns.length-previousRuns.length;
 assert.equal(out.engineeringRuns,0);assert.equal(out.modelAttempts,0);assert.deepEqual(out.errors,[]);assert.deepEqual(out.unexpected,[]);out.completed=true;
}catch(e){out.failure=e.message.slice(0,600);console.error(e.stack?.slice(0,950),out.errors,out.unexpected);await page?.screenshot({path:f(stem+'-failure.png'),mask:[page.locator('input[type=password]')]}).catch(()=>{});process.exitCode=1;}finally{await browser?.close();await app.close();out.finished=new Date().toISOString();store();}
