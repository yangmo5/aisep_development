import fs from 'node:fs';import assert from 'node:assert/strict';import {launch,studio,read,file,measure,plan,locked} from './common.mjs';
const [mode,key,arm]=process.argv.slice(2);assert.ok(mode==='--live'&&['I','N'].includes(key)&&['new','repair','candidate'].includes(arm));
const initial=read(`${arm}-${key}-first.json`);assert.equal(initial.status,'prototype');const project=initial.id;
const dir=`${arm}trial`,base=file('../../../code/data/');const to=base+`/studio-freedom-${dir}-${key}`;
assert.ok(!fs.existsSync(to));fs.cpSync(base+`/studio-freedom-${arm}-${key}`,to,{recursive:true});
const a=await studio(dir,key,true),{app,model}=a,browser=await launch();const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(8000);
const url=app.baseUrl+'/?lang=zh-CN&project='+project;
const out=`${arm}-${key}-check`,proof={locked,project,copied:true,directory:a.dataDir,trialCalls:0,first:false,change:false,errors:[],steps:[],humanApprovals:0};
const chat=page.locator('textarea[name=message]:visible');const view=page.locator('.cp-visual iframe:visible');const field=i=>page.locator(`.cp-form [name=f${i}]`);
const save=()=>fs.writeFileSync(file(out+'.json'),JSON.stringify(proof,null,2));
const readRows=async()=>page.locator('.cp-row').allInnerTexts();const loaded=()=>page.locator('.studio-bp[aria-busy=false] .cp-app').waitFor();
const work=async()=>fetch(app.baseUrl+`/api/projects/${project}/requirement-space/workbench`).then(r=>r.json());
const snap=async step=>{await page.screenshot({path:file(out+'-'+step+'.png')});proof.steps.push({step,rows:await readRows(),size:page.viewportSize()});save()};
const write=async(...values)=>{const count=(await readRows()).length;for(const [i,v]of values.entries())await field(i+1).fill(String(v));if(count%2)await field(values.length).press('Enter');else await page.locator('.cp-form button[type=submit]').click();await page.locator('.cp-row').nth(count).waitFor();await loaded();};
async function graph(locator=view){await locator.waitFor();const frame=locator.contentFrame();await frame.getByText('青鸟',{exact:false}).first().waitFor();await frame.getByText('白云',{exact:false}).first().waitFor();
 return frame.locator('body').evaluate(body=>({text:body.innerText,w:body.clientWidth,scroll:body.scrollWidth,rects:[...body.querySelectorAll('*')].filter(n=>n.style.width||n.matches('.bar')).map(n=>({class:n.className,name:n.parentNode?.parentNode?.innerText?.slice(0,100),width:n.getBoundingClientRect().width,y:n.getBoundingClientRect().y}))}));}
function valid(g,sorted=false){const bars=g.rects.filter(r=>r.width>0); const names=bars.filter(r=>r.name?.includes('青鸟')&&r.name.includes('12'));const larger=bars.filter(r=>r.name?.includes('白云')&&r.name.includes('24'));return names.some(a=>larger.some(b=>Math.abs(a.width/b.width-.5)<=.025&&(!sorted||a.y>b.y)));}
const intercept=async()=>{proof.trialCalls++;throw Error('No model during trial')};model.config.fetchImpl=intercept;
let m;
try{
 await page.goto(url);await loaded();const v=await work();proof.before=v.workingDraft;assert.ok(v.collection);assert.equal((await readRows()).length,0);const t=Date.now();
 if(key==='I'){await write('青鸟',12);await write('白云',24);proof.chart=await graph();assert.ok(valid(proof.chart));}
 else{await write('显影液','-1.25');await write('定影液','0');}
 await snap('first');await page.reload();await loaded();await page.locator('.cp-row').nth(1).waitFor();await snap('reload');
 const records=await readRows();if(key==='I'){proof.reloaded=await graph();assert.ok(valid(proof.reloaded));}
 else{assert.ok(records.some(r=>r.includes('显影液')&&r.includes('-1.25'))&&records.some(r=>r.includes('定影液')&&r.includes('0.00')));}
 proof.first=true;proof.entryReloadMs=Date.now()-t;save();assert.equal(model.clients.size,0);
 m=measure({arm,key,stage:'change',...a});m.s.simulated=true;m.s.id=project;const change=plan.cases[key].change;
 await chat.fill(change);await chat.press('Enter');const apply=page.getByTestId('collection-change-apply');
 await page.waitForFunction(()=>{const d=document.querySelector('dialog.studio-list-review');return d&&(!d.querySelector('[data-testid=collection-change-apply]').hidden||!d.querySelector('[role=status]').textContent.startsWith('正在'));},undefined,{timeout:key==='I'?260000:10000});await apply.waitFor();m.s.previewMs=m.elapsed();await snap('preview');
 if(key==='I'){proof.preview=await graph(page.locator('dialog .cp-visual iframe:visible'));save();assert.ok(valid(proof.preview,true));}
 await apply.click();await page.locator('dialog.studio-list-review').waitFor({state:'detached'});await page.waitForFunction(()=>document.body.innerText.includes('r3'));await loaded();m.s.readyMs=m.elapsed();m.s.status='applied-in-simulation';const calls=m.s.events.length;
 if(key==='N'){assert.deepEqual(await readRows(),records);assert.equal(await field(3).inputValue(),'');await write('漂洗液','2.75','试样');}
 await page.setViewportSize({width:1280,height:800});await page.reload();await loaded();await page.locator('.cp-row').nth(1).waitFor();await snap('after');
 if(key==='I'){proof.changed=await graph();assert.ok(valid(proof.changed,true));assert.deepEqual(await readRows(),records);}
 else{const all=await readRows();assert.equal(all.length,3);assert.ok(records.every(x=>all.includes(x)));assert.ok(all.some(r=>r.includes('2.75')&&r.includes('漂洗液')&&r.includes('试样')));}
 proof.after=(await work()).workingDraft;assert.equal(proof.after.revision,proof.before.revision+1);assert.equal(m.s.events.length,calls);assert.equal(calls,key==='I'?1:0);assert.equal(proof.trialCalls,0);proof.change=true;
}catch(e){proof.errors.push(e.message.slice(0,260));console.log('error',proof.errors,(await page.locator('body').innerText()).slice(-430));await snap('issue');process.exitCode=1;}
finally{proof.builds=app.store.listRuns(project).filter(r=>r.scope!=='requirements_candidate_only').length;m?.finish();save();console.log(key,proof.first,proof.change,proof.chart,proof.preview);await app.close();await browser.close();}
