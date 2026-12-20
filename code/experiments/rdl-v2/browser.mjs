// Browser acceptance uses the same independent observations for Studio and
// the over-budget Harness artifact. All runs use copies or a fresh browser.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,cpSync,mkdtempSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=resolve(import.meta.dirname,'../../..'),out=join(root,'proposal/evidence/2026-12-20-rdl-v2'),tmp=join(root,'tmp/rdl-v2');
const read=p=>readFileSync(p,'utf8'),load=name=>JSON.parse(read(join(out,name+'.json')));
const [run,group='B0,B2,V2']=process.argv.slice(2);assert.match(run,/^\w+$/);
const results=[];const browser=await chromium.launch({channel:process.env.AISEP_TEST_BROWSER||'chrome'});
async function studio(page,arm,record){
 const original=load('a-'+arm+'-kiln'),dataRoot=mkdtempSync(join(tmp,'chrome-'));
 cpSync(join(tmp,'a-'+arm+'-kiln','projects',original.pid),join(dataRoot,'projects',original.pid),{recursive:true});
 const config=readStudioConfig({root:join(root,'code')});
 const app=await startServer({...config.options,dataRoot,port:0,modelClient:{async chat(){record.calls++;throw Error('Unexpected model request');}}});
 try{
  await page.goto(app.baseUrl+'/?project='+original.pid);
  const view=page.locator('.lr-app'),row=name=>view.locator('.lr-row').filter({hasText:name}),role=page.locator('.studio-bp-role select');
  await view.waitFor();const guide=page.getByTestId('project-understanding');await guide.waitFor();
  const text=await guide.innerText();assert.match(text,/费用.*12.*2/);
  if(arm==='V2'){assert.match(text,/本人提交/);assert.match(text,/可查看全部记录/);}
  const post=async fn=>{
   const [r]=await Promise.all([page.waitForResponse(r=>r.url().includes('/trials')&&r.request().method()==='POST'),fn()]);
   assert.equal(r.status(),200);const t=await r.json();if(arm==='V2')assert.equal(t.contract?.version,'rdl/2');return t;
  };
  const change=async id=>{await post(()=>role.selectOption(id));await page.waitForFunction(x=>document.querySelector('.studio-bp-role select')?.value===x&&!document.querySelector('.studio-bp-role select').disabled,id);};
  async function submit(name,grams){
   await view.getByRole('button',{name:'提交烧制申请',exact:true}).first().click();
   const form=view.locator('form');await form.locator('input[type=text]').fill(name);await form.locator('input[type=number]').fill(String(grams));
   const res=await post(()=>form.locator('[type=submit]').click());assert.equal(res.last.status,'allowed');await row(name).waitFor();
  }
  await submit('青釉杯',17);assert.match(await row('青釉杯').innerText(),/46/);record.observed.push('fee=46');
  await change('role.r1#2');await row('青釉杯').waitFor({state:'hidden'});await submit('白瓷碟',36);
  assert.equal(await row('青釉杯').count(),0);assert.equal(await row('白瓷碟').count(),1);record.observed.push('B sees only own pending item');
  await change('role.r2');await row('青釉杯').waitFor();await row('白瓷碟').waitFor();
  if(arm==='V2'){
   await page.screenshot({path:join(tmp,run+'-before.png')});
   await row('青釉杯').locator('..').locator('.lr-shortcut').click();
  }else{
   await row('青釉杯').click();await view.getByRole('button',{name:/通过申请/}).first().click();
  }
  const approved=await post(()=>view.locator('form [type=submit]').click());assert.equal(approved.last.status,'allowed');
  await page.reload();await view.waitFor();
  const back=view.getByRole('button',{name:/返回列表/});if(await back.count())await back.first().click();
  await row('青釉杯').waitFor();assert.match(await row('青釉杯').innerText(),/已通过/);assert.match(await row('白瓷碟').innerText(),/待审/);
  record.observed.push('selected item approved after reload, control still pending');
  if(arm==='V2'){
    assert.equal(await row('白瓷碟').locator('..').locator('.lr-shortcut').count(),1);
    assert.equal(await view.locator('.lr-shortcut').count(),1);await page.screenshot({path:join(tmp,run+'-after.png')});
  }
  await row('青釉杯').click();await view.locator('article .lr-title').waitFor();
  record.repeatVisible=await view.getByRole('button',{name:/通过.*申请/}).count()>0;
  if(arm==='V2')assert.equal(record.repeatVisible,false);
  await change('role.r1#2');await row('青釉杯').waitFor();await row('白瓷碟').waitFor();record.observed.push('B sees same item after approval');
  await view.getByRole('button',{name:'提交烧制申请',exact:true}).first().click();const form=view.locator('form');
  await form.locator('input[type=text]').fill('无效');await form.locator('input[type=number]').fill('-1');
  const rejected=await post(()=>form.locator('[type=submit]').click());assert.equal(rejected.last.status,'denied');assert.equal(rejected.last.before,rejected.last.after);
  await form.locator('input[type=text]').waitFor();assert.equal(await form.locator('input[type=text]').inputValue(),'无效');record.observed.push('negative refused, no change, draft kept');
  assert.equal(record.calls,0);
 }finally{await app.close();}
}
async function harness(page,record){
 const html=read(join(tmp,'a-B0-kiln/extra-budget.html')).replaceAll('\r\n','\n');assert.equal(createHash('sha256').update(html).digest('hex'),load('a-B0-kiln-accounting').artifact);
 await page.route('**/*',r=>r.abort());await page.route('http://localhost/',r=>r.fulfill({contentType:'text/html',body:html}));
 await page.goto('http://localhost/');const card=name=>page.locator('article.app-card').filter({hasText:name});
 const submit=async(name,weight)=>{await page.locator('#workName').fill(name);await page.locator('#workWeight').fill(String(weight));await page.locator('button[type=submit]').click();};
 await submit('青釉杯',17);await card('青釉杯').waitFor();assert.match(await card('青釉杯').innerText(),/46/);record.observed.push('fee=46');
 await page.getByRole('button',{name:/学员 B/}).click();await submit('白瓷碟',36);await card('白瓷碟').waitFor();assert.equal(await card('青釉杯').count(),0);record.observed.push('B sees only own pending item');
 await page.getByRole('button',{name:/窑主/}).click();await card('青釉杯').locator('[data-action=approve]').click();await page.reload();
 await page.getByRole('button',{name:/窑主/}).click();await page.getByRole('button',{name:/全部申请/}).click();await card('青釉杯').waitFor();assert.match(await card('青釉杯').innerText(),/已通过/);assert.match(await card('白瓷碟').innerText(),/待审核/);
 record.observed.push('selected item approved after reload, control still pending');record.repeatVisible=await card('青釉杯').locator('button:enabled[data-action=approve]').count()>0;
 await page.getByRole('button',{name:/学员 B/}).click();await card('青釉杯').waitFor();record.observed.push('B sees same item after approval');
 await submit('无效',-1);await page.reload();assert.equal(await card('无效').count(),0);assert.equal(await card('青釉杯').count(),1);record.observed.push('negative absent after reload');
}
try{for(const arm of group.split(',')){
 assert.ok(['B0','B2','V2'].includes(arm));const r={arm,eligible:arm!=='B0',observed:[],calls:0,browser:browser.version(),errors:[]};results.push(r);
 const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(5500);page.on('pageerror',e=>r.errors.push(e.message));
 try{await (arm==='B0'?harness(page,r):studio(page,arm,r));assert.deepEqual(r.errors,[]);r.status='passed';}
 catch(e){r.status='failed';r.failure=e.message.slice(0,270);console.log(e.stack.slice(0,450),(await page.locator('body').innerText()).slice(-490));process.exitCode=1;}
 finally{await page.close();console.log(arm,r.status,r.observed,r.repeatVisible);}
}}finally{await browser.close();writeFileSync(join(out,run+'.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});}
