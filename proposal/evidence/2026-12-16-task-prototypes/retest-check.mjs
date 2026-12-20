import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {launch,startServer,archive,client,save,file} from './fixtures.mjs';
import {verify} from './lock.mjs';
const batch='retest',report={lock:verify('retest-lock'),source:'Saved retest projects. Chrome desktop. No new calls. Input values and success criteria recorded in preflight.json before first trial.',results:{},errors:[],requests:[],builds:0};
const app=await startServer({port:0,dataRoot:resolve('code/data/studio-task-1216-'+batch),env:{},unifiedIntake:true,loadEnv:false,modelClient:{async chat(){report.requests.push('unexpected');throw Error('No generation during trial')}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const send=client(app),browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(6500);page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))report.builds++});
const get=k=>page.getByTestId('reg-'+k),idle=()=>page.locator('.studio-bp[aria-busy=false] [data-testid=reg-view]').waitFor(),shot=name=>page.screenshot({path:file('retest-'+name+'.png')});
const post=()=>page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));
const doIt=async op=>{const next=post();await get(op).click();await next;await idle()};
const refresh=async()=>{await page.reload();await idle();};
async function form(values){if(!await get('save').count())await get('new').click();for(const [k,v] of Object.entries(values)){const control=get('view').locator(`.sv-grid [name="${k}"]`);if(await control.evaluate(e=>e.tagName==='SELECT'))await control.selectOption({label:v});else await control.fill(String(v));}}
async function run(key,check){
 const first=archive(`blind-${batch}-${key}`),second=archive(`blind-${batch}-${key}-answers`),id=first.project;
 const r=report.results[key]={id,text:first.text,questions:first.questions.map(q=>q.text),answers:Object.values(second.answers),calls:first.requests.length+second.requests.length,known:first.knownTokens+second.knownTokens,clarificationMs:first.serverRoundTripMs,afterAnswerMs:second.usableMs,steps:[]};
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();
  const read=()=>send(`/api/projects/${id}/requirement-space/trials`);r.before=(await read()).worldHash;
  await check(r,read);r.after=(await read()).worldHash;r.visible=await get('view').innerText();await shot(key);console.log(key,r.core,r.secondary);
 }catch(e){r.failure=e.message.slice(0,600);r.core=false;console.log(key,r.failure);await shot(key+'-error');process.exitCode=1;}
}
try{
 await run('personal',async(r,read)=>{
  const today='2026-12-16';let n=(await read()).surface.rows.length;
  for(const [company,industry,lastContact] of [['云集','设计',today],['柏木','出版','2026-06-01']].slice(n)){
   await form({name:'王澄',company,industry,lastContact});await doIt('save');
  }
  await refresh();assert.equal((await read()).surface.rows.length,2);
  const list=await get('list').innerText();assert.ok(list.indexOf('柏木')<list.indexOf('云集'));assert.match(list,/198 天前/);assert.match(await get('elapsed').innerText(),/90天未联系 · 1/);
  r.steps.push('Two same-name people with different companies and industries persisted. Exact dates, sorted oldest first. 198 days ago marked stale.');
  r.exactIndustryFilter=!!(await get('filter').count());await get('search').fill('出版');await get('search').press('Enter');assert.doesNotMatch(await get('list').innerText(),/云集/);await shot('personal-search');await get('clear-search').click();assert.match(await get('list').innerText(),/云集/);
  r.steps.push('Text query for the industry selects the one expected person, reset returns both. Cross-field search is not an exact industry facet.');
  r.core=r.exactIndustryFilter;r.secondary='No explicit industry facet or delete control. Name search, edit and one-click date are available.';
 });
 await run('numeric',async(r,read)=>{
  let n=(await read()).surface.rows.length;
  for(const [hiveNo,inspectDate,qualifiedQty,expected] of [['A','2026-12-01',4,8],['A','2026-12-03',0,0],['B','2026-12-02',3,6]].slice(n)){
   await form({hiveNo,inspectDate,qualifiedQty,unitWeightKg:2});assert.equal(await get('computed').innerText(),expected+' 千克');await doIt('save');
  }
  await refresh();assert.equal((await read()).surface.rows.length,3);
  const latest=await get('latest').innerText();r.latest=latest;assert.match(latest,/A[\s\S]*0 千克[\s\S]*B[\s\S]*6 千克[\s\S]*该加继箱/);assert.equal(latest.match(/该加继箱/g).length,1);
  const choose=async label=>get('filter').selectOption({label});await choose('A');let list=await get('list').innerText();assert.match(list,/8 千克/);assert.match(list,/0 千克/);assert.doesNotMatch(list,/6 千克/);await choose('B');assert.doesNotMatch(await get('list').innerText(),/8 千克/);await get('filter').selectOption({index:0});
  for(const v of [4,3]){await get('threshold1').locator('summary').click();await get('threshold1').locator('input').fill(String(v));await doIt('apply-threshold1');await refresh();assert.equal((await get('latest').innerText()).includes('该加继箱'),v===3)}
  r.core=true;r.steps.push('A 8 then 0, B 6. Only B has the latest cue. Full per-object history still available. Rule 3 -> 4 -> 3 persisted.');r.secondary='No total or separate condition field. No corresponding bound or separate highlight.';
 });
 await run('shared',async(r,read)=>{
  let n=(await read()).surface.rows.length;
  if(!n)assert.doesNotMatch(await get('share').innerText(),/%/);
  for(const [door,status] of [['101','同意'],['102','反对']].slice(n)){await form({unit:'1',door,status});await doIt('save');}
  const ratio=async percent=>{assert.ok((await get('share').innerText()).includes(' / 2 · '+percent+'%'));assert.equal((await read()).surface.rows.length,2);r.steps.push(percent+'% on two rows')};
  await ratio(50);const select=page.getByLabel('试用身份',{exact:true});if(await select.inputValue()!=='role.r1#2'){const p=post();await select.selectOption('role.r1#2');await p;await idle()}
  const edit=async (door,status)=>{await get('list').getByRole('button').filter({hasText:door}).click();await get('edit').click();await form({status});await doIt('save')};
  await edit('102','同意');await ratio(100);await shot('agreement');await edit('101','待定');await refresh();await ratio(50);
  assert.match(await get('history').innerText(),/志愿者 甲/);assert.match(await get('history').innerText(),/志愿者 乙/);
  const before=(await read()).worldHash;await form({unit:'1',door:'101',status:'未联系'});await get('save').click();assert.match(await get('notice').innerText(),/已存在/);assert.equal((await read()).worldHash,before);await get('cancel').click();r.steps.push('Duplicate household rejected without a write. History has both actors.');
  r.core=true;r.secondary='No unit filter or free-text note. Actor, timestamp, breakdown and no denominator checked.';
 });
 assert.equal(report.builds,0);assert.deepEqual(report.requests,[]);assert.deepEqual(report.errors,[]);report.lockAfter=verify('retest-lock');report.total=Object.values(report.results).reduce((n,v)=>n+v.known,0);save('retest-results',report);
}finally{await browser.close();await app.close()}
