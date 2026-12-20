import {launch} from './kit.mjs';import {trial} from './touch1-browser.mjs';import assert from 'node:assert/strict';
const [tag,keys='D07,D08',mode='local',arm='ratio1']=process.argv.slice(2);const browser=await launch(),live=mode==='--live';
try{for(const key of keys.split(','))await trial({tag,key,browser,arm,width:key==='D08'?1440:1280,height:key==='D08'?900:800,live,timeout:mode==='red'?950:8000,source:key==='D08'?'answer':'0'},async({p,loc,find,state,shot,step,submit,ready,feedback,c})=>{
 const pay=key==='D08';const f=k=>find('qty-'+k),root=f('view'),field=k=>root.locator(`[name="${k}"]`),fill=(k,v)=>field(k).fill(String(v)),click=k=>f(k).click(),hash=async()=>(await state()).worldHash;
 const save=async(k='save')=>{let s=await submit(()=>click(k));assert.equal(s.last.status,'allowed');return s.surface;};
 const edit=async(name,target,rows,base)=>{if(base)await fill('base',base);await fill('target',target);for(const [i,[l,v]] of rows.entries()){
   if(!await field(`label-${i}`).count())await click('add');await fill(`label-${i}`,l);await fill(`value-${i}`,v);}};
 const vals=async()=>Object.fromEntries(await loc('[data-qty-row]').evaluateAll(rows=>rows.map(n=>[n.dataset.qtyRow,[...n.querySelectorAll('[data-result]')].map(x=>x.textContent)])));
 const reload=async()=>{await p.reload();await ready();await root.waitFor();};
 const change=async(text,check,cancel=false,label='feedback')=>{const old=await hash();await feedback(text,async()=>{await find('surface-apply').waitFor({timeout:180000});await shot(label+'-preview');assert.equal(await hash(),old);if(check)await check();const b=cancel?loc('dialog[open]').getByRole('button',{name:'取消',exact:true}):find('surface-apply');await b.click();await find('surface-apply').waitFor({state:'hidden'});await ready();await root.waitFor();assert.equal(await hash(),old);},label);};
 await root.waitFor();
 if(!pay){
  await edit('面包',6,[['粉',400],['盐',6]],8);const initial={'粉':['300'],'盐':['4.5']};assert.deepEqual(await vals(),initial);await save();await reload();assert.deepEqual(await vals(),initial);await shot('scaled');step('Eight to six from original base',initial);
  const old=await hash();await fill('target',0);await click('save');await f('error').waitFor();assert.equal(await hash(),old);assert.equal(await field('base').inputValue(),'8');await fill('target',6);step('Zero rejected with original recipe intact');
  if(live){await change(c.feedback);await fill('alternate',12);assert.deepEqual(await vals(),{'粉':['300','600'],'盐':['4.5','9']});assert.equal(await field('base').inputValue(),'8');assert.equal((await state()).surface.rows.length,2);await shot('compare');step('Side-by-side 6 and 12 derived from 8, no extra writes',await vals());}
 }else{
  const shares=async weights=>{await edit('运费',10,weights.map((v,i)=>[['甲','乙','丙'][i],v]));await save();};
  const a={甲:['3.34'],乙:['3.33'],丙:['3.33']},b={甲:['1.67'],乙:['3.33'],丙:['5.00']},last={甲:['3.33'],乙:['3.33'],丙:['3.34']};
  await shares([1,1,1]);assert.deepEqual(await vals(),a);step('3.34 + 3.33 + 3.33');await click('new');await shares([1,2,3]);assert.deepEqual(await vals(),b);await reload();assert.deepEqual(await vals(),b);step('Equal and unequal weights reconcile exactly to 10.00',[a,b]);
  await click('new');const old=await hash();await edit('运费',10,[['甲',0],['乙',0],['丙',0]]);await click('save');await f('error').waitFor();assert.equal(await hash(),old);assert.deepEqual(await vals(),{});step('Zero weights do not show an allocation or write any data');
  await shares([1,1,1]);await save('settle');const select=i=>f('history').selectOption({index:i});await select(0);assert.deepEqual(await vals(),a);await shot('initial');
  if(live){await change(c.feedback);await f('sort').check();assert.deepEqual(await vals(),a);assert.deepEqual(Object.keys(await vals()),['乙','丙','甲']);step('Ascending display order preserves the registered first recipient');
   if(process.env.AISEP_KEEP_FIRST==='1')return;
   const preview=async()=>{const msg=await find('allocation-differences').innerText();assert.match(msg,/甲\s+3.34 → 3.33/);assert.match(msg,/丙\s+3.33 → 3.34/);assert.equal(await find('allocation-differences').locator('p').count(),2);};
   await change(c.extraFeedback,preview,true,'cancel');assert.deepEqual(await vals(),a);step('Preview two changes, cancel, amounts stay fixed');
   await change(c.extraFeedback,preview,false,'apply');await reload();assert.deepEqual(await vals(),last);assert.equal(await f('sort').isChecked(),true);await shot('reallocated');await select(2);assert.deepEqual(await vals(),a);await select(1);assert.deepEqual(await vals(),b);step('Draft ties now favor last. Settlement and unequal existing calculation both unchanged',[last,a,b]);}
 }
});}finally{await browser.close();}
