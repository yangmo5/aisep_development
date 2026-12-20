import {verify} from './application.mjs';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
const [suffix,tag,mode='first']=process.argv.slice(2),id='p_20261216_c94444';
await verify({suffix,id,tag,width:1280,empty:mode==='first',async check({step,login,world,shot,out,refresh}){
 const people=[];for(let i=0;i<4;i++)people.push(await login('role.owner',i));const [a,b,c,d]=people;
 const codes=await Promise.all(people.map(p=>p.getByTestId('my-code').textContent()));assert.equal(new Set(codes).size,4);
 const contact=async(p,code,name)=>{
  const box=p.locator('.tf-book');if(!await box.evaluate(e=>e.open))await box.locator('summary').click();
  await box.locator('input[name=contact]').fill(code);await box.locator('input[name=alias]').fill(name);await box.getByRole('button',{name:'保存联系人'}).click();
  await p.locator('.tf-contact').filter({hasText:name}).first().waitFor();
 };
 const deliver=async(p,click,ok=true)=>{const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/')),click()]);assert.equal(r.ok(),ok,r.status()+' '+new URL(r.url()).pathname);await p.waitForLoadState('networkidle');return r.status()};
 const send=async(p,text,ok=true)=>{const field=p.locator('.tf-compose textarea');await field.fill(text);const status=await deliver(p,()=>field.press('Enter'),ok);if(ok)await p.locator('.tf-bubble').filter({hasText:text}).last().waitFor();return status};
 const counts=async p=>{const observed=[];const watch=async r=>{const u=new URL(r.url()).pathname;if(!u.includes('/api/queries/'))return;const body=await r.json();observed.push([u.split('-').at(-1),body.rows?.length])};p.on('response',watch);await refresh(p);await p.waitForLoadState('networkidle');p.off('response',watch);return Object.fromEntries(observed)};
 const deliveries=()=>Object.fromEntries(Object.entries(world()).map(([k,rows])=>[k.split('.').at(-1),rows.length]));
 const thread=(p,name)=>p.locator('button.tf-contact').filter({hasText:name}).first();
 const group='第一组',direct='只有你看到的草图',answer='看过了',post='三人共同修改',response='下次再看';
 if(mode==='first'){
  assert.deepEqual(deliveries(),{rows:0,groups:0,posts:0});await shot(a,'empty');assert.equal(await a.locator('.tf-contact').count(),0);step('四个本机账号从空通讯录开始，无试用用户');
  await contact(a,randomUUID(),'未开通的地址');const before=world();const status=await send(a,'这条不应写入',false);await a.locator('.tf-note.is-error').waitFor();assert.equal(await a.locator('.tf-compose textarea').inputValue(),'这条不应写入');assert.deepEqual(world(),before);await shot(a,'invalid');step('地址未开通，保留草稿，不产生消息',{status});
  await a.locator('.tf-book summary').click();await a.locator('.tf-book button').filter({hasText:'移除备注'}).click();
  await contact(a,codes[1],'设计同事');await contact(a,codes[2],'编辑同事');await thread(a,'设计同事').click();await send(a,direct);assert.deepEqual(deliveries(),{rows:1,groups:0,posts:0});
  await b.locator('.tf-bubble').filter({hasText:direct}).waitFor({timeout:13500});await send(b,answer);await a.locator('.tf-bubble').filter({hasText:answer}).waitFor({timeout:13500});
  const third=await counts(c);assert.deepEqual(third,{rows:0,groups:0,posts:0});await shot(a,'direct');step('两人互发并自动读回，第三人的三个查询均为空',{third});
  await a.locator('.tf-new-group').click();const form=a.locator('.tf-group-form');await form.locator('input[name=name]').fill(group);for(const name of ['设计同事','编辑同事'])await form.getByLabel(name).check();
  await deliver(a,()=>form.locator('button[type=submit]').click());await a.locator('.tf-thread-head').filter({hasText:group}).waitFor();await send(a,post);await thread(c,group).waitFor({timeout:13000});await thread(c,group).click();await c.locator('.tf-bubble').filter({hasText:post}).waitFor();await send(c,response);await a.locator('.tf-bubble').filter({hasText:response}).waitFor({timeout:13000});await shot(a,'group');step('创建三人群，发起人和成员均能发送，自动复读');
 }
 assert.deepEqual(deliveries(),{rows:2,groups:1,posts:2});
 for(const [i,p] of people.entries()){
  await p.reload();await p.locator('.tf-app').waitFor();const actual=await counts(p),expected={rows:i<2?2:0,groups:i<3?1:0,posts:i<3?2:0};assert.deepEqual(actual,expected);
  if(i===2){await thread(p,group).click();assert.ok(!(await p.locator('body').innerText()).includes(direct));assert.equal(await p.locator('.tf-bubble').count(),2);await shot(p,'member');}
  if(i===3){assert.equal(await p.locator('.tf-contact').count(),0);await shot(p,'other');}
  step('刷新后复核独立账号 '+(i+1),{actual});
 }
 assert.equal(await d.locator('.tf-scope li').count(),5);step('仍标注五项未开放能力');
}});
