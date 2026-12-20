// Rehearse the published instructions in fresh copies of the four example projects.
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(new URL('../../../code/package.json',import.meta.url))('playwright');
const out=process.argv[2];fs.mkdirSync(out,{recursive:false});const source=path.resolve('code/data/studio-20261219-release/projects');
const examples={board:'p_20261219_933fe9',seating:'p_20261219_bb6e85',procurement:'p_20261219_2935d7',radar:'p_20261219_fff0bd'};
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
 const use=async name=>{const select=proto.locator('.studio-bp-role select');const labels=(await select.locator('option').allTextContents()).map(x=>x.trim());const index=labels.findIndex(x=>x===name);assert.ok(index>=0,labels.join());const update=waitWrite();await select.selectOption({index});assert.ok((await update).ok());await p.reload();await proto.getByTestId('linked-records').waitFor();};
 const confirm=async()=>{const form=proto.locator('form.lr-form');await form.waitFor();const update=waitWrite();await form.locator('[type=submit]').click();assert.ok((await update).ok());await form.waitFor({state:'detached'});};
 for(const [key,id] of Object.entries(examples)){
 const test={width,key,writes:0};report.tests.push(test);const count=r=>{if(r.method()==='POST'&&r.url().includes('/trials'))test.writes++;};p.on('request',count);
 try{await p.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await current.waitFor();await proto.waitFor();
 if(key==='board'){
 await rows.first().waitFor();assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/老师的通知/);assert.match(await current.innerText(),/已核对/);
 await use('老师 甲');const pending=rows.filter({hasText:'待审核'});assert.equal(await pending.count(),3);await pending.filter({hasText:'图书馆见'}).click();await proto.getByRole('button',{name:'审核通过',exact:true}).click();await confirm();await use('学生 乙');assert.equal(await rows.count(),2);assert.match(await current.innerText(),/已核对/);assert.match(await proto.innerText(),/图书馆见/);assert.doesNotMatch(await proto.innerText(),/新的待审留言|周五有空吗/);test.checked='1 visible, three pending, approve just one, peer sees only the intended two after reload';
 }else if(key==='seating'){
 const cell=x=>proto.locator(`[data-cell="${x}"]`);await cell('A1').waitFor();const a=await cell('A3').locator('small').innerText(),b=await cell('B3').locator('small').innerText();assert.notEqual(a,b);await cell('A3').click();const update=waitWrite();await cell('B3').click();assert.ok((await update).ok());await p.reload();await cell('A3').waitFor();assert.equal(await cell('A3').locator('small').innerText(),b);assert.equal(await cell('B3').locator('small').innerText(),a);await cell('A1').click();await cell('B3').click();await proto.getByText(/已锁定的位置不能调换/).waitFor();const first=await cell('A1').boundingBox();await proto.getByTestId('reverse-grid').click();const last=await cell('A1').boundingBox();assert.ok(last.x>first.x&&last.y>first.y);assert.equal(test.writes,1);test.checked='one swap preserved after reload, lock and reverse caused no writes';
 }else if(key==='procurement'){
 await rows.first().waitFor();await use('乙部门');assert.doesNotMatch(await proto.innerText(),/纸张|温湿度/);assert.match(await proto.innerText(),/86.50/);await use('甲部门负责人');await proto.locator('.lr-object').filter({hasText:'纸张'}).getByRole('button',{name:'审批通过'}).click();await confirm();await use('乙部门');assert.match(await proto.innerText(),/纸张/);assert.doesNotMatch(await proto.innerText(),/温湿度/);test.checked='two restricted summaries, approve 86.50 only, peer sees its lines only';
 }else{
 const choices=proto.locator('.cp-compare-options input');await choices.first().waitFor();assert.equal(await choices.count(),4);await choices.nth(2).check();assert.ok(await choices.nth(3).isDisabled());await proto.getByRole('button',{name:'查看数值'}).click();assert.match(await proto.innerText(),/南庭/);assert.equal(test.writes,0);test.checked='three selected, fourth disabled, values visible without writing';
 }
 test.passed=true;}catch(e){process.exitCode=1;test.reason=e.message.slice(0,380);test.line=e.stack.split('\n').find(x=>x.includes('check-release-actions'));}
 finally{await p.screenshot({path:path.join(out,key+'-'+width+'.png')});console.log(key,width,test.passed,test.reason??test.checked,test.line??'');p.off('request',count);save();}
 }await p.close();}finally{await app?.close();removeTempDir(root);}
}}finally{await browser.close();save();}assert.equal(report.calls,0);assert.deepEqual(report.errors,[]);

