// From this directory, with Playwright on NODE_PATH, run node verify.mjs replay-1 1440
// or node verify.mjs replay-2 1280. Each run writes a fresh folder and project copy.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../../code/studio-config.mjs';
import {startServer} from '../../../../code/agent-v1/server/index.mjs';

const require=createRequire(import.meta.url),{chromium}=require('playwright');
const here=import.meta.dirname,run=process.argv[2],width=Number(process.argv[3]??1440);
assert.match(run,/^[a-z0-9-]+$/);assert.ok([1440,1280].includes(width));
const viewport={width,height:width===1440?900:800};
const receipt=path.resolve(here,'../fast-M.json'),source=JSON.parse(fs.readFileSync(receipt,'utf8'));
const {dataDir,id,input,extract,prompt,calls,accounted}=source;
assert.equal(source.key,'M');assert.equal(source.status,'prototype');assert.equal(prompt,'waitlist/1');
assert.equal(dataDir,'data/studio-effects-fast-M');assert.match(id,/^p_\d+_[a-z0-9]+$/);
const project=path.resolve(here,'../../../../code',dataDir,'projects',id),space='dsl/requirement-space/space.json';
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const include=file=>!fs.lstatSync(file).isSymbolicLink()&&!path.basename(file).startsWith('.env');
function fingerprint(dir){
  const hash=createHash('sha256');
  function visit(folder){
    for(const name of fs.readdirSync(folder).sort()){
      const file=path.join(folder,name);if(!include(file))continue;
      if(fs.statSync(file).isDirectory())visit(file);
      else hash.update(path.relative(dir,file).split(path.sep).join('/')).update('\0').update(digest(file));
    }
  }
  visit(dir);return hash.digest('hex');
}
const out=path.join(here,run);fs.mkdirSync(out);
const result={started:new Date().toISOString(),source:{file:'../fast-M.json',sha256:digest(receipt),id,dataDir,input,extract,prompt,calls,accounted,
  space:digest(path.join(project,space)),projectBefore:fingerprint(project)},viewport,node:process.version,playwright:require('playwright/package.json').version,
  modelAttempts:0,actions:[],details:[],steps:[],blocked:[],errors:[],passed:false};
