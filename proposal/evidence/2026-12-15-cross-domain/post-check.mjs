import{trial}from'./post-browser.mjs';import{launch}from'./post-kit.mjs';import assert from'node:assert/strict';
const [tag,keys]=process.argv.slice(2);const browser=await launch();
try{for(const key of keys.split(','))await trial({tag,key,arm:'postrun',source:'answer',sourceRoot:'tmp/cross-post/code',browser,timeout:12000},async({r,p,state,shot,step,submit,find})=>{
 const snap=await state(),plan=snap.surface?.plan;r.plan=plan;r.taskPass=false;const root=p.locator('.studio-bp').first();
 const fields=async()=>root.locator('input:visible,select:visible,textarea:visible').evaluateAll(a=>a.map(n=>[n.name,n.getAttribute('aria-label'),n.type]));
 step('Initial controls',await fields());const fill=async(k,v)=>root.locator(`[name=${k}]`).fill(v);
 if(key==='Y02'){
  assert.equal(plan.kind,'path');await fill('name','活动室');await fill('width','8');await fill('height','6');await submit(()=>find('path-create').click());
  const points=[[1,1],[4,1],[4,3],[7,3]];
  for(const [x,y]of points){await fill('x',String(x));await fill('y',String(y));await submit(()=>find('path-add').click());}
  step('Four vertices',await find('path-summary').innerText());step('Canvas tools',await fields());await shot('line');assert.ok((await find('path-total').innerText()).includes('8'));
  r.gap='The polyline length can be calculated. No editable total-distance limit, start/exit identity or half-meter snapping.';
 }else if(key==='Y03'){
  assert.equal(plan.kind,'roster');await fill('name','北畦浇水');const draft=await submit(()=>find('roster-create').click());step('Draft fields',Object.keys(draft.surface.rows[0]));step('Draft controls',await fields());await shot('draft');r.gap='Position capacities and review steps do not express one task on a date and time period with a sole assignee. No date/period input.';
 }
 r.display=await root.innerText();step('Missing semantics',r.gap);
});}finally{await browser.close();}
