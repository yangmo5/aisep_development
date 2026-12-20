// Browser-driven change on a copy. A human has not accepted or released the application.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {chromium}=require('playwright');
const [tag,port,mode='all']=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);const dir=path.join(__dirname,tag);fs.mkdirSync(dir);
const project='p_20261216_f4faa7',base='http://127.0.0.1:'+port,trial=base+'/api/projects/'+project+'/requirement-space/trials';
const text=fs.readFileSync(path.join(__dirname,'unseen.md'),'utf8').split('## N2')[1].split('## N3')[0].match(/变更原话为“(.+?)”/)[1];
const o={project,port,mode,text,simulated:true,humanApproval:false,begin:new Date().toISOString(),posts:[],events:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(o,null,2));const event=(what,props={})=>{o.events.push({what,at:new Date().toISOString(),...props});save();console.log(what)};
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true}),p=await b.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(28000);
const shot=name=>p.screenshot({path:path.join(dir,name+'.png')}),id=k=>p.getByTestId(k),s=id('ws-view'),records=s.locator('.ws-entry'),state=()=>fetch(trial).then(r=>r.json());
const result=async()=>({total:await id('ws-summary').innerText(),rows:await records.allInnerTexts()});const idle=()=>p.waitForLoadState('networkidle',{timeout:90000});
p.on('request',r=>{if(r.method()==='POST'){o.posts.push({route:new URL(r.url()).pathname.split('/').at(-1),mode:r.postDataJSON()?.mode});save()}});p.on('pageerror',e=>o.errors.push(e.message.slice(0,140)));
const observe=(pick)=>p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/surface-change')&&r.request().postDataJSON()?.mode===pick,{timeout:90000});
try{
 await p.goto(base+'/?lang=zh-CN&project='+project);await idle();if(await p.locator('#studio-new-iteration').isVisible())await p.locator('#studio-new-iteration').click();await idle();await records.first().waitFor();await shot('before');
 if(mode==='all'){
  const prev=await state();o.initial=await result();assert.equal(o.initial.rows.length,4);assert.match(o.initial.total,/500\.00/);
  await p.locator('textarea[name=message]').fill(text);const [r]=await Promise.all([observe('preview'),p.locator('.studio-send:visible').first().click()]);
  o.preview=await r.json();save();await idle();await shot('preview');assert.ok(r.ok(),JSON.stringify(o.preview).slice(0,180));assert.equal(o.preview.rule.rate.from,'2027-01-01');assert.equal(o.preview.rule.rate.now,'40');assert.equal((await state()).worldHash,prev.worldHash);
  const answer=id('rate-basis');await answer.fill('录音开始日');o.answer=await answer.inputValue();await shot('answer');event('按实际开工日填写日期依据，预览前后已结算记录不变');
  const [basis,adopt]=await Promise.all([observe('change-basis'),observe('adopt'),id('surface-apply').click()]);o.basis=await basis.json();o.adopt=await adopt.json();save();assert.ok(basis.ok()&&adopt.ok());
  await idle();await p.locator('.project-summary').getByText(/2027-01-01/).first().waitFor();await records.nth(3).waitFor();await shot('adopted');
  const updated=await state();assert.notEqual(updated.working.hash,prev.working.hash);assert.deepEqual(updated.surface.rows,prev.surface.rows.map(row=>({...row,rateEdition:0})));
  const old=await result();assert.match(old.total,/500\.00/);event('四笔旧账使用旧价，合计 500.00 元',{old});
 }
 for(const [day,amount]of [['2026-12-31',125],['2027-01-01',130]]){
  const key='试算 '+day,old=await state();await s.locator('[name=name]').fill(key);await s.locator('[name=day]').fill(day);await s.locator('[name=m]').fill('61');
  const live=await id('ws-live-fee').innerText();assert.equal(live,amount.toFixed(2));await shot(day);await id('ws-save').click();const saved=await records.filter({hasText:key}).innerText();assert.ok(saved.includes(live));assert.notEqual((await state()).worldHash,old.worldHash);event(day+' 61 分钟 '+live+' 元',{saved});
 }
 const prior=await result();await p.reload();await records.nth(5).waitFor();o.after=await result();assert.deepEqual(o.after,prior);assert.match(o.after.total,/755\.00/);await shot('after');assert.deepEqual(o.errors,[]);o.ok=true;
}catch(e){o.error=e.message.slice(0,450);o.visible=(await p.locator('body').innerText()).slice(-870);await shot('error');process.exitCode=1}finally{o.end=new Date().toISOString();save();console.log(o.ok,o.error);await b.close()}
})().catch(e=>{console.error(e.message.slice(0,320));process.exitCode=1});
