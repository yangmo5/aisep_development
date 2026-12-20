import assert from 'node:assert/strict';import {verify} from './application.mjs';
const [suffix,tag,mode='first']=process.argv.slice(2), id='p_20261216_f4faa7';
await verify({id,suffix,tag,empty:mode==='first',width:1280,async check({login,world,shot,out,step}){
 const p=await login('role.owner'),s=p.getByTestId('ws-view'),day=s.locator('input[type=date]'),mins=s.locator('input[name=m]'),name=s.locator('input[name=name]');
 const records=s.locator('.ws-entry'),rows=()=>world()['field.interaction.rows'],summary=s.getByTestId('ws-summary'),values=async()=>[...await records.allInnerTexts()];
 const attempts=async(entries)=>{for(const [when,min,expected,mark] of entries){
  const key=mark||`场次 ${min} · ${when}`;const before=world();await name.fill(key);await day.fill(when);await mins.fill(String(min));
  const preview=await s.locator('.ws-preview').innerText();if(expected!=null)assert.ok(preview.includes(expected.toFixed(2)),preview);
  await s.getByTestId('ws-save').click();
  if(expected==null){await s.getByTestId('ws-error').waitFor();assert.deepEqual(world(),before);assert.equal(await mins.inputValue(),String(min));await shot(p,'denied-'+out.steps.length);step(`${min} 分钟拒绝且保留输入，整库未变`);continue;}
  const text=await records.filter({hasText:key}).innerText();assert.ok(text.includes(expected.toFixed(2)),text);const saved=rows().find(r=>r.name===key);
  assert.equal(saved.m,min*1000);assert.equal(saved.day,Date.parse(when+'T00:00:00Z')/86400000);step(`${when} · ${min} 分钟 · ${expected} 元`,{preview,text});
 }};
 const prior=[90,125,125,160],old=async()=>{const current=await values();for(const [i,min] of [60,61,90,91].entries())assert.ok(current.find(t=>t.includes('场次 '+min+' · 2026-12-17'))?.includes(prior[i]+'.00'));};
 if(mode==='first'||mode==='empty-v2'){
  assert.deepEqual(rows(),[]);await shot(p,'empty');await attempts([60,61,90,91,0,721,1.5].map((n,i)=>['2026-12-17',n,prior[i]]));
 }
 await old();if(['first','second','before','empty-v2'].includes(mode)){assert.equal(rows().length,4);assert.match(await summary.innerText(),/500\.00/);await shot(p,'original');}
 if(mode==='second'||mode==='empty-v2'){
  await attempts([['2026-12-31',61,125],['2027-01-01',61,130],['2027-01-02',91,170],['2027-01-02',60,90],['2027-01-02',721,null]]);
 }
 const initial=world(),previous=await values();await p.reload();await records.first().waitFor();assert.deepEqual(previous,await values());await old();assert.deepEqual(world(),initial);
 if(['read','second','read-v2','empty-v2'].includes(mode)){assert.equal(rows().length,8);assert.match(await summary.innerText(),/1015\.00/);}
 step('刷新后原结算和合计一致',{total:await summary.innerText(),entries:await values()});await shot(p,'final');
}});
