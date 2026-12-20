import {visit} from './harness.mjs';
await visit('next-L',process.argv[2],async({page,bp,s,trial,reload,shot,send,record,controls,ready})=>{
 const form=bp.locator('form.studio-bp-form'),fields=form.locator('input');
 const capture=async name=>{const t=await trial();record(name,{controls:await controls(),text:await bp.innerText(),history:t.history.slice(-2).map(h=>[h.kind,h.operationId,h.status]),disclosures:await bp.locator('details, [aria-expanded],[role=tree],[role=treeitem]').count(),tables:await bp.locator('table').allInnerTexts()})};
 const execute=async (...values)=>{for(const [i,value] of values.entries())await fields.nth(i).fill(String(value));await send(()=>form.locator('button[type=submit]').click());};
 await capture('before');
 for(const [name,parent] of [['甲',0],['乙',1],['丙',2]]){
  await bp.getByRole('button',{name:'Register family member',exact:true}).last().click();await form.waitFor();if(name==='甲')await capture('inputs');await execute(name,parent);await reload();await capture('add-'+name);
 }
 await shot('all');await bp.getByText('Expand one generation',{exact:true}).first().click();await ready();await capture('expand-form');
 for(const parent of [1,2,1]){if(!await form.isVisible()){const enter=bp.getByRole('button',{name:'查看记录',exact:true});if(await enter.isVisible())await enter.click();else await bp.getByRole('button',{name:'刷新',exact:true}).click();}await execute(parent);await capture('children-of-'+parent);if(parent===2)await shot('child');}
 s.finding=s.steps.slice(-3).map(x=>x.tables);
},{width:1440});

