// Isolated browser walkthroughs of personal tools. Replay one real answer per demand.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out,...flags]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const samples=flags.includes('--filter')?{filter:[['月色','全景'],['月色','全景'],['泉水','半幅']]}:{
 cost:[['2026-12-15','活动海报','48.20','校内打印'],['2026-12-16','活动海报','60.00','彩色印刷'],['2026-12-17','画笔','29.90','']],
 points:[['冬日','80'],['冬日','60'],['途经山海','50']],
 bookshelf:[['小王子','圣埃克苏佩里','东侧书架'],['小王子','圣埃克苏佩里','卧室书桌'],['局外人','加缪','西侧书架']],
 boards:[['整理访谈笔记'],['整理访谈笔记'],['确认选题']],
 recipes:[['葱油拌面','细面、小葱、酱油','热油慢熬葱段，拌入沥干的面条。'],['葱油拌面','宽面、葱油、虾皮','虾皮煸香，最后撒上葱花。'],['番茄汤','番茄、鸡蛋、盐','番茄炒出汁后加水，淋入蛋液。']],
};
const root=createTempDir('personal-tools-');const result={source:'archived',externalCalls:0,tests:[]};let app,browser,trial,source;
const modelClient={defaultSelection:{},async chat(messages){assert.equal(messages.at(-1).content,source.input);assert.equal(++trial.replays,1);return {content:source.calls[0].answer};}};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(result,null,2));
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,
   unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});result.browser=browser.version();
 for(const width of flags.includes('--baseline')?[1440]:[1440,1280])for(const [key,values] of Object.entries(samples)){
  const dir=flags.includes('--designed')?'r8/designed':['cost','points'].includes(key)?'r5/live':'r8/first';
  source=key==='filter'?{input:'记录底片名称和片幅，按片幅筛选。',calls:[{answer:JSON.stringify({collection:{title:'底片档案',record:'底片',fields:[{label:'名称',kind:'text',required:true},{label:'片幅',kind:'text',required:false}],states:[],edit:true,remove:true},interaction:'按片幅筛选，点击一个或多个标签匹配，可以清除筛选。'})}]}:JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop',dir,key+'.json'),'utf8'));
  const answer=JSON.parse(source.calls[0].answer).collection;
  const data=key==='cost'?values.map(v=>answer.fields.map(f=>v[f.kind==='date'?0:f.kind==='money'?2:f.required?1:3])):values;
  trial={key,width,replays:0,writes:0,errors:[],observations:[]};result.tests.push(trial);
  const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(5500);
  page.on('pageerror',e=>trial.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/trials')&&r.postDataJSON()?.kind==='command')trial.writes++;});
  const proto=page.getByTestId('studio-prototype'),surface=proto.getByTestId('collection'),rows=surface.locator('.cp-row'),form=surface.locator('form.cp-form');
  const fields=form.locator('.cp-input');const submit=form.locator('[type=submit]');const search=surface.locator('input[type=search]');
  const button=(parent,name)=>parent.getByRole('button',{name,exact:true});
  const photo=async step=>{
    await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:path.join(out,`${width}-${key}-${step}.png`)});
    const info=await surface.evaluate(n=>({kind:n.dataset.surface,width:n.clientWidth,overflow:Math.max(0,n.scrollWidth-n.clientWidth,document.documentElement.scrollWidth-innerWidth),
      clipped:[...n.querySelectorAll('button:not([hidden]), input,textarea')].filter(el=>el.offsetWidth&&el.getBoundingClientRect().right>n.getBoundingClientRect().right+1).length}));
    trial.observations.push({step,...info});assert.equal(info.clipped,0);assert.ok(info.overflow<=1);
  };
  try{
   await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(source.input);await start.press('Control+Enter');
   await surface.waitFor();await submit.waitFor();await photo('01-empty');
   if(!flags.includes('--baseline')){
     assert.equal(await surface.locator('[type=search]:visible').count(),0);assert.ok(await surface.getAttribute('data-surface'));
     const nameIndex=answer.fields.findIndex(f=>f.kind==='text');
     await fields.nth(nameIndex).fill('手动填写');if(values[0].length>1)await surface.getByTestId('collection-example').click();
     assert.equal(await fields.nth(nameIndex).inputValue(),'手动填写');assert.equal(trial.writes,0);
     if(values[0].length>1){
       const contents=()=>fields.evaluateAll(els=>els.map(el=>el.value));const before=await contents();
       await surface.getByTestId('collection-paste').click();await button(surface,'返回单条').click();
       assert.deepEqual(await contents(),before);assert.equal(trial.writes,0);
       await button(surface,'清除示例').click();assert.equal(await fields.nth(nameIndex).inputValue(),'手动填写');
     }
     await proto.locator('.studio-bp-select-element:visible').click();await submit.click();
     const remove=page.getByRole('button',{name:'移除引用'});await remove.waitFor();await remove.click();
     assert.equal(trial.writes,0);assert.equal(await fields.nth(nameIndex).inputValue(),'手动填写');
   }
   const titleIndex=answer.fields.findIndex(f=>f.kind==='text');
   const openNew=surface.getByTestId('collection-new');
   const fill=async row=>{if(!await form.isVisible())await openNew.click();for(const [i,v] of row.entries())await fields.nth(i).fill(v);};
   for(const [i,row] of data.entries()){
     await fill(row);await submit.click();await rows.nth(i).waitFor();
     if(['journal','catalog'].includes(await surface.getAttribute('data-surface'))){
       await openNew.waitFor();assert.equal(await form.isVisible(),false,'blank editor hides saved entries');
       assert.ok(await rows.first().evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1),'first entry is below fold');
     }
   }
   await photo('02-records');assert.equal(trial.writes,3);
   if(await openNew.isVisible()){
     await openNew.focus();await openNew.press('Enter');await fields.first().waitFor();
     assert.ok(await fields.first().evaluate(el=>el===document.activeElement));
     await fields.first().fill('暂未写完');assert.ok(await button(form,'放弃草稿').isVisible(),'discard should appear on typing');await fields.first().press('Escape');await openNew.waitFor();
     assert.equal(trial.writes,3);
     if(answer.edit){
       await button(rows.last(),'编辑').click();await fields.first().waitFor();assert.notEqual(await fields.first().inputValue(),'暂未写完');
       await page.reload();await button(form,'取消').click();await openNew.waitFor();
       assert.ok(await button(rows.last(),'编辑').evaluate(n=>n===document.activeElement),'edit focus must return to the same row');
       assert.equal(trial.writes,3);assert.equal(await openNew.innerText(),'继续填写');
     }
     await openNew.click();assert.equal(await fields.first().inputValue(),'暂未写完');
     await button(form,'放弃草稿').click();await openNew.waitFor();
     if(key==='recipes'&&await surface.getAttribute('data-surface')==='journal'){
       const earlier=rows.nth(1);await earlier.locator('.cp-read').press('Enter');
       await earlier.locator('.cp-readable').first().waitFor();assert.match(await earlier.innerText(),/宽面/);
       assert.equal(await rows.first().locator('.cp-readable').first().isVisible(),false);await photo('02a-reading');
     }else if(key==='recipes'){
       assert.match(await rows.nth(1).innerText(),/宽面/);assert.match(await rows.first().innerText(),/蛋液/);assert.match(await rows.last().innerText(),/细面/);
     }
   }
   if(key==='filter'){
     result.source='simulated';const filters=surface.getByTestId('collection-filter');
     await button(filters,'半幅').click();assert.equal(await rows.count(),1);
     for(let n=0;n<3;n++){
       await button(rows.first(),'删除').click();await button(rows.first(),'确认删除').click();
       await surface.getByText('已删除',{exact:true}).waitFor();await page.waitForFunction(count=>document.querySelectorAll('.cp-row').length===count,2-n);
     }
     await fill(['大海','中幅']);await submit.click();await rows.filter({hasText:'大海'}).waitFor();
     await photo('03-readded');assert.equal(trial.writes,7);assert.equal(trial.replays,1);assert.deepEqual(trial.errors,[]);trial.ok=true;await page.close();save();continue;
   }
   if(key==='boards'){
     const lane=surface.locator('.cp-lane');await rows.last().dragTo(lane.nth(1));await lane.nth(1).locator('.cp-row').waitFor();
     await lane.nth(1).locator('select').selectOption({label:'完成'});await lane.nth(2).locator('.cp-row').waitFor();
   }else{
     if(await openNew.isVisible()){
       await openNew.click();await fields.first().fill('改完回来');await fields.first().press('Escape');await openNew.waitFor();
     }
     const query=data[0][titleIndex];await search.fill(query);assert.equal(await rows.count(),2);
     if(key==='cost'){assert.deepEqual(await rows.locator('.cp-amount').allInnerTexts(),['¥60.00','¥48.20']);assert.doesNotMatch(await surface.innerText(),/合计/);}
     if(key==='points')assert.doesNotMatch(await surface.innerText(),/¥|￥/);
     const target=await rows.first().getAttribute('data-key');const other=await rows.last().getAttribute('data-key');assert.notEqual(target,other);
     await button(rows.first(),'编辑').click();await form.locator('button[type=submit]').getByText('保存修改',{exact:true}).or(button(form,'保存修改')).first().waitFor();
     const changed=structuredClone(data[1]);changed[titleIndex]='仅改第二条';await fill(changed);await submit.click();await surface.getByText('已保存修改',{exact:true}).waitFor();
     await search.fill('');await rows.filter({hasText:'仅改第二条'}).waitFor();assert.equal(await rows.filter({hasText:'仅改第二条'}).getAttribute('data-key'),target);
     assert.equal(await rows.filter({hasText:query}).getAttribute('data-key'),other);
   }
   await page.reload();await rows.nth(2).waitFor();await photo('03-restored');
   if(await openNew.isVisible()){
     await openNew.click();assert.equal(await fields.first().inputValue(),'改完回来');await button(form,'放弃草稿').click();
   }
   if(key==='boards')assert.equal(await surface.locator('.cp-lane').nth(2).locator('.cp-row').count(),1);
   else assert.equal(await rows.filter({hasText:'仅改第二条'}).count(),1);
   assert.equal(trial.writes,key==='boards'?5:4);assert.equal(trial.replays,1);assert.deepEqual(trial.errors,[]);trial.ok=true;
  }catch(e){trial.failure=e.message.slice(0,390);await page.screenshot({path:path.join(out,`${width}-${key}-failed.png`)}).catch(()=>{});}
  console.log(width,key,trial.ok,trial.writes,trial.failure);save();await page.close();
 }
 result.passed=result.tests.every(x=>x.ok);if(!result.passed)process.exitCode=1;
}finally{save();await browser?.close();await app?.close();removeTempDir(root);}
