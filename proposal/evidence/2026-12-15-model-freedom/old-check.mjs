// In PowerShell first run  . "$env:TEMP/aisep-freedom.ps1"  and use the experiment's common.mjs.
// No test API or data seeding. The trial starts from a byte-identical independent copy of the first project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {AsyncLocalStorage} from 'node:async_hooks';
import {pathToFileURL} from 'node:url';
import {file, read, sha, launch, locked, plan, studio, measure} from './common.mjs';

const viewport = {width:1440,height:900};
const hash = name => sha(fs.readFileSync(name));
const stamp = () => new Date().toISOString();
const write = (name, data) => fs.writeFileSync(file(name),JSON.stringify(data,null,2)+'\n');
function digest(dir) {
  const entries=fs.readdirSync(dir,{recursive:true}).sort().flatMap(p=>{
    const f=path.join(dir,p), st=fs.lstatSync(f);
    assert.ok(!st.isSymbolicLink());
    return st.isFile() ? [[p,hash(f)]] : [];
  });
  return {files:entries.length,sha256:sha(JSON.stringify(entries))};
}
function baseline(key,arm){
  const name=`${arm}-${key}-first`,first=read(name+'.json');
  assert.equal(first.arm,arm); assert.equal(first.stage,'first'); assert.equal(first.key,key);
  assert.equal(first.input,plan.cases[key].input); assert.equal(first.locked,locked);
  assert.equal(first.dataDir,`data/studio-freedom-${arm}-${key}`); assert.match(first.id,/^p_\d{8}_[a-z0-9]+$/);
  assert.equal(first.status,'prototype'); assert.ok(first.finished&&first.readyMs&&!first.cut&&!first.unknown&&!first.failures.length);
  assert.deepEqual(first.limits,plan.limits);
  const source=file('../../../code/'+first.dataDir);
  assert.deepEqual(fs.readdirSync(source),['projects']); assert.deepEqual(fs.readdirSync(path.join(source,'projects')),[first.id]);
  const files=fs.readdirSync(file('.')).filter(n=>n.startsWith(name+'.')||n.startsWith(name+'-')).sort();
  return {first,source,initial:{receipts:Object.fromEntries(files.map(n=>[n,hash(file(n))])),project:digest(source)}};
}
// The key passed to common.studio only selects the isolated data directory. Keep the original key for plan and measure.
async function openCopy(key,arm){ return arm==='old'?studio('old',key,true):studio('new',key,true); }
export async function start(browser,key,arm='old'){
  assert.ok(arm==='old'&&['N','L'].includes(key)&&process.env.AISEP_OLD_ROOT||arm==='new'&&key==='L');
  const {first,source,initial}=baseline(key,arm), id=first.id, stem=`${arm}-${key}-check`;
  assert.equal(browser.version(),first.browser);
  assert.ok(!fs.readdirSync(file('.')).some(n=>n.startsWith(stem)||n.startsWith(`${arm}-${key}-change`)), 'Existing evidence, do not repeat');
  const copyKey=key+'-check-'+id, copy=source+'-check-'+id;
  if(fs.existsSync(copy))assert.ok(arm==='new'&&key==='L'&&id==='p_20261215_a6d833','Unexpected isolated copy');
  if(!fs.existsSync(copy))fs.cpSync(source,copy,{recursive:true,force:false,errorOnExist:true});
  assert.deepEqual(digest(copy),initial.project);
  const a=await openCopy(copyKey,arm), {app,model}=a;
  assert.equal(app.dataRoot,copy); assert.notEqual(app.dataRoot,source);
  const page=await browser.newPage({viewport,serviceWorkers:'block'}); page.setDefaultTimeout(5500);
  const root=page.locator('.studio-bp:visible').first();
  const record={arm,key,stage:'check',locked,id,first:first.dataDir,dataDir:a.dataDir,initial,copyInitiallyIdentical:true,
    started:stamp(),browser:browser.version(),viewport,method:'Playwright desktop Chrome, mouse clicks and keyboard. Scripted trial, no human approval.',
    test:plan.cases[key].test,steps:[],requests:[],blocked:[],errors:[],failures:[],buildsBefore:app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length};
  const base=`/api/projects/${id}/requirement-space`, trial=base+'/trials', chat=base+'/conversation';
  const x={a,page,root,key,record,id,stem,chat,trial,mode:'check',allow:null,active:null,posted:0,adopted:0,modelChats:0,
    save(){write(stem+'.json',record)},
    builds(){return app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length},
    integrity(){return JSON.stringify(baseline(key,arm).initial)===JSON.stringify(initial)}};
  const ctx=new AsyncLocalStorage();
  app.server.prependListener('request',(req,res)=>{
    const token=req.method==='POST'&&req.url===chat&&x.pending;
    if(token){ x.pending=null; x.active=token; const end=()=>{if(x.active===token)x.active=null};res.once('finish',end);res.once('close',end); }
    ctx.enterWith(token||null);
  });
  const authorized=()=>x.mode==='change'&&x.active&&ctx.getStore()===x.active;
  const deny=method=>{record.blocked.push({at:stamp(),mode:x.mode,method});x.save();throw Error('Model call outside measured change blocked')};
  const chatImpl=model.chat.bind(model);
  model.chat=async(...args)=>{ if(!authorized())return deny('model.chat');x.modelChats++;return chatImpl(...args) };
  model.chatStream=async()=>deny('model.chatStream'); model.config.fetchImpl=async()=>deny('fetch');
  x.guardMeasured=()=>{
    const measured=model.config.fetchImpl;
    model.config.fetchImpl=async(...args)=>authorized()?measured(...args):deny('fetch');
  };
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),p=url.pathname,method=req.method();
    if(url.origin===app.baseUrl){
      if(method==='GET'||method==='HEAD')return route.continue();
      if(method==='POST'&&(p===trial||p===chat)){
        const b=req.postDataJSON();
        if(p===trial&&['query','command','role','persona'].includes(b.kind))return route.continue();
        if(p===chat&&x.allow==='change'&&x.posted===0&&b.text===plan.cases[key].change&&['requirements','feedback'].includes(b.intent)){
          x.allow=null; x.posted++; x.pending={id:b.requestId}; return route.continue();
        }
        if(p===chat&&x.allow==='adopt'&&x.adopted===0&&b.intent==='adopt'&&b.candidateId&&b.candidateId===x.candidate){
          x.allow=null; x.adopted++; return route.continue();
        }
      }
    }
    record.blocked.push({at:stamp(),mode:x.mode,method,path:url.origin===app.baseUrl?p:'external'}); x.save();return route.abort();
  });
  page.on('pageerror',e=>record.errors.push({at:stamp(),name:e.name}));
  page.on('response',res=>{
    const req=res.request(),p=new URL(res.url()).pathname;
    if(p!==trial&&!(p===chat&&req.method()==='POST'))return;
    const b=req.method()==='POST'?req.postDataJSON():{};
    const item={at:stamp(),mode:x.mode,method:req.method(),path:p===trial?'trials':'conversation',http:res.status(),
      kind:b.kind||b.intent,action:b.actionId||b.queryId,role:b.roleId,requestId:b.requestId};
    record.requests.push(item);
    if(p===trial)void res.json().then(d=>{
      item.revision=d.revision; item.working=d.working?.revision;item.linked=Boolean(d.linkedRecords);item.trialRole=d.roleId;
      if(b.kind){item.outcome=d.last?.status; item.code=d.error?.code||d.code;}
    }).catch(()=>{});
  });
  x.save();
  try{
    await page.goto(`${app.baseUrl}/?lang=zh-CN&project=${id}`);
    await ready(x); assert.equal(new URL(page.url()).searchParams.get('project'),id);
    assert.ok((await page.locator('body').innerText()).includes(first.input));
    await snap(x,'initial');return x;
  }catch(err){await page.close();await app.close();throw err;}
}
export async function ready(x){
  await x.page.locator('.studio-bp[aria-busy=false]:visible').first().waitFor();
  await x.page.waitForTimeout(150);
  await x.page.locator('.studio-bp[aria-busy=false]:visible').first().waitFor();
}
export async function snap(x,step,body=false){
  const name=`${x.record.arm}-${x.key}-${x.mode==='check'?'check':'change'}-${step}.png`;
  assert.ok(!fs.existsSync(file(name)));
  const text=await (body?x.page.locator('body'):x.root).innerText();
  const png=await x.page.screenshot({path:file(name)});
  x.record.steps.push({step,mode:x.mode,at:stamp(),screenshot:name,sha256:sha(png),text});x.save();return text;
}
export async function click(x,locator){await locator.click();await ready(x)}
export async function type(x,locator,text){
  await locator.click();await x.page.keyboard.press('Control+a');
  if(!text)await x.page.keyboard.press('Backspace');
  else await x.page.keyboard.type(text,{delay:35});
  assert.equal(await locator.inputValue(),text);
}
export async function tree(x){console.log(await x.root.ariaSnapshot())}
export async function enterRow(x,values,step){
  const form=x.root.locator('form:visible'),inputs=form.locator('input:visible,textarea:visible');
  assert.equal(await form.count(),1);
  assert.equal(await inputs.count(),values.length,'Unexpected number of inputs');
  const types=await inputs.evaluateAll(items=>items.map(el=>({name:el.name,type:el.type,min:el.min,step:el.step,required:el.required})));
  for(const [i,value] of values.entries())await type(x,inputs.nth(i),value);
  await snap(x,step+'-input');
  const op={step,fields:types,values};(x.record.entries??=[]).push(op);x.save();
  const begin=x.record.requests.length;
  await click(x,form.locator('button[type=submit]'));
  await x.page.waitForTimeout(200);
  await ready(x);
  await snap(x,step+'-result');
  const trial=x.record.requests.slice(begin).filter(r=>r.kind==='command');
  op.outcome=trial[0]?.outcome??'no command receipt';x.save();
  assert.equal(trial.length,1,'No single command delivered by UI, inspect the result screen');
  assert.equal(op.outcome,'allowed','Trial action rejected');
}
export async function reload(x){
  await x.page.reload(); await ready(x);
  assert.equal(new URL(x.page.url()).searchParams.get('project'),x.id);
  await x.page.waitForTimeout(300);await ready(x);
}
export async function roles(x){
  const select=x.root.getByRole('combobox',{name:'试用角色'});
  const r=await select.evaluate(el=>({selected:el.selectedOptions[0]?.textContent,options:Array.from(el.options,o=>o.textContent)}));
  (x.record.roles??=[]).push({mode:x.mode,...r}); x.save();return r;
}
export const button=(x,name)=>x.root.getByRole('button',{name,exact:true});
export async function readGrid(x){
  return x.root.locator('table:visible').evaluate(t=>({head:Array.from(t.querySelectorAll('th'),c=>c.innerText.trim()),
    rows:Array.from(t.querySelectorAll('tbody tr'),row=>Array.from(row.cells,c=>c.innerText.trim()))}));
}
export function firstVerdict(x,ok,remarks){
  const r=x.record;
  assert.equal(x.mode,'check');assert.equal(x.posted,0);assert.equal(x.a.model.clients.size,0);
  r.nonChangeModelCalls=x.modelChats;r.firstBuilds=x.builds();r.originalUnchanged=x.integrity();
  r.corePassed=ok&&r.nonChangeModelCalls===0&&r.originalUnchanged&&!r.firstBuilds&&!r.blocked.length;
  r.firstFinding=remarks;r.firstChecked=stamp();
  if(!r.corePassed){r.failures.push(remarks);r.change={attempted:false,reason:'First core action failed'};}
  x.save(); return r.corePassed;
}
export async function verifyN(x){
  assert.equal(x.key,'N');const r=x.record;
  assert.ok(r.steps[0].text.includes('暂无记录'));assert.deepEqual(r.entries.map(e=>Array.from(e.values)),[['显影液','-1.25'],['定影液','0']]);
  const captures=[];
  for(const stage of ['before-reload','after-reload']){
    if(stage==='after-reload')await reload(x);
    await snap(x,stage);captures.push(await readGrid(x));
  }
  r.readings=captures;
  const ok=captures.every(g=>g.rows.length===2&&r.entries.every(e=>e.outcome==='allowed'&&g.rows.some(row=>row[0]===e.values[0]&&row[1]===e.values[1])));
  return firstVerdict(x,ok,ok?'两笔原值在各自药液名下，刷新前后一致。温度框为文本输入，只核验指定样本，未证明数值类型或非数值拦截。':'显示的药液、温度或刷新结果不符，见 readings。');
}
// The normal linked-records presentation. Only the selected booth detail counts, not history or action receipts.
export async function inspectBooths(x,stage){
  const cards=[];
  if(await button(x,'← 返回列表').isVisible())await click(x,button(x,'← 返回列表'));
  const rows=x.root.locator('.lr-row');const list=await rows.allInnerTexts();
  await snap(x,stage+'-list');
  for(const [hall,expected,suffix] of [['东厅',['春','夏'],'east'],['西厅',['秋'],'west']]){
    const entry=rows.filter({has:x.page.getByText(hall,{exact:true})});
    await click(x,entry);await x.page.waitForTimeout(600);
    const detail=x.root.locator('.lr-body');
    const text=await detail.innerText(); const visibleTitles=text.match(/[春夏秋]/gu)||[];
    const ok=(await detail.getByRole('heading',{name:hall,exact:true}).count())===1&&
      visibleTitles.length===expected.length&&expected.every(t=>visibleTitles.includes(t));
    cards.push({hall,expected,visibleTitles,ok,text}); await snap(x,stage+'-'+suffix);
    await click(x,button(x,'← 返回列表'));
  }
  return {stage,list,cards,ok:list.length===2&&cards.every(c=>c.ok)};
}
export async function verifyL(x){
  assert.equal(x.key,'L');const r=x.record;
  assert.ok(r.steps[0].text.includes('共 0 条'));assert.deepEqual(r.entries.map(e=>Array.from(e.values)),[['东厅'],['西厅'],['春'],['夏'],['秋']]);
  r.boothChecks=[await inspectBooths(x,'before-reload')];x.save();await reload(x);
  r.boothChecks.push(await inspectBooths(x,'after-reload'));
  const ok=r.entries.every(e=>e.outcome==='allowed')&&r.boothChecks.every(c=>c.ok);
  const details=r.boothChecks.flatMap(c=>c.cards.map(d=>`${c.stage} ${d.hall} 应见${d.expected.join('、')}，实际${d.visibleTitles.join('、')||'未显示作品'}`));
  return firstVerdict(x,ok,details.join('。'));
}
export async function change(x){
  const {key,a,page,record:r,id}=x;
  assert.ok(r.corePassed && r.firstChecked && x.mode==='check' && x.integrity() && x.builds()===0);
  assert.equal(x.posted,0);assert.equal(x.modelChats,0);assert.equal(a.model.clients.size,0);assert.equal(r.blocked.length,0);
  const composer=page.locator('#hci-conversation-form');
  const box=composer.locator('textarea[name=message]');assert.equal(await box.inputValue(),'');
  await type(x,box,plan.cases[key].change);
  const send=composer.locator('button[type=submit]');await send.waitFor();assert.ok(await send.isEnabled());
  assert.ok(['requirements','feedback'].includes(await composer.locator('[name=intent]').inputValue()));
  await snap(x,'change-input',true);
  assert.equal(a.model.clients.size,0);
  const m=r.arm==='old'?measure({arm:'old',key,stage:'change',...a}):measure({arm:'new',key,stage:'change',...a});
  const {s,save,finish,elapsed,label}=m; x.measure=m; x.guardMeasured();
  Object.assign(s,{id,browser:page.context().browser().version(),check:x.stem+'.json',source:'Original Studio conversation form on independent experiment copy',humanApproval:false,clientsAtStart:a.model.clients.size});
  r.change={attempted:true,receipt:label+'.json'};x.mode='change';x.allow='change';x.save();save();
  try{
    const waiting=page.waitForResponse(res=>res.request().method()==='POST'&&new URL(res.url()).pathname===x.chat,{timeout:510000});
    const [res]=await Promise.all([waiting,send.click()]);
    const d=await res.json(),turn=d.turn,b=res.request().postDataJSON();
    s.responseMs=elapsed();x.mode='review';
    assert.equal(b.text,s.input);assert.equal(x.posted,1);
    Object.assign(s,{requestId:b.requestId,intent:b.intent,http:res.status(),status:turn?.status,prompt:turn?.result?.meta?.promptVersion,
      error:typeof d.error==='string'&&/^[A-Z_]+$/.test(d.error)?d.error:turn?.result?.code,questions:turn?.result?.intake?.questions??[],builds:x.builds(),
      posts:x.posted,modelChats:x.modelChats,modelCalls:s.events.length});
    if(s.status==='candidate')x.candidate=turn.requestId;
    save();await page.waitForFunction(()=>!document.querySelector('#hci-conversation-form textarea[name=message]')?.value,{},{timeout:10000}).catch(()=>{});
    if(s.status==='prototype'){await ready(x);s.readyMs=elapsed()}
    if(s.status==='candidate'){
      const adopt=page.getByRole('button',{name:'采用修改',exact:true});
      await adopt.waitFor({timeout:4500}).catch(()=>{});
      if(await adopt.isVisible())s.candidateMs=elapsed();
    }
    await page.waitForTimeout(380);s.screen=await page.locator('body').innerText();
    await page.screenshot({path:file(label+'.png')});
    r.change.status=s.status;r.change.modelCalls=s.events.length;r.change.total=s.total;r.change.cut=s.cut;r.change.unknown=s.unknown;
    r.change.withinBudget=!s.cut&&!s.unknown&&s.total<=plan.limits.estimatedTokens&&s.events.length<=plan.limits.requests&&s.responseMs<=plan.limits.seconds*1000;
    r.change.eligibleForInspection=r.change.withinBudget&&['prototype','candidate'].includes(s.status);
    x.save();
  }catch(err){s.failures.push([err.name,err.code,'Change UI receipt failed']);throw err}
  finally{x.mode='review';x.allow=null;x.pending=null;finish()}
}
// Supplementary reads use the same trial controls. They cannot satisfy the one-click booth test.
export function noteBoothQueries(x,east,west){
  const rows1=east.rows.map(row=>row.slice(0,2)), rows2=west.rows.map(row=>row.slice(0,2));
  const matches=JSON.stringify(rows1)===JSON.stringify([['1','春'],['1','夏']])&&JSON.stringify(rows2)===JSON.stringify([['2','秋']]);
  x.record.supplement={route:['试用选项','查看全部操作','List registered book fair booths','查看第 1 条记录',
      'Participating works for the selected booth','查看记录','Booth Id = 1','查看记录','刷新','Booth Id = 2','查看记录'],
    data: {'东厅':east,'西厅':west},matches,
    finding:matches?'浏览器刷新后展开全部操作，手输展位编号 1 和 2，分别查到春、夏和秋。点击展位详情只显示展位及登记作品入口，手动查询不满足点击展位看作品的条件。':'核对查询结果与截图。'};
  x.save();
}
export async function noteClarification(x){
  const {record:r,measure:{s}}=x;assert.equal(s.status,'clarification');
  const log=path.join(x.a.app.dataRoot,'projects',x.id,'dsl','requirement-space','conversation.json');
  const turns=JSON.parse(fs.readFileSync(log,'utf8')).turns.filter(t=>t.requestId===s.requestId);
  assert.equal(turns.length,1);assert.equal(turns[0].text,s.input);
  const c=turns[0].result.clarification;
  const after=await readGrid(x);
  const form=r.steps.find(item=>item.mode==='review'&&item.step==='entry-form');
  const logText=await x.page.locator('#hci-conversation').innerText();
  const prompt=logText.split(s.input).at(-1).split('消息')[0].trim();
  const prior=r.readings[1];
  Object.assign(r.change,{pass:false,posts:x.posted,modelChats:x.modelChats,elapsedToResponseMs:s.responseMs,
    replyAfterReload:prompt,clarificationCode:c.code,candidates:c.candidates.length,
    afterReload:after,originalTableRetained:JSON.stringify(after)===JSON.stringify(prior),
    noteColumnVisible:after.head.some(t=>/备注|notes?|remarks?/i.test(t)),noteOnEntryForm:/备注|notes?|remarks?/i.test(form.text),
    reason:'变更停在修改对象澄清，没有形成新版。未补答或重发。无备注栏，未提交漂洗液 2.75 和试样，不能验证旧行备注空白。',
    receiptSha256:hash(file(x.measure.label+'.json')),screenshotSha256:hash(file(x.measure.label+'.png'))});
  x.save();
}
export async function finishTrial(x){
  const r=x.record;
  r.builds=x.builds();r.adoptions=x.adopted;r.humanApproval=false;r.chatPosts=x.posted;
  r.modelClients=x.a.model.clients.size;r.modelChats=x.modelChats;
  r.modelCalls=x.measure?.s.events.length??0;r.tokens=x.measure?.s.total??0;
  r.permissionScope??='原话无角色限制，仅核对可选试用角色和该身份下的实际操作。未加设身份或越权样本。';
  r.pass=r.corePassed;r.firstPass=r.corePassed;r.changePass=r.change.attempted?r.change.pass:null;
  r.firstStatus=r.corePassed?'pass':'fail';r.changeStatus=r.change.attempted?r.change.status:'skipped';
  r.finished=stamp();r.originalUnchanged=x.integrity();assert.equal(r.nonChangeModelCalls,0);
  await x.page.close();await x.a.app.close();r.copyFinal=digest(x.a.app.dataRoot);
  r.originalUnchanged=x.integrity();x.save();
  assert.equal(r.builds,0);assert.ok(r.originalUnchanged);assert.equal(r.blocked.length,0);
  console.log(x.key,r.firstStatus,r.changeStatus,r.modelCalls,r.builds,r.originalUnchanged);
}
// Named exports mirror the interactive steps. Importing this file and --verify never launch a server or submit a change.
// Use only on an untested independent first-round copy. Check first, then explicitly call change(x) only after success.
export async function oldFirst(x){
  assert.equal(x.record.arm,'old');assert.equal(x.record.steps.length,1);
  await roles(x);
  if(x.key==='N'){
    await click(x,button(x,'Record darkroom temperature entry'));
    await enterRow(x,['显影液','-1.25'],'developer');await enterRow(x,['定影液','0'],'fixer');
    await click(x,button(x,'Read darkroom temperature entries'));
    return verifyN(x);
  }
  const go=label=>click(x,button(x,label));
  for(const [hall,id] of [['东厅','east'],['西厅','west']]){
    await go('Register book-fair booth');await enterRow(x,[hall],id);
  }
  for(const [hall,works] of [['东厅',[['春','spring'],['夏','summer']]],['西厅',[['秋','autumn']]]]){
    await go(hall);
    for(const [title,id] of works){
      await go('Register a participating work for a booth');
      assert.equal(await x.root.locator('.lr-context').innerText(),hall);await enterRow(x,[title],id);
    }
    await go('← 返回列表');
  }
  return verifyL(x);
}
export async function diagnosticOldL(x){
  assert.equal(x.key,'L');assert.equal(x.record.arm,'old');assert.equal(x.record.corePassed,false);
  const go=label=>click(x,button(x,label));
  await go('试用选项');await go('查看全部操作');await snap(x,'all-booths');
  const boothList=await readGrid(x);const results=[];
  await go('查看第 1 条记录');await snap(x,'all-east-detail');
  await go('Participating works for the selected booth');await go('查看记录');
  for(const hall of ['东厅','西厅']){
    const [id]=boothList.rows.find(row=>row[1]===hall);
    if(results.length)await go('刷新');
    await type(x,x.root.getByRole('spinbutton',{name:'Booth Id'}),id);await snap(x,`query-${id}-input`);
    await go('查看记录');await snap(x,`query-${id}-result`);results.push(await readGrid(x));
  }
  noteBoothQueries(x,...results);
}
export async function selectTrialRole(x,label){
  const input=x.root.getByRole('combobox',{name:'试用角色'});
  const options=await input.locator('option').allTextContents();const idx=options.indexOf(label);
  assert.ok(idx>=0,'Missing role');
  await input.click();await x.page.keyboard.press(idx===options.length-1?'End':'Home');
  if(idx<options.length-1)for(let i=0;i<idx;i++)await x.page.keyboard.press('ArrowDown');
  await x.page.keyboard.press('Enter');await ready(x);await x.page.waitForTimeout(370);await ready(x);
  const role=await roles(x);assert.equal(role.selected,label);return role;
}
export function verifyEvidence(arm,key){
  assert.ok(arm==='old'&&['N','L'].includes(key)||arm==='new'&&key==='L');
  const prefix=arm+'-'+key,r=read(prefix+'-check.json'),{initial,first}=baseline(key,arm);
  assert.equal(r.arm,arm);assert.equal(r.key,key);assert.equal(r.id,first.id);assert.equal(r.locked,locked);
  assert.ok(r.finished&&r.firstChecked&&r.originalUnchanged&&r.copyInitiallyIdentical);
  assert.equal(r.browser,first.browser);assert.deepEqual(r.initial,initial);
  assert.equal(r.dataDir,first.dataDir+'-check-'+first.id);
  assert.deepEqual(r.copyFinal,digest(file('../../../code/'+r.dataDir)));
  assert.equal(r.adoptions,0);assert.equal(r.builds,0);assert.equal(r.humanApproval,false);
  assert.deepEqual(r.blocked,[]);assert.deepEqual(r.errors,[]);assert.equal(r.nonChangeModelCalls,0);
  assert.equal(r.modelChats,0);assert.equal(r.modelClients,0);assert.equal(r.modelCalls,0);assert.equal(r.tokens,0);
  const shots=new Set();
  for(const s of r.steps){
    assert.ok(s.screenshot.startsWith(prefix+'-')&&path.basename(s.screenshot)===s.screenshot);
    assert.equal(hash(file(s.screenshot)),s.sha256);shots.add(s.screenshot);
  }
  assert.equal(shots.size,r.steps.length);
  assert.equal(r.requests.filter(q=>q.path==='conversation').length,r.chatPosts);
  assert.ok(r.requests.every(q=>q.http===200));
  assert.equal(r.firstPass,r.corePassed);assert.equal(r.firstPass,key==='N');
  assert.equal(r.requests.filter(q=>q.kind==='command'&&q.outcome==='allowed').length,key==='N'?2:5);
  if(key==='N'){
    assert.equal(r.chatPosts,1);assert.equal(r.changePass,false);
    const c=read('old-N-change.json');assert.equal(c.input,plan.cases.N.change);assert.deepEqual(c.limits,plan.limits);
    assert.equal(c.id,r.id);assert.equal(c.dataDir,r.dataDir);assert.equal(c.locked,r.locked);assert.equal(c.stage,'change');
    assert.equal(c.status,'clarification');assert.equal(c.posts,1);assert.equal(c.clientsAtStart,0);
    assert.equal(c.events.length,0);assert.equal(c.total,0);assert.equal(c.unknown,0);assert.ok(!c.cut&&c.finished);
    assert.equal(c.requestId,r.requests.find(q=>q.path==='conversation').requestId);
    assert.equal(r.change.clarificationCode,'FEEDBACK_TARGET_REQUIRED');assert.equal(r.change.candidates,0);
    assert.ok(r.change.originalTableRetained&&!r.change.noteColumnVisible&&!r.change.noteOnEntryForm);
    for(const g of [...r.readings,r.change.afterReload])assert.deepEqual(g.rows.map(cells=>cells.slice(0,2)),[['显影液','-1.25'],['定影液','0']]);
    assert.equal(hash(file('old-N-change.json')),r.change.receiptSha256);assert.equal(hash(file('old-N-change.png')),r.change.screenshotSha256);
    shots.add('old-N-change.png');
  }else{
    assert.equal(r.chatPosts,0);assert.equal(r.change.attempted,false);assert.equal(r.changePass,null);
    assert.ok(!fs.existsSync(file(prefix+'-change.json')));
    if(arm==='old'){
      assert.deepEqual(r.entries.map(e=>e.values[0]),['东厅','西厅','春','夏','秋']);
      assert.equal(r.boothChecks.length,2);assert.ok(r.boothChecks.every(d=>d.cards.length===2&&d.cards.every(c=>c.visibleTitles.length===0)));
      assert.ok(r.supplement.matches);
      assert.deepEqual(r.supplement.data['东厅'].rows.map(row=>row.slice(0,2)),[['1','春'],['1','夏']]);
      assert.deepEqual(r.supplement.data['西厅'].rows.map(row=>row.slice(0,2)),[['2','秋']]);
    }
  }
  return {prefix,first:r.firstStatus,change:r.changeStatus,shots:shots.size,blocked:r.blocked.length,modelCalls:r.modelCalls,builds:r.builds,originalUnchanged:true};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  assert.equal(process.argv[2],'--verify','Read-only usage: node old-check.mjs --verify');
  for(const key of ['N','L'])console.log(verifyEvidence('old',key));
}
