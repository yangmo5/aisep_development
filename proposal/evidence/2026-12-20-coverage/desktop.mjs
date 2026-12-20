import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {cpSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {load,save,temp,dir} from './common.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const tag=process.argv[2],folder=join(dir,tag);mkdirSync(folder);const receipts=[];
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try{for(const width of [1440,1280]){
 const name=process.argv[3]??'final-http',projects=load(name).projects,id=projects[0].pid,storage=join(temp,'checks',`${tag}-${width}`);assert(!existsSync(storage));cpSync(join(temp,name),storage,{recursive:true});
 const rec={name,width,errors:[],steps:[],posts:[],replayed:[]};receipts.push(rec);
 const modelClient={defaultSelection:{},async chat(messages){rec.replayed.push(messages[0].content.slice(0,32));assert.fail('unexpected model call')}};
 const app=await startServer({port:0,dataRoot:storage,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});const base=app.baseUrl;
 const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(10000);page.on('pageerror',e=>rec.errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')rec.posts.push(new URL(r.url()).pathname.split('/').at(-1))});
 const url=base+'/?lang=zh-CN&project='+id,api=base+'/api/projects/'+id+'/requirement-space/trials',trial=async()=>{const r=await page.request.get(api);assert(r.ok());return r.json()};
 const proto=page.getByTestId('studio-prototype'),guide=page.getByTestId('project-understanding'),btn=label=>proto.getByRole('button',{name:label,exact:true}).last(),form=proto.locator('form.lr-form'),input=key=>form.locator(`[name$=".${key}"]`),snap=x=>page.screenshot({path:join(folder,`${width}-${x}.png`)});
 const submit=async (ok='allowed',keyboard=false)=>{const before=await trial();const control=form.locator('[type=submit]');await control.focus();const [r]=await Promise.all([page.waitForResponse(r=>r.url().includes('/trials')&&r.request().method()==='POST'),keyboard?page.keyboard.press('Enter'):control.click()]);const t=await r.json();const saved=await trial();const step={status:t.last?.status,unchanged:before.worldHash===saved.worldHash,notices:t.last?.notices,rows:saved.linkedRecords?.tables[0]?.rows};rec.steps.push(step);assert(r.ok());assert.equal(step.status,ok);assert.equal(step.unchanged,ok!=='allowed');if(ok==='allowed')await form.waitFor({state:'hidden'});return step.rows};
 try{await page.goto(url);await guide.waitFor();await proto.getByRole('button',{name:'选择元素'}).waitFor();const initial=await trial();rec.guide=await guide.innerText();assert.match(rec.guide,/4 份收 12 元，5 份收 15 元/);assert.match(rec.guide,/同一笔不能重复交付/);assert.equal(initial.revision,0);
 const add=async number=>{await btn('登记订单').click();await form.waitFor();assert.equal(await form.locator('input').count(),1);await input('orderNo').fill(number);return submit('allowed',true)};
 const row=n=>proto.locator('button.lr-row').filter({hasText:n});const act=async (n,label)=>{await row(n).waitFor();await row(n).locator('..').locator('.lr-shortcut').filter({hasText:label}).click();await form.waitFor()};
 await add('HP-301');await add('HP-302');await row('HP-302').waitFor();await snap('list');
 const ref=page.getByRole('button',{name:'定位引用对象'}).locator('..');const pick=proto.getByRole('button',{name:'选择元素'});
 await pick.click();const chosen=row('HP-301').locator('..').locator('.lr-shortcut');await chosen.focus();await page.keyboard.press('Enter');await ref.waitFor();rec.reference=await ref.innerText();assert.match(rec.reference,/HP-301/);assert.equal(await form.count(),0);assert.equal((await trial()).revision,2);await snap('selected');await ref.getByRole('button',{name:'移除'}).click();
 
 await act('HP-301','标记备好');await submit();await act('HP-301','登记交付');
 const edit=async (n,status)=>{await input('actualQty').fill(String(n));const rows=await submit(status);if(status==='denied')assert.equal(await input('actualQty').inputValue(),String(n));return rows;};
 await ref.waitFor();assert.match(await ref.innerText(),/HP-301/);await edit(3,'denied');await edit(6,'denied');await proto.getByText(/每单实际份数须为4至5份/).first().waitFor();await snap('denied');
 const rows=await edit(4,'allowed');assert.equal(rows.find(r=>r.orderNo==='HP-301').amount,12);assert.equal(rows.find(r=>r.orderNo==='HP-302').status,'待配');
 await act('HP-302','标记备好');await submit('allowed',true);await act('HP-302','登记交付');await edit(5,'allowed');
 await page.reload();await row('HP-302').waitFor();const final=await trial();assert.equal(final.linkedRecords.tables[0].rows.find(r=>r.orderNo==='HP-302').amount,15);assert.equal(final.linkedRecords.tables[0].rows.find(r=>r.orderNo==='HP-301').amount,12);assert.equal(final.working.hash,initial.working.hash);assert.equal(final.businessCheck.subjectKey,initial.businessCheck.subjectKey);assert.equal(await proto.locator('.lr-shortcut').count(),0);await snap('saved');
 rec.cases={};for(const [idx,lang,needle,file] of [[1,'zh-CN',/6 份本应拦下/,'cap'],[1,'en',/6 units should have been blocked/,'cap-en'],[2,'zh-CN',/交付后必须通知客户/,'unknown'],[2,'en',/交付后必须通知客户/,'unknown-en'],[3,'zh-CN',/同一笔可以重复交付/,'repeat'],[4,'zh-CN',/逾期后必须通知寄存人/,'notice']]){
   await page.goto(base+'/?lang='+lang+'&project='+projects[idx].pid);await guide.waitFor();await proto.waitFor();await guide.getByText(needle).first().waitFor();
   rec.cases[file]=await guide.innerText();await snap(file);assert.match(rec.cases[file],idx===2||idx===4?lang==='en'?/Unchecked/:/暂未核实/:lang==='en'?/Mismatch/:/发现偏差/);
   if(idx===2){await guide.getByRole('button',{name:lang==='en'?'More':'展开'}).click();await guide.getByText(/交付后不能再改价/).waitFor();rec.cases[file+'Expanded']=await guide.innerText();}
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert(await proto.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
 }
 assert.deepEqual(rec.replayed,[]);assert.deepEqual(rec.errors,[]);assert(rec.posts.every(p=>p==='trials'));rec.ok=true;
 }catch(e){rec.failure=e.message.slice(0,590);rec.stack=e.stack.split('\n').filter(l=>l.includes('desktop.mjs')).slice(0,2);rec.last=(await page.locator('body').innerText()).slice(-550);await snap('failed');process.exitCode=1}
 finally{console.log(width,rec.ok||rec.failure,rec.posts,rec.last??'',rec.stack??'');writeFileSync(join(folder,'receipt.json'),JSON.stringify(receipts,null,2));await page.close();await app.close()}
}}finally{await browser.close()}
