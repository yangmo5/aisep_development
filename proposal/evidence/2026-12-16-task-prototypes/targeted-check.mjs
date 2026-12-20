import {startServer,client,launch,archive,save,file} from './fixtures.mjs';
import {resolve} from 'node:path';import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';
const first=archive('targeted-volume'),choices=archive('targeted-responses').volume,second=archive('targeted-volume-continued');
const events=archive('targeted-events').project;
const replies=[first.requests[0].answer,second.requests[0].answer];
const report={source:'Volume uses exact archived design and answers in a fresh project. Events reopens the original live project. No remote calls or builds.',calls:[],errors:[],checks:[],events};
const options={port:0,env:{},unifiedIntake:true,loadEnv:false,modelClient:{async chat(m){report.calls.push(m.at(-1).content.slice(0,200));assert.ok(replies.length);return {content:replies.shift()}}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}};
const browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});page.on('pageerror',e=>report.errors.push(e.message));page.setDefaultTimeout(6000);
const next=()=>page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'));
const host=page.locator('#studio-prototype'),get=k=>page.getByTestId('reg-'+k),idle=()=>page.locator('.studio-bp[aria-busy=false] [data-testid=reg-view]').waitFor(),shot=name=>page.screenshot({path:file('targeted-check-'+name+'.png')});
const day=n=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000-n*86400000).toISOString().slice(0,10)};
const field=k=>get('view').locator(`.sv-grid [name="${k}"]`);
const doIt=async op=>{const r=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));await get(op).click();await r;await idle()};
async function form(values){if(!await get('save').count())await get('new').click();for(const [k,v] of Object.entries(values))await field(k).fill(String(v));}
let app,id;const read=()=>client(app)(`/api/projects/${id}/requirement-space/trials`);
const keep=process.argv[2]==='--save-demo';
try{
 app=await startServer({...options,dataRoot:keep?resolve('code/data/studio-task-1216-archive'):mkdtempSync(resolve(tmpdir(),'aisep-replay-'))});
 await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(first.text);const w=next();await page.getByTestId('studio-start-submit').click();await w;const card=page.getByTestId('studio-intake-card');await card.waitFor();
 for(const [i,label] of choices.entries()){
  await card.getByText(label,{exact:true}).filter({visible:true}).first().click();if(i+1<choices.length)await card.getByRole('button',{name:'下一题'}).click();
 }
 const res=next();await page.getByTestId('studio-intake-submit').click();const r=await res,body=await r.json();assert.equal(body.turn?.status,'prototype',JSON.stringify(body).slice(0,340));report.replay=id=r.url().split('/api/projects/')[1].split('/')[0];
 assert.equal(report.calls.at(-1),[first.text,...choices].join('\n'));await idle();
 const rows=get('list').getByRole('button'),row=label=>rows.filter({hasText:label});
 for(const [cageNo,length,n,expected] of [['A-07','40',6,3],['B-20','80',7,6],['C-35','40',null,3]]){
  await form({cageNo,length,width:25,thickness:3,lastChanged:n===null?'':day(n)});assert.equal(await get('computed').innerText(),expected+' 升');await doIt('save');
 }
 await page.reload();await idle();assert.match(await row('A-07').innerText(),/3 升/);assert.doesNotMatch(await row('A-07').innerText(),/该更换/);assert.match(await row('B-20').innerText(),/该更换/);assert.match(await row('B-20').innerText(),/6 升/);
 assert.match(await row('C-35').innerText(),/暂无日期|暂不判断/);assert.match(await get('elapsed').innerText(),/1 条缺日期/);await shot('volume');report.checks.push('Archive. 40 and 80 with 25 and 3 return 3 and 6. Day 6 does not signal, day 7 signals. Missing date yields unknown after reload.');
 await row('B-20').click();const stable=(await read()).worldHash;
 await get('edit').click();for(const x of ['0','-2']){await field('length').fill(x);await get('save').click();assert.equal((await read()).worldHash,stable);assert.equal(await field('length').inputValue(),x)}await get('cancel').click();await doIt('touch');
 await page.reload();await idle();assert.match(await row('B-20').innerText(),/今天/);assert.doesNotMatch(await row('B-20').innerText(),/该更换/);assert.match(await row('B-20').innerText(),/6 升/);assert.match(await get('elapsed').innerText(),/该更换垫料 · 0/);assert.equal((await read()).surface.changes.length,4);report.checks.push('Archive. 0 and -2 leave hash unchanged. Today button updates only B, keeps the result and history.');
 await app.close();app=await startServer({...options,dataRoot:resolve('code/data/studio-task-1216-targeted')});id=events;await page.setViewportSize({width:1440,height:900});await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();
 const items=get('board').getByRole('button'),item=label=>items.filter({hasText:label}),date=get('log').locator('input'),choose=async role=>{await page.getByLabel('试用身份',{exact:true}).selectOption(role);await idle()};
 await choose('role.r1');
 for(const title of ['P1','P2'])if(!await item(title).count()){await form({title,startDate:'2026-12-01'});await doIt('save')}
 await item('P1').click();if(!(await read()).surface.events.length){await date.fill('2026-12-14');await doIt('log-submit')}
 await choose('role.r2');await item('P1').click();const before=await read();await date.fill('2026-12-14');await get('log-submit').click();assert.match(await get('notice').innerText(),/当天已有/);assert.equal((await read()).worldHash,before.worldHash);assert.equal(await date.inputValue(),'2026-12-14');assert.equal(await get('move').count(),0);
 if(before.surface.events.length===1){await date.fill('2026-12-15');await doIt('log-submit')}
 assert.match(await get('log').innerText(),/记录 · 2/);assert.match(await item('P1').innerText(),/记录员.*2026-12-15/);assert.match(await item('P2').innerText(),/记录 · 0/);
 await choose('role.r1');await item('P2').click();if((await item('P2').innerText()).includes('未成熟'))await doIt('move');await page.reload();await idle();assert.match(await item('P2').innerText(),/已成熟/);assert.match(await item('P1').innerText(),/未成熟/);
 await item('P1').click();const saved=await read();assert.equal(saved.surface.events.length,2);assert.equal(new Set(saved.surface.events.map(e=>e.actor)).size,2);assert.deepEqual([...new Set(saved.surface.events.map(e=>e.record))],[saved.surface.rows.find(r=>r.title==='P1').id]);
 await shot('events');report.observed=await host.innerText();report.checks.push('Original live events project. Two different operators, two dates, one batch. Duplicate refuses. P2 has independent status and zero events. Reload and latest displayed correctly.');report.assumption='Model added a required start date and restricted status changes to an administrator. The user did not specify those defaults.';
 assert.deepEqual(report.errors,[]);assert.equal(report.calls.length,2);save(keep?'targeted-check':'targeted-check-smoke',report);console.log(report.checks);
}catch(e){await shot('debug');console.log(report.checks,(await host.innerText()).slice(-600));throw e}finally{await browser.close();await app?.close()}
