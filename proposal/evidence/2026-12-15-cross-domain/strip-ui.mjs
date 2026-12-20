import {trial}from'./browser.mjs';import{launch}from'./kit.mjs';import assert from'node:assert/strict';
const [tag,mode,arm='fixedstrip']=process.argv.slice(2),live=mode==='--live',browser=await launch();
try{await trial({tag,key:'H06',arm,source:'answer',browser,live,width:1280,height:800,timeout:9200},async({p,c,find,ready,submit,step,shot,state,feedback})=>{
 const f=id=>find('strip-'+id),root=f('view'),field=k=>root.locator(`[name="${k}"]`),click=id=>f(id).click();await root.waitFor();
 const fill=async fields=>{for(const [k,v] of Object.entries(fields))await field(k).fill(String(v));};
 const save=async fn=>{const x=await submit(fn);assert.equal(x.last.status,'allowed',JSON.stringify(x.last).slice(-250));return x.surface;};
 await fill({name:'街角店',text:'山茶铺',limit:400,left:15,right:15});await save(()=>click('create'));
 for(const [i,n]of [110,90,100].entries()){
  const x=f('row-'+i).locator('input[name=width]');if(i===1){const hash=(await state()).worldHash;await x.fill('301');await click('save-1');await f('notice').filter({hasText:/宽度/}).waitFor();assert.equal((await state()).worldHash,hash);}
  await x.fill(String(n));await save(()=>click('save-'+i));
 }
 const move=async(i,delta)=>{await f('drawing').scrollIntoViewIfNeeded();const rect=await f('drawing').boundingBox(),part=await f('part-'+i).boundingBox();const x=part.x+part.width/2,y=part.y+part.height/2;
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+delta*rect.width/400,y,{steps:8});return save(()=>p.mouse.up());};
 const first=await move(1,8);assert.deepEqual(first.blocks.map(v=>v.gap),[0,18,10]);assert.match(await f('total').innerText(),/358/);await shot('first');step('Drag middle by +8. Only first gap changes. Total 358');
 const second=await move(2,-15);assert.deepEqual(second.blocks.map(v=>v.gap),[0,18,0]);assert.match(await f('total').innerText(),/348/);await p.reload();await ready();await root.waitFor();assert.deepEqual((await state()).surface.blocks,second.blocks);step('Clamp to zero; total 348 after refresh');if(!live)return;
 const prev=await state();await feedback(c.feedback,async()=>{const x=find('surface-apply');await x.waitFor({timeout:process.env.AISEP_TRIAL_ARCHIVE?11000:65000});assert.equal((await state()).worldHash,prev.worldHash);await shot('preview');await x.click();await x.waitFor({state:'hidden'});await ready();});assert.deepEqual((await state()).surface.blocks,second.blocks);
 const done=await move(2,17);assert.deepEqual(done.blocks.map(v=>v.gap),[0,18,15]);await p.reload();await ready();await root.waitFor();assert.match(await f('total').innerText(),/363/);assert.deepEqual((await state()).surface.blocks,done.blocks);await shot('saved');step('Future drags snap to 5. Left gap still 18; right 15. Total 363',done.blocks);
});}finally{await browser.close()}
