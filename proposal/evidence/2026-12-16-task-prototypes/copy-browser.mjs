import assert from 'node:assert/strict';
import {synthetic,file,launch,save} from './fixtures.mjs';
const {seed,app,calls,send}=await synthetic(),browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});
const errors=[],checks=[],builds=[];page.setDefaultTimeout(7500);page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
page.on('request',r=>{if(r.method()==='POST'&&/\/(?:build|generate|execute|run)(?:\?|$)/.test(r.url()))builds.push(r.url())});
const current=page.locator('#studio-prototype'),preview=page.getByTestId('rule-preview'),composer=page.locator('#hci-conversation-form textarea[name=message]');
const draft=host=>host.locator('.tf-compose textarea'),log=host=>host.locator('.tf-messages');
const check=message=>{checks.push(message);console.log(message)};
const message=async(host,value,chord='Enter')=>{await draft(host).fill(value);await draft(host).press(chord);await log(host).getByText(value,{exact:true}).waitFor();};
const change=async text=>{await composer.fill(text);await page.locator('#hci-conversation-form .studio-send').click();await preview.locator('.tf-app').waitFor();};
const screenshot=name=>page.screenshot({path:file('copy-'+name+'.png')});
try{
 const id=await seed('thread');await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await draft(current).waitFor();
 const read=()=>send(`/api/projects/${id}/requirement-space/trials`);
 await message(current,'原件第一条');await current.locator('.tf-contact').filter({hasText:'陈舟'}).click();
 await message(current,'另一段对话里的第一条');await message(current,'第二条');await draft(current).fill('未发的草稿');
 const start=await read(),count=calls.length;
 await change('改成蓝色，给当前会话加一个搜索框。');assert.equal(await preview.locator('.tf-app').getAttribute('data-accent'),'blue');
 assert.equal(await draft(preview).inputValue(),'');assert.match(await log(preview).innerText(),/另一段对话/);
 const search=preview.locator('.tf-search');await search.fill('第一条');assert.doesNotMatch(await log(preview).innerText(),/原件|第二条/);
 await search.fill('');await message(preview,'副本里的第三条');await screenshot('search');
 await page.reload();await log(preview).getByText('副本里的第三条').waitFor();assert.equal((await read()).worldHash,start.worldHash);
 await page.getByTestId('discard-rule').click();await draft(current).waitFor();assert.equal(await draft(current).inputValue(),'未发的草稿');
 assert.doesNotMatch(await log(current).innerText(),/副本里的第三条/);assert.equal(await current.locator('.tf-search').count(),0);
 check('Discard after reopening the isolated preview leaves original, draft and recipient intact');
 // This is an ephemeral automated fixture. It does not attest to any user acceptance.
 await change('改成蓝色，给当前会话加一个搜索框。');await message(preview,'副本内不带回');await page.getByTestId('apply-rule').click();
 await current.locator('.tf-search').waitFor();assert.equal(await draft(current).inputValue(),'未发的草稿');assert.equal((await read()).worldHash,start.worldHash);
 await change('用 Ctrl+Enter 发送');await draft(preview).fill('换行');await draft(preview).press('Enter');assert.equal(await draft(preview).inputValue(),'换行\n');
 await message(preview,'快捷键发送','Control+Enter');await page.getByTestId('apply-rule').click();await current.getByText(/Ctrl \+ Enter/).waitFor();
 assert.equal(await draft(current).inputValue(),'未发的草稿');assert.doesNotMatch(await log(current).innerText(),/快捷键发送|副本内不带回/);
 await current.locator('.tf-search').fill('第二条');assert.equal(await current.locator('.tf-message:visible').count(),1);
 await screenshot('applied');const end=await read();assert.equal(end.working.revision,start.working.revision+2);assert.equal(end.worldHash,start.worldHash);
 check('Two isolated fixture-only adoptions carry the display edits, never the trial writes or preview drafts');
 assert.equal(calls.length,count);assert.deepEqual(errors,[]);assert.deepEqual(builds,[]);
 save('copy-browser',{source:'synthetic model, isolated automated adoptions only',checks,errors,builds,calls,start:start.working.revision,end:end.working.revision,sameWorld:start.worldHash===end.worldHash});
}catch(e){await screenshot('debug');throw e}finally{await browser.close();await app.close();}
