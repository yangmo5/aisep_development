// Read-only browser smoke test for the isolated, unapproved Studio example.
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const out=path.resolve(process.argv[2]??'tmp/studio-read-'+Date.now());fs.mkdirSync(out,{recursive:false});
const project='p_20261218_621063',origin='http://127.0.0.1:4358',url=origin+'/?lang=zh-CN&project='+project;
const evidence={url,writes:[],errors:[],views:[]};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});let page;
const read=async()=>{
 const r=await fetch(origin+'/api/projects/'+project+'/requirement-space/trials');assert.equal(r.status,200);
 const {businessCheck,version,revision,working,participant,roleId,worldHash,businessVersions}=await r.json();
 assert.equal(businessCheck.status,'passed');assert.deepEqual(businessVersions.map(e=>e.id),['V1','V2','V3']);
 return {version,revision,working,participant,roleId,worldHash,checks:businessCheck.checks.length};
};
try{
 evidence.before=await read();
 for(const width of [1440,1280]){
  page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(10000);
  page.on('pageerror',e=>evidence.errors.push(e.message));
  await page.route('**/*',route=>{const req=route.request(),u=new URL(req.url());
   if(req.method()!=='GET')evidence.writes.push([req.method(),u.pathname]);
   return u.origin===origin&&req.method()==='GET'?route.continue():route.abort();});
  await page.goto(url);const panel=page.getByTestId('project-understanding'),trial=page.getByTestId('studio-prototype');
  await panel.getByText('已核对',{exact:true}).waitFor();await trial.locator('.lr-row').first().waitFor();
  const view={width,summary:await panel.innerText(),rows:await trial.locator('.lr-row').allInnerTexts(),role:await trial.locator('.studio-bp-role option:checked').innerText()};
  evidence.views.push(view);const before=await trial.innerText();assert.equal(view.role,'学生 乙');assert.equal(view.rows.length,1);assert.match(view.rows[0],/老师的通知/);
  assert.equal(await panel.count(),1);assert.match(view.summary,/项目理解 V3/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await panel.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'studio-'+width+'.png')});
  const history=page.getByTestId('understanding-history');assert.equal(await history.count(),2);
  for(const i of [0,1]){
   const item=history.nth(i),button=item.locator('summary');assert.equal(await item.evaluate(el=>el.open),false);
   await button.focus();if(i===0)await page.keyboard.press('Enter');else await button.click();await item.locator('dl').waitFor();
   const summary=await item.innerText();view['V'+(i+1)]=summary;
   if(i===0)assert.doesNotMatch(summary,/审核/);else assert.match(summary,/审核/);
   assert.doesNotMatch(summary,/通知|图书馆见|新的待审留言/);assert.equal(await trial.innerText(),before);
   await page.keyboard.press('Escape');assert.equal(await item.evaluate(el=>el.open),false,'Escape closes this history');
   assert.equal(await button.evaluate(el=>el===document.activeElement),true,'Focus returns to the version label');
  }
  const open=page.getByTestId('studio-review-open');await open.click();
  const release=page.locator('#studio-release-panel');await release.waitFor();await page.getByTestId('studio-review-close').waitFor();
  await release.getByText(/确认并生成应用|确认后生成|生成前确认|确认并开始/).first().waitFor();
  const heading=release.getByTestId('prototype-flow');
  view.prototype=await heading.innerText();assert.match(view.prototype,/试用原型 · V3/);
  assert.match(view.prototype,/审核通过后/);assert.match(view.prototype,/新发的留言直接可见/);
  assert.doesNotMatch(view.prototype,/第 4 版|已核对/);
  view.review=(await release.innerText()).slice(0,360);await page.screenshot({path:path.join(out,'review-'+width+'.png')});
  await page.getByTestId('studio-review-close').click();await trial.locator('.lr-row').first().waitFor();assert.equal(await trial.innerText(),before);
  await page.close();page=null;
 }
 evidence.after=await read();assert.deepEqual(evidence.before,evidence.after);assert.deepEqual(evidence.writes,[]);assert.deepEqual(evidence.errors,[]);evidence.passed=true;
}catch(e){evidence.failure=e.message.slice(0,500);if(page){console.log((await page.locator('body').innerText()).slice(-750));await page.screenshot({path:path.join(out,'failure.png')});}throw e;}
finally{await browser.close();fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(evidence,null,2));console.log(evidence.passed,evidence.writes,evidence.errors);}
