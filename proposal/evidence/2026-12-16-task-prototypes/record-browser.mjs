import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startServer,client,launch,file,save} from './fixtures.mjs';
const role='巡检员',base={kind:'register',roles:[role],create:[role],edit:[role],move:[],layout:'list',stages:['在用','已归档']};
const f=(key,label,type='text',extra={})=>({key,label,type,...extra});
const measurement={...base,title:'各站测量记录',item:'测量',fields:[f('site','采集点'),f('day','采集日','date'),f('n','样本数','integer',{min:0}),f('value','单件重量','decimal',{digits:2,min:0}),f('total','总数','integer',{min:0}),f('state','条件','choice',{options:['正常','破损']})],
 calculation:{left:'n',op:'multiply',right:'value',label:'合计重量',unit:'克'},latest:{by:'site',date:'day'},filterBy:'site',
 signals:[{field:'n',comparison:'gte',value:3,label:'需补货',adjustable:true},{field:'state',comparison:'eq',value:'破损',label:'需要维修'}],bounds:[{field:'n',maxField:'total'}]};
const traffic={...base,title:'路段通行情况',item:'路段',fields:[f('area','区域'),f('code','路段号'),f('condition','路况','choice',{options:['畅通','积水','封闭']}),f('note','备注','text',{optional:true})],
 unique:['area','code'],filterBy:'area',share:{field:'condition',value:'畅通',label:'畅通比例'},history:true};
const service={...base,title:'设备维护',item:'设备',fields:[f('name','名称'),f('service','维护日期','date',{pastOnly:true})],elapsed:{date:'service',days:30,comparison:'gt',label:'应复查',action:'今天已维护'}};
const replies=[{registerQuestions:[{text:'怎样计算每批的重量？',options:['每件重量乘样本数','逐批称重']},{text:'如何确定补货时机？',options:['样本数满三件','样本数满四件']}]},{tool:measurement},{tool:traffic},{tool:service}];
const report={source:'Four queued synthetic model replies. Production Studio, isolated Chrome, native writes and reloads.',calls:[],checks:[],errors:[]};
const app=await startServer({port:0,dataRoot:mkdtempSync(join(tmpdir(),'aisep-register-')),env:{},unifiedIntake:true,loadEnv:false,modelClient:{async chat(messages){report.calls.push(messages.at(-1).content.slice(0,180));assert.ok(replies.length);return {content:JSON.stringify(replies.shift())}}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
const browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'}),send=client(app);
page.on('pageerror',e=>report.errors.push(e.message));page.setDefaultTimeout(6500);
const get=k=>page.getByTestId('reg-'+k),idle=()=>page.locator('.studio-bp[aria-busy=false] [data-testid=reg-view]').waitFor(),shot=name=>page.screenshot({path:file('record-'+name+'.png')});
let id;const read=()=>send(`/api/projects/${id}/requirement-space/trials`);
const input=k=>get('view').locator(`.sv-grid [name="${k}"]`);
const waitTurn=()=>page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'));
async function open(text,ask=false){
 if(id)await page.locator('.project-sidebar-new').click();else await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(text);const r=waitTurn();await page.getByTestId('studio-start-submit').click();
 const res=await r;id=res.url().split('/api/projects/')[1].split('/')[0];
 if(ask){const card=page.getByTestId('studio-intake-card');await card.waitFor();await shot('questions');
  for(const [i,answer] of ['每件重量乘样本数，单位克。','满三个就提醒补货，阈值可调。'].entries()){
   const custom=card.getByText('自己填写',{exact:true}).filter({visible:true});if(await custom.count())await custom.first().click();
   await card.locator('textarea:visible').fill(answer);if(i===0)await card.getByRole('button',{name:'下一题'}).click();
  }
  const next=waitTurn();await page.getByTestId('studio-intake-submit').click();const turn=(await (await next).json()).turn;assert.equal(turn.status,'prototype');
 }
 await idle();assert.equal((await read()).flowCheck.status,'passed');
}
const doIt=async op=>{const r=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));await get(op).click();await r;await idle()};
async function form(values){if(!await get('save').count())await get('new').click();for(const [k,v] of Object.entries(values)){const control=input(k);if(await control.evaluate(e=>e.tagName==='SELECT'))await control.selectOption({label:v});else await control.fill(String(v));}}
async function fit(){assert.ok(await get('view').evaluate(e=>e.scrollWidth<=e.clientWidth+2), 'register horizontal overflow');}
try{
 await open('想记每批测量并根据最新一次提醒。',true);
 for(const [site,day,n,state,total,expected] of [['甲','2026-06-01',4,'正常',8,5],['甲','2026-06-03',0,'破损',1,0],['乙','2026-06-02',3,'正常',5,3.75]]){
  await form({site,day,n,value:1.25,total,state});assert.equal(await get('computed').innerText(),expected+' 克');await doIt('save');
 }
 await form({site:'丙',day:'2026-06-01',n:2,total:1,state:'正常',value:2});const before=await read();await get('save').click();assert.match(await get('notice').innerText(),/不能超过/);assert.equal((await read()).worldHash,before.worldHash);assert.equal(await input('n').inputValue(),'2');await get('cancel').click();
 assert.match(await get('latest').innerText(),/需要维修/);assert.match(await get('latest').innerText(),/需补货/);await fit();await shot('latest');
 await get('threshold1').locator('summary').click();await get('threshold1').locator('input').fill('4');await doIt('apply-threshold1');await page.reload();await idle();assert.doesNotMatch(await get('latest').innerText(),/需补货/);assert.equal((await read()).surface.limits[0],4);
 report.checks.push('Two custom questions. Live preview, multi-object latest, zero and two cues. Invalid input retained and no write. Changed threshold persists.');
 await open('多人更新路段状态，看畅通比例。');assert.doesNotMatch(await get('share').innerText(),/%/);
 for(const [code,condition,note] of [['A','畅通','通车'],['B','封闭','初次登记']]){await form({area:'东',code,condition,note});await doIt('save')}
 assert.match(await get('share').innerText(),/50%/);await page.getByLabel('试用身份',{exact:true}).selectOption('role.r1#2');await idle();
 await get('list').getByRole('button').filter({hasText:'封闭'}).click();await get('edit').click();await input('condition').selectOption('畅通');await input('note').fill('恢复通车');await doIt('save');await page.reload();await idle();assert.match(await get('share').innerText(),/2 \/ 2 · 100%/);assert.match(await get('history').innerText(),/初次登记/);assert.match(await get('history').innerText(),/恢复通车/);await fit();await shot('history');
 report.checks.push('Empty denominator has no percentage. Second actor revises the same object, 1/2 to 2/2 with dated history.');
 await open('最久未维护的设备优先。');const now=new Date();const day=d=>new Date(+now-now.getTimezoneOffset()*60000-d*86400000).toISOString().slice(0,10);
 for(const d of [30,31]){await form({name:'压机',service:day(d)});await doIt('save')}
 assert.match(await get('elapsed').innerText(),/应复查 · 1/);await shot('elapsed');await doIt('touch');assert.match(await get('elapsed').innerText(),/应复查 · 0/);assert.equal((await read()).surface.rows[1].service,Math.floor(Date.parse(day(0))/86400000));
 report.checks.push('Natural days 30/31, record-specific update to today.');assert.equal(report.calls.length,4);assert.deepEqual(report.errors,[]);save('record-browser',report);console.log(report.checks);
}catch(e){await shot('debug');console.log(report,(await page.locator('body').innerText()).slice(-750));throw e}finally{await browser.close();await app.close()}



