import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const prefix=process.argv[2]||'journey';
const file=name=>path.join(import.meta.dirname,prefix+'-'+name);
const url='http://127.0.0.1:4339/?lang=zh-CN';
const id='p_20261215_90fa70';
const page=await browser.newPage({viewport:{width:1280,height:800}});
page.setDefaultTimeout(6500);
const errors=[],writes=[],steps=[];
const at=s=>page.locator(s), test=s=>page.getByTestId(s);
const field=at('#hci-conversation-form textarea[name=message]');
const shot=name=>page.screenshot({path:file(name+'.png')});
const step=(label,observed)=>{steps.push({label,observed});console.log(label,observed??'');};
page.on('pageerror',e=>errors.push(e.message));
await page.route('**/api/**',async route=>{
 const r=route.request();if(r.method()==='GET')return route.continue();
 const path=new URL(r.url()).pathname;
 const body=r.postDataJSON()||{};writes.push({path,kind:body.kind||body.mode||body.action});
 if(/\/(?:approval-rule|text-rule)$/.test(path)&&body.mode==='preview'||path.endsWith('/trials'))return route.continue();
 errors.push('unexpected write '+path);return route.abort();
});
try {
 await page.goto(url+'&project='+id);
 await test('activity-quick').waitFor();await test('studio-review-open').waitFor();
 const checkFits=async selector=>{
  const clips=await at(selector).evaluateAll(els=>els.filter(el=>el.getClientRects().length&&el.scrollWidth>el.clientWidth+2).map(e=>[e.dataset.testid||e.id,e.scrollWidth,e.clientWidth]));
  assert.deepEqual(clips,[],selector+' clipped controls');
 };
 await checkFits('.act-app button');
 await at('#studio-settings-toggle').click();await checkFits('#studio-settings button');await shot('settings');
 await at('#studio-toggle-chat').click();assert.ok(!await field.isVisible());
 await at('#studio-settings-toggle').click();await at('#studio-toggle-chat').click();assert.ok(await field.isVisible());
 await at('#studio-sidebar-toggle').click();assert.ok(!await at('#studio-project-sidebar').isVisible());await at('#studio-sidebar-toggle').click();
 const divider=at('.studio-workspace-divider');const width=await divider.getAttribute('aria-valuenow');await divider.press('ArrowLeft');assert.notEqual(width,await divider.getAttribute('aria-valuenow'));await divider.press('ArrowRight');step('pane controls & keyboard resizing');
 const draft='保留草稿 · keep this';await field.fill(draft);await test('activity-amount').fill('337');
 await test('studio-tab-prototype').press('ArrowRight');await test('studio-tab-understanding').waitFor();await test('suggested-values').waitFor();await shot('understanding');assert.equal(await test('studio-tab-understanding').getAttribute('aria-selected'),'true');assert.match(await test('suggested-values').innerText(),/试用建议值/);
 await test('studio-review-open').click();await test('prototype-flow').waitFor();assert.match(page.url(),/review=scope/);assert.ok(await field.isVisible());
 await page.keyboard.press('Escape');assert.ok(await at('#studio-understanding').isVisible());assert.equal(await page.evaluate(()=>document.activeElement.id),'studio-review-open');
 await test('studio-tab-prototype').click();await test('studio-review-open').click();await test('prototype-flow').waitFor();await page.reload();await test('prototype-flow').waitFor();await test('studio-review-close').click();await test('activity-amount').waitFor();
 assert.equal(await field.inputValue(),draft);assert.equal(await test('activity-amount').inputValue(),'337');step('review, Escape focus, reload, return and two independent drafts');
 await at('#studio-more').click();await at('[data-view=dsl]').click();await at('#studio-pane-dsl').waitFor();
 await at('#studio-more').click();await at('[data-view=build]').click();await at('#studio-build-content .studio-lifecycle').waitFor();
 await at('#studio-more').click();await at('[data-view=app]').click();await at('#studio-pane-app').waitFor();await test('studio-tab-prototype').click();
 assert.deepEqual(writes,[]);await test('trial-options').click();await test('record-inspect').click();await test('record-inspect').click();await test('activity-app').waitFor();
 assert.equal(await field.inputValue(),draft);assert.equal(await test('activity-amount').inputValue(),'337');step('DSL, engineering, app, inspect actions and return');
 for(const lang of ['en','zh-CN']){
  await test('studio-language').selectOption(lang);await page.waitForURL(u=>u.searchParams.get('lang')===lang);await test('activity-amount').waitFor();
  assert.equal(await field.inputValue(),draft);assert.equal(await test('activity-amount').inputValue(),'337');await checkFits('.act-app button');
  if(lang==='en'){await shot('english');assert.equal(await test('studio-tab-understanding').innerText(),'Understanding');}
 }step('language changes preserve both drafts');assert.ok(writes.every(w=>w.kind==='query'));
 const initial=Number(await test('activity-total').innerText());await test('activity-quick').click();
 await page.waitForFunction(n=>Number(document.querySelector('[data-testid=activity-total]').innerText)===n+250,initial);
 await page.reload();await test('activity-total').waitFor();assert.equal(Number(await test('activity-total').innerText()),initial+250);assert.equal(await field.inputValue(),draft);step('native trial write survives refresh',{initial,final:initial+250});
 await at('[data-action=search]').fill('报销');await at('.project-sidebar-select').first().click();await test('record-board').waitFor();await at('[data-action=search]').fill('');
 await at('#studio-trial-reference button').waitFor();assert.match(await at('#studio-trial-reference').innerText(),/S-004/);
 await field.fill('保留这条记录的意见');await at('.rb-list').getByText('S-003',{exact:true}).first().click();assert.match(await at('#studio-trial-reference').innerText(),/引用当前选择/);
 await field.fill('把审批门槛改成 2000 元');await field.press('Enter');await test('approval-review').waitFor();await test('approval-apply').waitFor();await page.keyboard.press('Escape');
 assert.equal(await field.inputValue(),'把审批门槛改成 2000 元');step('reference detached on row switch and threshold preview cancelled');
 await at('.project-sidebar-select').filter({hasText:'个人读书清单'}).click();await test('collection').waitFor();await test('collection-example').click();
 await field.fill('把书名上限改成20字');await field.press('Enter');await test('rule-apply').waitFor();await page.keyboard.press('Escape');assert.equal(await field.inputValue(),'把书名上限改成20字');
 await test('trial-options').click();await test('collection-focus').click();await at('dialog.studio-focus').waitFor();await page.keyboard.press('Escape');await test('collection').waitFor();step('text limit preview, cancel, fullscreen and return');
 await at('.project-sidebar-new').click();await at('[data-example=approval]').click();assert.ok((await test('studio-start-input').inputValue()).includes('报销'));
 await at('.studio-extra-examples summary').click();await at('[data-example=repair]').click();assert.ok((await test('studio-start-input').inputValue()).includes('报修'));
 await at('.studio-start-options summary').click();await at('.studio-start-mode').selectOption('full');await page.reload();await test('studio-start-input').waitFor();assert.equal(await at('.studio-start-mode').inputValue(),'full');
 assert.ok((await test('studio-start-input').inputValue()).includes('报修'));step('examples and analysis mode restored, no submission');
 assert.deepEqual(errors,[]);assert.ok(writes.every(x=>x.path.endsWith('/trials')||x.kind==='preview'));
} catch(e){await shot('failure');console.log({errors,writes});throw e;}
finally{fs.writeFileSync(file('checks.json'),JSON.stringify({steps,writes,errors},null,2)+'\n');await browser.close();}
