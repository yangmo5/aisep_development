// Examine the user-visible cost of a valid but different generated rule set.
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {load,save,temp,dir} from './common.mjs';
import {join} from 'node:path';
import {cpSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const [source='selected',tag='other-path']=process.argv.slice(2), {pid}=load(source);
const {chromium}=createRequire(import.meta.url)('playwright');
const dataRoot=join(temp,'checks',tag);mkdirSync(dataRoot);
cpSync(join(temp,'trials',source),dataRoot,{recursive:true,errorOnExist:true,force:false});
const result={source,steps:[],modelRequests:0};
const modelClient={defaultSelection:{},async chat(){result.modelRequests++;throw Error('no model request expected')}};
const app=await startServer({port:0,dataRoot,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(5000);
 const trial=async()=>await(await page.request.get(app.baseUrl+'/api/projects/'+pid+'/requirement-space/trials')).json();
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+pid);
 const pane=page.getByTestId('studio-prototype'),form=pane.locator('form.lr-form');
 const submit=async()=>{
   const before=await trial();const [res]=await Promise.all([page.waitForResponse(r=>r.url().includes('/trials')&&r.request().method()==='POST'),form.locator('[type=submit]').click()]);
   const r=await res.json(),after=await trial();result.steps.push({status:r.last.status,unchanged:before.worldHash===after.worldHash,rows:after.linkedRecords.tables[0].rows});
   if(r.last.status==='allowed')await form.waitFor({state:'hidden'});
 };
 await pane.getByRole('button',{name:'登记新批次',exact:true}).last().click();await form.waitFor();
 result.fields=await form.locator('input').evaluateAll(fields=>fields.map(n=>[n.name,n.type]));
 const date=(await trial()).businessDate,day=new Date(Date.parse(date)-29*86400000).toISOString().slice(0,10);
 for (const [key,value] of Object.entries({id:'A',batchNo:'测试批次',madeOn:day}))await form.locator(`[name$=".${key}"]`).fill(value);
 await page.screenshot({path:join(dir,tag+'-form.png')});await submit();
 const act=pane.locator('.lr-shortcut');await act.waitFor();await act.click();await submit();await page.reload();await pane.locator('.lr-row').waitFor();
 result.repeatAvailable=await act.isVisible();await page.screenshot({path:join(dir,tag+'-saved.png')});
 if(result.repeatAvailable){
   await act.click();await submit();
   result.notice=await pane.locator('.lr-feedback:visible').innerText();
   await page.screenshot({path:join(dir,tag+'-repeat.png')});
   assert.equal(result.steps.at(-1).unchanged,true);assert.match(result.notice,/记录没有变化/);
 }
 assert.equal(result.modelRequests,0);
} catch(e){result.failure=e.message.slice(0,360);process.exitCode=1} finally{save(tag,result);console.log(result);await browser.close();await app.close()}
