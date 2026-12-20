import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='first',prefix='J']=process.argv.slice(2),id='p_20261216_08b8b7';
await verify({suffix,id,tag,empty:mode==='first',width:1280,async check({step,login,row,tab,send,refresh,shot,world,out}){
 const submit=await login('role.submitter'),operator=await login('role.printer'),stock=await login('role.spoolManager');
 const a=prefix+'-201',b=prefix+'-202',info=async(p,k)=>{
   const tableRow=row(p,k),current=tableRow.locator('[data-column=printStarted]');
   if(await current.count())return current.innerText();
   const labels=await p.locator('thead th').allTextContents();const index=labels.indexOf('已开始打印');assert.ok(index>=0);
   return tableRow.locator('td').nth(index).innerText();
 };
 const assertStarted=async(key,value)=>{await refresh(operator);assert.equal(await info(operator,key),value?'是':'否');};
 if(mode==='read'){
  await assertStarted(a,true);await assertStarted(b,false);await shot(operator,'restarted');step('重启后已开打和缺料任务仍可区分');return;
 }
 if(mode==='first'){for(const p of [submit,operator,stock])assert.equal(await p.locator('tbody tr').count(),0);step('三个独立账号初始列表均为空')}
 await send(submit,'新建打印任务',[a]);await send(submit,'新建打印任务',[b]);
 await refresh(operator);await refresh(stock);for(const p of [operator,stock])assert.equal(await row(p,a).count(),1);step('不同账号看见同一任务');
 assert.equal(await submit.getByRole('button',{name:'开始打印'}).count(),0);
 for(const p of [operator,stock])assert.equal(await p.getByRole('button',{name:'新建打印任务'}).count(),0);
 if(await row(operator,a).locator('.handoff').count()){
  const detail=row(operator,a).locator('.handoff'),summary=detail.locator('summary');
  assert.match(await summary.innerText(),/0\/3/);await summary.focus();await operator.keyboard.press('Enter');
  assert.equal(await detail.locator('div:visible').count(),6);await shot(operator,'pending');await operator.keyboard.press('Enter');
  step('用键盘核对六项确认，各角色均待办理。');
 }
 await send(operator,'开始打印',[],a,409);
 for(const key of [a,b]){
  await send(submit,'确认耗材与重印',[],key);await refresh(operator);await send(operator,'确认耗材与重印',[],key);
  await refresh(stock);await send(stock,'确认耗材与重印',[key===a],key);
 }
 await refresh(operator);await send(operator,'开始打印',[],b,409);await send(operator,'开始打印',[],a);
 if(await row(operator,a).locator('.handoff').count()){
   for(const key of [a,b])assert.match(await row(operator,key).locator('.handoff summary').innerText(),/3\/3/);
   assert.equal(await row(operator,b).locator('[data-column=materialSufficient]').innerText(),'否');
   step('确认人数与耗材是否足够分开显示，三人都确认后仍可缺料。');
 }
 await assertStarted(a,true);await assertStarted(b,false);await refresh(submit);await refresh(stock);
 for(const p of [operator,submit,stock]){assert.equal(await info(p,a),'是');assert.equal(await info(p,b),'否');}
 await shot(operator,'shared');await shot(submit,'owner');await shot(stock,'materials');step('三方交接完成，缺料单未开打，另一单成功');
 await operator.reload();await row(operator,a).waitFor();await assertStarted(a,true);await assertStarted(b,false);step('刷新恢复完成');
}});

