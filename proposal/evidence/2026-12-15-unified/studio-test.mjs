import {launch,open,plan,file,read,dataDir,meter} from './kit.mjs';import fs from 'node:fs';import assert from 'node:assert/strict';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const [arm='dev1',keys='AE',tag='dev',variant='simulated']=process.argv.slice(2),real=variant==='--live';const browser=await launch();
try{for(const key of keys){const initial=read(`${arm}-${key}-0.json`);if(initial.status!=='prototype')continue;
const logical='LAB'.includes(key)?'L':'R',target=`trial-${tag}`,label=`${tag}-${key}`,id=initial.id;const dir=a=>file('../../../code/'+dataDir(a,key));
assert.ok(!fs.existsSync(dir(target)));fs.cpSync(dir(arm),dir(target),{recursive:true});const project=dir(target)+'/projects/'+id;
const {app,model}=await open(target,key);let m=null,phase=0;
const proof={arm,key,id,simulatedAdoption:true,liveModel:real,steps:[],errors:[],unexpected:0};const save=()=>fs.writeFileSync(file(label+'.json'),JSON.stringify(proof,null,2));
// Some provider selections capture fetchImpl at construction. Always retain a stable forwarding function.
let activeFetch;const blocked=()=>{proof.unexpected++;throw Error('No model request during use')};
const block=()=>{activeFetch=blocked};block();model.config.fetchImpl=(...args)=>activeFetch(...args);
const stageMeter={config:{set fetchImpl(fn){activeFetch=fn;}}};
const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(5000);page.on('pageerror',e=>proof.errors.push(String(e).slice(0,170)));
const pane=page.locator('.studio-bp'),row=pane.locator('.lr-row'),button=name=>pane.getByRole('button',{name,exact:true});
const load=async()=>{await page.locator('.studio-bp[aria-busy=false] .lr-body').waitFor()};
const snap=async name=>{await page.screenshot({path:file(`${label}-${name}.png`)});proof.steps.push({name,phase,text:await pane.innerText(),viewport:page.viewportSize()});save()};
const back=async()=>{if(await button('← 返回列表').count()){await button('← 返回列表').click();await load()}};
const select=async name=>{const picker=pane.locator('select[aria-label="试用角色"]');if(await picker.locator('option:checked').innerText()===name)return;await picker.selectOption({label:name});await load();await page.waitForTimeout(120);await back()};
const action=async(op,value)=>{await pane.locator(`button[data-op-id="action.work.${op}"]`).first().click();const form=pane.locator('.lr-form:visible');const fields=form.locator(':is(input,textarea):visible');await form.waitFor();if(value){assert.equal(await fields.count(),1);await fields.fill(value);if(value==='春'||value==='夏')await fields.press('Enter');else await form.locator('[type=submit]').click();}else await form.locator('[type=submit]').click();await form.waitFor({state:'detached'});await load()};
const keysNow=()=>row.evaluateAll(nodes=>nodes.map(n=>n.dataset.rowKey));const openRow=async key=>{await pane.locator(`[data-row-key="${key}"]`).click();await pane.locator('article .lr-title').first().waitFor()};
const assignments=new Map();const checkL=async(counts=false,sorted=false)=>{await load();await back();await row.nth(1).waitFor();const ids=await keysNow();assert.equal(ids.length,2);assert.notEqual(ids[0],ids[1]);if(sorted)assert.ok(assignments.get(ids[0]).length>assignments.get(ids[1]).length);
 await snap(`list${phase}-${assignments.get(ids[0]).length}`);
 for(const k of ids){const expected=assignments.get(k);const item=pane.locator(`[data-row-key="${k}"]`);if(counts)assert.ok((await item.locator('.lr-count').innerText()).endsWith('· '+expected.length));else assert.equal(await item.locator('.lr-count').count(),0);await openRow(k);const children=pane.locator('.lr-child');await children.nth(expected.length-1).waitFor();const actual=await children.allInnerTexts();assert.equal(actual.length,expected.length);assert.ok(expected.every(x=>actual.some(v=>v.endsWith(x))));await snap(`detail${phase}-${expected.length}`);await back()}
};
let claimed,free;
const checkR=async()=>{await load();await back();await select('访客');const toggle=pane.getByTestId('list-filter-toggle');await snap('visitor'+phase);assert.equal(await row.count(),phase?1:2);assert.equal(await pane.locator('button[data-op-id]').count(),0);assert.ok((await keysNow()).includes(free));await openRow(free);assert.equal(await pane.locator('button[data-op-id]').count(),0);await back();
 const data=readPrototypeTrial(project);const [table]=data.linkedRecords.tables;assert.equal(table.rows.length,phase===2?1:2);assert.equal(table.links.length+table.create.length,0);assert.ok(!data.history.some(e=>e.roleId!==data.roleId));
 // Read the underlying RDL query separately, on an isolated copy, including a denied write.
 const test=fs.mkdtempSync(file('../../../tmp/oracle-'));fs.cpSync(project,test,{recursive:true});const run=body=>{const v=readPrototypeTrial(test);return updatePrototypeTrial(test,{}, {requestId:crypto.randomUUID(),expectedRevision:v.revision,version:v.version,...body})};
 const query=run({kind:'query',queryId:table.queryId,input:{}});assert.equal(query.last.status,'allowed');const visible=query.last.rows.map(r=>r.id);assert.equal(visible.length,phase===2?1:2);if(phase===2)assert.deepEqual(visible,[free]);const deny=run({kind:'command',actionId:'action.work.set0flag1',input:{'set0flag1.id':free}});assert.equal(deny.last.status,'denied');assert.equal(deny.worldHash,query.worldHash);proof.steps.push({phase,visible,rejected:deny.last.status,noChange:true});
 if(phase===1){await toggle.click();assert.equal(await row.count(),2);await snap('all1');await toggle.click()}else assert.equal(await toggle.count(),0);
 await select('值班员');assert.equal(await row.count(),2);const rows=readPrototypeTrial(project).linkedRecords.tables[0].rows;assert.deepEqual(rows.filter(r=>r.flag1).map(r=>r.id),[claimed]);await snap('staff'+phase);
};
try{await page.goto(`${app.baseUrl}/?lang=zh-CN&project=${id}`);await load();const start=Date.now();assert.equal(await row.count(),0);
 if(logical==='L'){
 for(const names of [['春'],['夏','秋']]){await action('add0','东厅');proof.firstActionMs??=Date.now()-start;const k=(await keysNow()).find(k=>!assignments.has(k));assignments.set(k,names);await openRow(k);for(const name of names)await action('add1',name);await back()}
 await page.reload();await checkL(key==='B',key==='B');
 }else{await select('值班员');await action('add0','雨伞');proof.firstActionMs=Date.now()-start;claimed=(await keysNow())[0];await action('add0','雨伞');free=(await keysNow()).find(k=>k!==claimed);await openRow(claimed);await action('set0flag1');await back();await page.reload();await checkR()}
 proof.initialPass=true;proof.initialTrialMs=Date.now()-start;save();
 for(phase=1;phase<=(key==='B'?0:2);phase++){
  const text=plan.cases[logical][phase];await page.setViewportSize(phase===1?{width:1280,height:800}:{width:1440,height:900});const chat=page.locator('textarea[name=message]:visible');await chat.fill(text);const before=readPrototypeTrial(project);
  if(real){m=meter(stageMeter,tag,logical,phase);Object.assign(m.report,{id,simulatedAdoption:true})}
  else model.chat=async()=>({content:JSON.stringify(logical==='L'?{child:'query.work.q1',order:'desc'}:{column:'flag1',roleId:before.roles.find(r=>r.name==='访客').id,value:false})});
  const started=Date.now();const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/linked-display'),{timeout:250000});await chat.press('Enter');const res=await response;const body=await res.json();if(real)assert.equal(m.report.total,body.usage?.total_tokens??0);if(!res.ok())throw Error(JSON.stringify(body).slice(0,290));const apply=page.getByTestId('collection-change-apply');await apply.waitFor();const previewMs=Date.now()-started;const preview=await page.locator('dialog.studio-list-review').innerText();proof.steps.push({phase,preview,rule:body.rule,previewMs});await snap('preview'+phase);assert.equal(readPrototypeTrial(project).version,before.version);assert.equal(readPrototypeTrial(project).worldHash,before.worldHash);
  if(real){m.report.previewMs=previewMs;m.report.rule=body.rule;block()}
  await apply.click();await page.locator('dialog.studio-list-review').waitFor({state:'detached'});await load();await page.waitForTimeout(200);
  const next=readPrototypeTrial(project);assert.notEqual(next.version,before.version);assert.equal(next.worldHash,before.worldHash);
  if(real){m.report.readyMs=Date.now()-started;m.report.status='adopted-in-simulation';m.finish();m=null}
  await page.reload();await load();if(logical==='R')await checkR();else{await checkL(true,phase===2);if(phase===2){const small=[...assignments].find(([,v])=>v.length===1)[0];await openRow(small);for(const name of ['冬','雨']){await action('add1',name);assignments.get(small).push(name)}await back();await page.reload();await checkL(true,true)}}
  proof['change'+phase]=true;save();
 }
 proof.builds=app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;assert.equal(proof.builds,0);assert.equal(proof.unexpected,0);proof.pass=true;console.log(key,'pass',proof.initialTrialMs);
}catch(e){proof.errors.push(e.stack.slice(0,520));console.log(key,phase,e.stack.slice(0,370),(await page.locator('body').innerText()).slice(-330));await page.screenshot({path:file(label+'-error.png')});process.exitCode=1;}
finally{m?.finish();save();await page.close();await app.close()}
}}finally{await browser.close()}

