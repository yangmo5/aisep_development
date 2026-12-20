// Synthetic copies. By default open and close only. In the separate criteria run,
// request a local draft only after checking the read-only round trip.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,cpSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=resolve(import.meta.dirname,'../../..'),out=join(root,'proposal/evidence/2026-12-20-audience'),tmp=join(root,'tmp/audience');
const [tag,size='1280',group='all',mode='inspect']=process.argv.slice(2);assert.match(tag,/^\w+$/);assert.ok(['1280','1440'].includes(size));
const load=n=>JSON.parse(readFileSync(join(out,n+'.json'),'utf8'));
const examples=[['corrected-review',['访客','管理员','提交留言','公开留言','可查看状态为「已公开」','试用核对']],['release-handler',['员工','维修员','另一位维修员看不到']],['release-team',['员工','维修员','另一位维修员也能']],['cold-quota',['组织者','活动','登记记录','剩余名额','暂未核实']]];
assert.ok(['inspect','criteria'].includes(mode));
const results=[];const browser=await chromium.launch({channel:process.env.AISEP_TEST_BROWSER||'chrome'});
try{for(const [source,expected] of examples){
 if(group!=='all'&&source!==group)continue;
 const {pid}=load(source),dataRoot=mkdtempSync(join(tmp,'review-'));
 cpSync(join(tmp,source,'projects',pid),join(dataRoot,'projects',pid),{recursive:true});
 const row={source,size,calls:0,approvals:0,writes:[],errors:[],expected};results.push(row);
 const app=await startServer({...readStudioConfig({root:join(root,'code')}).options,dataRoot,port:0,enableTitleGeneration:false,modelClient:{async chat(){row.calls++;throw Error('Unexpected model call');}}});
 const page=await browser.newPage({viewport:{width:+size,height:size==='1440'?900:800}});page.setDefaultTimeout(12000);
 const endpoint=app.baseUrl+'/api/projects/'+pid+'/requirement-space/trials';
 const read=async()=>{const r=await fetch(endpoint);assert.equal(r.status,200);const t=await r.json();return {hash:t.working.hash,revision:t.working.revision,world:t.worldHash,trial:t.revision,contract:t.contract.hash};};
 page.on('pageerror',e=>row.errors.push(e.message));
 try{
  await page.goto(app.baseUrl+'/?project='+pid);const view=page.locator('.lr-app');await view.waitFor();
  await page.getByTestId('project-understanding').waitFor();
  if(source==='corrected-review'){
   await view.locator('.lr-actions button.primary').first().click();const form=view.locator('form');
   await form.locator('input[type=text],textarea').first().fill('仅作试填的内容_210');
   await form.locator('[type=submit]').click();await form.waitFor({state:'hidden'});
   await view.getByText('已提交',{exact:true}).waitFor();
  }
  const open=page.getByTestId('studio-review-open');await open.waitFor();
  row.before=await read();page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))row.writes.push(new URL(r.url()).pathname);});
  await open.press('Enter');const panel=page.getByTestId('prototype-flow');await panel.waitFor();
  row.review=await panel.innerText();await page.screenshot({path:join(tmp,tag+'-'+source+'.png')});
  await page.getByTestId('studio-review-close').click();await view.waitFor();row.after=await read();
  assert.deepEqual(row.after,row.before);assert.deepEqual(row.errors,[]);assert.deepEqual(row.writes,[]);assert.equal(row.calls,0);
  assert.ok(!/仅作试填的内容_210|已确认需求|正式验收通过/u.test(row.review));
  row.missing=expected.filter(word=>!row.review.includes(word));assert.deepEqual(row.missing,[]);
  assert.ok(row.review.includes('试用记录')&&row.review.includes('确认'));
  if(mode==='criteria'){
   row.readOnlyWrites=[...row.writes];row.mode=mode;
   const actions=[];page.on('request',r=>{if(r.method()==='POST')actions.push(r.postDataJSON().action);});
   await open.click();await page.getByRole('button',{name:'按原型整理验收条件',exact:true}).click();
   const draft=page.locator('.process-criteria textarea');await draft.first().waitFor();
   row.draft=await draft.evaluateAll(fields=>fields.map(f=>f.value));row.actions=actions;const text=row.draft.join('\n');
   assert.deepEqual(actions,['suggest-process-review']);assert.equal(row.calls,0);assert.deepEqual(row.errors,[]);
   assert.doesNotMatch(text,/仅作试填的内容_210|试用核对|已确认需求|正式验收通过/);
   if(source==='corrected-review'){assert.match(text,/访客可查看状态为「已公开」的记录/);assert.match(text,/管理员可查看状态为「待审核」或状态为「已公开」的记录/);}
   if(source==='release-handler'){assert.match(text,/维修员可查看本人经手或状态为「待结单」的记录/);assert.doesNotMatch(text,/维修员可查看全部记录/);}
   if(source==='release-team'){assert.match(text,/维修员可查看全部记录/);assert.doesNotMatch(text,/本人经手/);}
   if(source==='cold-quota')assert.match(text,/剩余名额 = 剩余名额 − 登记人数/);
   row.drafted=await read();assert.equal(row.drafted.world,row.before.world);
   await page.screenshot({path:join(tmp,tag+'-'+source+'-criteria.png')});
   await page.getByTestId('studio-review-close').click();await view.waitFor();await page.reload();await view.waitFor();
   if(source==='corrected-review'){
    row.returned=await view.innerText();assert.ok(!row.returned.includes('仅作试填的内容_210'));assert.match(row.returned,/已提交/);
   }
   await page.getByTestId('studio-review-open').click();await draft.first().waitFor();
   assert.deepEqual(await draft.evaluateAll(fields=>fields.map(f=>f.value)),row.draft);assert.deepEqual(actions,['suggest-process-review']);
   row.reopened=await read();assert.deepEqual(row.reopened,row.drafted);
   row.restored=true;assert.equal(row.calls,0);assert.deepEqual(row.errors,[]);
  }
  row.status='passed';
 }catch(e){row.status='failed';row.failure=e.message.slice(0,260);process.exitCode=1;}
 finally{console.log(source,row.status,row.failure??'',row.review?.slice(0,220));await page.close();await app.close();}
}}finally{await browser.close();assert.ok(results.length);writeFileSync(join(out,tag+'.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});}