const save=()=>fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify(result,null,2)+'\n');
const temp=fs.realpathSync(os.tmpdir()),root=fs.mkdtempSync(path.join(temp,'aisep-waitlist-')),copy=path.join(root,'projects',id);
let app,browser,page;
try{
  fs.cpSync(project,copy,{recursive:true,filter:include,force:false,errorOnExist:true});
  assert.equal(fingerprint(copy),result.source.projectBefore);
  const {options}=readStudioConfig({root,env:{},overrides:{port:0,dataDir:root}});
  app=await startServer({...options,enableTitleGeneration:false,modelClient:{async chat(){result.modelAttempts++;throw Error('Offline copy only');}}});
  assert.equal(fs.realpathSync(app.store.projectDir(id)),fs.realpathSync(copy));
  const runs=()=>app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length;
  const startRuns=runs(),api=app.baseUrl+`/api/projects/${id}/requirement-space/trials`;
  const readTrial=async()=>{const r=await fetch(api);assert.equal(r.status,200);return r.json();};
  const initial=await readTrial();assert.equal(initial.revision,0);assert.equal(initial.history.length,0);
  assert.equal(initial.linkedRecords.tables.length,1);assert.deepEqual(initial.linkedRecords.tables[0].rows,[]);
  result.working=initial.working;result.scope=initial.scope;result.initialWorld=initial.worldHash;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  result.browser=`Chrome ${browser.version()}`;
  page=await browser.newPage({viewport,timezoneId:'Asia/Shanghai',serviceWorkers:'block'});page.setDefaultTimeout(7000);
  page.on('pageerror',e=>result.errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===app.baseUrl && (req.method()==='GET'||req.method()==='POST'&&req.url()===api&&['command','role'].includes(req.postDataJSON().kind)))return route.continue();
    result.blocked.push([req.method(),u.pathname]);return route.abort();
  });
  const pending=[];
  page.on('response',r=>{
    const u=new URL(r.url());if(!u.searchParams.has('table')||u.origin+u.pathname!==api)return;
    pending.push(r.json().then(body=>{
      const key=JSON.parse(u.searchParams.get('key')),rows=body.related?.[0]?.rows;
      result.details.push({status:r.status(),key,revision:body.revision,rows});
      assert.equal(r.status(),200);assert.equal(body.related.length,1);
      assert.equal(body.revision,Number(u.searchParams.get('revision')));assert.ok(rows.every(row=>row.resourceId===key));
    }).catch(e=>result.errors.push(e.message)));
  });
  const bp=page.locator('.studio-bp').first(),panel=bp.getByTestId('linked-records'),form=panel.locator('form');
  const ready=async()=>{await page.locator('.studio-bp[aria-busy="false"]').first().waitFor();await panel.waitFor();};
  const click=name=>panel.getByRole('button',{name,exact:true}).click();
  const inputs=form.locator('input');
  async function fill(values){
    await form.waitFor();assert.equal(await inputs.count(),values.length);
    for(const [i,value] of values.entries())await inputs.nth(i).fill(String(value));
  }
  async function submit(status='allowed',key){
    const before=await readTrial(),submitted=await inputs.evaluateAll(nodes=>nodes.map(n=>n.value));
    const [r]=await Promise.all([page.waitForResponse(r=>r.url()===api&&r.request().method()==='POST'),form.locator('[type=submit]').click()]);
    const {actionId,input}=r.request().postDataJSON();assert.equal(r.status(),200);const after=await r.json();
    result.actions.push({actionId,input,status:after.last.status,revision:after.revision,before:before.worldHash,after:after.worldHash,notices:after.last.notices});
    assert.equal(after.last.status,status);assert.equal(input[actionId.split('.').at(-1)+'.resourceId'],key);
    assert.equal(after.revision,before.revision+1);assert.equal(after.working.hash,initial.working.hash);await ready();
    if(status==='denied'){
      assert.equal(after.worldHash,before.worldHash);await panel.locator('.lr-feedback.has-issue').waitFor();
      assert.match(await panel.innerText(),/未通过|未更改/);
      const retained=await inputs.evaluateAll(nodes=>nodes.map(n=>n.value));
      result.actions.at(-1).retained={submitted,retained};assert.deepEqual(retained,submitted);
    }else{assert.notEqual(after.worldHash,before.worldHash);await form.waitFor({state:'hidden'});}
    save();return after;
  }
  async function detail(key,expected){
    await panel.locator('article .lr-title').filter({hasText:key}).waitFor();
    await panel.locator('.lr-sub').filter({hasText:`报名名单 · ${expected.length}`}).waitFor();
    const rows=panel.locator('.lr-table tbody tr');
    const visible=await rows.evaluateAll(nodes=>nodes.map(row=>Array.from(row.cells,cell=>cell.innerText)));
    assert.deepEqual(visible,expected.map(row=>row.map(String)));
    if(expected.length)assert.equal(await panel.getByRole('table',{name:'报名名单'}).count(),1);
    assert.doesNotMatch(await panel.innerText(),/enrolled|withdrawn|waitlisted|其他班级/iu);
    await Promise.all(pending);const last=result.details.at(-1);assert.equal(last.key,key);
    assert.deepEqual(last.rows.map(r=>[r.entry,r.status,r.waitOrder]),expected);
  }
  async function shot(name){
    const trial=await readTrial(),text=await panel.innerText();
    const overflow=await panel.evaluate(n=>n.scrollWidth-n.clientWidth);assert.ok(overflow<=1);
    const image=name+'.png';await page.screenshot({path:path.join(out,image),animations:'disabled'});
    result.steps.push({name,image,revision:trial.revision,world:trial.worldHash,overflow,text});save();return trial;
  }
  async function create(key,n){await click('新建小班');await fill([key,n]);await submit('allowed',key);await detail(key,[]);}
  async function register(key,name,expected){await click('报名');await fill([name]);await submit('allowed',key);await detail(key,expected);}
  async function open(key,expected){await click('← 返回列表');await panel.locator('.lr-row').filter({hasText:key}).press('Enter');await detail(key,expected);}
  async function withdraw(key,name,expected){await click('退出报名');await fill([name]);await submit('allowed',key);await detail(key,expected);}
  const a='晚班',b='早班',yes=name=>[name,'已录取',0],wait=(name,n)=>[name,'候补',n],left=name=>[name,'已退出',0];
  await page.goto(app.baseUrl+'/?lang=zh-CN&project='+id);await ready();await panel.getByText('还没有记录').waitFor();await shot('00-empty');
  const early=[yes('甲'),yes('丁'),wait('乙',1)];
  await create(b,2);await register(b,'甲',early.slice(0,1));await register(b,'丁',early.slice(0,2));await register(b,'乙',early);await shot('01-other-before');
  const queue=[yes('甲'),wait('乙',1),wait('丙',2)];
  await create(a,1);await register(a,'甲',queue.slice(0,1));await register(a,'乙',queue.slice(0,2));await shot('02-wait');
  await register(a,'丙',queue);await shot('03-queue');
  await click('报名');await fill(['乙']);await submit('denied',a);await shot('04-repeat-denied');await click('取消');await detail(a,queue);
  await click('退出报名');await fill(['丁']);await submit('denied',a);await shot('05-other-denied');
  await fill(['甲']);await submit('allowed',a);
  const promoted=[left('甲'),yes('乙'),wait('丙',1)];await detail(a,promoted);const before=await shot('06-promoted');
  await page.reload();await ready();await detail(a,promoted);const refreshed=await shot('07-reload');
  assert.equal(refreshed.worldHash,before.worldHash);assert.equal(refreshed.revision,before.revision);
  await click('退出报名');await fill(['甲']);await submit('denied',a);await shot('08-left-denied');await click('取消');await detail(a,promoted);
  await open(b,early);await shot('09-other-after');
  await click('新建小班');await fill([b,1]);await submit('denied',b);await shot('10-duplicate-class');await click('取消');await detail(b,early);
  await open(a,promoted);await register(a,'戊',[...promoted,wait('戊',2)]);await register(a,'己',[...promoted,wait('戊',2),wait('己',3)]);
  await withdraw(a,'戊',[...promoted,left('戊'),wait('己',2)]);await shot('11-queue-exit');
  await withdraw(a,'乙',[left('甲'),left('乙'),yes('丙'),left('戊'),wait('己',1)]);await shot('12-next');await open(b,early);
  const [r]=await Promise.all([page.waitForResponse(r=>r.url()===api&&r.request().method()==='POST'),bp.getByRole('combobox',{name:'试用角色'}).selectOption('')]);
  const guest=await r.json();assert.equal(guest.linkedRecords,undefined);await panel.waitFor({state:'hidden'});assert.equal(await bp.locator('.lr-table').count(),0);
  result.guestHasNoLinkedRows=true;await Promise.all(pending);
  const end=await readTrial();result.finalRevision=end.revision;result.finalWorld=end.worldHash;result.newBuilds=runs()-startRuns;
  assert.equal(end.working.hash,initial.working.hash);assert.equal(digest(path.join(copy,space)),result.source.space);
  assert.deepEqual(result.blocked,[]);assert.deepEqual(result.errors,[]);assert.equal(result.newBuilds,0);assert.equal(result.modelAttempts,0);
  assert.equal(result.actions.filter(a=>a.status==='denied').length,4);assert.ok(result.details.length>=16);
  result.passed=true;
}catch(e){
  result.failure=e.stack?.split('\n').slice(0,8).join('\n');console.error(result.failure);process.exitCode=1;
  await page?.screenshot({path:path.join(out,'interrupted.png')}).catch(()=>{});
}finally{
  await browser?.close();await app?.close();result.source.projectAfter=fingerprint(project);
  result.finished=new Date().toISOString();result.passed &&= result.source.projectBefore===result.source.projectAfter;save();
  console.log(run,{passed:result.passed,actions:result.actions.length,details:result.details.length,screenshots:result.steps.length,errors:result.errors});
  if(!result.passed)process.exitCode=1;
  const resolved=fs.realpathSync(root);
  assert.equal(path.dirname(resolved),temp);assert.match(path.basename(resolved),/^aisep-waitlist-[a-zA-Z0-9]{6}$/);
  fs.rmSync(resolved,{recursive:true,force:false,maxRetries:3});
}
