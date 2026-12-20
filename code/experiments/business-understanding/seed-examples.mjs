// Generate public example projects in separate, disposable Studio stores. Only
// validated copies are added to the independent example store. Never serves it.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {startServer} from '../../agent-v1/server/index.mjs';import {Store} from '../../agent-v1/server/store.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [dest,out,...which]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const store=new Store({dataRoot:path.resolve(dest)}),base=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop');
const read=p=>JSON.parse(fs.readFileSync(path.join(base,p),'utf8'));
const samples={seating:'r34/live-b/receipt.json',recipes:'r8/designed/recipes.json',pulse:'r9/live/savedBeat.json',soil:'r28/new/receipt.json',procurement:'r24/asked/receipt.json',groups:'r31/contacts/receipt.json',pickup:'r29/live/receipt.json',radar:'r30/radar/receipt.json'};
const report={mode:'archived final outputs, sample records entered using Studio',simulatedAdoption:true,userApproved:false,engineering:false,externalCalls:0,items:[]};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2));const button=(p,name)=>p.getByRole('button',{name,exact:true}).first();
try{for(const key of which.length?which:Object.keys(samples)){
 const archive=read(samples[key]);const entry={key,input:archive.input,from:samples[key],replays:0,writes:0,errors:[]};report.items.push(entry);const answers=archive.calls.map(c=>c.answer);
 if(key==='soil')answers.push(read('r28/real-change/receipt.json').calls[0].answer);
 const dataRoot=createTempDir('only-synthetic-example-');let app;const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(9500);page.on('pageerror',e=>entry.errors.push(e.message));
 const modelClient={defaultSelection:{},async chat(messages){const n=entry.replays++;const text=messages.at(-1).content;let answer=answers[n];assert.ok(answer,'unexpected request');if(!n)assert.equal(text,archive.input);else if(key==='radar')answer=JSON.stringify({...JSON.parse(answer),version:JSON.parse(text).declaration.version});return {content:answer};}};
 try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 const root=page.getByTestId('studio-prototype');const post=r=>r.url().endsWith('/trials')&&r.request().method()==='POST'&&r.request().postDataJSON().kind==='command';page.on('response',r=>{if(post(r))entry.writes++;});
 const commit=async control=>{const wait=page.waitForResponse(post);await control.click();const r=await wait;assert.ok(r.ok());const body=await r.json();assert.equal((body.trial??body).last.status,'allowed');await page.waitForTimeout(300);};
 await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(archive.input);await start.press('Control+Enter');
 if(key==='seating'){
   const card=page.getByTestId('studio-intake-card');await card.locator('[data-option-id]:visible').first().check();await page.getByTestId('studio-intake-submit').click();
 }
 if(key==='procurement'){
  const card=page.getByTestId('studio-intake-card');for(const [i,opt] of [...'2212'].entries()){await card.locator('[data-option-id=option-'+opt+']:visible').check();if(i<3)await button(card,'下一题').click();}await page.getByTestId('studio-intake-submit').click();
 }
 await root.waitFor({timeout:17000});await page.getByTestId('project-understanding').waitFor();const id=new URL(page.url()).searchParams.get('project');assert.ok(id);entry.id=id;
 if(['recipes','radar'].includes(key)){
   const items=key==='recipes'?[
   ['番茄罗勒烩饭','小番茄 200 克、米饭一碗、新鲜罗勒、蒜、橄榄油。','1.  番茄对半切开，蒜切片。\n2.  用橄榄油炒香蒜片，倒入番茄煮到出汁。\n3.  加米饭拌匀，出锅前撕入罗勒叶。'],
   ['青柠薄荷气泡饮','青柠一个、薄荷叶、气泡水 300 毫升、冰块。','1.  青柠切片，留两片装饰，其余挤汁。\n2.  轻拍薄荷叶，和青柠汁放入杯底。\n3.  加满冰块，沿杯壁慢慢倒入气泡水。'],
   ['香煎蘑菇吐司','褐菇 6 朵、厚切面包 2 片、黄油 10 克、黑胡椒、百里香。','1.  用厨房纸擦净蘑菇，切成厚片。\n2.  小火融化黄油，放入蘑菇，两面煎到金黄。\n3.  撒盐、黑胡椒和百里香。将吐司烤脆，铺上蘑菇即可。']]:[['江湾里',6,9,7,5,8],['地铁公寓',8,10,5,6,9],['南庭',5,6,9,10,6],['公园一号',7,6,8,9,8]];
   for(const [i,row] of items.entries()){
    if(i)await root.getByTestId('collection-new').click();const form=root.locator('form.cp-form');for(const [j,value] of row.entries())await form.locator('.cp-input').nth(j).fill(String(value));await commit(form.locator('button[type=submit]'));await root.locator('.cp-row').nth(i).waitFor();
   }
   if(key==='radar'){for(const i of [0,1,2])await root.locator('.cp-compare-options input').nth(i).check();await root.locator('.cp-visual iframe').waitFor();await page.waitForTimeout(510);}
 }else if(key==='seating'){
   const grid=root.getByTestId('allocation');const cell=code=>grid.locator(`[data-cell="${code}"]`);
   for(const [key,name] of Object.entries({A1:'周舟',A3:'林琳',A4:'方然',A6:'张宁',B1:'陈末',B2:'柳叶',B3:'苏晓',B5:'杨森',B6:'黎光',C2:'蒋晨',C4:'温禾',C5:'陆远'})){
     await cell(key).click();await grid.locator('input[name=subject]').fill(name);await commit(grid.getByTestId('reserve'));
   }
   await cell('A1').click();await commit(grid.getByTestId('position-lock'));
   await page.locator('textarea[name=message]').fill(archive.change);await page.locator('button.studio-send').click();await page.getByTestId('surface-apply').click();
   await page.getByTestId('project-understanding').getByText('项目理解 V2',{exact:true}).waitFor();await grid.getByTestId('reverse-grid').waitFor();
   assert.equal(await grid.locator('.ax-place.taken').count(),12);assert.ok(await cell('A1').locator('.ax-lock-icon').isVisible());
 }else if(key==='pulse'){
   const main=root.getByTestId('pulse');await main.getByTestId('pulse-clear').click();for(const n of [1,3,4])await main.locator(`[data-step="${n}"]`).click();
   await main.getByTestId('pulse-name').fill('切分练习');await commit(main.getByTestId('pulse-save'));await main.locator('[data-preset]').first().waitFor();
 }else if(key==='soil'){
   const main=root.getByTestId('qty-view');await main.locator('[name=target]').fill('20');await main.getByTestId('qty-add').click();
   for(const [i,value] of ['泥炭土','珍珠岩','火山石'].entries()){await main.locator(`[name=label-${i}]`).fill(value);await main.locator(`[name=value-${i}]`).fill(String([5,2,3][i]));}
   await commit(main.getByTestId('qty-save'));await main.getByTestId('qty-history').waitFor();
   await page.locator('textarea[name=message]').fill(read('r28/real-change/receipt.json').change);await page.locator('button.studio-send').click();await page.getByTestId('surface-apply').click();await page.getByTestId('project-understanding').getByText('项目理解 V2',{exact:true}).waitFor();
 }else if(key==='procurement'){
   const form=root.locator('form.lr-form');for(const pair of [[['温湿度传感器','329.90'],['安装配件','39.80']],[['纸张','68.00'],['文件夹','18.50']]]){
    await button(root,'提交采购单').click();const lines=form.locator('.line-item');for(const [index,[label,cost]] of pair.entries()){
     if(index)await button(form,'添加一项').click();await lines.nth(index).locator('[data-column=name]').fill(label);await lines.nth(index).locator('[data-column=amount]').fill(cost);}
    await commit(form.locator('[type=submit]'));await form.waitFor({state:'detached'});
   }
 }else if(key==='pickup'){
   const form=root.locator('.ho-form');for(const [code,info,slot] of [['08806','蓝色文件袋','A-03'],['5263','牛皮纸箱','B-12'],['7701','运动水杯','A-07']]){
    for(const [id,value] of Object.entries({code,f1:info,f2:slot}))await form.locator(`[name=${id}]`).fill(value);await commit(form.locator('button'));
   }
 }else if(key==='groups'){
   const form=root.locator('form.lr-form');for(const name of ['读书会','摄影社','球友']){await button(root,'新建分组').click();await form.locator('input:not([type=hidden]),textarea').first().fill(name);await commit(form.locator('[type=submit]'));await form.waitFor({state:'detached'});}
   await root.locator('.lr-row').filter({hasText:'读书会'}).click();await button(root,'添加联系人').click();const fields=form.locator('input:not([type=hidden]),textarea');await fields.first().fill('林舟');await fields.nth(1).fill('010-0000-0017');await commit(form.locator('[type=submit]'));await form.waitFor({state:'detached'});
 }
 await page.waitForTimeout(450);entry.understanding=await page.getByTestId('project-understanding').innerText();await page.screenshot({path:path.join(out,key+'.png')});
 assert.deepEqual(entry.errors,[]);assert.equal(entry.replays,answers.length);assert.ok(entry.writes>0);await page.close();await app.close();app=null;
 const source=new Store({dataRoot}).projectDir(id);assert.ok(!fs.existsSync(store.projectDir(id)));fs.cpSync(source,store.projectDir(id),{recursive:true,force:false,errorOnExist:true});entry.passed=true;
 }catch(e){entry.failure=e.message.slice(0,340);entry.line=e.stack.split('\n').find(s=>s.includes('seed-examples'));await page.screenshot({path:path.join(out,key+'-failure.png')}).catch(()=>{});process.exitCode=1;}
 finally{save();console.log(key,entry.id,entry.passed,entry.failure);if(!page.isClosed())await page.close();if(app)await app.close();removeTempDir(dataRoot);}
}}finally{await browser.close();save();}
