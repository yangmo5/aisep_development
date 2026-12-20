// Archived final replies, rebound only to the local view declaration version.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const base=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop/r30');
const root=createTempDir('studio-comparison-'),report={tests:[],mode:'isolated replay with local declaration version',externalCalls:0};let app,browser,run,sample;
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2));
const modelClient={defaultSelection:{},async chat(messages){
 if(++run.replays===1){assert.equal(messages.at(-1).content,sample.input);return {content:sample.calls[0].answer};}
 assert.equal(run.replays,2);const request=JSON.parse(messages.at(-1).content);assert.deepEqual(request.declaration.commands,{});
 return {content:JSON.stringify({...JSON.parse(sample.calls[1].answer),version:request.declaration.version})};}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});report.browser=browser.version();
 for(const width of [1440,1280])for(const source of ['radar','bike']){
 sample=JSON.parse(fs.readFileSync(path.join(base,source,'receipt.json'),'utf8'));const fields=JSON.parse(sample.calls[0].answer).collection.fields;
 const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(5500);
 run={width,source,replays:0,errors:[],writes:0,checks:[]};report.tests.push(run);page.on('pageerror',e=>run.errors.push(e.message));
 const photo=async label=>page.screenshot({path:path.join(out,`${source}-${width}-${label}.png`)});
 const post=r=>r.url().endsWith('/trials')&&r.request().method()==='POST'&&r.request().postDataJSON()?.kind==='command';page.on('response',r=>{if(post(r))run.writes++;});
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(sample.input);await start.press('Control+Enter');
  const panel=page.getByTestId('project-understanding'),main=page.getByTestId('collection'),picker=main.locator('.cp-compare');await main.waitFor();await panel.waitFor();
  const form=main.locator('form.cp-form'),checks=picker.locator('input'),rows=main.locator('.cp-row');const cap=source==='bike'?2:3;
  const names=source==='bike'?['晨风','远山','飞羽','追光']:['江湾','兰庭','溪岸','望春'];
  const commit=async button=>{const wait=page.waitForResponse(post);await button.click();const r=await wait;assert.ok(r.ok(),r.status());await page.waitForTimeout(130);};
  const field=i=>form.locator('.cp-input').nth(i);const submit=form.locator('button[type=submit]');
  for(const [i,name] of names.entries()){
    if(i)await main.getByTestId('collection-new').click();await field(0).fill(name);
    for(let j=1;j<fields.length;j++)await field(j).fill(String((i*5+j*3)%9+1));
    await commit(submit);await rows.nth(i).waitFor();
  }
  const by=name=>picker.getByRole('checkbox',{name,exact:true});const button=(el,name)=>el.getByRole('button',{name,exact:true});const row=name=>rows.filter({hasText:name});
  run.understanding=await panel.innerText();assert.match(run.understanding,new RegExp('最多同时显示 '+cap));
  const chart=main.getByTestId('collection-visual');const body=chart.frameLocator('iframe').locator('body');
  assert.equal(await picker.locator('input:checked').count(),2,'show two saved items before the first click');
  for(const name of names.slice(0,2))assert.equal(await by(name).isChecked(),true);
  await body.getByText(names[0],{exact:false}).first().waitFor();await photo('first');
  const toggle=main.getByTestId('comparison-mode');await toggle.focus();await page.keyboard.press('Enter');
  const values=chart.getByRole('table');await values.waitFor();assert.equal(await values.locator('thead th').count(),3);
  assert.match(await values.innerText(),new RegExp(names[1]));await photo('values');
  assert.equal(await toggle.evaluate(el=>el===document.activeElement),true);await page.keyboard.press('Space');await body.getByText(names[0],{exact:false}).first().waitFor();
  const filter=main.locator('input[type=search]');await filter.fill(names[3]);
  await button(picker,'清空选择').click();assert.equal(await picker.locator('input:checked').count(),0);
  assert.equal(await checks.count(),1,'cleared hidden entries must leave the selection');assert.ok(await by(names[3]).evaluate(el=>el===document.activeElement));
  await filter.fill('');
  assert.equal(await chart.locator('iframe').count(),0);await page.reload();await rows.nth(3).waitFor();
  assert.equal(await picker.locator('input:checked').count(),0);assert.equal(run.writes,4);
  run.checks.push('automatic two-item comparison, keyboard values, empty selection on reload');
  for(const name of names.slice(0,cap))await by(name).check();assert.ok(await by(names[cap]).isDisabled());assert.equal(await rows.count(),4);
  await chart.scrollIntoViewIfNeeded();await page.waitForTimeout(550);await photo('selected');run.chart=await body.innerText();
  for(const name of names.slice(0,cap))assert.ok(run.chart.includes(name),run.chart);assert.ok(!run.chart.includes(names[cap]));
  run.checks.push('four valid saved rows including one outside selection');
  const old=await body.innerHTML();await button(row(names[0]),'编辑').click();await field(1).fill('9');await page.waitForTimeout(640);await chart.scrollIntoViewIfNeeded();await photo('edit');
  const edit=await body.innerHTML();assert.notEqual(old,edit);assert.equal(run.writes,4);assert.match(await picker.innerText(),/尚未保存/);
  await toggle.click();await values.waitFor();assert.equal(await values.locator('tbody tr').first().locator('td').first().innerText(),'9');
  await toggle.click();await body.getByText(names[0],{exact:false}).first().waitFor();
  await button(form,'取消').click();await page.waitForTimeout(410);assert.equal(await body.innerHTML(),old);assert.equal(run.writes,4);
  run.checks.push('live change and cancel with no command');
  await button(row(names[0]),'编辑').click();await field(1).fill('9');await commit(submit);await page.waitForTimeout(390);assert.equal(await body.innerHTML(),edit);
  await by(names[0]).uncheck();await by(names[cap]).check();await page.waitForTimeout(370);assert.ok(!(await body.innerText()).includes(names[0]));
  const search=main.locator('input[type=search]');await search.fill(names[cap]);await page.waitForTimeout(440);assert.ok(!(await body.innerText()).includes(names[1]));const hidden=picker.getByRole('checkbox',{name:new RegExp(names[1])});await hidden.click();assert.equal(await hidden.count(),0);await search.fill('');assert.ok(await by(names[0]).isEnabled());await by(names[1]).check();await button(row(names[1]),'编辑').click();await search.fill(names[cap]);assert.match(await picker.innerText(),/筛选/);await search.fill('');await button(form,'取消').click();
  run.checks.push('save, select another, filter');await button(row(names[1]),'删除').click();await commit(button(row(names[1]),'确认删除'));await page.waitForTimeout(380);assert.equal(await rows.count(),3);assert.ok(await by(names[0]).isEnabled());assert.ok(!(await body.innerText()).includes(names[1]));
  await page.reload();await checks.nth(2).waitFor();assert.equal(await rows.count(),3);
  assert.equal(await picker.locator('input:checked').count(),cap-1);assert.equal(await by(names[cap]).isChecked(),true);await button(row(names[0]),'编辑').click();assert.equal(await field(1).inputValue(),'9');run.checks.push('selection slot released after delete, change survived reload');
  assert.equal(run.replays,2);assert.equal(run.writes,6);assert.deepEqual(run.errors,[]);run.passed=true;
 }catch(error){run.failure=error.message.slice(0,320);run.location=error.stack.split('\n').find(s=>s.includes('.mjs:'));await photo('failure');fs.writeFileSync(path.join(out,source+'-'+width+'.txt'),(await page.locator('body').innerText()).slice(-1600));}
 finally{save();console.log(width,source,run.passed,run.failure,run.location);await page.close();}
 }
 if(report.tests.some(r=>!r.passed))process.exitCode=1;
}finally{save();await browser?.close();await app?.close();removeTempDir(root);}



