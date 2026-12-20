const {run,fs,dir,assert}=require('./role-lib.cjs');run(async({page,loc,summary,txt,right,shot,posts})=>{
 const url=`http://127.0.0.1:${process.env.ROLE_PORT}/?lang=zh-CN&project=p_20261215_2d34bd`;
 await page.goto(url);await summary.waitFor();const key=await summary.getAttribute('data-version');const original=await summary.innerText();const data=[];await txt.fill('我的未发送草稿');
 for(let i=0;i<2;i++){
  const promise=page.waitForResponse(r=>r.url().endsWith('/dsl-translations')&&r.request().method()==='POST',{timeout:240000});const before=Date.now();await loc('#studio-language').selectOption('translate-zh');const response=await promise;const result=await response.json();const elapsed=Date.now()-before;
  const receipt={status:response.status(),elapsed,added:result.added,calls:result.calls,error:result.error,usage:result.usage};console.log(receipt);data.push(receipt);fs.writeFileSync(dir+'/translation-provider.json',JSON.stringify({original,data},null,2));assert.equal(response.status(),200);
  await summary.filter({hasNotText:'Register studio booking'}).waitFor();assert.equal(await summary.getAttribute('data-version'),key);assert.equal(await txt.inputValue(),'我的未发送草稿');assert.match(await summary.innerText(),/预约|预订/);if(i)assert.equal(result.calls,0);
 }
 await shot('booking-zh');console.log((await right.innerText()).slice(0,300));const updated=await summary.innerText();await page.reload();await summary.waitFor();assert.equal(await summary.innerText(),updated);assert.equal(await txt.inputValue(),'我的未发送草稿');await txt.fill('');fs.writeFileSync(dir+'/translation-provider.json',JSON.stringify({original,updated,data,posts},null,2));
}).catch(e=>{console.error(e);process.exitCode=1});
