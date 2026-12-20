import {visit} from './harness.mjs';
const [src,label,task='inspect']=process.argv.slice(2);
await visit(src,label,async({page,bp,s,trial,reload,shot,send,record,controls})=>{
 const form=bp.locator('form.studio-bp-form'),fields=form.locator('input,select,textarea');
 const open=async name=>{if(!(await form.isVisible()))await bp.getByRole('button',{name,exact:true}).last().click();await form.waitFor()};
 const capture=async name=>{const t=await trial();record(name,{controls:await controls(),text:await bp.innerText(),commands:t.commands.map(c=>({name:c.name,inputs:c.inputs?.map(i=>i.name)})),queries:t.queries.map(c=>c.name),flow:t.flowCheck?.status})};
 const commit=async values=>{for(const [i,value] of values.entries()){const box=fields.nth(i);if(await box.evaluate(e=>e.tagName)==='SELECT')await box.selectOption(String(value));else await box.fill(String(value));}const result=await send(()=>form.locator('[type=submit]').click());const t=await trial();record('submit',{values,result,last:t.history.at(-1),text:await bp.innerText()});};
 await capture('before');
 if(task==='attendance'){
  for(const values of [['甲','2026-12-15',true],['乙','2026-12-15',false],['乙','2026-12-16',true],['甲','2026-12-15',false],['乙','2026/12/16',false]]){
   await open('Set daily attendance checkmark');if(s.steps.length===1)await capture('inputs');await commit(values);if(s.steps.length===6){await reload();await capture('after-correction');await shot('corrected');}
  }
 }else if(task!=='inspect'){await open(task);await capture('inputs');return;}
 await reload();await capture('reload');await shot('after');s.finding=s.steps.at(-1).text.slice(-245);
},{width:1280});
