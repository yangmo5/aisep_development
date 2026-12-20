// Reuse exactly the two sealed sentences. Native controls, trial world hash and working identities are independent observations.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {chromium}=require('playwright');
const [tag,port='4374',mode='both']=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);const dir=path.join(__dirname,tag);fs.mkdirSync(dir);
const project='p_20261216_541567',root='http://127.0.0.1:'+port,trial=root+'/api/projects/'+project+'/requirement-space/trials';
const original=fs.readFileSync(path.join(__dirname,'unseen/N1-supplement.txt'),'utf8').trim(),change=fs.readFileSync(path.join(__dirname,'unseen.md'),'utf8').split('## N1')[1].split('## N2')[0].match(/变更原话为“(.+?)”/)[1];
const o={project,port,mode,simulation:true,humanApproval:false,started:new Date().toISOString(),posts:[],events:[],changes:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(o,null,2));const log=(what,extra={})=>{o.events.push({what,at:new Date().toISOString(),...extra});save();console.log(what)};
(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true});const p=await b.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(26000);
 const form=p.locator('.cp-form'),shot=k=>p.screenshot({path:path.join(dir,k+'.png')}),rows=p.locator('.cp-row');const state=()=>fetch(trial).then(r=>r.json());
 const records=async()=>Object.fromEntries(await rows.evaluateAll(list=>list.map(el=>[el.dataset.key,el.innerText])));
 const idle=()=>p.waitForLoadState('networkidle',{timeout:90000});const by=id=>p.getByTestId(id),field=label=>form.getByLabel(label,{exact:true});
 const edit=async key=>{await p.locator('.cp-row[data-key="'+key+'"]').getByRole('button',{name:'编辑',exact:true}).click();await form.locator('[type=submit]').getByText('保存修改',{exact:true}).waitFor({timeout:150}).catch(()=>{});};
 const submit=async()=>{const before=(await state()).worldHash;const [resp]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials')),form.locator('button[type=submit]').click()]);assert.ok(resp.ok());await idle();await p.getByText('正在读取记录…',{exact:true}).waitFor({state:'hidden'});const s=await state();assert.notEqual(s.worldHash,before);log('原型保存后复读',{hash:s.worldHash,rows:await records()});};
 p.on('request',r=>{if(r.method()==='POST'){o.posts.push({route:new URL(r.url()).pathname.split('/').at(-1),mode:r.postDataJSON()?.mode});save()}});p.on('pageerror',e=>o.errors.push(e.message.slice(0,140)));
 const revise=async(text,key)=>{
  const initial=await state(),before=await records();const message=p.locator('textarea[name=message]');await message.fill(text);
  const [response]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&/\/(?:collection-rules|linked-display|optional-column|conversation|collection-view|surface-change)$/.test(r.url()),{timeout:150000}),p.locator('.studio-send:visible').first().click()]);
  const result=await response.json();o.changes.push({text,status:response.status(),result});save();await idle();await shot('preview-'+key);assert.ok(response.ok(),result.error);assert.ok(result.form);assert.equal(result.count,2);
  assert.equal((await state()).worldHash,initial.worldHash);assert.deepEqual(await records(),before);
  const preview=await p.locator('.studio-list-review').innerText();assert.match(preview,/保留已有的 2 条/);if(key==='add'){assert.match(preview,/不能超过总页数/);assert.match(preview,/预填 0/)}else assert.match(preview,/搁置/);
  const [commit]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/collection-rules')),by('collection-change-apply').click()]);assert.ok(commit.ok(),String(commit.status()));await idle();await rows.nth(1).waitFor();await p.locator('.project-summary').getByText(key==='add'?/不能超过总页数/:/默认隐藏/).first().waitFor();
  const current=await state();assert.notEqual(current.working.hash,initial.working.hash);const summary=await p.locator('.project-summary').innerText();
  log('明确采用后工作版变化 '+key,{columns:current.queries[0].columns,summary,rows:await records()});await shot('applied-'+key);
 };
 try{
  await p.goto(root+'/?lang=zh-CN&project='+project);await idle();await shot('before');if(await p.locator('#studio-new-iteration').isVisible())await p.locator('#studio-new-iteration').click();await idle();await rows.first().waitFor();o.initial=await records();save();
  if(mode==='hidden'){
   const include=p.getByLabel('显示已搁置',{exact:true});assert.equal(await rows.count(),1);assert.deepEqual(Object.keys(o.initial),['1']);
   const before=(await state()).worldHash;await include.check();assert.equal(await rows.count(),2);assert.equal((await state()).worldHash,before);
   assert.match((await records())[2],/当前页 · 84/);await shot('found');await edit(2);await field('搁置').uncheck();await submit();await include.uncheck();
   await rows.nth(1).waitFor();log('接续前次试验，首轮搁置已保存，可切回全部和恢复原进度');
  }
  if(mode==='both'||mode==='supplement')await revise(original,'add');
  if(!['switch','switched','hidden'].includes(mode)){
   const old=await records();assert.match(old[1],/当前页 · 0/);assert.match(old[2],/当前页 · 84/);for(const k of [1,2])assert.match(old[k],/待补/);
   assert.equal(await field('当前页').inputValue(),'0');
   for(const [key,n,mark] of [[1,'120','第一版'],[2,'300','第二版']]){
    await edit(key);await field('总页数').fill(n);await field('备注').fill(mark);if(key===1)await field('当前页').fill(n);await submit();
   }
   await edit(2);await field('当前页').fill('301');const w=(await state()).worldHash;await form.locator('[type=submit]').click();await form.getByText(/不能超过总页数/).waitFor();assert.equal(await field('当前页').inputValue(),'301');assert.equal((await state()).worldHash,w);await shot('limit');log('超过上限时保留输入，整表不变');
   await field('当前页').fill('33');await submit();await edit(2);await field('当前页').fill('84');await submit();await p.reload();await idle();await rows.nth(1).waitFor();const r=await records();assert.match(r[1],/当前页 · 120/);assert.match(r[2],/当前页 · 84/);await shot('after-reload');log('读完保留，允许回读，刷新同名两本互不影响',{r});
  }
  if(mode!=='supplement'){
   if(!['switched','hidden'].includes(mode))await revise(change,'switch');
   const toggle=p.getByLabel('显示已搁置',{exact:true});await edit(2);await field('搁置').check();await submit();assert.equal(await rows.count(),1);assert.deepEqual(Object.keys(await records()),['1']);
   await p.reload();await idle();await rows.first().waitFor();assert.equal(await rows.count(),1);await shot('hidden');const w=(await state()).worldHash;await toggle.check();assert.equal(await rows.count(),2);assert.equal((await state()).worldHash,w);assert.match((await records())[2],/当前页 · 84/);await shot('visible');
   await edit(2);await field('搁置').uncheck();await submit();await p.reload();await idle();await rows.nth(1).waitFor();assert.match((await records())[2],/当前页 · 84/);log('搁置后默认隐藏，切回全部无写入，取消搁置恢复进度');
  }
  o.final=await records();await shot('final');assert.deepEqual(o.errors,[]);o.ok=true;
 }catch(e){o.error=e.message.slice(0,380);o.visible=(await p.locator('body').innerText()).slice(-860);await shot('error');process.exitCode=1}finally{o.end=new Date().toISOString();save();console.log(o.ok,o.error);await b.close()}
})().catch(e=>{console.log(e.message.slice(0,240));process.exitCode=1});
