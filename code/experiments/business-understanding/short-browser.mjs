// Desktop, isolated projects. Only the exact archived first reply is supplied.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [src,out,...specified]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const dataRoot=createTempDir('short-browser-'),evidence={mode:'replay',externalCalls:0,tests:[]};
let app,browser,current;
const mock={defaultSelection:{},async chat(messages){
 current.attempts++;assert.equal(current.attempts,1,'unexpected new model turn');
 assert.equal(messages.at(-1).content,current.input);
 return {content:current.answer};
}};
const data={events:[['城市漫步','12 月 23 日 14:00','北门'],['摄影分享','12 月 25 日 09:00','阅览室']],
 course:[['现代诗选读'],['当代建筑']],round:[['春季评选'],['秋季评选']],contest:[['春季评选','春日、清晨'],['秋季评选','春日、清晨']],checkin:[['冬季共读'],['读书分享会']]};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient:mock,canonicalNarrative:true,
  unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});evidence.browser=browser.version();
 for(const width of [1440,1280])for(const key of specified.length?specified:Object.keys(data)){
  const {input,calls}=JSON.parse(fs.readFileSync(path.join(src,key+'.json'),'utf8'));
  const answer=calls[0].answer,{workspace:w}=JSON.parse(answer),[root,child]=w.records;
  const row=current={width,key,input,answer,attempts:0,errors:[],checks:[]};evidence.tests.push(row);
  const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(6200);
  const image=step=>page.screenshot({path:path.join(out,`${width}-${key}-${step}.png`)});
  await page.route('**/*',route=>new URL(route.request().url()).origin===app.baseUrl?route.continue():route.abort());
  page.on('pageerror',e=>row.errors.push(e.message));
  const proto=page.getByTestId('studio-prototype'),panel=page.getByTestId('project-understanding'),rows=proto.locator('.lr-row');
  const form=proto.locator('form.lr-form'),inputs=form.locator('input:not([type=hidden]),textarea');
  const select=proto.locator('.studio-bp-role select'),sub=proto.locator('.lr-sub').first();
  const fill=async values=>{await form.waitFor();assert.equal(await inputs.count(),values.length);for(const [i,value] of values.entries())await inputs.nth(i).fill(value);await form.locator('[type=submit]').press('Enter');};
  const selectActor=async index=>{
   if(await select.evaluate(el=>el.selectedIndex)===index)return;
   const written=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));
   await select.selectOption({index});assert.ok((await written).ok());await page.reload();await rows.nth(1).waitFor();assert.equal(await select.evaluate(el=>el.selectedIndex),index);
  };
  const back=async()=>{await proto.getByRole('button',{name:/返回列表/}).click();await rows.nth(1).waitFor();};
  const open=async n=>{await rows.filter({hasText:data[key][n][0]}).first().click();await sub.waitFor();};
  const act=async (expected,other=false)=>{
   await proto.getByRole('button',{name:child.add.label,exact:true}).first().click();
   const values=child.fields.length?[other?'清晨':'春日']:[];
   await fill(values);
   if(expected==='denied'){
    await proto.getByText(/每人对同一条记录只能操作一次/).first().waitFor();if(values.length)assert.equal(await inputs.first().inputValue(),values[0]);
    await image('denial');await form.getByRole('button',{name:'取消',exact:true}).click();await form.waitFor({state:'detached'});
   }else{await form.waitFor({state:'detached'});await proto.getByText(child.name+' · '+expected,{exact:true}).first().waitFor();}
   row.checks.push(expected);
  };
  try{
   await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(input);await start.press('Control+Enter');
   await proto.getByTestId('linked-records').waitFor();await panel.waitFor();row.summary=await panel.innerText();await image('empty');
   assert.match(row.summary,/已核对/);row.people=await select.locator('option').allTextContents();
   for(const [i,values] of data[key].entries()){
    await proto.locator('.lr-actions button.primary').first().click();await fill(values);await rows.nth(i).waitFor();
   }
   const candidates=row.people.flatMap((s,i)=>s.includes(child.add.roles[0])?[i]:[]);assert.ok(candidates.length>=2);
   await selectActor(candidates[0]);await image('list');await open(0);await act(1);await act('denied',true);await back();
   await open(1);await act(1);await back();await selectActor(candidates[1]);await open(0);await act(2,key==='round');
   if(key==='round'){
    const totals=proto.locator('.lr-tally-row');assert.equal(await totals.count(),2);
    for(const value of ['春日','清晨'])assert.equal(await totals.filter({hasText:value}).locator('b').innerText(),'1');
   }
   await image('detail');await back();
   await page.reload();await rows.nth(1).waitFor();row.persisted=[];
   for(const n of [0,1]){await open(n);row.persisted.push(await sub.innerText());
    if(key==='round'){
     assert.equal(await proto.locator('.lr-tally-row').count(),2-n);
     assert.equal(await proto.locator('.lr-tally-row').filter({hasText:'清晨'}).count(),Number(!n));
    }
    await back();}
   assert.deepEqual(row.persisted,[child.name+' · 2',child.name+' · 1']);assert.equal(row.attempts,1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }catch(e){row.errors.push(e.message.slice(0,315));row.partial=(await page.locator('body').innerText()).slice(-630);await image('error');process.exitCode=1;}
  finally{delete row.answer;await page.close();if(row.errors.length)process.exitCode=1;fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(evidence,null,2));console.log(width,key,row.errors,row.checks);}
 }
}finally{await browser?.close();await app?.close();removeTempDir(dataRoot);}
