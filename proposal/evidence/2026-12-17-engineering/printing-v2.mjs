// Independent browser and SQLite acceptance of an existing confirmed job after a policy change.
import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='second',prefix='J']=process.argv.slice(2),id='p_20261216_08b8b7';
await verify({suffix,id,tag,empty:false,width:1280,async check({step,login,row,send,refresh,shot,world,out}){
 const submit=await login('role.submitter'),printer=await login('role.printer'),stock=await login('role.spoolManager');
 const a=prefix+'-201',b=prefix+'-202',c=prefix+'-203';const current=key=>world()['field.printTask.records'].find(r=>r.taskKey===key);
 if(mode==='empty-v2'){
  assert.deepEqual(world()['field.printTask.records'],[]);
  for(const key of [a,b]){
    await send(submit,'新建打印任务',[key]);await send(submit,'确认耗材与重印',[],key);
    await refresh(printer);await send(printer,'确认耗材与重印',[],key);
    await refresh(stock);await send(stock,'确认耗材与重印',[key===a],key);
  }
  await refresh(printer);await send(printer,'开始打印',[120,100],b,409);await send(printer,'开始打印',[120,100],a);
 }
 const state=(key,n,granted,reason)=>{const r=current(key);assert.equal(r.retryCount,n);assert.equal(r.retryConsent,granted);assert.equal(r.retryReason,reason);return r};
 assert.equal(current(a)?.printStarted,true);assert.equal(current(b)?.printStarted,false);assert.equal(current(b)?.materialSufficient,false);
 if(mode==='read'||mode==='read-v2'){state(a,3,false,'第三次');state(b,0,false,'');state(c,0,false,'');assert.ok(current(c).printStarted);await shot(printer,'history');step('新版本重启后计数、授权和两批旧任务均可复读');return;}
 state(a,0,false,'');state(b,0,false,'');step(mode==='empty-v2'?'下载版空库建两张任务，三人确认后仍需核对库存':'首版成功和缺料任务、原账号均保留，重打数从零开始');await shot(printer,'start');
 for(const user of [printer,stock])assert.equal(await user.getByRole('button',{name:'批准下次重打'}).count(),0);
 for(const user of [stock,submit])assert.equal(await user.getByRole('button',{name:'重打',exact:true}).count(),0);
 await send(printer,'开始打印',[120,100],a,409);await send(printer,'重打',['缺料',120,100],b,409);await send(submit,'批准下次重打',[],a,409);
 const old=world();await row(printer,a).getByRole('button',{name:'重打',exact:true}).click();const dialog=printer.locator('dialog[open]'),fields=dialog.locator('input');
 for(const [i,value]of ['   ','120','100'].entries())await fields.nth(i).fill(value);
 await dialog.getByRole('button',{name:'重打',exact:true}).click();await dialog.locator('[role=alert]:visible').waitFor();assert.deepEqual(world(),old);assert.equal(await fields.nth(1).inputValue(),'120');await shot(printer,'missing-reason');await dialog.getByRole('button',{name:'返回'}).click();step('空白原因被阻止，保留用量');
 await send(printer,'重打',['翘曲',119,100],a,409);await send(printer,'重打',['翘曲',120,100],a);state(a,1,false,'翘曲');
 await send(printer,'重打',['断层',120,100],a);state(a,2,false,'断层');await send(printer,'重打',['第三次',120,100],a,409);state(a,2,false,'断层');
 await refresh(submit);await shot(submit,'approval');await send(submit,'批准下次重打',[],a);state(a,2,true,'断层');await send(submit,'批准下次重打',[],a,409);
 await refresh(printer);await send(printer,'重打',['第三次',119,100],a,409);state(a,2,true,'断层');step('缺料时拒绝，不消耗已有授权');
 await send(printer,'重打',['第三次',120,100],a);state(a,3,false,'第三次');await send(printer,'重打',['再次',120,100],a,409);state(a,3,false,'第三次');
 await send(submit,'新建打印任务',[c]);await send(submit,'确认耗材与重印',[],c);await refresh(printer);await send(printer,'确认耗材与重印',[],c);await refresh(stock);await send(stock,'确认耗材与重印',[true],c);
 await refresh(printer);await send(printer,'开始打印',[119,100],c,409);assert.equal(current(c).printStarted,false);await send(printer,'开始打印',[120,100],c);assert.equal(current(c).printStarted,true);
 await printer.reload();await row(printer,c).waitFor();state(c,0,false,'');state(b,0,false,'');state(a,3,false,'第三次');await shot(printer,'final');step('新任务同样检查余量，连续三次重打、另两任务与刷新结果核对完成');
}});
