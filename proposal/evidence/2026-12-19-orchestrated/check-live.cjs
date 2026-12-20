const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const ids=require('./desk6-ids.json'), base='http://127.0.0.1:4385', receipt=[];
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try{
 for(const [name,id] of Object.entries(ids)){
  const url=base+'/?lang=zh-CN&project='+id;
  const page=await browser.newPage({viewport:{width:1440,height:900}}), posts=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname.split('/').at(-1))});
  const health=await (await page.request.get(base+'/api/health')).json();assert.ok(health.ok);
  await page.goto(url);const proto=page.getByTestId('studio-prototype');await proto.getByRole('button',{name:'选择元素'}).waitFor({timeout:8000});
  const guide=await page.getByTestId('project-understanding').innerText();
  const trial=await (await page.request.get(base+'/api/projects/'+id+'/requirement-space/trials')).json();
  await page.screenshot({path:path.join(__dirname,'try-'+name+'.png')});
  const row={id,name,url,flow:trial.flowCheck.status,rows:trial.linkedRecords.tables[0].rows.length,posts,errors,guide};receipt.push(row);
  console.log(name,row.flow,row.rows,row.posts,row.errors);assert.equal(row.flow,'passed');assert.ok(row.rows);assert.deepEqual(errors,[]);assert.deepEqual(posts,[]);
  await page.close();
 }
}finally{fs.writeFileSync(path.join(__dirname,'try.json'),JSON.stringify(receipt,null,2));await browser.close();}})();
