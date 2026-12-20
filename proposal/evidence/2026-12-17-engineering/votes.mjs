import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='first']=process.argv.slice(2),id='p_20261216_ffb91a';
await verify({suffix,id,tag,width:1280,empty:mode==='first',async check({step,login,world,shot,out}){
 const p=await login('role.r1'),reg=k=>p.getByTestId('reg-'+k),field=k=>p.locator('#lists [name="'+k+'"]'),entries=p.locator('.sv-tile'),state=()=>world()['field.interaction.rows'],history=()=>world()['field.interaction.changes'];
 const share=async(n,d)=>{const text=await reg('share').innerText();assert.ok(text.includes(`${n} / ${d}`)&&text.includes('全部可见记录'),text)};
 const submit=async()=>{const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/')),reg('save').click()]);assert.equal(r.status(),200,JSON.stringify(await r.json()).slice(0,120));await p.waitForLoadState('networkidle');await reg('new').waitFor()};
 if(mode==='first'){
   const prepare=async(unit,door,choice)=>{if(state().length)await reg('new').click();await field('unit').fill(unit);await field('door').fill(door);await field('status').selectOption({label:choice})};
   for(const [unit,door,choice] of [['甲','101','同意'],['乙','101','反对'],['甲','102','待定'],['乙','102','未联系']]){await prepare(unit,door,choice);await submit()}
   await share(1,4);assert.equal(history().length,4);const before=world();await prepare('乙','101','同意');await reg('save').click();await reg('notice').filter({hasText:'相同记录'}).waitFor();assert.deepEqual(world(),before);assert.equal(await field('door').inputValue(),'101');await reg('cancel').click();step('同门牌可以分属不同单元，重录同一户被拒绝，原四户及历史不变');
   await reg('facet').selectOption({label:'单元 · 乙'});await share(1,4);assert.equal(await entries.count(),2);await shot(p,'filtered');step('筛选乙单元，列表两户，同意数仍按全部四户统计');
   const target=state().find(r=>r.unit==='乙'&&r.door==='101');await reg('entry-'+target.id).click();await reg('edit').click();await field('status').selectOption({label:'同意'});await submit();
   assert.deepEqual(state(),before['field.interaction.rows'].map(r=>r.id===target.id?{...r,status:'同意'}:r));assert.equal(history().length,5);step('只改乙 101，先前状态留下可见历史');
 }
 await p.reload();await share(2,4);assert.equal(state().length,4);assert.equal(history().length,5);assert.equal(new Set(history().map(r=>r.id)).size,5);assert.ok(history().every(r=>r.actor&&r.at>0));
 const changed=state().find(r=>r.unit==='乙'&&r.door==='101');await reg('entry-'+changed.id).click();const log=await reg('history').innerText();assert.match(log,/反对/);assert.match(log,/同意/);out.history=log;await shot(p,'updated');step('刷新后同意 2/4，历史保留原反对和修改后同意');
}});
