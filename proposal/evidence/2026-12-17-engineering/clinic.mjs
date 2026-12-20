import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='first',prefix='V']=process.argv.slice(2),id='p_20261216_9c0f43';
await verify({suffix,id,tag,empty:['first','empty-v2'].includes(mode),async check({step,login,row,tab,send,refresh,shot,world,out}){
 const p=await login('role.nurse'),batch=prefix+'-A',other=prefix+'-B',vaccine='猫三联',date='2026-12-17';
 const text=async(key,i)=>row(p,key).locator('td').nth(i).textContent();
 const record=async(key,no=batch,doses=1)=>send(p,'登记接种单',[prefix+key,'小满',vaccine,no,date,doses]);
 const confirm=async(key,ok=true,time)=>{await tab(p,'接种单');await send(p,'确认接种',time?[date+'T09:00',date+'T'+time]:[],prefix+key,ok?200:409)};
 const stocks=async(a,b)=>{await tab(p,'批次库存');assert.equal(await text(batch,3),String(a));assert.equal(await text(other,3),String(b))};
 const fees=async(obj,absent=[])=>{await tab(p,'应收明细');for(const [key,amount]of Object.entries(obj)){assert.equal(await row(p,prefix+key).count(),1);assert.equal(await text(prefix+key,2),String(amount));}for(const key of absent)assert.equal(await row(p,prefix+key).count(),0);};
 const old={101:80,102:70,105:140},absent=[103,104];
 if(mode==='empty-v2'||mode==='read-v2'){
  if(mode==='empty-v2'){
   await send(p,'批次入库',[batch,vaccine,60,7]);await send(p,'批次入库',[other,vaccine,50,1]);await stocks(7,1);
   await record(106);await confirm(106,true,'12:59');await record(107);await confirm(107,false,'13:00');
  }
  await fees({106:85},[101,102,103,104,105,107]);await stocks(6,1);await shot(p,'standalone');step('新库计费 85 元，240 分钟拒绝，原安装版三笔账未混入');return;
 }
 if(mode==='read'||mode==='after'){
  if(mode==='after'){await fees({...old,106:85},[...absent,107]);await stocks(4,0)}else{await fees(old,absent);await stocks(5,0)}
  await shot(p,'restored');step('重启后账和库存保留');return;
 }
 if(mode==='second'){
  await fees(old,absent);await stocks(5,0);step('新版保留 3 笔旧账和库存');
  await record(106);await confirm(106,true,'12:59');await fees({...old,106:85},absent);await stocks(4,0);step('开封 239 分钟收 85 元，原来一单仍为 80 元');
  await record(107);await confirm(107,false,'13:00');await stocks(4,0);await fees({...old,106:85},[...absent,107]);await shot(p,'upgraded');step('开封 240 分钟拒绝，不扣库存、不新增账款');return;
 }
 if(mode==='first'){
  for(const name of ['接种单','应收明细','批次库存']){await tab(p,name);assert.equal(await p.locator('tbody tr').count(),0);}step('三个业务列表均为空');await shot(p,'empty');
 }
 await send(p,'批次入库',[batch,vaccine,60,7]);await send(p,'批次入库',[other,vaccine,50,1]);await stocks(7,1);
 await record(101);await confirm(101);await stocks(6,1);await fees({101:80});step('首笔应收 80，A 扣一剂，B 未动');await shot(p,'first-charge');
 await confirm(101,false);await stocks(6,1);await fees({101:80});step('拒绝重复确认');
 await record(102,other);await confirm(102);await stocks(6,0);await fees({101:80,102:70});step('另一批次按自己的单价计费');
 await record(103,other);await confirm(103,false);await stocks(6,0);await fees({101:80,102:70},[103]);step('无剩余拒绝并保留接种单');
 await record(104);await send(p,'取消未确认单',[],prefix+104);await confirm(104,false);await stocks(6,0);await fees({101:80,102:70},absent);step('取消后不扣不收，亦不能再次确认');
 await record(105,batch,2);await confirm(105);await stocks(5,0);await fees(old,absent);step('两剂单价乘二，按原文每次确认只扣一剂');await shot(p,'ledger');
 await p.reload();await p.locator('#lists table').waitFor();await stocks(5,0);await shot(p,'stock');await fees(old,absent);await tab(p,'接种单');await shot(p,'orders');step('刷新恢复完成');
}});
