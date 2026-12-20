import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startServer,client,launch,file,save,archive} from './fixtures.mjs';
const role='协作人',base={kind:'register',roles:[role],create:[role],edit:[role],move:[],layout:'list',stages:['待核对','已完成']};
const f=(key,label,type='text',extra={})=>({key,label,type,...extra});
const area={...base,title:'物料核算',item:'订单',fields:[f('ref','名称'),f('len','长','decimal',{digits:2,min:0.01}),f('width','宽','decimal',{digits:2,min:0.01}),f('layers','层数','integer',{min:1}),f('day','上次核对','date',{pastOnly:true})],calculation:{label:'面积',formula:'len * width * layers / 10000',digits:2,unit:'平方米'},elapsed:{date:'day',comparison:'gte',days:7,label:'请核对',action:'已核对'}};
const rounds={...base,title:'来访登记',item:'场馆',fields:[f('title','名称')],stages:['待查','完成'],move:[role],log:{action:'记录到访',item:'到访',roles:[role],oncePerDay:true}};
const catalog=archive('blind-fresh-catalog');
const replies=[catalog.requests[0].answer,JSON.stringify({tool:area}),JSON.stringify({tool:rounds})];
const report={source:'Replayed archived first list response, then two novel synthetic responses to test editable data through the production UI. No live calls.',checks:[],errors:[],requests:[]};
const app=await startServer({port:0,dataRoot:mkdtempSync(join(tmpdir(),'aisep-retest-')),env:{},unifiedIntake:true,loadEnv:false,modelClient:{async chat(messages){report.requests.push(messages.at(-1).content.slice(0,130));assert.ok(replies.length);return {content:replies.shift()}}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'}),send=client(app);
page.on('pageerror',e=>report.errors.push(e.message));page.setDefaultTimeout(6000);
const host=page.locator('#studio-prototype'),get=k=>page.getByTestId('reg-'+k),idle=()=>page.locator('.studio-bp[aria-busy=false]').waitFor(),shot=name=>page.screenshot({path:file('fresh-replay-'+name+'.png')});
let id;const read=()=>send(`/api/projects/${id}/requirement-space/trials`);
const input=k=>get('view').locator(`.sv-grid [name="${k}"]`);
const waitTurn=()=>page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'));
async function open(text){
 if(id)await page.locator('.project-sidebar-new').click();else await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(text);const r=waitTurn();await page.getByTestId('studio-start-submit').click();
 const res=await r;id=res.url().split('/api/projects/')[1].split('/')[0];assert.equal((await res.json()).turn.status,'prototype');await idle();assert.equal((await read()).flowCheck.status,'passed');
}
const after=async click=>{const r=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));await click();await r;await idle()};
const doIt=op=>after(()=>get(op).click());
async function form(values){if(!await get('save').count())await get('new').click();for(const [k,v] of Object.entries(values))await input(k).fill(String(v));}
const day=n=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000-n*86400000).toISOString().slice(0,10)};
const changeLanguage=async lang=>{await page.goto(app.baseUrl+'/?lang='+lang+'&project='+id);await idle()};
const fit=async()=>assert.ok(await host.evaluate(e=>e.scrollWidth<=e.clientWidth+2));
try{
 await open(catalog.text);const entries=host.locator('.cp-rows .cp-row'),controls=host.locator('.cp-form :is(input,textarea)');assert.equal(await controls.count(),4);
 for(const row of [['P-1','20×30 cm','N1','1.5'],['P-2','10×20 cm','N2','2'],['P-3','15×20 cm','N3','12']]){
  for(const [i,v] of row.entries())await controls.nth(i).fill(v);
  await after(()=>host.getByRole('button',{name:'添加纸样',exact:true}).click());
 }
 await page.reload();await idle();await entries.nth(2).waitFor();const chips=page.getByTestId('collection-filter'),pick=value=>chips.getByRole('button',{name:value,exact:true});
 const before=await read();assert.equal(await host.locator('iframe').count(),0);await pick('2').press('Space');assert.equal(await entries.count(),1);assert.match(await entries.innerText(),/P-2/);
 await pick('1.5').click();assert.equal(await entries.count(),2);await host.locator('.cp-search input').fill('P-1');assert.equal(await entries.count(),1);await fit();await shot('catalog');
 await host.locator('.cp-search input').fill('');await pick('全部').click();assert.equal(await entries.count(),3);assert.equal((await read()).worldHash,before.worldHash);assert.equal(report.requests.length,1);
 report.checks.push('Archived answer. Single native list. 2 excludes 12, keyboard, multi-select, name intersection, reset. No secondary view request.');
 await open('把几批物料的长和宽乘层数计算面积，七天没核对就提示。');
 for(const [ref,len,n,expected] of [['A','120.50',6,'1.81'],['B','120.00',7,'1.8']]){
  await form({ref,len,width:50,layers:3,day:day(n)});assert.equal(await get('computed').innerText(),expected+' 平方米');await doIt('save');
 }
 assert.match(await get('elapsed').innerText(),/请核对 · 1/);await fit();await shot('area');const stable=(await read()).worldHash;
 await get('edit').click();await input('width').fill('0');await get('save').click();assert.equal((await read()).worldHash,stable);assert.equal(await input('width').inputValue(),'0');await get('cancel').click();await doIt('touch');
 await changeLanguage('en');assert.match(await get('elapsed').innerText(),/请核对 · 0/);assert.match(await get('list').innerText(),/1\.81 平方米/);await changeLanguage('zh-CN');
 report.checks.push('Synthetic. Three input arithmetic, decimal places and 6/7-day boundary, invalid zero keeps data, update date and reopen in English.');
 await page.setViewportSize({width:1440,height:900});await open('两位协作人分别记录到访，每个场馆每天一次。');
 for(let i=0;i<2;i++){await form({title:'同名场馆'});await doIt('save')}
 const list=get('list').getByRole('button'),date=get('log').locator('input');assert.equal(await list.count(),2);
 await list.first().click();await date.fill(day(2));await doIt('log-submit');await page.getByLabel('试用身份',{exact:true}).selectOption('role.r1#2');await idle();
 await list.filter({hasText:'到访 · 1'}).click();const state=await read();await date.fill(day(2));await get('log-submit').click();assert.match(await get('notice').innerText(),/当天已有/);assert.equal((await read()).worldHash,state.worldHash);assert.equal(await date.inputValue(),day(2));
 await date.fill(day(1));await doIt('log-submit');assert.match(await get('log').innerText(),/到访 · 2/);await fit();await shot('entries');
 await list.filter({hasText:'到访 · 0'}).click();await doIt('move');await page.reload();await idle();assert.equal(await list.filter({hasText:'到访 · 0'}).filter({hasText:'完成'}).count(),1);assert.equal(await list.filter({hasText:'到访 · 2'}).filter({hasText:'待查'}).count(),1);
 const {events}= (await read()).surface;assert.equal(new Set(events.map(e=>e.actor)).size,2);assert.equal(new Set(events.map(e=>e.record)).size,1);
 report.checks.push('Synthetic. Same labels, two actors, once per day rejection preserves existing record, independent status and count persist.');
 assert.equal(report.requests.length,3);assert.deepEqual(report.errors,[]);save('fresh-replay',report);console.log(report.checks);
}catch(e){await shot('debug');console.log(report,(await page.locator('body').innerText()).slice(-550));throw e}finally{await browser.close();await app.close()}
