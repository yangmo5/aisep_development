import {verify} from './application.mjs';import assert from 'node:assert/strict';
const [suffix,tag,mode='first']=process.argv.slice(2),id='p_20261216_77ee60';
await verify({suffix,id,tag,width:1280,empty:mode==='first',async check({step,login,world,shot,out}){
 const p=await login('role.r1'),reg=k=>p.getByTestId('reg-'+k),field=k=>p.locator('#lists [name="'+k+'"]'),rows=()=>world()['field.interaction.rows'];
 const history=()=>world()['field.interaction.changes'];const post=async(k,page=p,ok=true)=>{const [r]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/')),page.getByTestId('reg-'+k).click()]);await page.waitForLoadState('networkidle');if(ok)await page.getByTestId('reg-history').filter({hasText:'修改记录 · '+history().filter(x=>x.record===rows().at(-1).id).length}).waitFor();assert.equal(r.ok(),ok,k+' '+r.status());return r.status()};
 await reg('rule').waitFor();
 if(mode==='first'){
  const initial=world();assert.equal(await field('attempts').inputValue(),'0');assert.equal(await field('level').locator('option:disabled').count(),2);await field('successes').fill('1');await reg('save').click();await reg('notice').waitFor();assert.deepEqual(world(),initial);step('仅首档开放，成功数超出总次数被拒，空库不写入');
  await field('successes').fill('0');await post('save');await reg('move').waitFor();assert.ok(await reg('move').isDisabled());assert.equal(await reg('new').count(),0);
  await post('attempt-excluded');assert.equal(rows()[0].attempts,0);assert.equal(rows()[0].accidentalExposures,1);await shot(p,'excluded');
  for(let i=0;i<4;i++)await post('attempt-pass');assert.equal(rows()[0].attempts,4);assert.ok(await reg('move').isDisabled());assert.equal(history().length,6);await shot(p,'four');step('另记不计入总次数，4 次全成功仍未达标');
  await post('attempt-fail');assert.equal(rows()[0].attempts,5);assert.ok(await reg('move').isEnabled());await shot(p,'five');await post('move');assert.equal(rows()[0].stage,'已达标');const first=rows()[0];assert.equal(history().length,8);step('5 次含 4 次成功，正好 80%，达标只解锁第二档');
  await reg('new').click();assert.match(await field('level').inputValue(),/^2 /);assert.equal(await field('level').locator('option:disabled').count(),2);
  await field('attempts').fill('5');await field('successes').fill('4');await post('save');assert.ok(await reg('move').isEnabled());const second=rows()[1];
  const other=await login('role.r1');await other.getByTestId('reg-entry-'+second.id).click();await other.getByTestId('reg-move').waitFor();assert.ok(await other.getByTestId('reg-move').isEnabled());
  await post('attempt-fail');await reg('detail').filter({hasText:'66.7 %'}).waitFor();assert.ok(await reg('move').isDisabled());const before=world();const status=await post('move',other,false);assert.deepEqual(world(),before);await shot(other,'stale-rejected');step('另一窗口仍见达标按钮，服务端按最新 4/6 拒绝，历史不追加',{status});
  assert.equal(history().length,10);assert.deepEqual(rows()[0],first);await p.reload();await reg('rule').waitFor();await reg('entry-'+first.id).click();await reg('detail').waitFor();assert.ok(await reg('move').isDisabled());
 }
 assert.equal(rows().length,2);assert.equal(rows()[0].stage,'已达标');assert.equal(rows()[1].attempts,6);assert.equal(rows()[1].successes,4);assert.equal(history().length,10);assert.equal(new Set(history().map(r=>r.id)).size,10);await reg('entry-'+rows()[1].id).click();await reg('detail').waitFor();await shot(p,'final');step('回读两档与十条操作历史，原档不能重开');
}});
