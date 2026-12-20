import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../studio-config.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {createModelRouter,loadModelProviders} from '../../agent-v1/server/model-providers.mjs';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out,mode,source='new']=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const base=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop/r28');
const initial=JSON.parse(fs.readFileSync(path.join(base,source,'receipt.json'),'utf8'));
const first=initial.calls[0].answer,ink=source==='printing',plan=JSON.parse(first).tool;
const change=ink?'每小瓶装 0.5 克，再在每项的克数旁显示对应的小瓶数。':'按每平勺半升，在每种配料结果旁顺便显示对应要舀多少勺。';
const root=createTempDir('measurements-');let browser,app,run,router;
const receipt={source,input:initial.input,change,tests:[],calls:[],simulatedAdoption:true};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2));
if(mode==='--live'){const {env}=readStudioConfig().options;router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});}
let next=mode==='--live'?null:mode?JSON.parse(fs.readFileSync(path.join(mode,'receipt.json'),'utf8')).calls.find(c=>c.phase==='change').answer:JSON.stringify({perUnit:{name:ink?'小瓶':'平勺',size:'0.5'}});
const modelClient={defaultSelection:router?.defaultSelection??{},async chat(...args){
 const prompt=args[0].at(-1).content,i=run.invocations++;
 if(!i&&prompt===initial.input)return {content:first};
 assert.ok(i===1&&prompt.includes(change),'unexpected extra request');
 const call={phase:'change',source:!next?'live':mode?'replay':'fixture',width:run.width};receipt.calls.push(call);
 if(!next){const begin=Date.now();const result=await router.chat(...args);call.usage=result.usage;next=result.content;call.ms=Date.now()-begin;}
 call.answer=next;save();return {content:next};
}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});receipt.browser=browser.version();
 for(const width of [1440,1280]){
 const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(6800);
 run={width,writes:0,invocations:0,errors:[]};receipt.tests.push(run);page.on('pageerror',e=>run.errors.push(e.message));page.on('request',r=>{if(r.url().endsWith('/trials')&&r.method()==='POST'&&r.postDataJSON().kind==='command')run.writes++;});
 const photo=async label=>{await page.screenshot({path:path.join(out,width+'-'+label+'.png')});};
 try{
  await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(initial.input);await start.press('Control+Enter');
  const main=page.getByTestId('qty-view'),panel=page.getByTestId('project-understanding');await main.waitFor();await panel.waitFor();
  const target=main.locator('[name=target]'),row=(field,i)=>main.locator(`[name=${field}-${i}]`),button=id=>main.getByTestId('qty-'+id);
  const amounts=async()=>main.locator('[data-qty-row]').evaluateAll(rows=>rows.map(r=>[r.dataset.qtyRow,...[...r.querySelectorAll('output[data-result]')].map(o=>Number(o.textContent))]));
  const names=ink?['青色','品红','明黄']:['泥炭土','珍珠岩','火山石'];
  const expected=(alt=false,k=1)=>names.map((n,i)=>[n,[10,4,6][i]*k,...(alt?[[20,8,12][i]*k]:[])]);
  run.before=await panel.innerText();assert.match(run.before,/占比/);assert.equal(await button('error').count(),0);await photo('empty');
  await target.fill('20');await button('add').click();await button('add').click();await button('remove-3').click();
  for(let i=0;i<3;i++){await row('label',i).fill(names[i]);await row('value',i).fill(String([5,2,3][i]));}
  assert.deepEqual(await amounts(),expected());await photo('three');assert.equal(run.writes,0);
  await row('value',1).fill('0');assert.match(await button('error').innerText(),/大于零/);assert.equal(await main.locator('[data-result]').count(),0);await button('save').click();assert.equal(run.writes,0);await photo('invalid');
  await row('value',1).fill('2');await target.fill('0');assert.equal(await main.locator('[data-result]').count(),0);await target.fill('20');await page.reload();await main.waitFor();assert.deepEqual(await amounts(),expected());
  await button('save').click();await button('history').waitFor();await page.reload();await button('history').waitFor();assert.deepEqual(await amounts(),expected());assert.equal(run.writes,1);assert.equal(run.invocations,1);
  await page.locator('textarea[name=message]').fill(change);await page.locator('button.studio-send').click();const apply=page.getByTestId('surface-apply');await apply.waitFor({timeout:mode==='--live'?42000:6500});await photo('preview');await apply.click();await panel.getByText('项目理解 V2',{exact:true}).waitFor();
  await page.reload();await panel.getByText('项目理解 V2',{exact:true}).waitFor();await main.waitFor();run.after=await panel.innerText();assert.match(run.after,/0\.5/);assert.deepEqual(await amounts(),expected(true));await photo('two-units');
  await target.fill('10');assert.deepEqual(await amounts(),expected(true,0.5));await button('copy').click();await button('remove-1').click();assert.equal((await amounts()).length,2);assert.equal(run.writes,1);
  await button('history').selectOption({index:0});assert.deepEqual(await amounts(),expected(true));assert.equal(run.invocations,2);assert.deepEqual(run.errors,[]);run.ok=true;
 }catch(e){run.error=e.message.slice(0,375);await photo('failed');process.exitCode=1;}
 console.log(width,run.ok,run.error,run.writes,run.invocations);save();await page.close();if(!next)break;
 }
}finally{save();await browser?.close();await app?.close();removeTempDir(root);}
