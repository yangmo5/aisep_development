const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [tag,port='4367',mode='preview']=process.argv.slice(2);const source=JSON.parse(fs.readFileSync(path.join(__dirname,'print-change-initial/result.json')));const {text,id}=source;
assert.match(tag,/^[a-z0-9-]+$/);assert.match(port,/^\d+$/);const base='http://127.0.0.1:'+port,dir=path.join(__dirname,tag);fs.mkdirSync(dir);
const log={start:new Date().toISOString(),tag,port,text,project:id,simulated:true,human:false,posts:[],issues:[],steps:[]};const save=()=>fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(log,null,2));
const record=s=>{console.log(s);log.steps.push([new Date().toISOString(),s]);save()};
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true}),ctx=await b.newContext({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'}),p=await ctx.newPage();p.setDefaultTimeout(35000);
 const snap=n=>p.screenshot({path:path.join(dir,n+'.png')}),loc=s=>p.locator(s),sum=loc('.project-summary'),root=loc('.lr-preview'),ok=root.getByTestId('apply-rule');
 const read=async comparison=>{const r=await fetch(base+'/api/projects/'+id+'/requirement-space/trials'+(comparison?'?comparison='+comparison+'&side=new':''));assert.ok(r.ok);const t=await r.json();return {role:t.roleId,world:t.worldHash,version:t.working.hash,rows:t.linkedRecords.tables[0].rows,rules:t.businessRules}};
 p.on('pageerror',e=>log.issues.push(e.message.slice(0,180)));p.on('request',r=>{if(r.method()==='POST'){log.posts.push([new URL(r.url()).pathname.split('/').at(-1),r.postDataJSON()?.mode]);save()}});
 try{
  await p.goto(base+'/?lang=zh-CN&project='+id);await sum.waitFor();await p.waitForLoadState('networkidle');await snap('initial');
  if(await loc('#studio-new-iteration').isVisible())await loc('#studio-new-iteration').click();
  const original=log.original=await read();record('工作版角色 '+original.role);
  const preview=p.waitForResponse(r=>r.url().endsWith('/linked-display')&&r.request().method()==='POST',{timeout:140000});
  await loc('textarea[name=message]').fill(text);await loc('.studio-send:visible').first().click();const response=await preview;const result=await response.json();log.preview=result;save();assert.equal(response.status(),200,result.error);assert.equal(result.rule.kind,'repeat');
  await ok.waitFor();await loc('.project-summary[data-preview=true]').waitFor();await snap('preview');const s=log.summary=await sum.innerText();assert.match(s,/20\s*g/);assert.match(s,/2 次/);assert.match(s,/提交人/);
  const fork=await read(result.comparison);assert.equal(fork.version,await sum.getAttribute('data-version'));assert.equal(fork.rows.length,original.rows.length);assert.equal(fork.rows[0].retryCount,0);record('预览和中栏一致，历史两条任务保留');
  const button=(target,name)=>target.getByRole('button',{name,exact:true});
  await root.getByText('J12',{exact:true}).first().click();await snap('prior-job');
  const row=async()=>{const t=await read(result.comparison);return t.rows.find(v=>v.taskKey==='J12')};
  for(const [i,available,expected]of [[1,119,'denied'],[2,120,'allowed']]){
   const old=await row();const form=root.locator('form.lr-form');if(!await form.count())await button(root,result.rule.verb).click();
   await form.locator('[name$=".reason"]').fill('边缘翘曲');await form.locator('[name$=".available"]').fill(String(available));await form.locator('[name$=".required"]').fill('100');
   const pending=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));await form.locator('[type=submit]').click();const resp=await pending,next=await resp.json();assert.equal(resp.status(),200);assert.equal(next.last.status,expected);await root.locator('.lr-feedback:visible').first().waitFor();
   const after=await row();if(i===1){assert.deepEqual(after,old);assert.equal(await form.locator('[name$=".reason"]').inputValue(),'边缘翘曲')}else assert.equal(after.retryCount,1);
   await snap('boundary-'+i);record(`${available} - 100 = ${available-100} g → ${expected}`);
  }
  assert.deepEqual(await read(),original);record('试用副本未污染原记录');await ok.click();await loc('.project-summary[data-preview=false]').waitFor();await p.waitForLoadState('networkidle');await snap('accepted');
  const final=log.final=await read();assert.equal(final.rows[0].retryCount,0);assert.equal(final.rows[0].retryReason,'');assert.equal(final.rows[0].printStarted,true);assert.notEqual(final.version,original.version);assert.equal(await sum.getAttribute('data-version'),final.version);assert.ok(!log.posts.some(([r])=>r==='messages'));log.ok=true;record('采用规则，试填记录未带回');
 }catch(e){log.error=e.message.slice(0,430);log.trace=e.stack.split('\n').filter(l=>l.includes('print-preview')).slice(0,2);log.visible=(await p.locator('body').innerText()).slice(-1300);await snap('error');console.log(log.error,log.trace);process.exitCode=1;}
 finally{log.end=new Date().toISOString();save();await b.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
