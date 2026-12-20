// Run from the repository root. No external model, build, deployment or existing project.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
import {publicationDecision} from '../../../code/agent-v1/ui/shared/publication.js';
import {canStartProcess} from '../../../code/agent-v1/server/core/process-intake.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const out=path.resolve(process.argv[2]??`tmp/gemini-visibility-${Date.now()}`);
if(fs.existsSync(out))throw Error('Choose a new output directory');
fs.mkdirSync(out,{recursive:true});
const field=label=>({label,kind:'text',required:true});
const roles=['成员'];
const board={title:'班级留言板',summary:'学生发布留言，老师审核后向同学展示。',roles:['学生','老师'],trackAuthor:true,layout:'list',records:[
 {name:'留言',fields:[field('正文')],read:['学生','老师'],add:{label:'发布留言',roles:['学生']},flags:[{label:'审核通过',set:'审核通过',roles:['老师']}]}]};
const activity={title:'社团活动',summary:'成员发布活动，其他人回复。',roles,trackAuthor:true,layout:'list',records:[
 {name:'活动',fields:[field('名称')],read:roles,add:{label:'发布活动',roles}},
 {name:'回复',parent:'活动',read:roles,fields:[field('内容')],add:{label:'回复',roles},uniquePerAuthor:true}]};
const standard='学生发的留言要老师审核通过，其他同学才能看到。';

const votes={title:'作品征评',summary:'成员提交作品，其他成员投票。',roles,trackAuthor:true,layout:'list',records:[
 {name:'作品',fields:[field('标题')],read:roles,add:{label:'发布作品',roles}},
 {name:'投票',parent:'作品',read:roles,fields:[],add:{label:'投票',roles},uniquePerAuthor:true}]};
const cases=[['before','学生发布的留言由老师审核前，其他学生可见'],['class','学生发布的留言需要老师审核通过后，全班才能看到'],
 ['total','作品征评，成员可以发布作品，每位成员在整场评选中总共只能投一票。'],['each','作品征评，成员可以发布作品，每位成员对每件作品只能投一票。'],
 ['pause','学生发的留言，老师审核通过后，其他同学才能看到。'],['layout',standard+'请把留言做成列表。'],
 ['reply','做一个社团活动板，成员可以发活动和回复，每人对每个活动只能回复一次。'],
 ['signup','做一个社团活动板，成员可以发活动和回复，每人对每个活动只能报名一次。']];
const routeInputs=['组员提交的换班申请要组长审核通过，其他组员才能看到。','组员提交的换班申请，组长审核通过后，其他组员才能看到。',
 '组员提交的换班申请要组长审核通过，其他组员才能看到。请把申请做成列表。','组员提交的换班申请需经组长审核通过，其他组员才能看到。'];
const receipt={mode:'synthetic-workspace',externalCalls:0,tests:[],routes:routeInputs.map(text=>({text,
  policy:publicationDecision(text),processShortcut:canStartProcess({quickPrototype:true,text})}))};
