// Same-answer walkthroughs. Expected inputs and outputs below are independent
// of generated examples, field positions, arithmetic and scenario checks.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const base=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop/r10');
const [out,source=path.join(base,'live')]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const root=createTempDir('other-calculators-'),results={mode:'replayed',calls:0,tests:[]};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(results,null,2));
let app,browser,run,archive;
const modelClient={defaultSelection:{},async chat(...args){assert.equal(++run.replays,1);assert.equal(args[0].at(-1).content,archive.input);return {content:archive.calls[0].answer};}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,
   unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});results.browser=browser.version();
 for(const width of [1440,1280])for(const key of ['area','limit','palette']){
  archive=JSON.parse(fs.readFileSync(path.join(source,key+'.json'),'utf8'));
  run={key,width,errors:[],writes:0,replays:0,stage:'open',ok:false,outputs:[]};results.tests.push(run);
  const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(6000);
  page.on('pageerror',e=>run.errors.push(e.message));page.on('request',r=>{if(r.url().endsWith('/trials')&&r.method()==='POST'&&r.postDataJSON().kind==='command')run.writes++;});
  const photo=stage=>page.screenshot({path:path.join(out,`${width}-${key}-${stage}.png`)});
  const panel=page.getByTestId('project-understanding'),main=page.getByTestId('ws-view');
  const set=(field,value)=>main.locator(`input[name="${field}"]`).fill(String(value));
  const press=n=>main.locator('[type=range]').press(n);
  async function expect(outputs){
    const actual=await main.locator('.ws-preview .ws-amount strong').allTextContents();run.outputs.push({actual,outputs});assert.deepEqual(actual,outputs);
    if(!outputs.length){await main.getByTestId('ws-save').click();assert.equal(run.writes,0);}
  }
  try{
    await page.goto(app.baseUrl+'/?lang='+(key==='palette'?'en':'zh-CN'));const input=page.getByTestId('studio-start-input');await input.fill(archive.input);await input.press('Control+Enter');
    await main.waitFor();await panel.waitFor();run.understanding=await panel.innerText();run.stage='calculate';
    if(key==='area'){
      await set('wallWidth',5);await set('wallHeight',4);await set('doorArea',21);await expect([]);await photo('rejected');
      await set('doorArea',2);await expect(['20.00','18.00','3']);await set('doorArea',1.999);await expect(['20.00','18.00','4']);assert.match(await main.locator('.ws-preview').innerText(),/18\.001/);
    }else if(key==='limit'){
      await set('sheets',121);await expect([]);await press('Home');await expect(['0.80']);await press('ArrowRight');await expect(['1.60']);
      await press('End');await expect(['45.00']);assert.match(await main.locator('.ws-preview').innerText(),/上限/);
    }else{
      await set('grams',360);await set('blue_pct',35);await expect(['126.0','234.0']);
      await press('End');await expect(['360.0','0.0']);await press('Home');await expect(['0.0','360.0']);
      await set('blue_pct',22.5);await expect(['81.0','279.0']);assert.equal(await main.locator('.ws-featured strong').innerText(),'81.0');
    }
    assert.equal(await main.evaluate(n=>n.scrollWidth-n.clientWidth),0);await photo('valid');
    assert.equal(run.writes,0);run.stage='save';await main.getByTestId('ws-save').click();await main.locator('.ws-entry').waitFor();assert.equal(run.writes,1);
    await page.reload();await main.locator('.ws-entry').waitFor();assert.deepEqual(await main.locator('.ws-entry .ws-amount strong').allTextContents(),run.outputs.at(-1).outputs);
    assert.equal(run.replays,1);assert.deepEqual(run.errors,[]);run.ok=true;run.stage='done';
  }catch(error){run.failure=error.message.slice(0,440);await photo('error').catch(()=>{});}
  console.log(width,key,run.stage,run.failure);save();await page.close();
 }
 results.passed=results.tests.every(x=>x.ok);if(!results.passed)process.exitCode=1;
}finally{save();await browser?.close();await app?.close();removeTempDir(root);}
