import {visit} from './harness.mjs';
const [src,label,task]=process.argv.slice(2);
await visit(src,label,async({page,bp,s,trial,reload,shot,send,record,controls,ready})=>{
 const form=bp.locator('form.studio-bp-form'),fields=form.locator('input,select,textarea');s.downloads=[];page.on('download',d=>s.downloads.push(d.suggestedFilename()));
 const open=async name=>{if(!(await form.isVisible()))await bp.getByRole('button',{name,exact:true}).last().click();await form.waitFor()};
 const capture=async name=>{const t=await trial();record(name,{controls:await controls(),text:await bp.innerText(),history:t.history.slice(-2).map(h=>[h.kind,h.operationId,h.status]),downloads:[...s.downloads],links:await bp.locator('a[download]').count()})};
 const fill=async values=>{for(const [i,value] of values.entries()){const box=fields.nth(i);if(await box.evaluate(e=>e.tagName)==='SELECT')await box.selectOption(String(value));else await box.fill(String(value));}};
 const go=async()=>{const result=await send(()=>form.locator('[type=submit]').click());const t=await trial();record('submit',{result,last:t.history.at(-1),text:await bp.innerText()});};
 const commit=async values=>{await fill(values);await go()};
 await capture('before');
 if(task==='csv'){
  await open('Register artwork price list entry');await fill(['青釉杯','36.50']);await capture('inputs');
  const validation=await fields.nth(1).evaluate(e=>({value:e.value,step:e.step,stepMismatch:e.validity.stepMismatch,valid:e.validity.valid}));
  record('decimal',{validation});if(!validation.valid){await form.locator('[type=submit]').click();await page.waitForTimeout(180);await capture('decimal-attempt');await commit(['青釉杯','36'])}else await go();
  await reload();await capture('reloaded');await bp.getByText('CSV export of price list entries',{exact:true}).first().click();await ready();await page.waitForTimeout(650);
  if(await form.locator('[type=submit]').isVisible())await go();await page.waitForTimeout(500);await capture('csv');await shot('after');s.finding={validation,downloads:s.downloads};
  await bp.getByRole('button',{name:'查看第 1 条记录'}).click();await ready();await capture('detail');await shot('detail');
 }else if(task==='check'){
  const t=await trial();record('flow',{flow:t.flowCheck});const button=page.getByTestId('trial-options');if(await button.isVisible())await button.click();await page.waitForTimeout(150);await capture('options');await shot('options');
 }else if(task==='inspect'){const t=await trial();record('schema',{actions:t.commands.map(c=>({id:c.id,name:c.name,fields:c.inputs?.map(i=>[i.name,i.type])})),queries:t.queries.map(c=>c.name)});await shot('inspect');}
 else throw Error('Unknown task');
},{width:1440});
