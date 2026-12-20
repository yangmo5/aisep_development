import {launch,open,meter,plan,html,mount,file,read} from './kit.mjs';import assert from 'node:assert/strict';
const [flag,arm,keys,step='0']=process.argv.slice(2),index=Number(step);assert.equal(flag,'--live');assert.match(arm,/^(direct|old|new|dev\d+)$/);assert.ok(!index||arm==='direct');
const browser=await launch();try{for(const key of keys){
 const {app,model}=await open(arm,key),page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});page.setDefaultTimeout(12000);
 if(arm!=='direct'){await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(plan.cases[key][0]);}
 const {report:s,elapsed,label,finish}=meter(model,arm,key,index);s.browser=browser.version();
 try{
  if(arm==='direct'){
   const messages=[{role:'system',content:plan.system}];for(let n=0;n<=index;n++){messages.push({role:'user',content:plan.cases[key][n]});if(n===index)break;messages.push({role:'assistant',content:html(key,n)});}
   await model.chat(messages,[],{temperature:0,requestTimeoutMs:480000});s.responseMs=elapsed();await mount(page,key,index);s.status='html';
  }else{
   const wait=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:500000});await page.getByTestId('studio-start-submit').click();const res=await wait,d=await res.json(),turn=d.turn;s.responseMs=elapsed();s.id=res.url().split('/projects/')[1].split('/')[0];assert.equal(res.request().postDataJSON().text,s.text);
   Object.assign(s,{http:res.status(),status:turn?.status,prompt:turn?.result?.meta?.promptVersion,error:d.error??turn?.result?.code,questions:turn?.result?.intake?.questions??[],builds:app.store.listRuns(s.id).filter(r=>r.scope!=='requirements_candidate_only').length});
   if(s.status==='prototype')await page.locator('.studio-bp[aria-busy=false]').first().waitFor();
  }
  if(['html','prototype'].includes(s.status))s.readyMs=elapsed();await page.waitForTimeout(400);s.screen=await page.locator('body').innerText();await page.screenshot({path:file(label+'.png')});
 }catch(err){s.failure=String(err.message).slice(0,120);console.log(s.failure)}finally{finish();await page.close();await app.close();}if(s.unknown)break;
}}finally{await browser.close()}
