const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const { pathToFileURL }=require('node:url');
const { createHash }=require('node:crypto');
const {chromium}=require('playwright');
const origin=process.env.AISEP_PRACTICE_URL||'http://127.0.0.1:4335';
const project='p_20261214_c2e11b';
const file=path.join(__dirname,'art-board.html');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const report={project,posts:[],offlineRequests:[],errors:[]};
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(7000);
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')report.posts.push(new URL(r.url()).pathname)});
  await page.goto(`${origin}/?lang=zh-CN&project=${project}`);
  const stage=page.locator('.cp-stage');await stage.first().waitFor();assert.equal(await stage.count(),1);
  assert.match(await page.locator('.cp-row').innerText(),/湖畔写生/);
  report.original=await stage.inputValue();assert.equal(report.original,'绘制中');
  await page.getByTestId('collection-export-menu').click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByTestId('collection-with-records').click()]);
  await download.saveAs(file);report.sha256=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const offline=await browser.newContext({offline:true,viewport:{width:1280,height:800}});
  const copy=await offline.newPage();copy.setDefaultTimeout(7000);
  copy.on('pageerror',e=>report.errors.push(e.message));
  copy.on('request',r=>{if(/^https?:/.test(r.url()))report.offlineRequests.push(r.url())});
  await copy.goto(pathToFileURL(file).href);
  const local=copy.locator('.cp-stage');assert.equal(await local.inputValue(),report.original);
  await local.selectOption({label:'已交稿'});await copy.reload();
  report.afterOfflineReload=await local.inputValue();assert.equal(report.afterOfflineReload,'已交稿');
  report.draggable=await copy.locator('.cp-row[draggable=true]').count();report.deletes=await copy.locator('.cp-row [aria-label*=删除]').count();
  assert.equal(report.draggable,0);assert.equal(report.deletes,0);
  await page.reload();report.studioAfterReload=await stage.inputValue();assert.equal(report.studioAfterReload,report.original);
  assert.deepEqual(report.offlineRequests,[]);assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.posts,[`/api/projects/${project}/requirement-space/collection-export`]);
  fs.writeFileSync(path.join(__dirname,'offline.json'),JSON.stringify(report,null,2)+'\n');console.log(report);
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
