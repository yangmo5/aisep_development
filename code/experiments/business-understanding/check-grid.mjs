// All steps operate on an isolated Studio. --live is the only mode that calls the provider.
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {readStudioConfig} from '../../studio-config.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {createModelRouter,loadModelProviders} from '../../agent-v1/server/model-providers.mjs';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out,mode,kind]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const second=kind==='desk',live=mode==='--live',fixture=mode==='--fixture';
const input=second?'我们机房有3行4列工位，点两处对调同事，能锁定工位，锁住的不能调换。':'做个教室座位表，在网格上点两个座位就能互换学生，可锁定单个座位，锁住的座位不能调换。';
const change=second?'新增对面视角，按钮让工位图旋转180度查看，再点一次切回来。':'加个讲台俯视视角切换按钮，开启后把整个座位网格上下左右翻转一百八十度展示，关闭就恢复正常朝向。';
const receipt={mode:live?'live':fixture?'fixture':'replay',input,change,scriptedAdoption:true,calls:[],tests:[]};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2));
const root=createTempDir('grid-exchange-');let browser,app,run,router,step;
const plan={kind:'grid',resource:second?'工位':'座位',title:second?'机房位置':'教室座位',subject:second?'同事':'学生',groups:['默认'],swap:true,locking:true,release:false};
const examples=[...(!second?[{allocation:plan}]:[]),{allocation:{...plan,rows:3,columns:second?4:6}},{reverseView:true}].map(o=>JSON.stringify(o));
if(live){const {env}=readStudioConfig().options;router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});}
const saved=fixture?examples:live?[]:JSON.parse(fs.readFileSync(path.join(mode,'receipt.json'),'utf8')).calls.map(c=>c.answer);
const modelClient={defaultSelection:router?.defaultSelection??{},async chat(...args){
 const i=run.invocations++,prompt=args[0].at(-1).content;
 if(i===0)assert.equal(prompt,input);
 if(i>=3||i>0&&!prompt.includes(change)&&!prompt.includes(input))throw Error('unexpected model request');
 if(!live||saved[i]){assert.ok(saved[i]);return {content:saved[i]};}
 const item={source:'live',phase:step,index:i};receipt.calls.push(item);const started=Date.now();save();
 try{const r=await router.chat(...args);item.usage=r.usage;item.model=r.model;item.answer=r.content;saved[i]=r.content;return r;}
 finally{item.elapsedMs=Date.now()-started;save();console.log('request',i,item.elapsedMs,item.answer?.slice(0,480));}
}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});receipt.browser=browser.version();
 for(const width of [1440,1280]){
  const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(6000);
  run={width,invocations:0,writes:[],errors:[],checks:[]};receipt.tests.push(run);page.on('pageerror',e=>run.errors.push(e.message));
  const result=r=>r.url().endsWith('/trials')&&r.request().method()==='POST'&&r.request().postDataJSON()?.kind==='command';
  page.on('response',r=>{if(result(r))run.writes.push(r.request().postDataJSON().actionId);});
  const photo=async label=>page.screenshot({path:path.join(out,width+'-'+label+'.png')});
  try{
   step='first';await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(input);await start.press('Control+Enter');
   const card=page.getByTestId('studio-intake-card'),main=page.getByTestId('allocation'),panel=page.getByTestId('project-understanding');
   const timeout=live?140000:8600;await main.or(card).first().waitFor({timeout});
   if(await card.isVisible()){
    step='answer';run.question=await card.innerText();await photo('question');assert.match(run.question,/行|列/);assert.doesNotMatch(run.question,/预留|预约|取消/);
    await card.locator('[data-option-id]:visible').first().check();await page.getByTestId('studio-intake-submit').click();
   }
   await main.waitFor({timeout});await panel.waitFor();run.summary=await panel.innerText();assert.match(run.summary,/互换/);assert.match(run.summary,/锁定/);await photo('blank');
   const pos=code=>main.locator(`[data-cell="${code}"]`);const name=async(code,value)=>assert.ok((await pos(code).innerText()).includes(value),code+' expected '+value);
   const submit=async button=>{const res=page.waitForResponse(result);await button.click();assert.ok((await res).ok());await main.locator('.ax-map').waitFor();await page.waitForTimeout(170);};
   const assign=async(code,who)=>{await pos(code).click();await main.locator('input[name=subject]').fill(who);await submit(main.getByTestId('reserve'));await name(code,who);};
   step='assign';await assign('A1','林琳');await assign('B3','周舟');await assign('A2','周舟');await assign('B1','陈末');
   step='escape';await pos('A1').press('Enter');await page.keyboard.press('Escape');
   assert.equal(await pos('A1').getAttribute('aria-pressed'),'false');assert.equal(run.writes.length,4);
   step='exchange';await pos('A1').press('Enter');assert.equal(await pos('A1').getAttribute('aria-pressed'),'true');await photo('choose');await submit(pos('B3'));
   await name('A1','周舟');await name('B3','林琳');await name('A2','周舟');run.checks.push('two positions swapped, third namesake preserved');
   step='lock';await pos('A1').click();await submit(main.getByTestId('position-lock'));assert.ok(await pos('A1').locator('.ax-lock-icon').isVisible());
   const n=run.writes.length;await pos('A1').click();await pos('B3').click();await main.getByText(/已锁定的位置不能调换/).waitFor();await name('A1','周舟');await name('B3','林琳');assert.equal(run.writes.length,n);await photo('denied');
   await pos('B3').click();await pos('A1').click();assert.equal(run.writes.length,n);run.checks.push('locked source and destination do not write');
   step='change';await page.locator('textarea[name=message]').fill(change);await page.locator('button.studio-send').click();const apply=page.getByTestId('surface-apply');await apply.waitFor({timeout});await photo('preview');await apply.click();
   const reverse=main.getByTestId('reverse-grid');await reverse.waitFor();await panel.getByText('项目理解 V2',{exact:true}).waitFor();run.revised=await panel.innerText();assert.match(run.revised,/视角/);
   const chat=page.locator('article[data-message-id] .requirement-reply').last();
   run.reply=await chat.innerText();assert.match(run.reply,/对面视角/);
   assert.doesNotMatch(await page.locator('body').innerText(),/已采用新规则 · 工作版 r/);
   const history=page.getByTestId('understanding-history').first();await history.locator('summary').click();await history.locator('dl').waitFor();
   run.history=await history.innerText();assert.match(run.history,/3 行/);assert.match(run.history,/锁定/);assert.doesNotMatch(run.history,/对面|视角/);
   assert.ok(await reverse.isVisible());assert.equal(run.writes.length,n);await photo('history');await history.locator('summary').click();
   const box=async code=>pos(code).boundingBox();const before=await box('A1'),last=await main.locator('.ax-place').last().boundingBox();await reverse.click();const after=await box('A1');
   assert.ok(after.x>before.x&&after.y>before.y);assert.ok(Math.abs(after.x-last.x)<2);assert.ok(await pos('A1').locator('.ax-lock-icon').isVisible());assert.equal(run.writes.length,n);await photo('reverse');
   step='empty';await pos('B3').click();await submit(pos('A3'));await name('A3','林琳');await name('B3','空闲');await reverse.click();await name('A3','林琳');assert.ok(Math.abs((await box('A1')).x-before.x)<2);
   step='reload';await page.reload();await main.waitFor();await name('A1','周舟');await name('A3','林琳');assert.ok(await pos('A1').locator('.ax-lock-icon').isVisible());await photo('restored');
   await pos('A1').click();await submit(main.getByTestId('position-unlock'));await pos('A1').click();await submit(pos('A3'));await name('A1','林琳');await name('A3','周舟');assert.equal(run.writes.length,9);assert.deepEqual(run.errors,[]);
   run.checks.push('opposite view, actual move to vacancy, restore, reload and unlock');run.passed=true;
  }catch(e){run.step=step;run.failure=e.message.slice(0,300);run.location=e.stack.split('\n').find(s=>s.includes('check-grid'));await photo('failure');process.exitCode=1;}
  finally{save();console.log(width,run.passed,run.step,run.failure,run.location);await page.close();}
  if(!run.passed)break;
 }
}finally{save();await browser?.close();await app?.close();removeTempDir(root);}
