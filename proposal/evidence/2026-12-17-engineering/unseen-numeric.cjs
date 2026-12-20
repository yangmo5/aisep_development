const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {chromium}=require('playwright');
const [source='N2-answer',tag='N2-business',port='4370',mode='first']=process.argv.slice(2);const dir=path.join(__dirname,'unseen',tag);fs.mkdirSync(dir);
const project=JSON.parse(fs.readFileSync(path.join(__dirname,'unseen',source,'turn.json'))).project;
const root='http://127.0.0.1:'+port,trial=root+'/api/projects/'+project+'/requirement-space/trials';const o={project,source,mode,began:new Date().toISOString(),posts:[],errors:[],steps:[]};const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(o,null,2));
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true});const p=await b.newPage({viewport:{width:1280,height:800},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(9900);
const s=p.getByTestId('ws-view'),name=s.locator('input[name=name]'),minutes=s.locator('input[inputmode=decimal]').first(),day=s.locator('input[type=date]'),shot=k=>p.screenshot({path:path.join(dir,k+'.png')});
const state=()=>fetch(trial).then(r=>r.json());const records=async()=>s.locator('.ws-entry').allInnerTexts();p.on('request',r=>{if(r.method()==='POST')o.posts.push(new URL(r.url()).pathname)});p.on('pageerror',e=>o.errors.push(e.message.slice(0,80)));
try{
 await p.goto(root+'/?lang=zh-CN&project='+project);await s.waitFor();o.initial=await records();o.initialState=(await state()).worldHash;await shot('before');
 if(mode==='first')assert.equal(o.initial.length,0);
 for(const [min,value,date]of mode==='first'?[[60,90],[61,125],[90,125],[91,160],[0,null],[721,null]]:mode==='change'?[[61,125,'2026-12-31'],[61,130,'2027-01-01']]:[]){
  const id='棚次-'+min+'-'+(date||'A');const before=await state();await name.fill(id);if(await day.isVisible())await day.fill(date||'2026-12-17');await minutes.fill(String(min));const live=await s.locator('.ws-preview').innerText();
  const n=o.posts.length;await p.getByTestId('ws-save').click();await p.waitForLoadState('networkidle');if(value!==null)await s.locator('.ws-entry').filter({hasText:id}).waitFor({timeout:8500});
  const after=await state();const entry=(await records()).find(t=>t.includes(id))||null;const step={min,value,live,entry,date,unchanged:after.worldHash===before.worldHash,posts:o.posts.length-n,feedback:await s.locator('.ws-message').first().innerText()};o.steps.push(step);save();
  if(value!==null){assert.ok(live.includes(String(value)));assert.ok(entry.includes(String(value)));assert.equal(step.unchanged,false);assert.equal(step.posts,1)}else{assert.equal(entry,null);assert.ok(step.unchanged);assert.equal(await minutes.inputValue(),String(min));await shot('invalid-'+min);await p.getByTestId('ws-cancel').click()}
 }
 const prior=await records();await p.reload();await s.waitFor();o.reloaded=await records();assert.deepEqual(o.reloaded,prior);o.persist=true;o.total=(await s.innerText()).includes('500');o.text=(await s.innerText()).slice(0,1500);o.final=(await state()).worldHash;assert.equal(o.errors.length,0);await shot('after');o.amounts=true;
 if(mode==='first'){assert.equal(o.reloaded.length,4);assert.ok(o.total,'No aggregate of 500 in the saved record list');}o.ok=true;
}catch(e){o.error=e.message.slice(0,260);o.text=(await p.locator('body').innerText()).slice(-850);await shot('failure');process.exitCode=1}finally{o.end=new Date().toISOString();save();console.log(o.amounts,o.total,o.error);await b.close();}
})().catch(e=>{console.error(e.message.slice(0,160));process.exitCode=1});
