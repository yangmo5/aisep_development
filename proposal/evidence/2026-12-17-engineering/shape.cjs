const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {chromium}=require('playwright');
const [tag,port,number,stage='supplement',item]=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);assert.match(number,/^N[34]$/);const dir=path.join(__dirname,tag);fs.mkdirSync(dir);
const project=item||JSON.parse(fs.readFileSync(path.join(__dirname,'unseen',number+'-initial/turn.json'))).project,base='http://127.0.0.1:'+port,trial=base+'/api/projects/'+project+'/requirement-space/trials';
const text=stage==='supplement'?fs.readFileSync(path.join(__dirname,'unseen',number+'-supplement.txt'),'utf8').trim():fs.readFileSync(path.join(__dirname,'unseen.md'),'utf8').split('## '+number)[1].match(/变更原话为“(.+?)”/)[1];
const o={project,port,number,stage,text,simulated:true,humanApproval:false,begin:new Date().toISOString(),posts:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(o,null,2));
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true}),p=await b.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});p.setDefaultTimeout(24000);
const shot=name=>p.screenshot({path:path.join(dir,name+'.png')}),id=k=>p.getByTestId(k),state=()=>fetch(trial).then(r=>r.json());
const idle=()=>p.waitForLoadState('networkidle',{timeout:90000});
p.on('request',r=>{if(r.method()==='POST'){o.posts.push({route:new URL(r.url()).pathname.split('/').at(-1),mode:r.postDataJSON()?.mode});save()}});p.on('pageerror',e=>o.errors.push(e.message.slice(0,140)));
const observe=()=>p.waitForResponse(r=>r.request().method()==='POST'&&/\/(?:surface-change|collection-rules|linked-display|conversation|feedback)$/.test(r.url()),{timeout:120000});
try{
 await p.goto(base+'/?lang=zh-CN&project='+project);await idle();if(await p.locator('#studio-new-iteration').isVisible())await p.locator('#studio-new-iteration').click();await idle();await shot('before');
 const prev=await state();o.before={w:prev.working.hash,world:prev.worldHash,actions:prev.commands.map(c=>c.name||c.id)};
 await p.locator('textarea[name=message]').fill(text);const [r]=await Promise.all([observe(),p.locator('.studio-send:visible').first().click()]);
 o.preview=await r.json();save();await idle();await shot('preview');assert.ok(r.ok(),JSON.stringify(o.preview).slice(0,160));assert.equal((await state()).worldHash,prev.worldHash);
 if(stage==='supplement'){
  const kind=number==='N3'?'reviewForm':'transfer';assert.equal(o.preview.reframe.kind,kind);const plan=o.preview.reframe.plan;assert.equal(o.preview.count,0);
  if(number==='N3'){assert.match(plan.key,/稿号/);assert.ok(plan.fields.some(f=>f.name==='正文'));assert.ok(plan.fields.some(f=>/题目|标题/.test(f.name)));assert.ok(plan.direct);assert.match(plan.approved,/排版/);}
  else {assert.deepEqual(plan.keys,['款号','尺码']);assert.equal(plan.locations.length,2);assert.match(plan.locations[0],/^甲/);assert.match(plan.locations[1],/^乙/);}
 }else if(number==='N3')assert.deepEqual(o.preview.rule.recheck,['正文']);else assert.ok(o.preview.rule.inTransit);
 const [commit]=await Promise.all([observe(),p.locator('[data-testid=surface-apply]:visible,[data-testid=collection-change-apply]:visible').first().click()]);o.adopt=await commit.json();save();assert.ok(commit.ok(),String(commit.status()));await idle();
 const updated=await state();assert.notEqual(updated.working.hash,prev.working.hash);o.after={w:updated.working.hash,world:updated.worldHash,plan:updated.surface?.plan,roles:updated.roles,actions:updated.commands.map(c=>c.name||c.id)};save();
 if(stage!=='supplement')assert.equal(updated.worldHash,prev.worldHash);
 if(number==='N4'){
   const expected=stage==='supplement'?o.preview.reframe.plan.locations:prev.surface.plan.locations;
   assert.deepEqual(updated.surface.plan.locations,expected);
   for(const site of expected)await p.locator('.project-summary').getByText(site,{exact:false}).first().waitFor();
   o.namesInProjectSummary=expected;
 }
 await p.getByTestId(number==='N3'?'proof-view':'transfer-view').waitFor();await p.locator('.project-summary').getByText(number==='N3'?stage==='supplement'?/退回/:/重新送审/:stage==='supplement'?/调拨/:/在途/).first().waitFor();await shot('applied');
 await p.reload();await idle();await p.getByTestId(number==='N3'?'proof-view':'transfer-view').waitFor();
 const entries=p.locator('.requirement-turn').filter({has:p.locator('.requirement-message').filter({hasText:text})});
 o.matches=await entries.count();assert.equal(o.matches,1);o.reply=await entries.locator('.requirement-reply').innerText();
 if(number==='N3')assert.match(o.reply,stage==='supplement'?/退回/:/重审/);
 await shot('after-refresh');o.visible=(await p.locator('body').innerText()).slice(-1050);assert.deepEqual(o.errors,[]);o.ok=true;
}catch(e){o.error=e.message.slice(0,310);o.visible=(await p.locator('body').innerText()).slice(-820);await shot('error');process.exitCode=1}finally{o.end=new Date().toISOString();save();console.log(o.ok,o.error,o.after?.actions);await b.close()}
})().catch(e=>{console.error(e.message.slice(0,230));process.exitCode=1});