const dataRoot=createTempDir('review-business-');let browser,app,current;
const modelClient={defaultSelection:{},async chat(messages){
 current.calls.push({verbatim:messages.at(-1).content===current.text});
 if(current.calls.length>1)throw Error('Fixture supports a single workspace answer only');
 return {content:JSON.stringify({workspace:current.isBoard?board:current.vote?votes:activity})};
}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,
  unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||process.env.AISEP_CHECK_BROWSER||undefined});
 receipt.browser=browser.version();
 for(const width of [1440,1280])for(const [id,text] of cases){
  if(process.argv.includes('--votes-only')&&!['total','each'].includes(id))continue;
  const row=current={width,id,text,isBoard:!['reply','signup','total','each'].includes(id),vote:['total','each'].includes(id),policy:publicationDecision(text),calls:[],errors:[]};
  receipt.tests.push(row);
  const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(8500);
  const image=step=>page.screenshot({path:path.join(out,`${width}-${id}-${step}.png`)});
  await page.route('**/*',route=>new URL(route.request().url()).origin===app.baseUrl?route.continue():route.abort());
  page.on('pageerror',e=>row.errors.push(e.message));
  try{
   await page.goto(app.baseUrl+'/?lang=zh-CN');
   const start=page.getByTestId('studio-start-input');await start.fill(text);await start.press('Control+Enter');
   const panel=page.getByTestId('project-understanding'),proto=page.getByTestId('studio-prototype'),rows=proto.locator('.lr-row');
   await proto.getByTestId('linked-records').waitFor();await panel.waitFor();row.first=await panel.innerText();
   await proto.locator('.lr-actions button.primary').first().click();const form=proto.locator('form.lr-form');await form.waitFor();
   const edit=()=>form.locator('input:not([type=hidden]),textarea').first();
   await edit().fill(row.isBoard?'明天去图书馆吗':row.vote?'春日':'周五排球赛');
   await form.locator('[type=submit]').press('Enter');await rows.first().waitFor();
   if(row.vote){
    await proto.locator('.lr-actions button.primary').first().click();await form.waitFor();await edit().fill('秋景');
    await form.locator('[type=submit]').press('Enter');await rows.nth(1).waitFor();
   }
   row.author=await rows.allInnerTexts();
   const select=proto.locator('.studio-bp-role select');row.people=await select.locator('option').allTextContents();
   const index=row.people.map((s,i)=>s.includes(row.isBoard?'学生':'成员')?i:-1).filter(i=>i>=0)[1];assert.ok(index>=0);
   const written=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));
   await select.selectOption({index});assert.ok((await written).ok());
   await page.reload();await proto.getByTestId('linked-records').waitFor();await panel.waitFor();
   assert.equal(await select.evaluate(el=>el.selectedIndex),index);
   row.viewer=row.people[index];row.peerRows=await rows.allInnerTexts();row.summary=await panel.innerText();
   if(row.isBoard){
    row.hiddenBeforeApproval=row.peerRows.length===0;await image('before');assert.equal(row.hiddenBeforeApproval,id!=='before');assert.match(row.summary,/已核对/);
    if(!row.hiddenBeforeApproval){await rows.first().click();await proto.locator('.lr-detail').first().waitFor();row.detail=await proto.innerText();}
   }else if(row.vote){
    row.ballots=[];
    for(const title of ['春日','秋景']){
     await rows.filter({hasText:title}).click();await proto.locator('.lr-sub').first().waitFor();
     const denied=title==='秋景'&&id==='total';
     await proto.getByRole('button',{name:'投票',exact:true}).first().click();
     const submit=form.locator('[type=submit]');await submit.waitFor();await submit.click();
     await proto.getByText(denied?/用完本次名额/:/投票 · 1/).first().waitFor();
     if(denied){await form.getByRole('button',{name:'取消',exact:true}).click();await form.waitFor({state:'detached'});}
     row.ballots.push({title,page:await proto.innerText(),summary:await panel.innerText()});await image(title==='春日'?'first':'second');
     await proto.getByRole('button',{name:/返回列表/}).click();await rows.nth(1).waitFor();
    }
    await page.reload();await rows.nth(1).waitFor();row.reloaded=await rows.allInnerTexts();row.afterSummary=await panel.innerText();
    row.persisted=[];
    assert.equal(await select.evaluate(el=>el.selectedIndex),index);
    for(const title of ['春日','秋景']){
     await rows.filter({hasText:title}).click();await proto.locator('.lr-sub').first().waitFor();
     row.persisted.push({title,details:await proto.innerText()});await image(title==='春日'?'reload-first':'reload-second');
     await proto.getByRole('button',{name:/返回列表/}).click();await rows.nth(1).waitFor();
    }
    assert.match(row.persisted[0].details,/投票 · 1/);
    assert.equal(/投票 · 1/.test(row.persisted[1].details),id==='each');
    const third=row.people.findIndex((s,i)=>s.includes('成员')&&i>index);assert.ok(third>index);
    const changed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));
    await select.selectOption({index:third});assert.ok((await changed).ok());
    await rows.filter({hasText:'春日'}).click();await proto.locator('.lr-sub').first().waitFor();
    await proto.getByRole('button',{name:'投票',exact:true}).first().click();await form.locator('[type=submit]').click();
    await proto.getByText(/投票 · 2/).first().waitFor();row.third=await proto.innerText();
   }else{
    if(id==='signup'){assert.match(row.summary,/未落实/);assert.doesNotMatch(row.summary,/已核对/);}else assert.match(row.summary,/已核对/);
    await rows.first().click();await proto.locator('.lr-sub').first().waitFor();
    row.available=await proto.innerText();row.actions=await proto.locator('button:visible').allTextContents();await image('detail');
    await proto.getByRole('button',{name:'回复',exact:true}).first().click();await form.waitFor();
    row.operation=await form.getAttribute('data-op-id');await edit().fill('球场见');await form.locator('[type=submit]').press('Enter');
    await form.waitFor({state:'detached'});await proto.getByText('球场见',{exact:true}).first().waitFor();row.after=await proto.innerText();
   }
   assert.deepEqual(row.calls,[{verbatim:true}]);
  }catch(e){row.errors.push(e.message.slice(0,400));row.partial=(await page.locator('body').innerText()).slice(-650);process.exitCode=1;}
  finally{
   await image('end');await page.close();
   fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
   console.log(width,id,row.viewer,row.peerRows?.length,row.errors,JSON.stringify(row.summary));
  }
 }
}finally{await browser?.close();await app?.close();removeTempDir(dataRoot);}
