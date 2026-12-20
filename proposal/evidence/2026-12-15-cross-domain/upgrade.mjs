import {due,actions,D} from './chain-ops.mjs';
import {open,launch,meter} from './kit.mjs';import {read,put,file,now} from './shared.mjs';import assert from 'node:assert/strict';import fs from 'node:fs';
const [tag,key,arm,release,phase='inspect']=process.argv.slice(2);
const first=read(arm+'/'+key+'.json'),{id,dataDir}=first;assert.equal(dataDir,`cross-${arm}-${key}`);assert.ok(first.simulated&&first.ok);const label=tag+'/'+key;
const r={tag,key,source:arm,release,id,dataDir,started:now(),simulated:true,humanApproval:false,attemptedModelCalls:0,clicks:[],posts:[],phase};put(label+'.json',r);const save=()=>put(label+'.json',r,true);
const {app,model}=await open(arm,key,true,'tmp/cross-'+release+'/code');const local=()=>{model.config.fetchImpl=async()=>{r.attemptedModelCalls++;throw Error('Model not expected in this local change');};};local();
const browser=await launch(),p=await browser.newPage({viewport:{width:1440,height:900}});p.setDefaultTimeout(key==='D18'?510000:60000);const base=app.baseUrl+'/api/projects/'+id;
const get=async path=>{const res=await p.request.get(base+path);assert.ok(res.ok());return res.json();};const review=()=>get('/requirement-space/releases'),trial=()=>get('/requirement-space/trials'),loc=s=>p.locator(s),find=n=>p.getByTestId(n),b=name=>p.getByRole('button',{name,exact:true}),shot=n=>p.screenshot({path:file(label+'-'+n+'.png')});
const attempts=[];await p.route('**/api/projects/*/messages',async route=>{if(route.request().method()!=='POST')return route.continue();attempts.push(route.request().postDataJSON().expectedDevelopmentInputHash);return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'SYNTHETIC_HANDOFF',message:'Measured build starts separately.'})});});
p.on('request',req=>{if(req.method()==='POST'){r.posts.push([new URL(req.url()).pathname.split('/').at(-1),req.postDataJSON()?.action]);save();}});
p.on('requestfailed',q=>console.log('failed',new URL(q.url()).pathname.split('/').at(-1)));
const idle=async()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))),click=async name=>{console.log(name);r.clicks.push(name);save();await b(name).click();await idle();};
const observe=async n=>{const names=await loc('button:visible').allInnerTexts();console.log(n,names.filter(Boolean).slice(-20));await shot(n);r[n]=names.slice(-20);save();};
try{
 await p.goto(app.baseUrl+'/?lang=zh-CN&project='+id,{timeout:480000});await loc('.studio-bp[aria-busy=false]').first().waitFor({timeout:key==='D18'?450000:65000});await idle();
 const iterate=loc('#studio-new-iteration');await loc('#studio-new-iteration:visible:enabled,[data-testid=studio-review-open]:visible:enabled').first().waitFor();if(await iterate.isVisible()){await iterate.click();await idle();}
 if(await loc('#studio-tab-prototype').isVisible())await loc('#studio-tab-prototype').click();await idle();
 const start=await trial();r.initialData=start.worldHash;assert.equal((await review()).versions.length,1);await observe('before');
 if(key==='D18'){
   const {root,choose,f}=actions(p,()=>assert.fail('No operations expected'));
   const held=start.surface.rows.find(r=>r.id===D);assert.equal(held.status,'ready');assert.equal(start.surface.plan.suffixSearch,true);
   await p.clock.setFixedTime(new Date((held.finished+1440*6)*60000));await root.waitFor();await choose(D);
   if(phase==='change'){
    assert.ok(process.argv.includes('--live'));assert.equal(start.surface.plan.days,7);assert.equal(await f('alert').count(),0);await shot('day-six-before');
    const msg=loc('textarea[name=message]:visible');await msg.fill(due);const fee=meter(model,tag,key,'feedback',due);
    try{await msg.press('Enter');const apply=find('surface-apply');await apply.waitFor();assert.equal((await trial()).worldHash,start.worldHash);await shot('proposal-limit');await apply.click();await apply.waitFor({state:'hidden'});await idle();await root.waitFor();fee.r.status='adopted-in-simulation';r.feedbackTokens=fee.r.total;}finally{fee.finish();local();}
   }
   const updated=await trial();assert.equal(updated.worldHash,start.worldHash);assert.equal(updated.surface.plan.days,5);assert.equal(updated.surface.plan.suffixSearch,true);await choose(D);assert.equal(await f('alert').count(),1);await shot('day-six-after');r.changed=true;r.retained=updated.surface.rows.length;save();
   if(phase==='change')assert.notEqual(start.working.hash,updated.working.hash);
 }
 if(key==='R-expense'&&phase==='change'){
   const msg=loc('textarea[name=message]:visible'),text='把主管审批门槛从1000元改为2000元。';await msg.fill(text);await msg.press('Enter');await find('approval-apply').waitFor();
   assert.equal(await find('approval-number').inputValue(),'2000');assert.match(await find('approval-checks').innerText(),/1500 元/);assert.equal((await trial()).worldHash,start.worldHash);await shot('threshold');
   await find('approval-apply').click();await find('record-retest').waitFor();const next=await trial();assert.equal(start.worldHash,next.worldHash);assert.notEqual(next.working.hash,start.working.hash);assert.deepEqual(next.recordBoard.rows,start.recordBoard.rows);
   r.changed=true;r.retained=start.recordBoard.rows.length;await observe('changed');save();
   for(const [amount,status] of [['1500','待付款'],['2000','待审批']]){
     await find('record-new').click();await find('record-example').click();const input=loc('[name="submit.f1"]');await input.fill(amount);await loc('[name="submit.f3"]').fill('2026-07-04');const response=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/trials'));await input.press('Enter');await response;await loc('.studio-bp[aria-busy=false]').first().waitFor();const after=await trial();assert.equal(after.recordBoard.rows.at(-1).status,status);assert.deepEqual(after.recordBoard.rows.slice(0,r.retained),start.recordBoard.rows);
   }
   await shot('new');r.afterNew=(await trial()).worldHash;
 }
 if(key==='R-expense'&&phase==='retest'){
   const rows=start.recordBoard.rows;assert.equal(rows.length,5);assert.equal(rows.find(row=>row.requestId==='R-001').status,'待付款');assert.equal(rows.find(row=>row.requestId==='S-004').status,'待审批');
   await find('record-new').click();await find('record-example').click();const input=loc('[name="submit.f1"]');await input.fill('2000');await loc('[name="submit.f3"]').fill('2026-07-04');const response=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/trials'));await input.press('Enter');await response;await loc('.studio-bp[aria-busy=false]').first().waitFor();const after=await trial();assert.equal(after.recordBoard.rows.find(row=>row.requestId==='R-002').status,'待审批');
   for(const old of rows)assert.deepEqual(after.recordBoard.rows.find(row=>row.requestId===old.requestId),old);r.afterNew=after.worldHash;r.routing=after.recordBoard.rows.map(({requestId,f1,status})=>[requestId,f1,status]);await shot('verified');
 }
 if(key==='R-Q'&&phase==='change'){
   assert.equal(await loc('.cp-row').count(),2);assert.equal(await loc('.cp-derived').count(),0);
   const msg=loc('textarea[name=message]:visible'),text='再加一列会员价，按原价九折，导出也带上。';await msg.fill(text);
   const dialog=loc('.studio-rule-dialog:visible');
   for(const proceed of [false,true]){
     await msg.press('Enter');await dialog.getByText(/请选择计算方式/).waitFor();assert.equal(await find('rate-apply').isVisible(),false);
     await dialog.getByRole('button',{name:'四舍五入到分'}).click();await find('rate-apply').waitFor();assert.match(await dialog.innerText(),/0\.95/);assert.match(await dialog.innerText(),/32\.85/);assert.equal((await trial()).worldHash,start.worldHash);
     if(!proceed){await shot('rounding');await dialog.getByRole('button',{name:'取消'}).click();assert.equal(await msg.inputValue(),text);assert.equal((await trial()).working.hash,start.working.hash);}
     else{await find('rate-apply').click();await loc('.cp-derived').first().waitFor();await idle();}
   }
   const updated=await trial();assert.notEqual(updated.working.hash,start.working.hash);assert.equal(updated.worldHash,start.worldHash);r.changed=true;await observe('changed');
 }
 if(key==='R-Q'&&phase!=='inspect'){
   const csv=p.waitForEvent('download');await loc('.cp-app').getByRole('button',{name:/导出 CSV/}).click();const output=await csv;await output.saveAs(file(label+'-trial.csv'));const text=fs.readFileSync(file(label+'-trial.csv'),'utf8');assert.match(text,/青釉杯,36\.50,32\.85/);assert.match(text,/杯垫,1\.05,0\.95/);
 }
 if(phase!=='inspect'){
    await find('studio-review-open').click();await loc('[data-testid=prototype-flow]:visible,.studio-release button:visible').first().waitFor();await observe('review');await p.getByRole('button',{name:/按原型整理验收条件|确认验收条件|确认来源|确认并生成应用|按原型整理应用方案/}).first().waitFor();
    if(phase==='review'||phase==='resume'){
      for(const i of [1,2]){
        if(await b('按原型整理验收条件').isVisible()&&!await b('确认来源').isVisible()){await click('按原型整理验收条件');await b('确认验收条件').waitFor();await observe('criteria'+i);}
        if(await b('确认验收条件').isVisible()||await b('确认来源').isVisible()){
          if(await b('确认验收条件').isVisible())await click('确认验收条件');const selects=loc('.studio-release .hci-subcard select:visible');await selects.first().waitFor();
          if(await b('授权查询访问').isVisible()){
            for(const field of await loc('.studio-release .hci-subcard input:required:visible:not([type=checkbox])').all())await field.fill(key==='D18'?'隔离测试。只调整待交接提醒天数，四个岗位的查询范围不变。':key==='R-Q'?'合成测试。沿用同一使用者范围，查询增加由原价计算的会员价。':'合成测试。主管复核的金额门槛现为 2000 元，沿用原三种角色。');
            await click('授权查询访问');await b('授权查询访问').waitFor({state:'hidden'});}
          if(await b('将待选原文填为本次范围').isVisible())await click('将待选原文填为本次范围');
          for(const select of await selects.all())if(!await select.inputValue())await select.selectOption('confirmed');
          await click('确认来源');await b('确认来源').waitFor({state:'hidden'});await observe('source'+i);
        }
        const current=await review();assert.equal(current.versions.length,1);assert.ok(current.contract);
        if(await b('确认并生成应用').isVisible())break;
        if(await b('按原型整理应用方案').isVisible()){
          await click('按原型整理应用方案');await b('采用应用方案').waitFor();await shot('proposal');await click('采用应用方案');await b('采用应用方案').waitFor({state:'hidden'});
          if(await find('studio-review-open').isVisible())await find('studio-review-open').click();await loc('[data-testid=prototype-flow]:visible,.studio-release button:visible').first().waitFor();
        }else break;
      }
      await observe('post');await b('确认并生成应用').waitFor({timeout:key==='D18'?180000:15000});await shot('ready');assert.equal(r.attemptedModelCalls,0);assert.equal((await trial()).worldHash,start.worldHash);assert.deepEqual(attempts,[]);
      const attempted=p.waitForRequest(req=>req.method()==='POST'&&req.url().endsWith('/messages'),{timeout:key==='D18'?720000:95000});await click('确认并生成应用');await attempted;
      const released=await review(),life=await get('/lifecycle');assert.equal(released.versions.length,2);assert.ok(life.development.current);assert.equal(life.permittedActions.start,true);assert.deepEqual(attempts,[life.development.inputHash]);
      assert.notEqual(life.development.inputHash,first.developmentInputHash);r.developmentInputHash=life.development.inputHash;r.baselines=released.versions.map(v=>v.confirmation.id);r.ok=true;r.intercepted=attempts.length;
    }
 }
 assert.equal(r.attemptedModelCalls,0);assert.equal((await trial()).worldHash,r.afterNew??r.initialData);r.probe=true;
}catch(e){r.failure=e.stack.slice(0,520);r.screen=(await loc('body').innerText()).slice(-900);await shot('failed');console.error(r.failure,r.screen.slice(-390));process.exitCode=1;}
finally{r.end=now();save();console.log(tag,key,r.ok,r.probe);await browser.close();await app.close();}


