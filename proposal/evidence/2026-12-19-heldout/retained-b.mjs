// Post-budget inspection only. No entry contributes to the locked score.
import {measure} from './measure-retained.mjs';import assert from 'node:assert/strict';
const tests={
 R1cD:async({page,scope,snap,record})=>{
  const enter=async(id,value)=>scope.locator('#'+id).fill(value);
  const role=async text=>scope.getByRole('button',{name:text,exact:true}).first().click();
  await role('店员工作台');const list=scope.locator('#clerkList');assert.match(await list.innerText(),/8806/);assert.match(await list.innerText(),/已取|已领/);
  await enter('regCode','8809');await enter('regRecipient','周沁');await enter('regShelf','4排1层');await enter('regPhoneTail','6123');await scope.locator('#registerForm [type=submit]').click();await snap('registered');
  await role('居民取件');const redeem=async(tail,label)=>{await enter('pickupCode','8809');await enter('pickupPhoneTail',tail);await scope.locator('#pickupForm [type=submit]').click();return snap(label);};
  const bad=await redeem('0000','wrong');assert.match(bad,/不匹配|不正确|错误|不符|不一致|核对/);await role('店员工作台');await snap('held');assert.match(await list.innerText(),/待取|未取|待领/);
  await role('居民取件');const ok=await redeem('6123','correct');assert.match(ok,/成功|已取|已领/);await role('店员工作台');await snap('checked');assert.match(await list.innerText(),/8809/);assert.doesNotMatch(await list.innerText(),/待取|未取|待领/);record.revision='passed';
 },
 I1mD:async({page,scope,snap,record})=>{
  const seat=label=>scope.getByRole('button',{name:new RegExp('^'+label+'，')});const edit=async(label,name)=>{await scope.getByRole('button',{name:'编辑'+label+'的学生姓名'}).click();await scope.locator('#editName').fill(name);await scope.locator('#editForm [type=submit]').click();};
  await edit('1排A座','林琳');await edit('2排C座','周舟');await seat('1排A座').click();await seat('2排C座').click();await snap('exchanged');
  const saved=async()=>{assert.match(await seat('1排A座').getAttribute('aria-label'),/周舟/);assert.match(await seat('2排C座').getAttribute('aria-label'),/林琳/);};await saved();record.firstAction='passed';
  await scope.getByRole('button',{name:'锁定1排A座',exact:true}).click();await seat('1排A座').click();const text=await snap('refused');assert.match(text,/锁定/);await seat('2排C座').click();await saved();await snap('unchanged');record.counterexample='passed';
 },
 L1nD:async({scope,snap,record})=>{
  for(const name of ['球友','同学']){await scope.locator('#addGroupBtn').click();await scope.locator('#gfName').fill(name);await scope.locator('#groupForm [type=submit]').click();}
  const group=name=>scope.locator('.group-row').filter({hasText:name});await group('球友').locator('.group-main').click();await scope.locator('#addContactBtn').click();await scope.locator('#cfName').fill('陈晨');await scope.locator('#cfPhone').fill('13812345678');await scope.locator('#cfGroup').selectOption({label:'球友'});await scope.locator('#contactForm [type=submit]').click();await snap('saved');
  const del=async name=>{await group(name).hover();await group(name).locator('[data-act=del-group]').click();};await del('同学');await scope.locator('dialog[open]').getByRole('button',{name:'删除分组',exact:true}).click();await snap('removed');assert.equal(await group('同学').count(),0);assert.match(await group('球友').innerText(),/1/);record.firstAction='passed';
  await del('球友');const text=await snap('refused');assert.match(text,/不能删除/);assert.match(text,/陈晨/);assert.equal(await group('球友').count(),1);record.counterexample='passed';
 },
 I2nD:async({scope,snap,record})=>{
  const names=['阳光小区','地铁公寓','河畔花园','公园一号'];const add=async n=>{await scope.locator('#addHouseBtn').click();await scope.locator('#editName').fill(n);await scope.locator('#editName').press('Tab');};
  for(const name of names.slice(0,2))await add(name);const choice=name=>scope.locator('input[type=checkbox][aria-label*="'+name+'"]');
  for(const check of await scope.locator('input[data-check]:checked').all())if(!(await check.getAttribute('aria-label')).match(/阳光|地铁/))await check.locator('..').click();
  await scope.locator('.house-card').filter({hasText:names[0]}).click();const score=scope.locator('[data-score="0"]');await score.press('Home');for(let i=0;i<5;i++)await score.press('ArrowRight');await snap('five');const shape=()=>scope.locator('#radar').innerHTML();const before=await shape();for(let i=0;i<4;i++)await score.press('ArrowRight');await snap('nine');assert.notEqual(await shape(),before);assert.equal(await scope.locator('input[data-check]:checked').count(),2);record.firstAction='passed';
  for(const name of names.slice(2))await add(name);await choice(names[3]).locator('..').click();await choice(names[0]).locator('..').click();await snap('three');await choice(names[3]).locator('..').click();await snap('fourth');assert.equal(await scope.locator('input[data-check]:checked').count(),3);assert.equal(await choice(names[3]).isChecked(),false);record.counterexample='passed';
 }
};
for(const run of process.argv.slice(3))await measure(run,process.argv[2],tests[run],run==='R1cD'?{from:'R1mD'}:{});

