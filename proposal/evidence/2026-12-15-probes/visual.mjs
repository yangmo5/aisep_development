import {visit} from './harness.mjs';
const [label,subset]=process.argv.slice(2);
for(const k of subset) await visit('next-'+k,label+'-'+k,async({page,bp,s,trial,reload,shot,send,record,controls,ready})=>{
 const form=bp.locator('form.studio-bp-form'),fields=form.locator('input,select,textarea');
 const open=async name=>{if(!(await form.isVisible()))await bp.getByRole('button',{name,exact:true}).last().click();await form.waitFor()};
 const capture=async name=>{const t=await trial();record(name,{controls:await controls(),text:await bp.innerText(),history:t.history.slice(-2).map(h=>[h.kind,h.operationId,h.status]),rendered:await bp.locator('h1,h2,h3,strong,b,[role=heading]').allInnerTexts(),visual:await bp.locator('canvas,iframe,svg:not([aria-hidden=true]),img,[role=img],audio,video,input[type=file],[role=tree]').evaluateAll(els=>els.map(el=>[el.tagName,el.getAttribute('role'),el.getAttribute('aria-label')])),tables:await bp.locator('table').allInnerTexts()})};
 const fill=async values=>{for(const [i,value] of values.entries()){const box=fields.nth(i);if(await box.evaluate(e=>e.tagName)==='SELECT')await box.selectOption(String(value));else await box.fill(String(value));}};
 const go=async()=>{const result=await send(()=>form.locator('[type=submit]').click());const t=await trial();record('submit',{result,last:t.history.at(-1),text:await bp.innerText()});};
 const commit=async values=>{await fill(values);await go()};
 await capture('before');
 if(k==='F'){
  for(const values of [['东侧采风点','31.2304','121.4737'],['西侧采风点','31.2250','121.3600']]){await open('Add collection point');await commit(values);await reload();}
  await capture('reloaded');await shot('after');s.finding=s.steps.at(-1).tables;
 }else if(k==='K'){
  await open('Write Markdown note');await fill(['短笺','## 小记']);await page.waitForTimeout(600);await capture('heading');
  await fields.nth(1).fill('**标题**');await page.waitForTimeout(600);await capture('strong');await shot('typing');
  await go();await reload();await capture('reloaded');await shot('after');s.finding=s.steps.at(-1).tables;
 }else throw Error('Unknown task');
 await bp.getByRole('button',{name:'查看第 1 条记录'}).click();await ready();await capture('detail');await shot('detail');
},{width:k==='K'?1280:1440});
