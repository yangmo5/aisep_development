// Exercise matching display names through the installed app. No fixture writes to its business database.
import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='first',id='p_20261216_541567']=process.argv.slice(2);
await verify({suffix,id,tag,empty:mode==='first',width:1280,async check({step,login,shot,world,out}){
 const p=await login('role.owner'),rows=p.locator('#lists tbody tr');const store=()=>world()['field.collection.rows'];
 const form=p.locator('#forms form[data-operation="action.collection.add"]');
 async function submit(f){const response=p.waitForResponse(r=>/\/api\/commands\//.test(r.url())&&r.request().method()==='POST');await f.locator('button[type=submit]').click();const r=await response;assert.ok(r.ok(),String(r.status()));await p.waitForLoadState('networkidle');}
 const check=async(a,b)=>{assert.deepEqual(store().map(v=>[v.rowId,v.f1,v.f2]),[[1,'渡口',a],[2,'渡口',b]]);assert.equal(await rows.count(),2);};
 if(mode==='first'){
  for(let i=0;i<2;i++){await form.locator('[name="add.f1"]').fill('渡口');await form.locator('[name="add.f2"]').fill('0');await submit(form);}
  await check(0,0);step('正式应用空库新建两本同名书');await shot(p,'before');
  const second=rows.nth(1);await second.getByRole('button',{name:'编辑书'}).click();const f=p.locator('#action form');await f.locator('[name="edit.f2"]').fill('84');await submit(f);await check(0,84);step('仅更新第二本');
 }
 await p.reload();await rows.nth(1).waitFor();await check(0,84);await shot(p,'after');step('刷新后两本书保持 0 和 84 页');
}});
