const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {chromium}=require('playwright');
const [tag,port,mode]=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);const dir=path.join(__dirname,tag);fs.mkdirSync(dir);
const project='p_20261216_77ee60',root='http://127.0.0.1:'+port,trial=root+'/api/projects/'+project+'/requirement-space/trials';
const text='每级至少5次且成功率达到80%，达标才能解锁下一级。';
const o={project,port,text,simulation:true,humanApproval:false,started:new Date().toISOString(),posts:[],events:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(o,null,2));const log=(what,extra={})=>{o.events.push({what,at:new Date().toISOString(),...extra});save();console.log(what)};
(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true});const p=await b.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(18000);
 const shot=k=>p.screenshot({path:path.join(dir,k+'.png')}),state=()=>fetch(trial).then(r=>r.json());const idle=()=>p.waitForLoadState('networkidle',{timeout:30000});const by=id=>p.getByTestId(id),reg=id=>by('reg-'+id);
 p.on('request',r=>{if(r.method()==='POST'){o.posts.push({route:new URL(r.url()).pathname.split('/').at(-1),mode:r.postDataJSON()?.mode});save()}});p.on('pageerror',e=>o.errors.push(e.message.slice(0,140)));
 try{
  await p.goto(root+'/?lang=zh-CN&project='+project);await reg('view').waitFor();await idle();const prior=await state();log('回读旧档',{rows:prior.surface.rows,world:prior.worldHash});
  if(!prior.surface.plan.progression){
   await p.locator('textarea[name=message]').fill(text);
   const [response]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&/\/(?:collection-rules|linked-display|optional-column|conversation|collection-view|surface-change)$/.test(r.url())),p.locator('.studio-send:visible').first().click()]);
   const result=await response.json();o.change={status:response.status(),result};save();await idle();await shot('preview');assert.ok(response.ok(),result.error);assert.equal(result.count,3);assert.equal((await state()).worldHash,prior.worldHash);
   assert.match(await p.locator('body').innerText(),/依次解锁/);log('预览不写入');
   const [commit]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/surface-change')),by('surface-apply').click()]);assert.ok(commit.ok(),String(commit.status()));await idle();
  }
  await reg('rule').waitFor();const after=await state();assert.equal(after.worldHash,prior.worldHash);assert.equal(after.surface.plan.progression.excluded,'accidentalExposures');log('模拟采用，保留三档和全部历史',{world:after.worldHash,gate:after.surface.plan.progression,flow:after.flowCheck.status});
  const select=async i=>{await reg('entry-'+after.surface.rows[i].id).click();await reg('detail').waitFor()};
  await select(1);assert.ok(await reg('move').isDisabled());assert.equal(await reg('attempt-pass').count(),0);await shot('locked');await select(0);assert.ok(await reg('move').isDisabled());await shot('four');
  async function post(op){const [resp]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/trials')),reg(op).click()]);assert.ok(resp.ok());await idle();const s=await state();assert.equal(s.last.status,'allowed');return s.surface.rows[0];}
  const skipped=await post('attempt-excluded');assert.equal(skipped.attempts,4);assert.equal(skipped.accidentalExposures,1);assert.ok(await reg('move').isDisabled());const fifth=await post('attempt-fail');assert.equal(fifth.attempts,5);assert.equal(fifth.successes,4);await shot('edge');assert.ok(await reg('move').isEnabled());
  const passed=await post('move');assert.equal(passed.stage,'已达标');await p.reload();await idle();await select(1);await reg('attempt-pass').waitFor();await shot('unlocked');log('4/4 拦截，另记不变，4/5 达标，刷新解锁原第二档',{rows:(await state()).surface.rows});assert.deepEqual(o.errors,[]);o.ok=true;
 }catch(e){o.error=e.message.slice(0,460);o.visible=(await p.locator('body').innerText()).slice(-750);await shot('error');process.exitCode=1}finally{o.end=new Date().toISOString();save();console.log(o.ok,o.error);await b.close()}
})().catch(e=>{console.log(e.message.slice(0,240));process.exitCode=1});
