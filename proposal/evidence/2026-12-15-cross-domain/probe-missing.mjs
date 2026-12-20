import {launch} from './kit.mjs';import {trial}from'./browser-h.mjs';import {file,read,put}from'./shared.mjs';import fs from'node:fs';import assert from'node:assert/strict';
const [tag,arm,ids]=process.argv.slice(2),browser=await launch();const release='tmp/cross-'+arm+'/code';
try{for(const key of ids.split(',')){
 const source=fs.existsSync(file(arm+'/'+key+'-answer.json'))?'answer':'0';assert.equal(read(`${arm}/${key}-${source}.json`).status,'prototype');
 await trial({tag,key,arm,browser,source,sourceRoot:release,timeout:8000,width:1440,height:900},async({p,r,state,submit,ready,step,shot,find,loc})=>{
  const main=loc('.studio-bp').first();const root=find('linked-records');const content=async()=>await main.innerText();const inventory=async()=>main.locator('input:visible,textarea:visible,select:visible').evaluateAll(nodes=>nodes.map(n=>({name:n.name,kind:n.type,title:n.getAttribute('aria-label')||n.closest('label')?.innerText?.slice(0,60)})));
  const after=async note=>{await ready();r.text=await content();r.actual=await inventory();await shot('operation');step(note,r.actual);};const create=async(label,values)=>{await root.getByRole('button',{name:label,exact:true}).first().click();const form=root.locator('form:visible').first();await form.waitFor();const controls=form.locator('input:visible,textarea:visible');const n=await controls.count();for(let i=0;i<Math.min(values.length,n);i++)await controls.nth(i).fill(String(values[i]));await shot('form');if(n<=values.length){const data=await submit(()=>form.locator('button[type=submit]').click());assert.equal(data.last.status,'allowed');}return n;};
  const s=await state();r.controls={commands:s.commands.map(c=>[c.name,c.inputs.map(f=>f.name)]),roles:s.roles.map(m=>m.name),type:s.surface?.plan.kind,initial:await inventory()};await shot('before');
  if(key==='H04'||key==='H08'){
   const vals=key==='H04'?{customer:'社区服务中心',item0:'拱门',service0:'生日布置',deposit:200}:{customer:'林女士',item0:'搬家',service0:'市内',price0:800,deposit:200};
   for(const [k,v]of Object.entries(vals))await find('job-view').locator(`[name="${k}"]`).fill(String(v));await after('Attempted customer, service and deposit using the displayed intake form.');
   r.gap=key==='H04'?'no estimator, ratio, loss or color inventory in the form or operations. Manual price only.':'no start or end time, team or vehicle binding and inventory. Manual price only.';
  }else if(key==='H07'){
   await p.clock.setFixedTime(new Date('2026-04-01T08:00:00+08:00'));await create('新建排练',['2026-04-05 19:00至21:00','排练厅A','第二幕码头']);await after('Rehearsal created. Inspected who may answer and what a response contains.');
   r.gap='One group role, no cast of required actors or organizer identity. No attendance conflict with version 2.';
  }else if(key==='H11'){
   await create('新建开团',['周五新手团','2026-06-05','19:00至22:00',3,'阿岚']);await after('Created the available fields for the first group.');
   await create('新建开团',['周六老手团','2026-06-05','21:00至23:00',5,'阿岚']);await after('Second group with the same host in a conflicting time window.');r.gap='No start/end overlap check, maximum player count or available seats.';
  }else if(key==='H09'&&arm==='locked'){
   await create('添加箱子',['A-03']);await after('One box A-03. Inspected actual label and clothing inputs.');await create('添加箱子',['A-03']);await after('Same box number entered again.');r.gap='Missing room, season and label construction. Same name accepted twice.';
  }else if(key==='H09'){
   await main.getByText('Record storage box information',{exact:true}).first().click();await after('Opened box form.');r.gap='No template for combined label, season and counts. Inspect opened form and recorded operations.';
  }else if(key==='H06'){
   const pane=find('collection'),form=pane.locator('form:visible').first();await form.locator('select').first().selectOption({label:'字'});const ins=form.locator('input:visible');await ins.nth(0).fill('山');await ins.nth(1).fill('110');await submit(()=>form.locator('button[type=submit]').click());await ready();const row=pane.getByText('山',{exact:true}).first();const box=await row.boundingBox();if(box){const x=box.x+2,y=box.y+2;await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+25,y,{steps:8});await p.mouse.up();}await after('Saved letter, attempted horizontal movement and inspected response.');r.gap='No movable glyph or beam layout. Only records with a width and category.';
  }else if(key==='H05'||key==='H10'){
   const inputs=find('collection').locator('form:visible').first().locator('input:visible');const vals=key==='H10'?['100','157','0.2','200','2']:['芝麻香油'];
   if(key==='H05')await p.clock.setFixedTime(new Date('2026-03-10T12:00:00+08:00'));
   for(let i=0;i<vals.length;i++)await inputs.nth(i).fill(vals[i]);
   if(key==='H10'){const save=async()=>submit(()=>find('collection').locator('form button[type=submit]').first().click());await save();await ready();await after('Five values entered. View and actual stored row after save.');for(const [i,v]of ['0','157','0.2','200','2'].entries())await inputs.nth(i).fill(v);const old=(await state()).worldHash;const b=await save();r.zeroWrote=b.worldHash!==old;await after('Invalid zero diameter passed to real form. Check actual row count and stored result.');r.gap='Zero diameter should not create another record.';}
   else{await after('Attempted entry of opening date and shelf life.');r.gap='Only name and a manual expiry date. Cannot derive a date from opening and lifetime.';}
  }else throw Error('Missing probe');
  r.taskPass=false;step('First unavailable action: '+r.gap);await shot('end');
 });
}}finally{await browser.close()}
