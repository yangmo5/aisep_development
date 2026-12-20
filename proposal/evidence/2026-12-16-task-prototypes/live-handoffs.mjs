import assert from 'node:assert/strict';
import {texts} from './fixtures.mjs';
import {experiment} from './live-kit.mjs';
// Each trial uses an empty project and the same UI as a new Studio user. Values
// and expected outcomes here are independent of the generator's example rows.
for(const key of process.argv.slice(3)){
 const name=key.split('-')[0],text=texts[name];assert.ok(text&&name!=='thread');
 const {record,page,begin,close,trial,shot,elapsed,send}=await experiment(key,text,{max:2});let error;
 try{
  const turn=await begin();assert.equal(turn.status,'prototype');
  const root=page.locator('.tf-app'),loc=s=>root.locator(s),idle=()=>page.locator('.studio-bp[aria-busy=false] .tf-app').waitFor();
  const user=page.locator('.studio-bp-host select'),change=async value=>{await user.selectOption(value);await idle();assert.equal(await user.inputValue(),value);};
  await idle();record.usableMs=elapsed();const data=await trial(),{plan,people}=data.surface;
  record.checks.push('Usable from empty Studio project');record.flowCheck=data.flowCheck;
  await shot('-first');assert.equal(plan.roles.length,2);const [sender,receiver]=data.roles;
  const workers=people.filter(p=>p.roleId===receiver.id);
  const fields=plan.fields.map((f,i)=>({...f,key:'f'+(i+1)}));
  const fill=async(field,value,choiceIndex=0)=>{
    const el=loc(`[name=${field.key}]`);
    if(field.kind==='choice')return el.selectOption({label:field.options[choiceIndex]});
    const input=field.kind==='date'?'2030-04-17':field.kind==='time'?'09:30':field.kind==='integer'?String(3+choiceIndex):value;
    await el.fill(input);
  };
  const submit=async()=>{await loc('form.tf-create button[type=submit]').click();await idle();};
  const move=async(row)=>{await row.getByRole('button',{name:plan.steps[0].action,exact:true}).click();await idle()};
  if(name==='dispatch'){
    assert.equal(plan.address,'person');assert.match(sender.name,/前台/);assert.match(receiver.name,/师傅|维修/);assert.match(plan.steps[0].action,/接|领/);
    await loc('[name=target]').selectOption({label:workers[1].display});
    for(const f of fields)await fill(f,/地点|位置|地址|楼/.test(f.label)?'南楼 308 室':'水龙头漏水');await submit();
    const created=(await trial()).surface.rows;assert.equal(created.length,1);assert.equal(created[0].target,workers[1].id);
    await change(receiver.id);assert.equal(await loc('.tf-row').count(),0);assert.equal((await trial()).surface.rows.length,0);
    await change(receiver.id+'#2');assert.equal(await loc('.tf-row').count(),1);await move(loc('.tf-row').first());
    const took=await trial();assert.equal(took.surface.rows[0].state,plan.steps[0].state);assert.equal(took.surface.rows[0].id,created[0].id);
    assert.equal(await root.getByRole('button',{name:plan.steps[0].action,exact:true}).count(),0);
    const duplicate=await send(`/api/projects/${record.project}/requirement-space/trials`,{kind:'command',requestId:'repeat-decision',version:took.version,working:{revision:took.working.revision,hash:took.working.hash},expectedRevision:took.revision,roleId:took.roleId,participant:took.participant,actionId:'action.interaction.move1',input:{'move1.id':created[0].id}});
    assert.equal(duplicate.last.status,'denied');assert.equal(duplicate.worldHash,took.worldHash);
    await page.reload();await idle();await shot('-receiver');await change(sender.id);assert.ok((await root.innerText()).includes(plan.steps[0].state));
    assert.equal((await trial()).surface.rows[0].id,created[0].id);record.checks.push('Chosen worker only, takes the same record, human and direct duplicate paths, front desk sees decision');
  }else{
    assert.equal(plan.address,'team');assert.match(receiver.name,/管理/);assert.match(plan.steps[0].action,/确认|通过|批准/);
    const room=fields.find(f=>/房间|会议室|厅室/.test(f.label));assert.ok(room,'room field');assert.ok(plan.uniqueOn.includes(room.label));
    assert.ok(plan.uniqueOn.some(k=>/时段|时间|场次/.test(k)),'time included');
    for(const date of fields.filter(f=>f.kind==='date'))assert.ok(plan.uniqueOn.includes(date.label),'date included');
    const add=async n=>{for(const f of fields)await fill(f,f===room?(n?'听雨':'望山'):'上午',f===room?n:0);await submit();};
    await add(0);await change(sender.id+'#2');await add(0);await add(1);await change(receiver.id);
    const initial=(await trial()).surface.rows;assert.equal(initial.length,3);
    const a=String(initial[0][room.key]),b=String(initial[2][room.key]);assert.notEqual(a,b);
    const confirm=async value=>{await loc('.tf-row').filter({hasText:value}).getByRole('button',{name:plan.steps[0].action,exact:true}).first().click();await idle()};
    await confirm(a);const ok=await trial();assert.equal(ok.last.status,'allowed');await confirm(a);
    const rejected=await trial();assert.equal(rejected.last.status,'denied');assert.equal(rejected.worldHash,ok.worldHash);assert.match(await root.innerText(),/冲突|已被|占用/);
    await shot('-conflict');await confirm(b);const confirmed=await trial();assert.equal(confirmed.last.status,'allowed');assert.equal(confirmed.surface.rows.filter(r=>r.state===plan.steps[0].state).length,2);
    await change(sender.id+'#2');await page.reload();await idle();assert.equal((await trial()).surface.rows.length,2);assert.ok((await root.innerText()).includes(plan.steps[0].state));
    record.checks.push('Two applicants, exact tuple conflict and unchanged world, same time different room allowed, applicant sees decisions');
  }
  record.interactiveTestMs=elapsed();await page.setViewportSize({width:1280,height:800});await shot('');assert.ok(await root.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await page.waitForFunction(()=>{const e=document.querySelector('[data-testid=review-status]');return e&&!e.textContent.includes('正在')},null,{timeout:68000});
  record.review=await send(`/api/projects/${record.project}/requirement-space/conversation?taskReview=${data.working.hash}&revision=${data.working.revision}`);
  assert.equal(record.builds,0);assert.deepEqual(record.errors,[]);
 }catch(e){error=e;}finally{await close(error)}
}
