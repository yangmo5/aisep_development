import assert from 'node:assert/strict';
import {synthetic,designs,file,launch,save} from './fixtures.mjs';
const plan={...designs.thread,groups:{label:'讨论组',create:'新建讨论组',post:'发到组内'},pending:['富媒体','朋友圈','语音通话','视频通话','个人转账'],excluded:['商户支付'],search:true};
const {seed,app,calls,send}=await synthetic({thread:plan}),browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});
const errors=[],checks=[];page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));
const loc=s=>page.locator(s),idle=()=>loc('.studio-bp[aria-busy=false] .tf-app').waitFor();
const draft=loc('.tf-compose textarea'),log=loc('.tf-messages'),select=async n=>{await loc('.studio-bp-host select').selectOption('role.owner'+(n>1?'#'+n:''));await idle();};
const message=async text=>{await draft.fill(text);await draft.press('Enter');await log.getByText(text,{exact:true}).waitFor();};
const shot=name=>page.screenshot({path:file('group-'+name+'.png')});
try{
 const id=await seed('thread');await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await idle();const count=calls.length;
 const read=()=>send(`/api/projects/${id}/requirement-space/trials`);
 await message('单独给许晨的消息');await draft.fill('原来的草稿');
 await loc('.tf-new-group').click();await loc('.tf-group-form input[name=name]').fill('周末徒步');
 await loc('.tf-group-form input[type=checkbox]').first().check();await loc('.tf-group-form button[type=submit]').click();assert.equal((await read()).surface.groups.length,0);
 await loc('.tf-group-form input[type=checkbox]').nth(1).check();await shot('pick');await loc('.tf-group-form button[type=submit]').click();await idle();
 await message('大家周六几点出发？');await select(3);await loc('.tf-contact').filter({hasText:'周末徒步'}).click();await log.getByText('大家周六几点出发？').waitFor();
 assert.doesNotMatch(await loc('.tf-app').innerText(),/单独给许晨/);await message('我建议早上八点。');await select(4);
 assert.equal(await loc('.tf-contact').filter({hasText:'周末徒步'}).count(),0);assert.deepEqual((await read()).surface.posts,[]);
 await select(1);await page.reload();await idle();await log.getByText('我建议早上八点。').waitFor();await shot('reply');
 await loc('.tf-scope summary').click();assert.match(await loc('.tf-scope').innerText(),/商户支付/);await shot('scope');
 await loc('.tf-contact').filter({hasText:'许晨'}).first().click();assert.equal(await draft.inputValue(),'原来的草稿');assert.doesNotMatch(await log.innerText(),/八点/);
 assert.equal(calls.length,count);assert.deepEqual(errors,[]);checks.push('Create group with two other named participants. Third member replies. Fourth sees neither group nor posts. Direct notes and drafts unchanged. Scope visible.');
 save('group-browser',{source:'fixture with user scope, isolated real browser and RDL',calls,checks,errors});console.log(checks);
}catch(e){await shot('debug');throw e}finally{await browser.close();await app.close();}
