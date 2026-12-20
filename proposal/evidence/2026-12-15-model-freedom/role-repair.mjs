import {file,read,measure,studio,launch,plan} from './common.mjs';import assert from 'node:assert/strict';import fs from 'node:fs';
const key='R',arm='repair',id=read('new-R-first.json').id;const mode=process.argv[2];assert.ok(['--live','--replay'].includes(mode));
const live=mode==='--live',group=live?'repair':'replay';const to=file(`../../../code/data/studio-freedom-${group}-R`);
if(!fs.existsSync(to))fs.cpSync(file('../../../code/data/studio-freedom-newtrial-R'),to,{recursive:true});
const a=await studio(group,key,true),{app,model}=a,browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(9500);
const m=live?measure({arm,key,stage:'change',...a}):null,report={id,mode,trialCalls:0,steps:[],errors:[],simulated:true};const output=group+'-R-check';
const saved=model.config.fetchImpl;let count=0;
model.config.fetchImpl=async(url,init)=>{const b=JSON.parse(init.body);assert.equal(b.max_tokens,4096);assert.ok(!init.body.includes('红伞')&&!init.body.includes('手套'));assert.equal(++count,1);if(live)return saved(url,init);
 const reply=fs.readFileSync(file('repair-R-change-1.txt'),'utf8');return new Response(JSON.stringify({choices:[{message:{role:'assistant',content:reply},finish_reason:'stop'}],usage:read('repair-R-change.json').events[0].usage}),{headers:{'content-type':'application/json'}})};
const pane=page.locator('.studio-bp'),role=pane.locator('select[aria-label="试用角色"]');const wait=()=>page.locator('.studio-bp[aria-busy=false] .lr-body').waitFor();
const snap=async name=>{report.steps.push({name,text:await pane.innerText()});await page.screenshot({path:file(output+'-'+name+'.png')});};
const select=async label=>{await role.selectOption({label});await page.waitForFunction(x=>document.querySelector('.studio-bp[aria-busy=false] select')?.selectedOptions[0]?.textContent===x,label);await wait()};
try{
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await wait();assert.equal(count,0);
 const chat=page.locator('textarea[name=message]:visible');await chat.fill(plan.cases.R.change);
 const pending=page.waitForResponse(r=>r.url().endsWith('/linked-display'),{timeout:88000});await chat.press('Enter');const res=await pending;const result=await res.json();console.log(res.status(),result.rule,result.error,result.message);assert.equal(res.status(),200);
 assert.equal(result.rule.roleId,'role.visitor');assert.equal(result.rule.column,'claimed');assert.equal(result.rule.value,false);await snap('preview');
 await page.getByTestId('collection-change-apply').click();await page.waitForFunction(()=>document.body.innerText.includes('r3'));await wait();if(m)m.s.readyMs=m.elapsed();
 await select('Visitor');await snap('visitor');let rows=await pane.locator('.lr-row').allInnerTexts();assert.equal(rows.length,1);assert.ok(rows[0].includes('手套'));await page.reload();await wait();assert.equal(await pane.locator('.lr-row').count(),1);
 await page.getByTestId('list-filter-toggle').click();assert.equal(await pane.locator('.lr-row').count(),2);await page.getByTestId('list-filter-toggle').click();await select('Duty staff');await snap('staff');assert.equal(await pane.locator('.lr-row').count(),2);assert.equal(count,1);report.pass=true;
 if(m){m.s.status='applied-in-simulation';m.s.id=id;}
}catch(e){report.errors.push(e.message.slice(0,260));console.log(report.errors,(await page.locator('body').innerText()).slice(-330));process.exitCode=1;}
finally{report.builds=app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;m?.finish();fs.writeFileSync(file(output+'.json'),JSON.stringify(report,null,2));await app.close();await browser.close();}
