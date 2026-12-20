import {startServer,client,launch,save,file} from './fixtures.mjs';
import {join} from 'node:path';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import assert from 'node:assert/strict';
const role='同事';
const tool={kind:'register',title:'设备校准记录',item:'设备',roles:[role],create:[role],edit:[role],move:[],layout:'list',stages:['在用','已归档'],fields:[{key:'name',type:'text',label:'名称'},{key:'checked',type:'date',label:'上次校准日期',optional:true,pastOnly:true}],elapsed:{date:'checked',days:30,comparison:'gt',label:'需要校准',action:'今天已校准'},history:true};
const report={source:'One synthetic registration reply on an isolated temporary server. Automated preview and adoption, not user approval.',calls:[],checks:[],errors:[],builds:[]};
const options={port:0,dataRoot:mkdtempSync(join(tmpdir(),'aisep-change-')),env:{},unifiedIntake:true,loadEnv:false,modelClient:{async chat(m){report.calls.push(m.at(-1).content.slice(0,160));assert.equal(report.calls.length,1);return {content:JSON.stringify({tool})}}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}};
let app=await startServer(options);const browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});page.on('pageerror',e=>report.errors.push(e.message));page.setDefaultTimeout(12000);
page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))report.builds.push(r.url())});
const get=k=>page.getByTestId('reg-'+k),idle=()=>page.locator('.studio-bp[aria-busy=false] [data-testid=reg-view]').waitFor(),shot=name=>page.screenshot({path:file('amend-'+name+'.png')});
const day=n=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000-n*86400000).toISOString().slice(0,10)};
const field=k=>get('view').locator(`.sv-grid [name="${k}"]`);
const doIt=async op=>{const r=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));await get(op).click();await r;await idle()};
const composer=page.locator('#hci-conversation-form textarea[name=message]'),dialog=page.locator('dialog.studio-list-review[open]'),apply=page.getByTestId('surface-apply');
const review=async text=>{await composer.fill(text);const res=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/surface-change'));await page.locator('#hci-conversation-form .studio-send').click();const r=await res;assert.equal(r.status(),200,(await r.text()).slice(0,250));await apply.waitFor()};
const adopt=async()=>{const res=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/surface-change'));await apply.click();const r=await res;assert.equal(r.status(),200,(await r.text()).slice(0,220));await dialog.waitFor({state:'hidden'});await idle()};
try{
 const send=client(app),id=(await send('/api/projects',{title:'设备校准'})).project.id,base=`/api/projects/${id}/requirement-space`,read=()=>client(app)(base+'/trials');
 const {turn}=await send(base+'/conversation',{requestId:'turn.first',intent:'requirements',quickPrototype:true,text:'登记每台设备的上次校准日期，超过30天需要校准。'});assert.equal(turn.status,'prototype');
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();
 for(const [name,d] of [['A-6',6],['B-14',14],['C-32',32],['D-null',null]]){
  if(!await get('save').count())await get('new').click();await field('name').fill(name);await field('checked').fill(d===null?'':day(d));await doIt('save');
 }
 const start=await read(),initial=start.working.revision;assert.equal(start.surface.changes.length,4);
 await review('把提醒改成满14天。');const info=page.getByTestId('register-impact');assert.match(await info.innerText(),/1 → 2/);assert.match(await info.innerText(),/1 条未填日期/);await shot('preview');await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.equal((await read()).worldHash,start.worldHash);assert.equal((await read()).working.revision,initial);
 report.checks.push('Date impact preview with a missing date, cancel by keyboard, all four rows and history remain identical.');
 await review('把提醒改成满14天。');await adopt();await get('elapsed').filter({hasText:'满 14 天'}).waitFor();assert.match(await get('elapsed').innerText(),/需要校准 · 2/);assert.equal((await read()).worldHash,start.worldHash);
 await review('加一列可选文本「备注」。');assert.match(await dialog.innerText(),/已有记录和之前的修改记录/);await adopt();await get('list').filter({hasText:'B-14'}).waitFor();await idle();
 const state=await read(),key=state.surface.plan.fields.at(-1).key;assert.equal(state.working.revision,initial+2);assert.deepEqual(state.surface.changes,start.surface.changes.map(row=>({...row,[key]:''})));
 await get('list').getByRole('button').filter({hasText:'B-14'}).click();await get('edit').click();await field(key).fill('校准工位 3');await doIt('save');
 await page.setViewportSize({width:1440,height:900});await app.close();app=await startServer(options);await page.goto(app.baseUrl+'/?lang=en&project='+id);await idle();
 await get('list').getByRole('button').filter({hasText:'B-14'}).click();assert.match(await get('history').innerText(),/校准工位 3/);assert.match(await get('elapsed').innerText(),/At least 14 days/);
 await page.getByTestId('flow-check').locator('summary').click();assert.match(await page.getByTestId('flow-check').innerText(),/Read back the date/);assert.equal(await page.getByTestId('review-status').count(),0);await shot('reopened');
 const saved=await read();assert.equal(saved.surface.changes.length,5);assert.equal(saved.surface.rows.filter(r=>r[key]).length,1);assert.equal(saved.flowCheck.status,'passed');
 report.checks.push('Native rule and optional field adopted in two chat turns. Old and new snapshots, selected row and threshold verified after service restart, English, keyboard. No AI review on register.');
 Object.assign(report,{initial,final:saved.working.revision,entries:saved.surface.rows.length,versions:saved.surface.changes.length});assert.equal(report.calls.length,1);assert.deepEqual(report.errors,[]);assert.deepEqual(report.builds,[]);save('amend-browser',report);console.log(report);
}catch(e){await shot('debug');console.log(report,(await page.locator('body').innerText()).slice(-700));throw e}finally{await browser.close();await app.close()}
