import{launch}from'./post-kit.mjs';import{trial}from'./post-browser.mjs';import assert from'node:assert/strict';
const [tag,key,mode,arm='fixedgeo2']=process.argv.slice(2),browser=await launch(),live=mode==='--live';
try{await trial({tag,key,arm,browser,source:'answer',live,timeout:11000,width:key==='Y02'?1280:1440,height:key==='Y02'?800:900},async({p,r,c,find,submit,step,state,ready,shot,feedback})=>{
 const f=k=>find('geo-'+k),root=f('view'),field=k=>root.locator(`[name=${k}]`),click=k=>f(k).click(),canvas=f('canvas');await root.waitFor();
 const fill=async values=>{for(const [k,v]of Object.entries(values))await field(k).fill(String(v));};
 const write=async fn=>{const res=await submit(fn);assert.equal(res.last.status,'allowed');return res.surface;};const save=name=>write(()=>click(name));
 const location=async(x,y)=>{await canvas.scrollIntoViewIfNeeded();return canvas.evaluate((n,{x,y,profile})=>{const rect=n.querySelector('rect'),w=rect.width.baseVal.value,h=rect.height.baseVal.value;const q=new DOMPoint(rect.x.baseVal.value+w*x/(profile?200:8),rect.y.baseVal.value+h*(1-(profile?(y+5)/40:y/6))).matrixTransform(n.getScreenCTM());return [q.x,q.y];},{x,y,profile:key==='H02'});};
 const point=async(x,y)=>{const where=await location(x,y);return write(()=>p.mouse.click(...where));};
 const evolve=async()=>{const prev=await state();await feedback(c.feedback,async()=>{const b=find('surface-apply');await b.waitFor({timeout:process.env.AISEP_TRIAL_ARCHIVE?11000:65000});assert.equal((await state()).worldHash,prev.worldHash);await shot('preview');await b.click();await b.waitFor({state:'hidden'});await ready();});const next=await state();assert.notEqual(prev.version,next.version);assert.equal(prev.worldHash,next.worldHash);return next.surface;};
 const reload=async()=>{await p.reload();await ready();await root.waitFor();await canvas.waitFor();};
 if(key==='H02'){
  await fill({name:'松林步道'});await save('create');let s=await point(100,20);assert.equal(s.points[1].y,20);
  for(let i=0;i<3;i++)s=await write(()=>canvas.press('ArrowDown'));
  assert.deepEqual(s.points.map(v=>[v.x,v.y]),[[0,0],[100,17]]);const summary=await f('summary').innerText();assert.match(summary,/17\.0%/);assert.match(await f('list').innerText(),/\+17\.0%/);await shot('slope');step('A click and three arrows give +17.0% and 17 m ascent',summary);
  const from=await location(100,17),to=await location(0,17),prev=await state();await p.mouse.move(...from);await p.mouse.down();await p.mouse.move(...to,{steps:12});await p.mouse.up();await f('notice').filter({hasText:'严格递增'}).waitFor();assert.equal((await state()).worldHash,prev.worldHash);await shot('deny');step('Illegal drag springs back without a write');
  if(!live)return;await evolve();await click('tab-cursor');await fill({distance:50});s=await save('inspect');assert.equal(s.rows[0].cursor,50);assert.deepEqual(s.points,prev.surface.points);await reload();await click('tab-cursor');const display=await f('readout').innerText();assert.match(display,/8\.5.*17\.0%/);assert.deepEqual((await state()).surface.points,s.points);await shot('cursor');step('Interpolated at 50 m. Cursor saved on the same profile',display);
 }else{
  await fill({name:'活动室',width:'8.0',height:'6.0',limit:'12.00'});await save('create');await point(7,3);await point(1,1);await point(4,1);await point(4,3);const s=await point(7,3);assert.equal(s.tracks[0].end,s.ends[0].id);assert.match(await f('list').innerText(),/8\.00 m/);await shot('first');step('E1 and S1 joined by two bends',await f('list').innerText());
  const prev=await state();const where=await location(9,1);await p.mouse.click(...where);await f('notice').filter({hasText:'越界'}).waitFor();assert.equal((await state()).worldHash,prev.worldHash);step('Out of bounds click on the margin ignored');
  if(!live)return;const next=await evolve();assert.deepEqual(next.points,s.points);await click('tab-start');await point(1,6);for(const [x,y]of [[1,1],[4,1],[4,3],[7,3]])await point(x,y);
  assert.match(await f('summary').innerText(),/21\.00/);assert.match(await f('list').innerText(),/13\.00/);await shot('both');const before=await state();await f('visible-0').uncheck();assert.match(await f('summary').innerText(),/21\.00[\s\S]*可见\s*1/);await f('only').check();assert.doesNotMatch(await f('list').innerText(),/8\.00/);await reload();assert.match(await f('list').innerText(),/13\.00/);assert.equal((await state()).worldHash,before.worldHash);await shot('limit');step('Hide and filter leave route count, distance and warnings intact',await f('summary').innerText());
 }
 assert.ok(await root.evaluate(n=>n.clientWidth>=n.scrollWidth-1));
});}finally{await browser.close()}
