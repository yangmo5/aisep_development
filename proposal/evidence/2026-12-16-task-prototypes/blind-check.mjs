import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {launch,startServer,archive,client,save,file} from './fixtures.mjs';
import {verify} from './lock.mjs';
const batch='first',report={lock:verify(),source:'Saved first-attempt Studio projects, real desktop browser. No new live calls.',checks:[],errors:[],requests:[]};
const app=await startServer({port:0,dataRoot:resolve('code/data/studio-task-1216-'+batch),env:{},unifiedIntake:true,loadEnv:false,modelClient:{async chat(){report.requests.push('unexpected');throw Error('No generation during trial')}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const send=client(app),browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(5500);page.on('pageerror',e=>report.errors.push(e.message));
const host=page.locator('#studio-prototype'),idle=()=>page.locator('.studio-bp[aria-busy=false]').waitFor();
const go=async key=>{const id=archive('blind-first-'+key).project;await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();return ()=>send(`/api/projects/${id}/requirement-space/trials`)};
const shot=name=>page.screenshot({path:file('blind-check-'+name+'.png')});
try{
 const personal=await go('personal');const initial=await personal();const now='2026-12-16';
 const add=async(company,industry,date)=>{
  const values=['王澄',company,industry,'',date];const inputs=host.locator('.sv-grid input');
  if(!await inputs.count())await host.getByRole('button',{name:'新增联系人',exact:true}).click();assert.equal(await inputs.count(),5);for(const [i,value] of values.entries())await inputs.nth(i).fill(value);
  await host.getByRole('button',{name:'保存',exact:true}).first().click();await idle();
 };
 if(!initial.surface.rows.length)await add('云集','设计',now);if((await personal()).surface.rows.length===1)await add('柏木','出版','2026-06-01');
 await page.reload();await idle();assert.equal((await personal()).surface.rows.length,2);
 await shot('personal');report.contacts={visible:await host.innerText(),rows:(await personal()).surface.rows.length};
 const filter=host.getByLabel('按行业');await filter.selectOption({label:'出版'});report.contacts.filtered=await host.innerText();await shot('filter');await filter.selectOption({index:0});
 report.checks.push('Two same-name contacts persisted, test industry filter and chronological display');
 const numeric=await go('numeric');const inputs=host.locator('.cp-form :is(input,textarea)');
 if(!(await numeric()).history.length){
  for(const [i,value] of ['A','2026-12-01','第一次检查'].entries())await inputs.nth(i).fill(value);
  await host.getByRole('button',{name:'添加检查记录',exact:true}).first().click();await idle();
 }
 report.numeric={visible:await host.innerText(),fields:await inputs.evaluateAll(nodes=>nodes.map(e=>[e.parentElement.innerText,e.type,e.required,e.value]))};await shot('numeric');report.checks.push('Tried recording without manually entering the expected computed result');
 const shared=archive('blind-first-shared-answers');report.shared={status:shared.turn.status,stopped:shared.stopped,requests:shared.requests.length+1,code:shared.turn.code};
 assert.deepEqual(report.requests,[]);assert.deepEqual(report.errors,[]);save('blind-check',report);console.log(report.contacts,report.numeric);
}catch(e){console.log((await host.innerText()).slice(0,400));await shot('debug');throw e}finally{await browser.close();await app.close()}
