import {session} from './harness.mjs';import assert from 'node:assert/strict';
const {run,open,ready,el,read,report,reset,shot,check,command,restart}=await session(process.argv[2]||'browser');
const total=async n=>assert.equal(await el('total').innerText(),String(n));
const amount=async(n,date=null)=>{
 await el('amount').fill(String(n));if(date)await el('date').fill(date);
 const state=await command(()=>el('amount').press('Enter'));assert.equal(state.last.status,'allowed');
};
const history=async expected=>{
 const values=await el('history').getByRole('listitem').evaluateAll(els=>els.map(e=>Number(e.querySelector('b').textContent)));
 assert.deepEqual(values,expected);return values;
};
const back=offset=>{const today=new Date();today.setDate(today.getDate()-offset);return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(today)};
const goal=async n=>{await el('goal').fill(String(n));await command('save-goal');};
const progress=async (p,n)=>{assert.equal(await el('percent').innerText(),p+'%');assert.equal(await el('remaining').innerText(),n+' 毫升');};
async function layout(page){
 const box=await el('app').evaluate(e=>({inside:e.getBoundingClientRect().right<=innerWidth+1,overflow:e.scrollWidth-e.clientWidth,
   buttons:[...e.querySelectorAll('button')].filter(b=>b.offsetWidth).map(b=>[b.textContent,Math.round(b.getBoundingClientRect().bottom)])}));
 assert.ok(box.inside&&box.overflow<=2);assert.ok(box.buttons.every(([,y])=>y<page.viewportSize().height));return box;
}
await run(async()=>{
 let p=await open('A');await reset();await total(0);
 for(const x of ['goal','minutes'])assert.equal(await el(x).count(),0);
 await amount(12);await total(12);await amount(8);await total(20);
 await amount(11,back(6));await amount(9,back(7));await total(20);
 await check('A. by local day, excluded day eight, no unrelated controls',{days:await history([11,0,0,0,0,0,20]),layout:await layout(p)});await shot('reading');
 await el('amount').fill('22');await p.getByTestId('studio-language').selectOption('en');await p.waitForURL(/lang=en/);await ready();
 assert.equal(await el('amount').inputValue(),'22');assert.match(await el('app').innerText(),/Pages read/);await total(20);
 await check('A. language, amount draft and data preserved');await shot('english');
 await p.getByTestId('studio-flow-review').click();await p.getByTestId('prototype-flow').waitFor();const review=await p.getByTestId('prototype-flow').innerText();
 assert.match(review,/不要目标和提醒/);assert.match(review,/suggested/);await p.locator('#studio-review-close').click();await ready();assert.equal(await el('amount').inputValue(),'22');await check('A. workflow review returned to unfinished draft',{review});
 p=await open('E',1280);await reset();await total(0);for(const key of ['minutes','goal','amount','history'])assert.equal(await el(key).count(),0);
 await command('quick');await command('quick');await total(2);await check('E. count only',{screen:await el('app').innerText()});await shot('count');
 p=await open('D',1280);await reset();await total(0);assert.match(await el('quick').innerText(),/250/);assert.equal(await el('goal').inputValue(),'2000');
 await command('quick');await total(250);await amount(300);await total(550);await progress(27.5,1450);
 await check('D. single click, custom entry and progress',{screen:await el('app').innerText(),layout:await layout(p)});await shot('progress');
 await goal(1500);await progress(36.7,950);await history([0,0,0,0,0,0,550]);
 await el('amount').fill('-30');const before=await read();await el('add').click();assert.equal((await read()).worldHash,before.worldHash);
 assert.equal(await el('amount').inputValue(),'-30');assert.equal(await el('amount').evaluate(e=>e.validity.rangeUnderflow),true);
 await el('amount').fill('');await el('minutes').fill('3');await command('start');await ready();
 const previous=await read();await restart();p=await open('D');await total(550);await progress(36.7,950);assert.equal((await read()).worldHash,previous.worldHash);assert.equal(await el('minutes').inputValue(),'3');
 await check('D. goal, invalid input and project trial persistence across browser and server restart',{anchor:(await read()).activity.startedAt,screen:await el('app').innerText()});
 await amount(1100);await total(1650);await progress(110,0);assert.equal(await el('history').getByRole('listitem').last().getAttribute('data-complete'),'true');await command('stop');await check('D. over goal, zero remaining, stop');
 const fixed=new Date();fixed.setHours(23,59,57,0);
 p=await open('C',1440,{before:async p=>p.clock.setFixedTime(fixed)});await reset();await command('quick');await amount(300);await total(550);
 await check('C. background alone, total',{screen:await el('app').innerText(),layout:await layout(p)});await shot('background');
 await p.clock.setFixedTime(new Date(fixed.getTime()+6000));await el('total').filter({hasText:/^0$/}).waitFor();
 await check('C. simulated local midnight',{days:await history([0,0,0,0,0,550,0])});await shot('midnight');
 p=await open('C',1440,{before:async p=>p.clock.setFixedTime(new Date())});
 const set=ms=>p.clock.setFixedTime(new Date(ms));
 await el('preview').click();assert.equal(await el('notice').getAttribute('data-kind'),'preview');assert.equal((await read()).activity.enabled,false);await el('dismiss').click();
 await el('minutes').fill('1');const start=await command('start');let anchor=Date.parse(start.activity.startedAt);
 await set(anchor+59000);await p.waitForTimeout(650);assert.ok(await el('notice').isHidden());
 await el('minutes').fill('2');const later=await command('start');anchor=Date.parse(later.activity.startedAt);
 await set(anchor+61000);await p.waitForTimeout(650);assert.ok(await el('notice').isHidden());
 const postCount=report.posts.length;
 await set(anchor+120001);await el('notice').waitFor();assert.equal(report.posts.length,postCount);assert.equal(await el('notice').getAttribute('data-kind'),'automatic');
 assert.match(await el('notice').innerText(),/喝/);await shot('auto');await el('dismiss').click();await p.reload();await ready();
 await set(anchor+130000);await p.waitForTimeout(800);assert.ok(await el('notice').isHidden());await set(anchor+240001);await el('notice').waitFor();
 await command('stop');await set(anchor+500000);await p.waitForTimeout(750);assert.ok(await el('notice').isHidden());
 await check('C. simulated reminders, preview, no early event, reschedule, repeat, reload and disable');
 // Mutation controls, constrained to this test page. The same assertions must fail.
 await el('total').evaluate(node=>{node.textContent='250'});await assert.rejects(()=>total(550),assert.AssertionError);await p.reload();await ready();await total(550);
 p=await open('C',1280,{before:async p=>{await p.clock.setFixedTime(new Date());await p.route('**/activity-prototype.js*',async route=>{const res=await route.fetch();const js=await res.text();assert.ok(js.includes('const due=dueAt('));await route.fulfill({response:res,body:js.replace('const due=dueAt(','const due=false&&dueAt(')});});}});
 await el('minutes').fill('1');const broken=await command('start');await set(Date.parse(broken.activity.startedAt)+65000);await p.waitForTimeout(1200);
 assert.ok(await el('notice').isHidden());assert.equal((await read()).activity.enabled,true);
 await check('C. negative controls caught corrupt total and removed clock even though command worked');
});
