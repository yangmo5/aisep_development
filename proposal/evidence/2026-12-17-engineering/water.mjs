import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='first']=process.argv.slice(2),id='p_20261215_4ac0e2';
await verify({suffix,tag,id,width:1280,empty:false,async check({login,world,step,shot,out}){
 const p=await login('role.owner'),control=(k,page=p)=>page.getByTestId('activity-'+k),rows=()=>world()['field.collection.rows'];
 const send=async(k,page=p)=>{const [r]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/')),control(k,page).click()]);assert.equal(r.status(),200,k+' rejected');await page.waitForLoadState('networkidle');await control('app',page).waitFor();};
 const assertNumber=async(k,n)=>assert.ok((await control(k).innerText()).includes(String(n)),k+':'+n);
 const settings=async()=>{const response=await p.request.get(new URL('/api/queries/query-collection-list',out.url).href);assert.ok(response.ok());return (await response.json()).settings};
 const key=(ago)=>{const d=new Date();d.setDate(d.getDate()-ago);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
 if(mode==='first'){
  const start=await settings();assert.equal(start.enabled,false);assert.equal(start.quick,250);assert.equal(start.goal,2000);assert.equal(start.minutes,60);assert.equal(rows().length,0);await shot(p,'empty');step('空库无样例，默认 250、2000、60 分钟且未启用');
  await control('minutes').fill('1');const wall=Date.now();await send('start');const a=await settings();assert.equal(a.enabled,true);assert.ok(a.startedAt>=wall&&a.startedAt<=Date.now());out.anchor=a.startedAt;
  await control('goal').fill('1500');await send('save-goal');await send('quick');await assertNumber('total',250);await assertNumber('remaining',1250);step('目标改为 1500，一次点击记录 250，剩余 1250');
  await p.locator('.act-quick-edit summary').click();await control('quick-value').fill('300');await send('save-quick');await send('quick');await assertNumber('total',550);await assertNumber('remaining',950);
  const initial=world();await control('amount').fill('0');await control('add').click();assert.deepEqual(world(),initial);assert.equal(await control('amount').inputValue(),'0');step('0 毫升未写入，输入保留');
  for(const [day,n] of [[0,200],[1,1500],[6,600],[7,900]]){await control('amount').fill(String(n));await control('date').fill(key(day));await send('add')}
  assert.equal(rows().length,6);const fresh=await settings();assert.equal(fresh.startedAt,a.startedAt);assert.equal(fresh.goal,1500);assert.equal(fresh.quick,300);
  await p.reload();await control('quick').waitFor();await assertNumber('total',750);await assertNumber('remaining',750);step('补录前 1、6、7 天，刷新、改目标和记录均未重置倒计时');
  const chart=await control('history').getByRole('listitem').evaluateAll(items=>items.map(i=>i.getAttribute('aria-label')));out.history=chart;assert.equal(chart.length,7);assert.ok(chart[0].includes(key(6))&&chart[0].includes('600'));assert.ok(chart[5].includes(key(1))&&chart[5].includes('1500')&&chart[5].includes('达标'));assert.ok(chart[6].includes('750'));assert.ok(chart.every(s=>!s.includes(key(7))));await shot(p,'week');
  await p.locator('[data-testid="activity-notice"][data-kind="automatic"]').waitFor({timeout:85000});const elapsed=Date.now()-a.startedAt;assert.ok(elapsed>=60000);await shot(p,'due');step('真实 1 分钟到时自动提醒，非预演',{elapsed});
  await control('dismiss').click();const second=await login('role.owner');await send('stop',second);const off=await settings();assert.equal(off.enabled,false);assert.equal(off.startedAt,null);step('在第二个独立窗口关闭提醒');
  await p.waitForTimeout(61000);assert.ok(!(await control('notice').isVisible()));await control('start').waitFor();step('首窗口跨过下个间隔后也不再提醒');
 }
 await p.reload();await control('quick').waitFor();assert.equal(rows().length,6);assert.equal(await control('goal').inputValue(),'1500');await assertNumber('quick',300);await assertNumber('total',750);await assertNumber('remaining',750);assert.equal(await control('minutes').inputValue(),'1');assert.equal((await settings()).enabled,false);await shot(p,'readback');step('重新进入后六笔记录、目标、快捷量、间隔和关闭状态仍在');
}});
