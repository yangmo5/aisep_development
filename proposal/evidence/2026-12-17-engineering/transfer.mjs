// Independent browser exercise. The application database and the read-only trial
// response are checked separately, without using the editor's stock calculator.
import {verify} from './application.mjs';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';const {chromium}=createRequire(import.meta.url)('playwright');
const [suffix,tag,mode='first',port,id='p_20261216_4a183e']=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);
const base='http://127.0.0.1:'+port,trial=base+'/api/projects/'+id+'/requirement-space/trials';
const asTrial=!!port;
async function check({login,world,shot,step,out,refresh}){
 const people=new Map();let p;
 const sites=asTrial?(await(await fetch(trial)).json()).surface.plan.locations:JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'move-'+suffix,'result.json'))).after.plan.locations;
 assert.equal(sites.length,2);out.siteNames=sites;out.namesFromRequest=sites[0].startsWith('甲')&&sites[1].startsWith('乙');
 if(!out.namesFromRequest){assert.equal(suffix,'xb','The site names must follow the brief.');step('仅为诊断计算结果，按序对应一号库、二号库。名称未遵循甲乙原话，不能判全过。');}
 const box=k=>p.getByTestId('transfer-'+k),field=k=>box('entry').locator('[name="'+k+'"]');
 const data=async()=>asTrial?(await(await fetch(trial)).json()).surface.rows:world()['field.interaction.rows'];
 const status=async()=>{
   const rows=await data();const balances={};
   for(const r of rows){assert.equal(r.k1,'C-1');assert.ok(r.k2==='M'||r.k2==='L');assert.ok(Number.isInteger(r.units)&&r.units>0);assert.ok(r.at>0&&r.actor);
    const v=balances[r.k2]??=[0,0,0];const index=s=>sites.includes(s)?sites.indexOf(s):assert.fail('Unknown location '+s);
    if(['move','ship'].includes(r.kind))v[index(r.from)]-=r.units;
    if(r.kind!=='ship')v[index(r.to)]+=r.units;
    if(r.kind==='ship')v[2]+=r.units;if(r.kind==='receive')v[2]-=r.units;
    assert.ok(v.every(n=>n>=0));
   }
   return {rows:rows.length,...balances};
 };
 const item=size=>box('balances').locator('tbody tr').filter({hasText:'C-1 · '+size});
 const ready=async()=>{await p.locator('[data-testid="transfer-view"]:not([inert])').waitFor();};
 const actor=async site=>{
  const role=site==='甲'?'role.owner':'role.r2';
  if(asTrial){p=await login();const select=p.getByRole('combobox',{name:/试用身份|试用角色/});await select.waitFor();
    const available=await select.locator('option').allTextContents();const label=available.find(s=>s.trim().startsWith(sites[site==='甲'?0:1]));assert.ok(label,available.join());
    if((await select.locator('option:checked').innerText())!==label){await select.selectOption({label});await p.waitForLoadState('networkidle');}
  }else if(!people.has(role)){p=await login(role);people.set(role,p)}else{p=people.get(role);await refresh(p)}
  await ready();
 };
 const post=async(action,title,expected='ok')=>{
   const before=await data();
   if(expected==='reject'){await action();await box('notice').waitFor();const reason=await box('notice').innerText();assert.match(reason,/不足|整数/);assert.deepEqual(await data(),before);step(title,{reason,unchanged:true});return;}
   const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&(asTrial?r.url().endsWith('/trials'):/\/api\/commands\//.test(r.url()))),action()]);
   if(expected==='stale'){assert.ok([409,422].includes(r.status()));assert.deepEqual(await data(),before);step(title,{unchanged:true,http:r.status()});await shot(p,'already-received');return;}
   assert.ok(r.ok(),title+' '+r.status());await ready();await box('notice').waitFor();
   const next=await data();assert.equal(next.length,before.length+1);assert.deepEqual(next.slice(0,-1),before);step(title,{balances:await status()});
 };
 const add=async(size,n,invalid=false)=>{
   if(!(await box('entry').isVisible()))await box('new').click();
   await field('k1').fill('C-1');await field('k2').fill(size);await field('units').fill(String(n));
   if(invalid){for(const bad of ['0','-1','1.5']){await field('units').fill(bad);await post(()=>field('units').press('Enter'),'拒绝入库 '+bad,'reject');assert.equal(await field('units').inputValue(),bad);assert.equal(await field('k2').inputValue(),size);}
     await field('units').fill(String(n));}
   await post(()=>field('units').press('Enter'),`键盘入库 ${size} ${n} 件`);
 };
 const move=async(size,n,blocked=false)=>{
   const row=item(size);await row.getByTestId('transfer-pick').click();
   const options=await field('to').locator('option').allTextContents();assert.equal(options.length,1);assert.ok(options[0]===sites[1]);
   await field('units').fill(String(n));await post(()=>box('move').click(),`调拨 ${size} ${n} 件`,blocked?'reject':'ok');
   if(blocked){assert.equal(await field('units').inputValue(),String(n));await shot(p,'insufficient');await box('close').click();}
 };
 const matrix=async(ms,ls)=>{await ready();for(const [size,expected]of [['M',ms],['L',ls]]){
   const actual=await item(size).locator('td').allTextContents();assert.deepEqual(actual.slice(0,-1).map(Number),expected);
 }};
 await actor('甲');await shot(p,'start');
 if(mode==='first'){
  assert.deepEqual(await status(),{rows:0});await add('M',8,true);await add('L',3);await actor('乙');await add('M',1);await actor('甲');await move('M',5);await move('M',4,true);
  assert.deepEqual(await status(),{rows:4,M:[3,6,0],L:[3,0,0]});await matrix([3,6],[3,0]);await shot(p,'first');
  await actor('乙');await p.reload();await matrix([3,6],[3,0]);await box('history').locator('summary').click();await shot(p,'history');
  step('换库、刷新后同款 M 为 3 和 6，L 为 3 和 0，四条流水。调拨只能选择另一个库。');
 }
 if(mode==='empty-v2'){
   assert.deepEqual(await status(),{rows:0});await add('M',8,true);await add('L',3);await actor('乙');await add('M',1);await actor('甲');await move('M',5);await matrix([3,1,5],[3,0,0]);
   await actor('乙');await post(()=>box('incoming').getByRole('button',{name:'确认收货'}).click(),'第一批空库到货');await actor('甲');
 }
 if(mode==='second'||mode==='empty-v2'){
  await matrix([3,6,0],[3,0,0]);assert.equal(await box('incoming').count(),0);await move('M',2);await matrix([1,6,2],[3,0,0]);assert.equal(await box('incoming').count(),0);await shot(p,'transit');
  await actor('乙');await matrix([1,6,2],[3,0,0]);await box('incoming').waitFor();await shot(p,'incoming');
  let parallel;if(!asTrial){parallel=await login('role.r2');await parallel.getByTestId('transfer-incoming').waitFor();}
  const receive=()=>box('incoming').getByRole('button',{name:'确认收货'}).click();await post(receive,'乙库收货一次');await matrix([1,8,0],[3,0,0]);
  if(parallel){const prev=p;p=parallel;await post(receive,'另一窗口仍显示旧收货按钮，重复点击被服务拒绝','stale');p=prev;}
  assert.equal(await box('incoming').count(),0);await actor('甲');
 }
 if(mode!=='first'){
   await p.reload();await matrix([1,8,0],[3,0,0]);assert.deepEqual(await status(),{rows:mode.endsWith('v2')?7:6,M:[1,8,0],L:[3,0,0]});
   const rows=await data();assert.equal(rows.at(-1).ref,rows.at(-2).id);assert.notEqual(rows.at(-1).actor,rows.at(-2).actor);
   await box('history').locator('summary').click();await shot(p,'final');step(mode.endsWith('v2')?'空库两次收货，各自只入一次，七笔流水。':'两地合计与首版相同，收货只入一次，总共六笔流水。');
 }
}
if(!asTrial)await verify({id,suffix,tag,empty:mode==='first',width:1280,check});else{
 const dir=path.join(import.meta.dirname,tag);fs.mkdirSync(dir);const out={id,tag,simulated:true,humanApproval:false,started:new Date().toISOString(),errors:[],posts:[],steps:[]};const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(out,null,2));
 const browser=await chromium.launch({channel:'chrome',headless:true});const p=await browser.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(14500);p.on('pageerror',e=>out.errors.push(e.message.slice(0,168)));p.on('request',r=>{if(r.method()==='POST')out.posts.push(new URL(r.url()).pathname.split('/').at(-1))});const shot=(p,k)=>p.screenshot({path:path.join(dir,k+'.png')});const step=(title,o)=>{console.log(title);out.steps.push({title,...o});save()};
 try{await p.goto(base+'/?lang=zh-CN&project='+id);await p.waitForLoadState('networkidle');await check({login:async()=>p,shot,step,out});assert.deepEqual(out.errors,[]);out.ok=true;}
 catch(e){out.error=e.message.slice(0,420);out.trace=e.stack.split('\n').filter(l=>l.includes('file:///')).slice(0,3);out.visible=(await p.locator('body').innerText()).slice(-770);console.log(out.error,out.trace);await shot(p,'error');process.exitCode=1;}
 finally{out.end=new Date().toISOString();save();await browser.close();}
}
