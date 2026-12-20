import {launch} from './kit.mjs';import {trial} from './browser.mjs';import assert from 'node:assert/strict';
const [tag,keys='G02,G06',mode='local']=process.argv.slice(2);const browser=await launch(),live=mode==='--live';
try{for(const key of keys.split(',')){
 const gap=key==='G02',W=gap?1000:1200,H=gap?500:800,a=gap?10:0,b=gap?415:300,m=gap?'32.00%':'31.25%',left=gap?340000:660000;
 await trial({tag,key,browser,arm:gap?'nest1':'nest2',source:'answer',width:gap?1440:1280,height:gap?900:800,live,timeout:mode==='red'?1200:8700},async({p,loc,find,state,shot,step,submit,ready,feedback,c})=>{
 const f=k=>find('nest-'+k),root=f('view'),fill=(k,v)=>root.locator(`[name="${k}"]`).fill(String(v)),click=k=>f(k).click(),hash=async()=>(await state()).worldHash;
 const save=async k=>{let s=await submit(()=>typeof k==='string'?click(k):k());assert.equal(s.last.status,'allowed');return s.surface;};
 const reload=async()=>{await p.reload();await ready();await root.waitFor();};
 const change=async()=>{const old=await hash();await feedback(c.feedback,async()=>{await find('surface-apply').waitFor({timeout:130000});await shot('preview');assert.equal(await hash(),old);await find('surface-apply').click();await find('surface-apply').waitFor({state:'hidden'});await ready();await root.waitFor();assert.equal(await hash(),old);});};
 async function drag(i,x,y,placed=true,fail=false,locked=false){
  const item=f((placed?'piece':'stage')+i),canvas=f('sheet');await canvas.scrollIntoViewIfNeeded();await item.scrollIntoViewIfNeeded();const box=await canvas.boundingBox(),t=await item.boundingBox();
  const start=[t.x+t.width/2,t.y+t.height/2],dest=[box.x+x*box.width/W+(placed?t.width/2:0),box.y+y*box.height/H+(placed?t.height/2:0)];
  const old=await hash();await p.mouse.move(...start);await p.mouse.down();await p.mouse.move(dest[0],dest[1],{steps:10});
  if(locked){await p.mouse.up();await ready();assert.equal(await hash(),old);return;}
  const status=await f('position').innerText();step('drag-preview',{i,x,y,status,box});if(fail)await shot('reject');
  assert.equal(await hash(),old);const res=await submit(()=>p.mouse.up());assert.equal(res.last.status,fail?'denied':'allowed');if(fail)assert.equal(await hash(),old);
 }
 async function verify(turned=false){
  const s=(await state()).surface;assert.equal(s.pieces.length,2);const result=s.pieces.map(({x,y,width,height,placed})=>[x,y,width,height,placed]);
  assert.deepEqual(result,[[a,a,gap?400:300,gap?200:500,true],[b,a,gap?(turned?200:400):300,gap?(turned?400:200):500,true]]);
  assert.equal(await f('util').innerText(),m);assert.ok((await f('remain').innerText()).replaceAll(',','').includes(String(left)));step('Positions, sizes, area and occupancy',{result,left,m});
 }
 await root.waitFor();await fill('w',W);await fill('h',H);if(gap){await fill('gap',5);await fill('inset',10);}await save('create');
 for(let i=0;i<2;i++){
  await fill('width',gap?400:500);await fill('height',gap?200:300);await save('add');if(!gap)await click('turn');
  await drag(i,i?(gap?412:300):a,a,false);
 }
 await verify();await shot('placed');await drag(1,gap?300:250,gap?100:0,true,true);await verify();await reload();await verify();step('Rejected overlap and retained both pieces after reload');
 if(live){await change();await verify();if(gap){await f('piece1').click();await save('lock');assert.ok(await f('turn').isDisabled());await drag(1,100,100,true,false,true);await verify();await save('lock');await save('turn');await reload();await verify(true);step('Individual lock holds, released piece rotates about top left');}
 else{assert.ok(!await f('snap').isChecked());await f('snap').check();await drag(1,303,4);await reload();await verify();step('Activated snap via checkbox. Both axes within 5mm');}await shot('changed');}
 });
}}finally{await browser.close();}
