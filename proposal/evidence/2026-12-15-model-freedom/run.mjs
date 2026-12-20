import {file,launch,plan,studio,measure,directPage,html} from './common.mjs';import assert from 'node:assert/strict';
const [mode,arm,keys,stage='first']=process.argv.slice(2);assert.equal(mode,'--live');assert.ok(['direct','new','old','candidate'].includes(arm)&&/^[INLR]+$/.test(keys));assert.ok(stage==='first'||arm==='direct');
const browser=await launch();try{for(const key of keys){
 const a=await studio(arm,key,stage!=='first'),{app,model}=a;const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});page.setDefaultTimeout(10000);
 if(arm!=='direct'){await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(plan.cases[key].input);}
 const {s,finish,save,elapsed,label}=measure({arm,key,stage,...a});s.browser=browser.version();
 try{
  if(arm==='direct'){
   const messages=[{role:'system',content:plan.system},{role:'user',content:plan.cases[key].input}];
   if(stage!=='first')messages.push({role:'assistant',content:html(key,'first')},{role:'user',content:s.input});
   await model.chat(messages,[],{temperature:0,requestTimeoutMs:480000});s.responseMs=elapsed();await directPage(page,key,stage);s.status='html';
  }else{
   const wait=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:510000});await page.getByTestId('studio-start-submit').click();const res=await wait;
   const d=await res.json(),turn=d.turn;s.responseMs=elapsed();s.id=res.url().split('/projects/')[1].split('/')[0];assert.equal(res.request().postDataJSON().text,s.input);
   Object.assign(s,{http:res.status(),status:turn?.status,prompt:turn?.result?.meta?.promptVersion,error:d.error??turn?.result?.code,questions:turn?.result?.intake?.questions??[],builds:app.store.listRuns(s.id).filter(r=>r.scope!=='requirements_candidate_only').length});save();
   if(s.status==='prototype')await page.locator('.studio-bp[aria-busy=false]').first().waitFor();else await page.waitForTimeout(500);
  }
  if(['html','prototype'].includes(s.status))s.readyMs=elapsed();await page.waitForTimeout(350);s.screen=await page.locator('body').innerText();await page.screenshot({path:file(label+'.png')});
 }catch(err){s.failures.push([err.name,err.code,err.message?.slice(0,100)]);}
 finally{finish();await page.close();await app.close();}
 if(s.unknown||s.failures.length)break;
}}finally{await browser.close()}
