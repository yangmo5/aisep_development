// Isolated Studio browser replay. The first reply is archived. Only the
// incremental change may use a live model. Button presses simulate decisions.
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {createModelRouter,loadModelProviders} from '../../agent-v1/server/model-providers.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out,archive,mode]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const source=JSON.parse(fs.readFileSync(archive,'utf8'));
const live=mode==='--live';let router;
if(live){const {env}=readStudioConfig().options;router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});}
const dataRoot=createTempDir('change-order-');let app,browser,trial;
const result={initial:'archive',input:source.input,change:live?'live':'archive',approval:'simulated',tests:[]};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(result,null,2));
const modelClient={defaultSelection:router?.defaultSelection??{},async chat(...args){
 const text=args[0].at(-1).content;
 if(!trial.first){assert.equal(text,source.input);trial.first=1;return {content:source.calls[0].answer};}
 assert.equal(JSON.parse(text).text,trial.change);assert.equal(++trial.calls,1);const start=Date.now();
 const resp=live?await router.chat(...args):{content:JSON.parse(fs.readFileSync(path.join(mode,'receipt.json'),'utf8')).tests.find(r=>r.width===trial.width).reply};
 Object.assign(trial,{reply:resp.content,usage:resp.usage??null,elapsed:Date.now()-start});save();return resp;
}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 for(const width of [1440,1280]){
  const first=width===1440;
  trial={width,change:first?'希望大家能在每条留言下面回复。':'让学生在每条留言下面都能写评论。',calls:0,order:first?'reply-review':'review-reply',actions:[],errors:[]};result.tests.push(trial);
  const page=await browser.newPage({viewport:{width,height:first?900:800}});page.setDefaultTimeout(9000);
  page.on('pageerror',e=>trial.errors.push(e.message));page.on('response',r=>{
   if(r.status()<400)return;
   const path=new URL(r.url()).pathname;
   // Studio probes these two resources before the first draft exists.
   if(!trial.initialized&&r.request().method()==='GET'&&r.status()===404&&/\/requirement-space\/(workbench|releases)$/u.test(path)){
    (trial.emptyProjectReads??=[]).push(path);return;
   }
   trial.errors.push(path+' '+r.status());
  });
  const proto=page.getByTestId('studio-prototype'),preview=page.getByTestId('rule-preview'),panel=page.getByTestId('project-understanding');
  const rows=proto.locator('.lr-row'),form=proto.locator('form.lr-form'),select=proto.locator('.studio-bp-role select');
  const screen=async label=>{trial.actions.push(label);await page.screenshot({path:path.join(out,`${width}-${label}.png`)});};
  const submit=async value=>{await form.waitFor();if(value)await form.locator('textarea,input:not([type=hidden])').first().fill(value);await form.locator('[type=submit]').click();await form.waitFor({state:'detached'});};
  const use=async(name,index=0)=>{const labels=await select.locator('option').allTextContents();const at=labels.flatMap((s,i)=>s.includes(name)?[i]:[])[index];assert.ok(at>=0,labels.join());
   if(await select.evaluate(n=>n.selectedIndex)===at)return;
   const update=page.waitForResponse(r=>r.url().endsWith('/trials')&&r.request().method()==='POST');await select.selectOption({index:at});await update;await page.reload();await proto.getByTestId('linked-records').waitFor();};
  try{
   await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(source.input);await start.press('Control+Enter');await proto.getByTestId('linked-records').waitFor();
   trial.initialized=true;
   for(let i=0;i<2;i++){await proto.getByRole('button',{name:'发布留言',exact:true}).click();await submit('周五读书会');await rows.nth(i).waitFor();}
   trial.ids=await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.rowKey));assert.equal(new Set(trial.ids).size,2);
   const review='我们班用，学生发布留言后要老师审核通过，其他同学才能看到。';
   for(const text of first?[trial.change,review]:[review,trial.change]){
    await page.locator('textarea[name=message]').fill(text);await page.locator('button.studio-send').click();
    await preview.getByTestId('linked-records').waitFor({timeout:live?55000:10000});
    await screen(text===review?'approval':'discussion');
    await page.getByTestId('apply-rule').click();await preview.waitFor({state:'detached'});await rows.nth(1).waitFor();
    await page.reload();await rows.nth(1).waitFor();assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.rowKey)),trial.ids);
   }
   trial.summary=await panel.innerText();assert.match(trial.summary,/留言经老师审核通过后/);await use('学生',1);await rows.first().waitFor({state:'detached'});await screen('hidden');
   await use('老师');await rows.nth(1).waitFor();await rows.nth(1).click();await proto.getByRole('button',{name:'审核通过',exact:true}).click();await submit();
   await use('学生',1);await rows.first().waitFor();assert.equal(await rows.count(),1);assert.equal(await rows.first().getAttribute('data-row-key'),trial.ids[1]);
   await rows.first().click();await proto.getByRole('button',{name:/回复|评论/}).first().click();await submit('我带两本书来。');await proto.getByText('我带两本书来。',{exact:true}).waitFor();
   await page.reload();await proto.getByText('我带两本书来。',{exact:true}).waitFor();await screen('peer-reply');
   await use('学生',0);await rows.nth(1).waitFor();await rows.first().click();await proto.locator('.lr-sub').first().waitFor();assert.equal(await proto.getByText('我带两本书来。',{exact:true}).count(),0);
   assert.deepEqual(trial.errors,[]);assert.equal(trial.calls,1);trial.passed=true;
  }catch(e){trial.errors.push(e.message.slice(0,390));trial.partial=(await page.locator('body').innerText()).slice(-860);await screen('failed');process.exitCode=1;}
  finally{console.log(width,trial.calls,trial.actions,trial.errors);save();await page.close();}
 }
}finally{await browser?.close();await app?.close();removeTempDir(dataRoot);save();}
