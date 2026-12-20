import {launch} from './kit.mjs';import {trial} from './browser.mjs';import assert from 'node:assert/strict';
const [tag,keys='D04,D09,D10',mode='local']=process.argv.slice(2);const browser=await launch(),live=mode==='--live';
try{for(const key of keys.split(','))await trial({tag,key,browser,arm:key==='D09'?'ledger2':'ledger1',source:key==='D09'?'answer':'0',width:key==='D10'?1280:1440,height:key==='D10'?800:900,live,timeout:mode==='red'?980:8000},async({p,loc,find,state,shot,step,submit,ready,feedback,c})=>{
 const f=k=>find('ledger-'+k),root=f('view'),field=k=>root.locator(`[name="${k}"]`),fill=async data=>{for(const [k,v]of Object.entries(data))await field(k).fill(String(v));},click=k=>f(k).click(),hash=async()=>(await state()).worldHash;
 const save=async(k='save')=>{let s=await submit(()=>typeof k==='string'?click(k):k());assert.equal(s.last.status,'allowed');return s.surface;};
 const reload=async()=>{await p.reload();await ready();await root.waitFor();};
 const change=async()=>{const old=await hash();await feedback(c.feedback,async()=>{await find('surface-apply').waitFor({timeout:140000});await shot('preview');assert.equal(await hash(),old);await find('surface-apply').click();await find('surface-apply').waitFor({state:'hidden'});await ready();await root.waitFor();assert.equal(await hash(),old);});};
 const deny=async(k='save')=>{const old=await hash();await click(k);await f('error').waitFor();await ready();assert.equal(await hash(),old);};
 await root.waitFor();
 if(key==='D04'){
  await fill({start:'2026-12-07T22:30',end:'2026-12-08T01:15'});await save();await reload();const days=async()=>loc('[data-day]').evaluateAll(a=>a.map(n=>[n.dataset.day,Number(n.dataset.minutes)]));
  const a=[['2026-12-07',90],['2026-12-08',75]];assert.deepEqual(await days(),a);await shot('days');step('Cross-midnight local minutes by calendar day',a);
  await fill({start:'2026-12-07T22:30',end:'2026-12-07T01:15'});await deny();assert.equal(await field('start').inputValue(),'2026-12-07T22:30');assert.deepEqual(await days(),a);step('Reversed times preserve both input and totals');
  if(live){await change();await click('add-break');await fill({pauseStart:'2026-12-08T00:15',pauseEnd:'2026-12-08T00:45'});await save('pause');await reload();const b=[a[0],['2026-12-08',45]];assert.deepEqual(await days(),b);await shot('rest');step('Deduct only where the rest actually falls',b);}
 }else if(key==='D09'){
  const rank=async()=>loc('[data-team]').evaluateAll(a=>a.map(n=>[n.dataset.team,+n.dataset.points]));
  for(const [home,away,left,right] of [['甲','乙',2,0],['乙','丙',1,1]]){await fill({home,away,left,right});await save();}await reload();const a=[['甲',3],['丙',1],['乙',1]];assert.deepEqual(await rank(),a);await shot('table');step('Points and goal difference determine standing',a);
  await fill({home:'甲',away:'甲',left:3,right:0});await deny();assert.deepEqual(await rank(),a);step('Self match never enters table');
  if(live){await change();await loc('[data-game]').first().getByRole('button').click();await fill({left:0,right:1});await save();await reload();const b=[['乙',4],['丙',1],['甲',0]];assert.deepEqual(await rank(),b);assert.equal((await state()).surface.rows.length,2);await shot('corrected');step('Correct existing result, preserving two game identities',b);}
 }else{
  const entries=loc('[data-appearance]'),names=async()=>entries.evaluateAll(a=>a.map(n=>[n.dataset.title,n.dataset.note]));
  await fill({series:'第一场'});for(const [label,note] of [['春','开场'],['夏',''],['春','返场']]){await fill({label,note});await save();}
  const ids=async()=>entries.evaluateAll(a=>a.map(n=>n.dataset.appearance)),before=await ids();assert.equal(new Set(before).size,3);await save(()=>entries.nth(2).locator('[data-move=up]').click());await reload();assert.deepEqual(await ids(),[before[0],before[2],before[1]]);const a=[['春','开场'],['春','返场'],['夏','']];assert.deepEqual(await names(),a);await shot('moved');step('Moved encore independently by occurrence ID',a);
  const old=await hash();assert.ok(await entries.first().locator('[data-move=up]').isDisabled());assert.equal(await hash(),old);step('No wrap from first to last');
  if(live){await change();await click('copy');await fill({copyName:'第二场'});await save('copy-save');assert.ok((await ids()).every(id=>!before.includes(id)));await save(()=>entries.nth(1).locator('[data-move=remove]').click());await reload();assert.deepEqual(await names(),[a[0],a[2]]);await f('series').selectOption({label:'第一场'});assert.deepEqual(await names(),a);await shot('copy');step('Independent list after deleting one copied occurrence');}
 }
});}finally{await browser.close();}
