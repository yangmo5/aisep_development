// Compare the native editor's usable time with the arrival of the custom view.
// --live is opt-in. Default uses two archived final messages and delays the second.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {startServer} from '../../agent-v1/server/index.mjs';import {readStudioConfig} from '../../studio-config.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';import {createModelRouter,loadModelProviders} from '../../agent-v1/server/model-providers.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out,...flags]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});const live=flags.includes('--live'),fail=flags.includes('--fail'),bike=flags.includes('--bike');
const file=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop/r30',bike?'bike':'radar','receipt.json');
const sample=JSON.parse(fs.readFileSync(file,'utf8')),input=sample.input;
const root=createTempDir('chart-async-'),hold=Promise.withResolvers(),start=Date.now();let now=start;
const report={input,mode:live?'live':fail?'simulated chart failure':'delayed replay',calls:[],errors:[],writes:0,checks:[]};let app,browser,router,page;
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2));const elapsed=()=>Date.now()-now;
if(live){const {env}=readStudioConfig().options;router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});}
const modelClient={defaultSelection:router?.defaultSelection??{},async chat(...args){
 const n=report.calls.length;const call={index:n,source:report.mode,startMs:elapsed()};report.calls.push(call);save();assert.ok(n<2,'extra model call');
 try{const request=args[0].at(-1).content;if(n===0)assert.equal(request,input);else{const spec=JSON.parse(request);assert.deepEqual(spec.declaration.commands,{});assert.doesNotMatch(request,/北桥|南堤|望岛/);}
  if(live){const res=await router.chat(...args);call.usage=res.usage;call.model=res.model||router.defaultSelection.model;call.answer=res.content;return res;}
  if(n===0)return {content:sample.calls[0].answer};await hold.promise;
  if(fail)throw Error('Simulated unavailable chart');
  return {content:JSON.stringify({...JSON.parse(sample.calls[1].answer),version:JSON.parse(request).declaration.version})};
 }finally{call.elapsed=elapsed()-call.startMs;save();console.log('request',n,call.elapsed);}
}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});report.browser=browser.version();
 const small=flags.includes('--small');page=await browser.newPage({viewport:{width:small?1280:1440,height:small?800:900}});page.setDefaultTimeout(9000);page.on('pageerror',e=>report.errors.push(e.message));
 const shot=label=>page.screenshot({path:path.join(out,label+'.png')});const post=r=>r.url().endsWith('/trials')&&r.request().method()==='POST'&&r.request().postDataJSON().kind==='command';page.on('response',r=>{if(post(r))report.writes++;});
 await page.goto(app.baseUrl+'/?lang=zh-CN');const field=page.getByTestId('studio-start-input');await field.fill(input);now=Date.now();await field.press('Control+Enter');
 const main=page.getByTestId('collection'),form=main.locator('form.cp-form');await form.waitFor({timeout:live?120000:5000});report.formMs=elapsed();console.log('native',report.formMs);save();const title=page.getByTestId('project-understanding');await title.waitFor();report.understanding=await title.innerText();
 if(!live){await main.getByTestId('collection-visual').getByText(/正在绘制图表/).waitFor({timeout:3000});report.checks.push('job visible before selecting an entry');}
 const stress=flags.includes('--continuous');let polls=0;
 if(stress)await page.route('**/conversation?workspaceView=*',async route=>{
    report.polls=++polls;if(polls===1)return route.fulfill({status:503,json:{error:'temporary'}});await route.continue();
 });
 const count=await form.locator('.cp-input').count(),name=i=>['北桥','南堤','望岛'][i];
 for(let i=0;i<3;i++){
  if(i)await main.getByTestId('collection-new').click();for(let j=0;j<count;j++)await form.locator('.cp-input').nth(j).fill(j?String(1+(i+3*j)%8):name(i));
  const wait=page.waitForResponse(post);await form.locator('[type=submit]').click();const r=await wait;assert.ok(r.ok());await main.locator('.cp-row').nth(i).waitFor();
  if(!i)report.firstWriteMs=elapsed();
 }
 const choose=i=>main.locator('.cp-compare-options').getByRole('checkbox',{name:name(i),exact:true});await choose(0).check();await choose(1).check();
 const chart=main.getByTestId('collection-visual');const values=chart.locator('table');const frame=chart.frameLocator('iframe').locator('body');
 if(!live||await values.isVisible()){
   await values.waitFor();await chart.scrollIntoViewIfNeeded();report.valuesMs=elapsed();await shot('pending');
   await choose(0).uncheck();await choose(2).check();const line=main.locator('.cp-row').filter({hasText:name(2)});await line.getByRole('button',{name:'编辑',exact:true}).click();
   const editor=form.locator('.cp-input').nth(1);await editor.fill('9');await page.waitForTimeout(220);assert.match(await values.innerText(),/9/);assert.doesNotMatch(await values.innerText(),/北桥/);
   await chart.scrollIntoViewIfNeeded();await shot('draft');hold.resolve();report.checks.push('new selection and editable projection while waiting');
   if(stress){
    const end=Date.now()+5300;let index=0;
    while(Date.now()<end){await editor.fill(String(5+(index++%4)));await page.waitForTimeout(260);if(await chart.locator('iframe').isVisible())break;}
    assert.ok(polls>=2,'the chart should complete even while typing after a transient read failure, polls='+polls);
    await editor.fill('9');await page.waitForTimeout(250);report.checks.push('polls continue during edits after a transient read failure');
   }
   if(fail){await chart.getByText(/图表暂时无法显示/).waitFor();assert.match(await values.innerText(),/南堤/);await shot('fallback');}
   else{await frame.getByText(/望岛/).first().waitFor({timeout:live?240000:8000});report.chartMs=elapsed();assert.doesNotMatch(await frame.innerText(),/北桥/);await shot('chart');}
   assert.equal(await editor.inputValue(),'9');assert.equal(report.writes,3);await form.getByRole('button',{name:'取消'}).click();
 }else{await frame.getByText(/北桥/).first().waitFor();report.chartMs=elapsed();await shot('chart');}
 await page.reload();await main.locator('.cp-row').nth(2).waitFor();if(!(await choose(1).isChecked()))await choose(1).check();
 if(fail)await chart.getByText(/图表暂时无法显示/).waitFor();else await frame.getByText(/南堤/).first().waitFor();
 assert.equal(report.calls.length,2);assert.equal(report.writes,3);assert.deepEqual(report.errors,[]);report.passed=true;console.log('done',report.firstWriteMs,report.chartMs);
}catch(e){report.failure=e.message.slice(0,340);report.line=e.stack.split('\n').find(s=>s.includes('check-pending'));if(page)await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});process.exitCode=1;console.log(report.failure);}
finally{hold.resolve();save();await browser?.close();await app?.close();removeTempDir(root);}
