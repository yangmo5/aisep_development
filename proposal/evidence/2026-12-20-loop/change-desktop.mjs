import {desktop} from './browser.mjs';import {load,dir} from './common.mjs';import assert from 'node:assert/strict';import {writeFileSync} from 'node:fs';import {join} from 'node:path';
const [tag,mode='observe',sizes='one',p='restore-P',t='restore-T',pReplay='price2',tReplay='shift3']=process.argv.slice(2),replays=[pReplay,tReplay];
await desktop(tag,[p,t],async({page,rec,api,open,trial,snap,guide,act,width})=>{
 page.setDefaultTimeout(13000);
 const preview=page.getByTestId('rule-preview'),discard=page.getByTestId('discard-rule'),chat=page.locator('textarea[name=message]:visible');
 const save=(name,text)=>writeFileSync(join(dir,tag,width+'-'+name+'.txt'),text+'\n');
 const ready=async()=>{await preview.waitFor();await discard.waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="apply-rule"]')?.disabled===false)};
 for(const [i,replay] of replays.entries()){
  const q=load(replay);let state=await trial(i),seq=0;
  for(const {op,input,result}of q.steps.filter(step=>step.side==='main'&&step.input)){
    const id='action.rules.'+op,values=Object.fromEntries(Object.entries(input).map(([key,value])=>['rules.'+op+'.'+key,value]));
    const a=await page.request.post(api(i),{data:{kind:'command',version:state.version,expectedRevision:state.revision,requestId:'seed.'+(++seq),actionId:id,input:values}});assert(a.ok(),(await a.text()).slice(0,195));state=await a.json();assert.equal(state.last.status,result.status);
  }
  assert.deepEqual(state.linkedRecords.tables[0].rows,q.base.rows);await open(i);await chat.fill(q.text);await chat.press('Enter');await ready();await snap('open'+i);save('open'+i,await preview.ariaSnapshot());rec['guide'+i]=await guide.innerText();
  if(mode!=='observe'){
   const form=preview.locator('form.lr-form'),doIt=preview.getByRole('button',{name:i?'对调两晚':'离场结账',exact:true});
   await doIt.focus();await page.keyboard.press('Enter');await form.waitFor();await snap('form'+i);save('form'+i,await form.ariaSnapshot());
   const input=k=>form.locator(`[name$=".${k}"]`);
   if(!i){await input('leaveMin').fill('14:31')}
   else{await input('shiftA').selectOption('t');await input('shiftB').selectOption('r')}
   await form.locator('[type="submit"]').focus();const result=await act(()=>page.keyboard.press('Enter'),'preview'+i);
   const pair=result.last.ruleComparison;rec['observation'+i]=pair;assert.equal(pair.preview,'allowed');assert.equal(pair.original,i?'denied':'allowed');
   const diff=preview.locator('.lr-preview-info');const expected=i?/原来.*不能.*现在.*可以/:/40.*→.*50/;
   await diff.filter({hasText:expected}).waitFor();assert.match(await diff.innerText(),expected);await snap('after'+i);
   assert.equal((await trial()).worldHash,state.worldHash);
   if(!i){assert.equal(pair.value.original,40);assert.equal(pair.value.preview,50);assert.match(rec.guide0,/已结.*40.*未结.*50/)}
  }
  await page.reload();await ready();await guide.waitFor();rec['guideReload'+i]=await guide.innerText();await snap('reload'+i);if(mode!=='observe')assert.match(await preview.locator('.lr-preview-info').innerText(),i?/原来.*不能.*现在.*可以/:/40.*→.*50/);await discard.click();await preview.waitFor({state:'hidden'});await guide.waitFor();const current=await trial();assert.equal(current.worldHash,state.worldHash);assert.equal(current.working.hash,state.working.hash);rec['draft'+i]=await chat.inputValue();rec['restored'+i]=await guide.innerText();assert.equal(rec['draft'+i],q.text);await snap('original'+i);
 }
},sizes==='all'?[1440,1280]:[1440],replays);
