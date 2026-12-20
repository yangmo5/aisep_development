const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const width=Number(process.argv[3]||1440);assert.ok([1280,1440].includes(width));const viewport={width,height:width===1280?800:900};
const projects={'live-fresh':/推荐/,'live-vote':/第 1 题/,'live-draft':/待确认/,'live-sequence':/已上门/,'live-gap':/14:35/,'live-price':/已保存 · 3/,'live-discount':/8.00/,'trial-stock':/4/,'trial-loan':/未还 2/,'trial-room':/09:30/,'trial-notes':/保留原意/};
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});const report=[];try{
for(const [key,re] of Object.entries(projects)){
 const url=require(`./${key}/receipt.json`).url.replace(/:436[23]/,':4364');const r={key,url,viewport,posts:[],errors:[]};report.push(r);const p=await b.newPage({viewport});p.setDefaultTimeout(8000);p.on('pageerror',e=>r.errors.push(e.message));p.on('request',q=>{if(q.method()==='POST')r.posts.push(q.url().split('/').at(-1));});
 try{assert.ok((await p.goto(url)).ok());const card=/fresh|vote/.test(key),target=card?p.getByTestId('studio-intake-card'):p.getByTestId('studio-prototype');await target.waitFor();if(!card)await p.getByTestId('project-understanding').waitFor();await p.waitForTimeout(380);r.text=(await target.innerText()).slice(0,850);if(!card)r.understanding=await p.getByTestId('project-understanding').innerText();else assert.equal(await target.locator('input:checked').count(),0);assert.match(r.text,re);
 r.pageOverflow=await p.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1);
 assert.equal(r.pageOverflow,false);
 if(card){
  const options=target.locator('input[type=radio]');
  const values=async()=>options.evaluateAll(ns=>ns.map(n=>n.value));
  r.optionOrder=await values();assert.ok(r.optionOrder.length>=2);
  for(const lang of ['en','zh-CN']){
   await p.locator('#studio-language').selectOption(lang);await p.waitForFunction(x=>document.documentElement.lang===x,lang);
   await options.first().waitFor({state:'attached'});await p.waitForTimeout(200);
   assert.deepEqual(await values(),r.optionOrder);assert.equal(await target.locator('input:checked').count(),0);
  }
  await p.reload();await target.waitFor();assert.deepEqual(await values(),r.optionOrder);assert.equal(await target.locator('input:checked').count(),0);
  assert.equal(await target.innerText(),r.text);
 }
 assert.equal(r.errors.length+r.posts.length,0);r.ok=true;
 }catch(e){r.error=e.message.slice(0,200);process.exitCode=1;}finally{console.log(key,r.ok??r.error);await p.close();}
}
}finally{fs.writeFileSync(path.join(__dirname,process.argv[2]+'.json'),JSON.stringify(report,null,2),{flag:'wx'});await b.close()}})();
