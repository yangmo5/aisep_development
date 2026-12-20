import assert from 'node:assert/strict';import {verify} from './application.mjs';
const [suffix,tag,mode='first']=process.argv.slice(2),id='p_20261216_b9997e';
await verify({suffix,tag,id,empty:mode==='first',width:1280,async check({login,world,step,shot,out}){
 const page=await login('role.owner'),sheet=page.getByTestId('ws-view'),records=sheet.locator('.ws-entry'),rows=()=>world()['field.interaction.rows'];
 const fill=async fields=>{for(const [key,v]of Object.entries(fields))await sheet.locator('input[name='+key+']').fill(String(v))};
 const save=async n=>{const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/')),sheet.getByTestId('ws-save').click()]);assert.equal(response.status(),200);await page.waitForLoadState('networkidle');await records.nth(n-1).waitFor();assert.equal(rows().length,n)};
 const totals=async(target,expected)=>{const text=await target.innerText();for(const v of expected)assert.ok(text.replaceAll('−','-').includes(v.toFixed(2)),text);return text};
 if(mode==='first'){
  await fill({name:'同名试算',left_pd:33,right_pd:31,frame_center:64,left_rim:50,right_rim:45});
  out.preview=await totals(sheet.locator('.ws-preview'),[1,-1,52,47]);await save(1);
  await fill({name:'同名试算',left_pd:32,right_pd:32,frame_center:64,left_rim:54,right_rim:49});
  await totals(sheet.locator('.ws-preview'),[0,54,49]);await save(2);
  const start=rows(),target=start.find(r=>r.left_rim===54000),first=start.find(r=>r.left_rim===50000);assert.ok(target&&first&&target.id!==first.id&&first.name===target.name);step('同名两组分别计算左右和零移心，编号不同');
  await records.filter({hasText:'54.00'}).getByRole('button',{name:'修改',exact:true}).click();await fill({left_pd:0});await sheet.getByTestId('ws-save').click();await sheet.getByTestId('ws-error').waitFor();assert.deepEqual(rows(),start);assert.equal(await sheet.locator('[name=left_pd]').inputValue(),'0');await shot(page,'invalid');step('左参数为零时拒绝且保留输入，两条历史都未改变');
  await fill({left_pd:30.5});await totals(sheet.locator('.ws-preview'),[-1.5,0,57,49]);await save(2);
  assert.deepEqual(rows().find(r=>r.id===first.id),first);assert.deepEqual(rows().find(r=>r.id===target.id),{...target,left_pd:30500});step('只改选中的第二组，保留原编号及另一组的全部值');
 }
 await page.reload();await records.nth(1).waitFor();assert.equal(await records.count(),2);out.entries=[await totals(records.filter({hasText:'52.00'}),[1,-1,52,47]),await totals(records.filter({hasText:'57.00'}),[-1.5,0,57,49])];await shot(page,'readback');step('刷新后两条结果方向与尺寸保持分离');
}});
