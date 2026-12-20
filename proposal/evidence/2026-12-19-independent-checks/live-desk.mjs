import {load,save,temp,dir} from './common.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {join} from 'node:path';import {createRequire} from 'node:module';
import {cpSync,existsSync,mkdirSync} from 'node:fs';import assert from 'node:assert/strict';
const tag=process.argv[2],folder=join(dir,tag),storage=join(temp,tag),live=load('final-live'),{pid}=live;
assert(live.businessCheck==='passed'&&live.calls.length===1);assert(!existsSync(storage));mkdirSync(folder);
cpSync(join(temp,'trials','final-live'),storage,{recursive:true});
const rec={pid,source:'final-live',errors:[],extraCalls:0,steps:[],adopted:false};
const modelClient={defaultSelection:{},async chat(){rec.extraCalls++;throw Error('Unexpected request')}};
const app=await startServer({port:0,dataRoot:storage,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
app.store.updateProject(pid,p=>({...p,title:'作品寄存 · 实发'}));
const {chromium}=createRequire(import.meta.url)('playwright');const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(9000);page.on('pageerror',e=>rec.errors.push(e.message));
const ui=page.getByTestId('studio-prototype'),guide=page.getByTestId('project-understanding'),form=ui.locator('form.lr-form');
const screen=name=>page.screenshot({path:join(folder,name+'.png')});const btn=label=>ui.getByRole('button',{name:label,exact:true}).last();
const read=async()=>{const r=await page.request.get(app.baseUrl+'/api/projects/'+pid+'/requirement-space/trials');assert(r.ok());return r.json()};
const submit=async expected=>{const before=await read();const [r]=await Promise.all([page.waitForResponse(x=>x.url().includes('/trials')&&x.request().method()==='POST'),form.locator('[type=submit]').press('Enter')]);const j=await r.json();const t=await read();rec.steps.push({status:j.last.status,unchanged:t.worldHash===before.worldHash,rows:t.linkedRecords.tables[0].rows});assert.equal(j.last.status,expected);assert.equal(t.worldHash===before.worldHash,expected==='denied');if(expected==='allowed')await form.waitFor({state:'hidden'});};
try{
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+pid);await guide.waitFor();rec.guide=await guide.innerText();assert.match(rec.guide,/第 6 天被拦下，第 7 天/);
 const t=await read();assert.equal(t.revision,0);assert.deepEqual(t.businessCheck,load('final-live-trial').businessCheck);
 const day=n=>new Date(Date.parse(t.businessDate)+86400000*n).toISOString().slice(0,10);rec.today=t.businessDate;
 // Two identically named objects. Distinguish them by dates, not position or title.
 for(const n of [-6,-5]){
  await btn('登记寄存').click();await form.waitFor();assert.equal(await form.locator('input').count(),2);
  await form.locator('[name$=".name"]').fill('青瓷小碗');await form.locator('[name$=".depositedDate"]').fill(day(n));await submit('allowed');
 }
 const pick=async n=>{const row=ui.locator('button.lr-row').filter({hasText:'青瓷小碗'}).filter({hasText:'最早标记逾期：'+day(n)});await row.locator('..').locator('.lr-shortcut').click();await form.waitFor();assert.equal(await form.locator('input').count(),0);};
 await screen('before');await pick(1);await submit('denied');await ui.getByText(/寄存未满7天/).first().waitFor();await screen('refused');await btn('取消').click();await pick(0);await submit('allowed');
 await page.reload();await guide.waitFor();await ui.locator('button.lr-row').first().waitFor();rec.rows=(await read()).linkedRecords.tables[0].rows;assert.deepEqual(rec.rows,rec.steps.at(-1).rows);assert.equal(rec.rows.find(x=>x.depositedDate===day(-6)).status,'逾期');assert.equal(rec.rows.find(x=>x.depositedDate===day(-5)).status,'寄存中');assert.equal(rec.extraCalls,0);assert.deepEqual(rec.errors,[]);await screen('saved');rec.ok=true;
}catch(e){rec.error=e.message.slice(0,460);await screen('failure');throw e}finally{save(tag+'/receipt',rec);console.log(rec);await browser.close();await app.close()}
// Add only this new copy to the isolated demo store, never replace an existing project.
const to=join(temp,'show','projects',pid);assert(!existsSync(to));cpSync(join(storage,'projects',pid),to,{recursive:true,force:false,errorOnExist:true});
