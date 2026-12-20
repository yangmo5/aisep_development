import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {launch,startServer,archive,client,save,file} from './fixtures.mjs';
const report={source:'Previously saved real retests reopened on current Studio. No new design, no business writes.',projects:[],errors:[],requests:[]};
const app=await startServer({port:0,dataRoot:resolve('code/data/studio-task-1216-retest'),env:{},unifiedIntake:true,loadEnv:false,modelClient:{async chat(){report.requests.push('unexpected');throw Error('No generation during trial')}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const send=client(app),browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});page.setDefaultTimeout(6000);page.on('pageerror',e=>report.errors.push(e.message));
const get=k=>page.getByTestId('reg-'+k),idle=()=>page.locator('.studio-bp[aria-busy=false] [data-testid=reg-view]').waitFor(),shot=name=>page.screenshot({path:file('post-'+name+'.png')});
try{
 for(const key of ['personal','numeric','shared']){
  const id=archive('blind-retest-'+key).project,read=()=>send(`/api/projects/${id}/requirement-space/trials`);
  const before=(await read()).worldHash;await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();const result={key,id,before};
  if(key==='personal'){
   await get('facet').selectOption({label:'行业 · 出版'});await page.reload();await idle();
   assert.doesNotMatch(await get('list').innerText(),/云集/);assert.match(await get('list').innerText(),/柏木/);result.filtered=await get('list').innerText();await shot('industry');await get('facet').selectOption({index:0});assert.match(await get('list').innerText(),/云集/);
  }else if(key==='numeric'){
   assert.equal((await get('list').innerText()).match(/该加继箱/g).length,1);
   await get('list').getByRole('button').filter({hasText:'2026-12-01'}).click();assert.match(await get('detail').innerText(),/4 × 2/);assert.match(await get('detail').innerText(),/8 千克/);
  }else{
   await get('facet').selectOption({label:'门牌 · 101'});assert.match(await get('share').innerText(),/0 \/ 1 · 0%/);await get('facet').selectOption({index:0});assert.match(await get('share').innerText(),/1 \/ 2 · 50%/);
  }
  for(const width of [1280,1440]){await page.setViewportSize({width,height:width===1280?800:900});assert.ok(await get('view').evaluate(e=>e.scrollWidth<=e.clientWidth+2),'overflow');await shot(key+'-'+width);}
  result.visible=await get('view').innerText();result.after=(await read()).worldHash;assert.equal(result.after,before);report.projects.push(result);console.log(key,'unchanged');
 }
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.requests,[]);save('post-retest',report);
}catch(e){await shot('error');throw e}finally{await browser.close();await app.close()}
