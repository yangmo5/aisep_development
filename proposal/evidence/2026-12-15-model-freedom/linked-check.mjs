import assert from 'node:assert/strict';import fs from 'node:fs';import {file,read,plan,studio,launch,measure,locked} from './common.mjs';
const arm=process.argv[2]??'candidate';assert.match(arm,/^candidate\w*$/);
const key='L',initial=read('candidate-L-first.json');assert.equal(initial.prompt,'linked-list/1');assert.equal(initial.locked,locked);
const label=arm+'-L-check',to=file('../../../code/data/studio-freedom-'+arm+'trial-L');assert.ok(!fs.existsSync(to));fs.cpSync(file('../../../code/'+initial.dataDir),to,{recursive:true});
const a=await studio(arm+'trial',key,true),{app,model}=a;const browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(6700);
const proof={locked,project:initial.id,steps:[],directory:a.dataDir,first:false,change:false,trialCalls:0,humanApprovals:0,errors:[],details:0};
let m;const save=()=>fs.writeFileSync(file(label+'.json'),JSON.stringify(proof,null,2));
model.config.fetchImpl=async()=>{proof.trialCalls++;throw Error('No model in this test')};
page.on('pageerror',err=>proof.errors.push(err.message));page.on('request',r=>{if(r.url().includes('/detail?'))proof.details++;});
const snap=async step=>{await page.screenshot({path:file(`${label}-${step}.png`)});proof.steps.push({step,ui:await page.locator('.lr-app').innerText(),viewport:page.viewportSize()});save();};
const row=name=>page.locator('.lr-row').filter({hasText:name});const back=()=>page.getByRole('button',{name:'← 返回列表',exact:true}).click();
const load=()=>page.locator('.studio-bp[aria-busy=false] .lr-app').waitFor();
async function add(kind,value,keyboard){await page.locator(`button[data-op-id="action.linked.${kind}"]`).click();const input=page.locator('.lr-form :is(input,textarea):visible');assert.equal(await input.count(),1);await input.fill(value);if(keyboard)await input.press('Enter');else await page.locator('.lr-form button[type=submit]').click();await page.locator('.lr-form').waitFor({state:'detached'});await load();await page.locator('.lr-body').getByText(value,{exact:false}).first().waitFor();}
async function check(step,withCounts=false){await load();const list=page.locator('.lr-row');await list.nth(1).waitFor();assert.equal(await list.count(),2);await snap(step+'-list');
 for(const [name,items] of [['东厅',['春','夏']],['西厅',['秋']]]){
  if(withCounts)assert.equal(await row(name).locator('.lr-count').innerText(),'参展作品 · '+items.length);
  await row(name).click();await page.locator('.lr-child').nth(items.length-1).waitFor();const actual=await page.locator('.lr-child').allInnerTexts();assert.equal(actual.length,items.length);for(const item of items)assert.ok(actual.some(v=>v.endsWith(item)));await snap(step+(items.length===2?'-east':'-west'));await back();
 }}
try{await page.goto(`${app.baseUrl}/?lang=zh-CN&project=${initial.id}`);await load();assert.equal(await page.locator('.lr-row').count(),0);
 await add('parent','东厅',false);await add('parent','西厅',true);await row('东厅').click();await add('child','春',true);await add('child','夏',false);await back();await row('西厅').click();await add('child','秋',true);await back();
 await check('before');await page.reload();await check('refresh');proof.first=true;save();assert.equal(model.clients.size,0);
 m=measure({arm,key,...a,stage:'change'});m.s.simulated=true;m.s.id=initial.id;const chat=page.locator('textarea[name=message]:visible');await chat.fill(plan.cases[key].change);await chat.press('Enter');const apply=page.getByTestId('collection-change-apply');await apply.waitFor();m.s.previewMs=m.elapsed();await snap('preview');assert.equal(await page.locator('.lr-count').count(),0);
 const details=proof.details;await apply.click();await page.locator('dialog.studio-list-review').waitFor({state:'detached'});await page.locator('.lr-count').nth(1).waitFor();await load();m.s.readyMs=m.elapsed();m.s.status='applied-in-simulation';assert.equal(proof.details,details);await check('applied',true);
 await page.setViewportSize({width:1280,height:800});await page.reload();await check('after',true);assert.equal(m.s.events.length,0);assert.equal(proof.trialCalls,0);assert.deepEqual(proof.errors,[]);proof.change=true;
}catch(e){proof.errors.push(e.message.slice(0,350));console.log(e.message.slice(0,300),(await page.locator('body').innerText()).slice(-500));await page.screenshot({path:file(label+'-error.png')});process.exitCode=1;}
finally{proof.builds=app.store.listRuns(initial.id).filter(r=>r.scope!=='requirements_candidate_only').length;m?.finish();save();console.log(proof.first,proof.change,proof.errors);await app.close();await browser.close();}
