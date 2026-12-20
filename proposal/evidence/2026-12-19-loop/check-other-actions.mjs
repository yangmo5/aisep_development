// Rehearse the published instructions in fresh copies of the remaining five example projects.
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(new URL('../../../code/package.json',import.meta.url))('playwright');
const out=process.argv[2];fs.mkdirSync(out,{recursive:false});const source=path.resolve('code/data/studio-20261219-release/projects');
const examples={soil:'p_20261219_ce9ef3',recipes:'p_20261219_c5d86e',pulse:'p_20261219_a0a8f2',groups:'p_20261219_695793',pickup:'p_20261219_87fc02'};
const report={mode:'local trial on fresh copies of sample records',humanApproval:false,calls:0,tests:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2));
const modelClient={defaultSelection:{},async chat(){report.calls++;throw Error('unexpected model request');}};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
try{for(const width of [1440,1280]){
 const root=createTempDir('release-check-');let app;
 try{for(const id of Object.values(examples))fs.cpSync(path.join(source,id),path.join(root,'projects',id),{recursive:true});
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 const p=await browser.newPage({viewport:{width,height:width===1440?900:800}});p.setDefaultTimeout(5500);p.on('pageerror',e=>report.errors.push(e.message));
 const proto=p.getByTestId('studio-prototype'),rows=proto.locator('.lr-row'),current=p.getByTestId('project-understanding');
 const waitWrite=()=>p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));
 for(const [key,id] of Object.entries(examples)){
 const test={width,key,writes:0};report.tests.push(test);const count=r=>{if(r.method()==='POST'&&r.url().includes('/trials'))test.writes++;};p.on('request',count);
 try{await p.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await current.waitFor();await proto.waitFor();
 const write=async action=>{const update=waitWrite();await action();const response=await update;assert.ok(response.ok());const v=await response.json();await p.waitForTimeout(160);return v.trial??v;};
 if(key==='soil'){
 const main=proto.getByTestId('qty-view');await main.locator('[name=target]').fill('10');assert.deepEqual(await main.locator('output[data-result]').evaluateAll(nodes=>nodes.map(n=>Number(n.innerText))),[5,10,2,4,3,6]);await main.getByTestId('qty-copy').click();await main.locator('[name=value-1]').fill('0');await main.getByText(/大于零/).first().waitFor();assert.equal(await main.locator('output[data-result]').count(),0);assert.equal(test.writes,0);test.checked='10 litres, six precise results then zero invalid; no write';
 }else if(key==='recipes'){
 const row=proto.locator('.cp-row').filter({hasText:'青柠薄荷气泡饮'});await row.getByText('青柠薄荷气泡饮',{exact:true}).click();assert.match(await row.innerText(),/步骤/);await row.getByRole('button',{name:'编辑',exact:true}).click();const form=proto.locator('form.cp-form');await form.locator('input,textarea').first().fill('修改后取消');await form.getByRole('button',{name:'取消'}).click();await row.waitFor();assert.doesNotMatch(await row.innerText(),/修改后取消/);assert.equal(test.writes,0);test.checked='opened second recipe and cancelled an edit without a write';
 }else if(key==='pulse'){
 const play=proto.getByTestId('pulse-play');await proto.getByTestId('pulse-clear').click();for(const i of [1,3])await proto.locator(`[data-step="${i}"]`).click();assert.equal(await proto.locator('[data-step][aria-pressed=true]').count(),2);await play.click();await p.waitForTimeout(850);assert.equal(await play.getAttribute('data-playing'),'true');await play.click();assert.equal(await play.getAttribute('data-playing'),'false');test.checked='select beats one and three, start, pause';
 }else if(key==='groups'){
 const row=rows.filter({hasText:'读书会'});await row.click();await proto.getByText(/林舟/).first().waitFor();await proto.getByRole('button',{name:'删除分组',exact:true}).first().click();const result=await write(()=>proto.locator('form.lr-form [type=submit]').click());assert.equal(result.last.status,'denied');assert.match(await proto.innerText(),/未删除/);await p.reload();await proto.getByRole('button',{name:'取消',exact:true}).click();await proto.getByRole('button',{name:'← 返回列表',exact:true}).click();await rows.filter({hasText:'读书会'}).click();await proto.getByText(/林舟/).first().waitFor();test.checked='occupied group refused deletion, contact retained after reload';
 }else{
 const select=proto.locator('.studio-bp-role select');const opts=await select.locator('option').allTextContents();const index=opts.findIndex(label=>label.includes('居民'));assert.ok(index>=0);await write(()=>select.selectOption({index}));const go=async()=>{await proto.locator('[name=code]').fill('08806');return write(()=>proto.locator('.ho-submit').click());};const a=await go();assert.equal(a.last.status,'allowed');const b=await go();assert.equal(b.last.status,'denied');assert.equal(a.worldHash,b.worldHash);test.checked='leading-zero code valid once, duplicate rejected, world unchanged';
 }
 test.passed=true;}catch(e){process.exitCode=1;test.reason=e.message.slice(0,380);test.line=e.stack.split('\n').find(x=>x.includes('check-release-actions'));}
 finally{await p.screenshot({path:path.join(out,key+'-'+width+'.png')});console.log(key,width,test.passed,test.reason??test.checked,test.line??'');p.off('request',count);save();}
 }await p.close();}finally{await app?.close();removeTempDir(root);}
}}finally{await browser.close();save();}assert.equal(report.calls,0);assert.deepEqual(report.errors,[]);


