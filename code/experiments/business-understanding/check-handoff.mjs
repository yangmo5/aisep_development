import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const base=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop/r29');
const root=createTempDir('studio-redemption-'),report={tests:[],mode:'isolated replay',externalCalls:0};let app,browser,run,sample;
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2));
const modelClient={defaultSelection:{},async chat(messages){assert.equal(++run.replays,1);assert.equal(messages.at(-1).content,sample.input);return {content:sample.calls[0].answer};}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});report.browser=browser.version();
 for(const width of [1440,1280])for(const source of ['live','ticket']){
 sample=JSON.parse(fs.readFileSync(path.join(base,source,'receipt.json'),'utf8'));const plan=JSON.parse(sample.calls[0].answer).tool;
 const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(5500);
 run={width,source,replays:0,errors:[],steps:[]};report.tests.push(run);page.on('pageerror',e=>run.errors.push(e.message));
 const photo=async label=>page.screenshot({path:path.join(out,`${source}-${width}-${label}.png`)});
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(sample.input);await start.press('Control+Enter');
  const panel=page.getByTestId('project-understanding'),main=page.getByTestId('handoff'),select=page.locator('.studio-bp-role select');await main.waitFor();await panel.waitFor();
  const next=()=>page.waitForResponse(r=>r.url().endsWith('/trials')&&r.request().method()==='POST');
  const field=k=>main.locator(`[name=${k}]`);const rows=main.locator('article');const note=main.locator('.ho-message');
  async function act(stage,task){const response=next();await task();const http=await response;const value=await http.json();assert.ok(http.ok(),http.status());const result=value.trial??value;run.steps.push({stage,world:result.worldHash,status:result.last?.status,check:result.flowCheck?.status});await main.locator('button:enabled').waitFor();await page.waitForTimeout(100);return result;}
  const switchTo=async(role,n=0)=>{const choices=await select.locator('option').allTextContents();const index=choices.map((s,i)=>s.includes(plan.roles[role])?i:-1).filter(i=>i>=0)[n];assert.ok(index>=0,choices.join());return act('role-'+role+'-'+n,()=>select.selectOption({index}));};
  const submit=label=>act(label,()=>main.locator('.ho-submit').click());
  const input=async(code,name)=>{await field('code').fill(code);await field('f1').fill(name);if(plan.fields.length>1)await field('f2').fill('3排2层');};
  run.understanding=await panel.innerText();assert.ok(run.understanding.includes(plan.code));await photo('empty');
  await input('8806',source==='live'?'苏敏':'贴纸');await submit('register');await rows.first().waitFor();await input('08806','第二件');await submit('another');assert.equal(await rows.count(),2);
  await input('8806','重复');await submit('duplicate');assert.equal(await rows.count(),2);assert.equal(await field('f1').inputValue(),'重复');await photo('duplicate');
  const view=await switchTo(1);assert.deepEqual(view.surface.rows,[]);assert.ok(!JSON.stringify(view.surface).includes('8806'));assert.ok(!JSON.stringify(view.surface).includes('第二件'));assert.equal(await rows.count(),0);await photo('recipient');
  await field('code').fill('8888');const bad=await submit('wrong');assert.equal(bad.last.status,'denied');assert.equal(view.worldHash,bad.worldHash);assert.equal(await field('code').inputValue(),'8888');await photo('wrong');
  await field('code').fill('8806');const once=await submit('redeem');assert.equal(once.last.status,'allowed');await rows.first().waitFor();assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/8806/);assert.ok(!(await main.innerText()).includes('08806'));await photo('receipt');
  await field('code').fill('8806');const repeat=await submit('repeat');assert.equal(repeat.last.status,'denied');assert.equal(once.worldHash,repeat.worldHash);assert.match(await note.innerText(),/重复/);await photo('repeat');
  await switchTo(1,1);assert.equal(await field('code').inputValue(),'');assert.equal(await rows.count(),0);assert.ok(!(await main.innerText()).includes('8806'));
  await field('code').fill('8806');const other=await submit('other');assert.equal(other.last.status,'denied');assert.equal(other.worldHash,once.worldHash);await switchTo(0);
  await page.reload();await main.waitFor();assert.equal(await rows.count(),2);assert.equal(await main.locator('.ho-done').count(),1);assert.equal(await main.locator('.ho-pending').count(),1);assert.equal(await field('f1').inputValue(),'重复');
  await photo('reopen');assert.equal(run.replays,1);assert.deepEqual(run.errors,[]);run.ok=true;
 }catch(e){run.error=e.message.slice(0,275);await photo('failed');process.exitCode=1;}
 console.log(width,source,run.ok,run.error,run.steps.at(-1)?.stage);save();await page.close();
 }
}finally{save();await browser?.close();await app?.close();removeTempDir(root);}
