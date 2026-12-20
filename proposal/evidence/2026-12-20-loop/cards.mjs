// A saved, unanswered card in a copy only. Never submit to AI or mutate the source.
import {desktop} from './browser.mjs';import assert from 'node:assert/strict';import {load} from './common.mjs';
const [tag,sizes,...sources]=process.argv.slice(2);
await desktop(tag,sources,async({page,rec,snap,url,write})=>{
 const panel=page.getByTestId('studio-intake-card'),choice=panel.locator('input[type=radio]:visible'),edit=panel.locator('textarea:visible'),custom=panel.locator('[data-option-id="__other__"]:visible');
 const nav=label=>panel.getByRole('button',{name:label,exact:true});
 for(const [i,src] of sources.entries()){
  const r=load(src),q=r.turns[0].questions;assert(q?.length);
  const step={src,questions:q.length,initial:[],roundtrip:[]};rec.steps.push(step);write();
  await page.goto(url(i));await panel.waitFor();
  for(const [j,item] of q.entries()){
   const original=await panel.innerText();step.initial.push(original);write();
   assert.equal(await page.locator('[data-testid=studio-intake-card]:visible').count(),1);
   assert.equal(await panel.locator('input:checked:visible').count(),0);assert(await choice.count()>=3);
   if(item.recommendation?.kind==='practice')assert(original.includes('推荐'));
   if(item.recommendation?.kind==='ai')assert(original.includes('AI 建议'));
   await snap(src+'-start'+j);
   await choice.first().focus();await page.keyboard.press('Space');assert(await choice.first().isChecked());
   await custom.check();const text=`我的办法 ${j+1}，不按推荐。`;await edit.fill(text);
   await choice.nth(1).check();assert.equal(await edit.count(),0);await custom.check();assert.equal(await edit.inputValue(),text);
   if(j<q.length-1){await nav('下一题').focus();await page.keyboard.press('Enter')}
  }
  await page.reload();await panel.waitFor();
  for(let j=q.length-1;j>=0;j--){
   const actual=await edit.inputValue();step.roundtrip.push(actual);assert.equal(actual,`我的办法 ${j+1}，不按推荐。`);
   if(j>0)await nav('上一题').click();
  }
  await snap(src+'-reload');await page.goto(url(i,'en'));await panel.waitFor();await edit.waitFor();step.english=await panel.innerText();assert.equal(await edit.inputValue(),'我的办法 1，不按推荐。');
  await page.goto(url(i));await panel.waitFor();assert.equal(await edit.inputValue(),'我的办法 1，不按推荐。');
  step.layout=await panel.evaluate(x=>({overflow:x.scrollWidth>x.clientWidth+1,height:x.offsetHeight}));assert(!step.layout.overflow);step.ok=true;write();
 }
 assert.equal(rec.posts.length,0);assert.equal(rec.models.length,0);
},sizes==='all'?[1440,1280]:[1440],[],'studio-intake-card');
