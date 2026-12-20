import path from 'node:path';
import fs from 'node:fs';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');const f=n=>path.join(import.meta.dirname,n),read=n=>JSON.parse(fs.readFileSync(f(n),'utf8'));
const cases=read('showcase.json');const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const report={views:[],queries:[],errors:[],unexpected:[]};
try{
 for(const row of cases)for(const [width,height] of [[1440,900],[1280,800]]){
  const page=await browser.newPage({viewport:{width,height}});page.setDefaultTimeout(11000);
  page.on('pageerror',e=>report.errors.push(e.message));
  await page.route('**/api/**',route=>{const req=route.request();if(req.method()==='GET')return route.continue();const u=new URL(req.url()).pathname;
   if(req.method()==='POST'&&u.endsWith('/trials')&&req.postDataJSON()?.kind==='query'){report.queries.push(u);return route.continue();}
   report.unexpected.push(u);return route.abort();});
  await page.goto(row.url);await page.locator(row.label==='short'?'[data-testid=linked-records]':'#hci-conversation-log .studio-clarification input:enabled').first().waitFor();
  await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(260);
  const chat=page.locator('#hci-conversation-log'),card=chat.locator('.studio-clarification'),right=page.locator('#studio-canvas');
  assert.equal(await card.count(),row.label==='short'?0:1);assert.equal(await right.locator('[data-option-id]').count(),0);
  const item={label:row.label,width,height,card:await card.count(),selected:await card.locator('input:checked').count(),title:row.title};
  assert.equal(item.selected,0);assert.equal(await page.locator('#studio-project-sidebar').getByText(row.title,{exact:true}).count()>0,true);
  if(row.label==='full'){
   item.question=await card.locator('legend').innerText();assert.match(item.question,/管理员.*删除.*日志/);
   item.visible=await card.locator('legend').evaluate(el=>{const r=el.getBoundingClientRect(),c=el.closest('[role=log]').getBoundingClientRect();return r.bottom<=c.bottom&&r.top>=c.top});assert.ok(item.visible);
  }else{item.records=await right.locator('.lr-row').count();assert.equal(item.records,2);
   item.person=await page.locator('.studio-bp-role select').inputValue();assert.equal(item.person,'role.member#2');
   item.check=await page.getByTestId('flow-check').locator('summary').innerText();assert.match(item.check,/已回放 4 个场景/);}
  await page.screenshot({path:f(`studio-${row.label}-${width}.png`)});
  if(row.label==='short'){
   await page.locator('.lr-row').filter({hasText:'周五读书会'}).click();await page.getByText(/我带《小王子》/).waitFor();
   await page.locator('.lr-detail [data-op-id]').first().click();const form=right.locator('.lr-form');await form.waitFor();
   assert.equal(await form.locator('input,textarea').count(),1);assert.equal(await form.locator('textarea').count(),1);
   await form.getByText('取消').click();await page.getByRole('button',{name:/返回列表/}).click();item.replyFromDetail=true;
  }
  if(row.label==='short'&&width===1440){await page.getByTestId('studio-tab-understanding').click();await page.locator('#studio-pane-understanding').waitFor();await page.waitForTimeout(300);await page.screenshot({path:f('studio-understanding.png')});await page.getByTestId('studio-tab-prototype').click();await page.locator('[data-testid=linked-records]').waitFor();}
  report.views.push(item);await page.close();
 }
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.unexpected,[]);assert.deepEqual(report.queries,[]);report.ok=true;
}finally{await browser.close();fs.writeFileSync(f('views.json'),JSON.stringify(report,null,2)+'\n');console.log(report)}

