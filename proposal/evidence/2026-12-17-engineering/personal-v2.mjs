import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='second']=process.argv.slice(2),id='p_20261216_541567';
await verify({suffix,id,tag,empty:false,width:1280,async check({step,login,shot,world,out}){
 const p=await login('role.owner'),rows=p.locator('#lists tbody tr');const store=()=>world()['field.collection.rows'];
 const form=p.locator('#forms form[data-operation="action.collection.add"]'),dialog=p.locator('#action form'),include=p.getByLabel('显示已搁置',{exact:true});
 const select=async n=>{await rows.nth(n-1).getByRole('button',{name:'编辑书'}).click();await dialog.waitFor();};
 const edit=x=>dialog.locator('[name="edit.'+x+'"]'),add=x=>form.locator('[name="add.'+x+'"]');
 async function submit(f){const response=p.waitForResponse(r=>/\/api\/commands\//.test(r.url())&&r.request().method()==='POST');await f.locator('button[type=submit]').click();const r=await response;assert.ok(r.ok(),String(r.status()));if(f===dialog)await dialog.waitFor({state:'hidden'});await p.waitForLoadState('networkidle');}
 const unchanged=async expected=>{await dialog.locator('button[type=submit]').click();await p.locator('#action .error').waitFor();await p.waitForLoadState('networkidle');assert.deepEqual(store(),expected);};
 const row=(id,f2,f3,f4,f5=false)=>({rowId:id,f1:'渡口',f2,f3,f4,f5});
 const both=[row(1,120,120,'甲版'),row(2,84,300,'乙版')];
 if(mode==='empty-v2'){
   assert.deepEqual(store(),[]);
   for(const [i,size,mark] of [[0,120,'甲版'],[1,300,'乙版']]){
      await add('f1').fill('渡口');await add('f2').fill(i?'84':'120');await add('f3').fill(String(size));await add('f4').fill(mark);
      await submit(form);await rows.nth(i).waitFor();
   }
   assert.deepEqual(store(),both);await select(2);await edit('f2').fill('301');await unchanged(both);await edit('f2').fill('84');await edit('f5').check();await submit(dialog);
   step('下载版同名书独立录入、越界不保存');
 }
 if(mode==='second'){
  assert.deepEqual(store(),[row(1,0,null,''),row(2,84,null,'')]);assert.equal(await add('f2').inputValue(),'0');await shot(p,'legacy');step('独立应用旧记录仍是 0 和 84，试用版的备注和总量没有迁入');
  for(const [key,n,mark] of [[1,'120','甲版'],[2,'300','乙版']]){
   await select(key);await edit('f3').fill(n);await edit('f4').fill(mark);if(key===1)await edit('f2').fill(n);await submit(dialog);
  }
  assert.deepEqual(store(),both);step('同名两版分别补录，第一本刚好读完依然保留');
  await select(2);await edit('f2').fill('301');await unchanged(both);assert.equal(await edit('f2').inputValue(),'301');await shot(p,'limit');step('301 超上限不保存，两条记录均未变，保留输入');
  await edit('f2').fill('-1');await unchanged(both);await edit('f2').fill('30');await submit(dialog);assert.deepEqual(store(),[both[0],row(2,30,300,'乙版')]);
  await select(2);await edit('f2').fill('84');await edit('f5').check();await submit(dialog);await rows.nth(1).waitFor({state:'detached'});assert.equal(await rows.count(),1);assert.deepEqual(store(),[both[0],{...both[1],f5:true}]);
 }
 if(!['read','read-v2'].includes(mode)){
  assert.deepEqual(store(),[both[0],{...both[1],f5:true}]);
  await p.reload();await rows.first().waitFor();assert.equal(await rows.count(),1);await shot(p,'hidden');await include.check();assert.equal(await rows.count(),2);await shot(p,'visible');
  await select(2);assert.equal(await edit('f2').inputValue(),'84');await edit('f5').uncheck();await submit(dialog);await include.uncheck();assert.equal(await rows.count(),2);assert.deepEqual(store(),both);step('允许回读，搁置仅隐藏第二本，刷新及恢复后仍在 84 页');
  await add('f1').fill('渡口');await add('f3').fill('72');await submit(form);await rows.nth(2).waitFor();assert.equal(await add('f2').inputValue(),'0');step('不填备注也能保存，复位后当前页仍默认 0');
 }
 await p.reload();await rows.nth(2).waitFor();assert.deepEqual(store(),[row(1,120,120,'甲版'),row(2,84,300,'乙版'),row(3,0,72,'')]);await shot(p,'final');step('三本同名记录均可按唯一键复读');
}});
