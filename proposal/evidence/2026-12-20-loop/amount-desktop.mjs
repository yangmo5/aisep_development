// Adapter is only for physical field names. The expected amounts, consent to
// record and whose bills are frozen separately, before the first product call.
import {desktop} from './browser.mjs';import {estimates} from './amount-expected.mjs';import {load} from './common.mjs';import assert from 'node:assert/strict';
const [tag,config,dimension='one']=process.argv.slice(2),cases=load(config).items;
await desktop(tag,cases.map(e=>e.source),async({page,guide,open,act,proto,trial,snap,dump,width,rec,write})=>{
 page.setDefaultTimeout(7500);
 for(const [i,item] of cases.entries()){
  const {key,source,name='name',fields,output,dialectYes=1,answered=false}=item;const checks=estimates[key];assert.equal(load(source).key,key);assert.equal(fields.length,checks.fields.length);
  const result={key,source,width,steps:[],errors:[]};(rec.report??=[]).push(result);write();
  try{
   await open(i);await snap(key+'-open');await dump(key+'-open');const beginning=await trial();result.guide=await guide.innerText();
   const field=k=>proto.locator(`[name="${k}"]`),live=proto.getByTestId('ws-live-'+output);
   const cards=async()=>proto.locator('.ws-entry').evaluateAll((nodes,key)=>nodes.map(n=>({id:n.dataset.id,name:n.querySelector('.ws-top strong')?.textContent,amount:Number([...n.querySelectorAll('[data-testid]')].find(el=>el.dataset.testid.endsWith('-'+key))?.textContent),text:n.innerText})),output);
   assert.equal((await cards()).length,0);
   const saved=[];
   for(const [customer,params,amount,store,dependent] of checks.tests){
    if(dependent&&!answered)continue;
    const before=await trial();const step={customer,params,amount,store,before:before.worldHash};result.steps.push(step);write();
    await field(name).fill(customer);
    for(const [j,k] of fields.entries()){
     let v=params[j];if(checks.fields[j]==='dialect'&&dialectYes===0)v=1-v;
     const f=field(k);if(await f.evaluate(n=>n.localName)==='select')await f.selectOption(String(v));else await f.fill(String(v));
    }
    await field(fields[0]).press('Tab');const preview=await trial();step.trialWorld=preview.worldHash;assert.equal(preview.worldHash,before.worldHash);
    step.preview=await live.count()?Number(await live.textContent()):null;step.previewText=await proto.locator('.ws-preview').first().innerText().catch(()=>null);
    if(amount!==null&&step.preview!==amount)result.errors.push({customer,params,expected:amount,observed:step.preview});
    if(store){
     const click=proto.getByTestId('ws-save');await click.focus();const row=await act(()=>page.keyboard.press('Enter'),key+' save');
     assert.equal(row.last.status,'allowed');assert.notEqual(row.worldHash,before.worldHash);
     saved.push([customer,amount]);await proto.locator('.ws-entry').nth(saved.length-1).waitFor();
    }else if(amount===null){
     const button=proto.getByTestId('ws-save');step.buttonDisabled=await button.isDisabled();
     if(!step.buttonDisabled){await button.click();await page.waitForLoadState('networkidle')}
     step.invalidText=await proto.innerText();const fresh=await trial();step.afterAttempt=fresh.worldHash;
     if(fresh.worldHash!==before.worldHash){result.errors.push({params,reason:'invalid input recorded'});break;}
    }
    const persisted=await cards();step.cards=persisted;step.world=(await trial()).worldHash;
    assert.equal(persisted.length,saved.length);assert.equal(new Set(persisted.map(c=>c.id)).size,persisted.length);
    const products=persisted.map(c=>[c.name,c.amount]);if(JSON.stringify(products.sort())!==JSON.stringify(saved.slice().sort()))result.errors.push({reason:'stored',products,saved:saved.slice()});
    if(step.store||!params[0])await snap(key+'-s'+result.steps.length);write();
   }
   const prior=await trial();result.saved=await cards();await page.reload();await proto.waitFor();await guide.waitFor();if(result.saved.length)await proto.locator('.ws-entry').nth(result.saved.length-1).waitFor();assert.deepEqual(await cards(),result.saved);
   const after=await trial();result.reopened=after.worldHash===prior.worldHash&&after.working.hash===beginning.working.hash;assert(result.reopened);await snap(key+'-after');await dump(key+'-after');result.ok=!result.errors.length;
  }catch(e){result.ok=false;result.error=e.message.slice(0,360);console.log(key,result.error);await dump(key+'-error');await snap(key+'-error')}
  write();console.log(key,result.ok,result.steps.length,result.errors.length);
 }
 assert(rec.report.every(c=>c.ok));
},dimension==='all'?[1440,1280]:[1440]);
