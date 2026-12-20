import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const tag=process.argv[2]||'studio';
const url='http://127.0.0.1:4347';
const file=name=>join(import.meta.dirname,`${tag}-${name}`);
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const results={runs:[],writes:[],errors:[]};
try{
 for(const [w,h,lang] of [[1440,900,'en'],[1280,800,'zh-CN']]){
  const p=await browser.newPage({viewport:{width:w,height:h}});p.setDefaultTimeout(12000);
  p.on('request',r=>{if(r.method()!=='GET')results.writes.push(new URL(r.url()).pathname)});
  p.on('pageerror',e=>results.errors.push(e.message));
  await p.goto(url+'/?lang='+lang);
  await p.locator('[data-action="knowledge"]').first().click();
  const panel=p.locator('.kp-panel'),body=panel.locator('.kp-detail'),input=panel.locator('input[type=search]');
  await panel.locator('[data-kp-nav="practice:reserve-release"]').waitFor();
  const practices=await panel.locator('[data-kp-nav^="practice:"]').count();assert.equal(practices,16);
  const sources=await panel.locator('[data-kp-nav^="source:"]').count();assert.equal(sources,60);
  await input.fill(lang==='en'?'reserve':'预占');
  await panel.locator('[data-kp-nav="practice:form-errors"]').waitFor({state:'hidden'});
  await panel.locator('[data-kp-nav="practice:reserve-release"]').press('Enter');
  await body.getByText(lang==='en'?'Exceptions and limits':'例外与边界',{exact:true}).waitFor();
  const first=await body.innerText();assert.ok(first.includes('2.0.0'));assert.ok(first.includes(lang==='en'?'ten on hand':'现有 10 件'));
  assert.equal(await body.locator('a').count(),2);
  const overflow=await body.evaluate(e=>e.scrollWidth>e.clientWidth+1);assert.ok(!overflow);
  const label=await panel.locator('.kp-sidebar > [role=status]').innerText();
  const matches=await panel.locator('[data-kp-nav^="source:"]').evaluateAll(nodes=>nodes.map(n=>n.dataset.kpNav).sort());
  assert.deepEqual(matches,lang==='en'?['source:enterprise_workflow_app','source:inventory_management']:['source:inventory_management']);
  if(lang==='en')assert.equal(label,'2 sources · 1 practice');
  const inset=await panel.evaluate(el=>el.querySelector('.kp-sidebar').getBoundingClientRect().left-el.getBoundingClientRect().left);
  assert.ok(inset>=16);
  await p.screenshot({path:file(lang+'-practice.png')});
  await input.fill(lang==='en'?'inventory management':'库存对账与批次追溯');
  await panel.locator('[data-kp-nav="practice:reserve-release"]').waitFor({state:'hidden'});
  const item=panel.locator('[data-kp-nav="source:inventory_management"]');
  await item.click();
  const rule=body.locator('summary').filter({hasText:'Decision rules'});await rule.click();
  await body.getByText(/For inventory reconciliation by lot/).filter({visible:true}).first().waitFor();
  assert.ok((await body.innerText()).includes('outstanding commitments'));
  const example=body.locator('summary').filter({hasText:'Material reservations'});await example.click();
  await body.getByText(/Releasing the remainder changes only the hold/).filter({visible:true}).first().waitFor();
  await example.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
  await p.screenshot({path:file(lang+'-template.png')});
  await input.fill(lang==='en'?'unmatched example xzy8543':'未收录搜索词xzy8543');
  await body.getByText(lang==='en'?'No matching sources':'未找到匹配的资料',{exact:true}).waitFor();
  await input.fill(lang==='en'?'message board':'留言板');
  await panel.locator('[data-kp-nav="source:web_application"]').click();
  await body.locator('summary').filter({hasText:'Posts and replies'}).click();
  await body.getByText(/Keep a post’s identity/).filter({visible:true}).first().waitFor();
  await p.keyboard.press('Escape'); await panel.waitFor({state:'hidden'});
  await p.reload();await p.locator('[data-action="knowledge"]').first().click();await panel.locator('[data-kp-nav="practice:reserve-release"]').waitFor();
  results.runs.push({lang,w,h,practices,sources,keyboard:true,mouse:true,label,matches,inset,emptyAndRecovered:true,forum:true,overflow,reopened:true});await p.close();
 }
 assert.deepEqual(results.writes,[]);assert.deepEqual(results.errors,[]);results.ok=true;
} catch(e){results.failure=e.message;process.exitCode=1;await browser.contexts()[0]?.pages()[0]?.screenshot({path:file('error.png')});}
finally {await browser.close();fs.writeFileSync(file('result.json'),JSON.stringify(results,null,2));console.log(results)}
