import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const dir=path.resolve(process.argv[2]??`tmp/gemini-teacher-${Date.now()}`);if(fs.existsSync(dir))throw Error('Choose a new output directory');fs.mkdirSync(dir,{recursive:true});
const dataRoot=createTempDir('review-policy-');let app,browser,page,current;
const results=[];const workspace={title:'班级留言板',summary:'学生发布留言，老师审核。',roles:['学生','老师'],trackAuthor:true,records:[{name:'留言',fields:[{label:'正文',kind:'text',required:true}],read:['学生','老师'],add:{label:'发布留言',roles:['学生']},flags:[{label:'审核通过',set:'审核通过',roles:['老师']}]}]};
const modelClient={defaultSelection:{},async chat(messages){current.calls++;if(current.calls!==1)throw Error('A second call is not simulated');return {content:JSON.stringify({workspace})};}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 for (const id of ['explicit','answered']){
  current={id,calls:0,errors:[],posts:[]};results.push(current);page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(5500);
  await page.route('**/*',route=>new URL(route.request().url()).origin===app.baseUrl?route.continue():route.abort());
  page.on('pageerror',e=>current.errors.push(e.message));page.on('response',async r=>{if(r.request().method()==='POST')current.posts.push([new URL(r.url()).pathname.split('/').at(-1),r.status()]);});
  try{
    await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');
    await start.fill(id==='explicit'?'学生发的留言要老师审核通过，其他同学才能看到。':'给班级用，老师能管理留言。');await start.press('Control+Enter');
    if(id==='answered'){
      const ask=page.getByTestId('studio-intake-card');await ask.waitFor();await ask.locator('[data-option-id=option-2]').check();await page.getByTestId('studio-intake-submit').click();
    }
    const panel=page.getByTestId('project-understanding');await panel.getByText('已核对',{exact:true}).waitFor();current.first=await panel.innerText();
    const chat=page.locator('textarea[name=message]');await chat.fill('老师自己也能发。');await page.locator('button.studio-send').click();
    const card=page.getByTestId('studio-feedback-question-card');await card.waitFor();current.question=await card.innerText();
    await card.locator('[data-option-id=answer-0]').check();await page.getByTestId('studio-feedback-submit').click();
    await page.getByTestId('rule-preview').getByTestId('linked-records').waitFor();current.preview=await panel.innerText();
  }catch(e){current.errors.push(e.message.slice(0,300));current.partial=(await page.locator('body').innerText()).slice(-630);}
  finally{await page.screenshot({path:path.join(dir,id+'.png')});await page.close();console.log(JSON.stringify(current));}
 }
}finally{fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(results,null,2));await browser?.close();await app?.close();removeTempDir(dataRoot);}

