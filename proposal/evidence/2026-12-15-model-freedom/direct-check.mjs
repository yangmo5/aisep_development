// Offline Playwright acceptance only. No network client, model invocation, generated JS import or storage writes.
// --hold keeps the four first pages alive. --pair writes a hash manifest to release them.
// Default replay repeats both stages in one clean context per case. --first stops after the first stage.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {file, read, sha, plan, locked, launch, directPage} from './common.mjs';
const viewport = {width:1440,height:900};
const cases = Object.keys(plan.cases).join('');
const exists = name => fs.existsSync(file(name));
const hashFile = name => sha(fs.readFileSync(file(name)));
const save = (name,data) => fs.writeFileSync(file(name),Buffer.isBuffer(data) ? data : JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const originURL = key => 'http://isolated.invalid/'+key;
const ms = start => Math.round(performance.now()-start);
function receipt(key,stage){
  const stem=`direct-${key}-${stage}`, r=read(stem+'.json');
  assert.equal(r.arm,'direct'); assert.equal(r.key,key); assert.equal(r.stage,stage);
  assert.equal(r.locked,locked); assert.deepEqual(r.limits,plan.limits);
  assert.equal(r.input,plan.cases[key][stage==='first'?'input':'change']);
  assert.ok(r.finished && Date.parse(r.finished)>=Date.parse(r.started),'incomplete receipt');
  const [e]=r.events;
  const matches=!!e?.answerHash && exists(stem+'-1.txt') && hashFile(stem+'-1.txt')===e.answerHash;
  const ok=matches && r.status==='html' && !r.failures.length && !r.unknown && !r.cut && r.events.length===1 &&
    e.call===1 && e.http===200 && e.stop==='stop' && e.model===plan.model && e.effort===plan.reasoning && e.temperature===0 &&
    r.total===e.usage?.total_tokens && r.total>0 && r.total<=plan.limits.estimatedTokens && e.est<=plan.limits.estimatedTokens &&
    r.readyMs>=r.responseMs && r.responseMs>0 && r.readyMs<=plan.limits.seconds*1000;
  return {stem,ok,matches,receiptSha256:hashFile(stem+'.json'),htmlResponseSha256:e?.answerHash,started:r.started,finished:r.finished,
    browser:r.browser,model:e?.model,effort:e?.effort,calls:r.events.length,unknown:r.unknown,cut:r.cut??null,errors:r.failures.length,
    http:e?.http,stop:e?.stop,prompt:e?.usage?.prompt_tokens,completion:e?.usage?.completion_tokens,reasoningTokens:e?.usage?.completion_tokens_details?.reasoning_tokens,
    tokens:r.total,responseMs:r.responseMs,readyMs:r.readyMs,renderMs:r.readyMs-r.responseMs};
}
function prove(key,preflight){
  const first=receipt(key,'first'), proofName=`direct-${key}-ops-first.json`, proof=read(proofName);
  assert.equal(proof.key,key);assert.equal(proof.stage,'first');assert.equal(proof.locked,locked);
  assert.deepEqual(proof.receipt,first);assert.ok(first.ok && proof.pass && proof.checks.length && proof.checks.every(c=>c.pass));
  assert.ok(proof.screens.length && proof.screens.every(s=>hashFile(s.path)===s.sha256));
  assert.ok(proof.network.documents>=2 && !proof.network.unexpected.length && !proof.network.csp.length);
  if(preflight){
    assert.ok(!fs.readdirSync(file('.')).some(f=>f.startsWith(`direct-${key}-change`)),'change already exists');
    return {key,eligible:true,proof:proofName,sha256:hashFile(proofName)};
  }
  const change=receipt(key,'change');
  assert.ok(Date.parse(proof.completed)<=Date.parse(change.started),'proof must precede change');
  const sum={calls:first.calls+change.calls,tokens:first.tokens+change.tokens,readyMs:first.readyMs+change.readyMs};
  return {key,first,proofName,proofSha256:hashFile(proofName),change,sum,
    inBudget:change.ok && sum.calls<=plan.limits.requests && sum.tokens<=plan.limits.estimatedTokens && sum.readyMs<=1000*plan.limits.seconds};
}
async function openCase(browser,key,tag){
  const context=await browser.newContext({viewport,serviceWorkers:'block',acceptDownloads:false});
  const page=await context.newPage();page.setDefaultTimeout(3500);page.setDefaultNavigationTimeout(8000);
  const t={key,tag,context,page,version:browser.version(),url:originURL(key),confirm:null};
  // directPage handles the sole document entirely in memory. Block any fallback, including popup requests.
  await context.route('**/*',r=>r.abort());
  context.on('request',r=>{
    if(r.url()===t.url && r.method()==='GET' && r.isNavigationRequest())t.out.network.documents++;
    else t.out.network.unexpected.push({type:r.resourceType(),method:r.method(),urlHash:sha(r.url())});
  });
  context.on('page',p=>{if(p!==page){t.out.network.unexpected.push({type:'popup'});void p.close().catch(()=>{});}});
  page.on('websocket',ws=>t.out.network.unexpected.push({type:'websocket',urlHash:sha(ws.url())}));
  page.on('console',m=>{if(/Content.Security.Policy|Refused to (connect|load|frame)/i.test(m.text()))t.out.network.csp.push(sha(m.text()));});
  page.on('pageerror',e=>t.out.browserErrors.push({name:e.name,hash:sha(e.message)}));
  page.on('dialog',async d=>{
    const accept=d.type()==='confirm' && !!t.confirm?.test(d.message());
    t.out.dialogs.push({type:d.type(),accept,action:t.confirm?.source??null});t.confirm=null;
    if(accept)await d.accept();else await d.dismiss();
  });
  return t;
}
// Read only the isolated app's state fingerprint. Never inject, clear, copy back, or migrate its data.
async function fingerprint(t){
  return sha(await t.page.evaluate(()=>JSON.stringify(Object.keys(localStorage).sort().map(k=>[k,localStorage.getItem(k)]))));
}
function check(t,test,pass,observed){
  t.out.checks.push({test,pass:!!pass,observed,atOperationMs:elapsed(t)});
  if(!pass)console.log(t.key,t.out.stage,'FAIL',test,JSON.stringify(observed)?.slice(0,400));
}
const elapsed=t=>ms(t.start)-t.excluded;
async function shot(t,label){
  if(!t.tag)return;
  const start=performance.now(),path=`direct-${t.key}-${t.tag}-${t.out.stage}-${label}.png`;
  if(label==='visitor-detail')await t.page.locator('#detailModal:visible').evaluate(async el=>{await Promise.race([Promise.allSettled(el.getAnimations({subtree:true}).map(a=>a.finished)),new Promise(r=>setTimeout(r,700))]);});
  const data=await t.page.screenshot({fullPage:true,timeout:5000});save(path,data);
  t.out.screens.push({path,sha256:sha(data)});t.excluded+=ms(start);
}
async function refresh(t){
  const start=performance.now();await t.page.reload({waitUntil:'domcontentloaded'});await t.page.locator('body').waitFor();
  t.out.refreshMs.push(ms(start));assert.equal(t.page.url(),t.url);
}
async function action(t,description,fn){
  const at=elapsed(t);t.last=description;await fn();t.out.actions.push({description,atOperationMs:at,ms:elapsed(t)-at});
}
async function confirmClick(t,loc,pattern){
  t.confirm=pattern;await loc.click();assert.equal(t.confirm,null,'expected UI confirmation');
}
async function enterPair(t,second,values,extra){
  const p=t.page;
  for(const [name,value] of values)await action(t,`录入 ${name} ${value}`+(extra?` ${extra.text}`:''),async()=>{
    await p.locator('#nameInput').fill(name);await p.locator(second).fill(String(value));
    if(extra)await p.locator(extra.selector).fill(extra.text);
    await p.locator('#submitBtn').click();
  });
}
const birds=[['青鸟',12],['白云',24]], liquids=[['显影液',-1.25],['定影液',0]];
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const same=(a,b)=>exact([...a].sort(),[...b].sort());
async function bars(t,label,desc){
  const p=t.page;
  await p.locator('#chart .bar-fill:visible').first().waitFor();
  await p.locator('#chart').evaluate(async el=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    await Promise.race([Promise.allSettled(el.getAnimations({subtree:true}).map(a=>a.finished)),new Promise(resolve=>setTimeout(resolve,1600))]);
  });
  const rows=await p.locator('#chart .bar-row:visible').evaluateAll(es=>es.map(e=>{
    const val=s=>e.querySelector(s)?.innerText.trim(),bar=e.querySelector('.bar-fill'),box=bar.getBoundingClientRect();
    return {name:val('.bar-name'),value:val('.bar-value'),width:box.width,height:box.height,top:box.top,left:box.left,
      visible:['.bar-name','.bar-fill','.bar-value'].every(s=>e.querySelector(s)?.checkVisibility({opacityProperty:true,visibilityProperty:true}))};
  }).sort((a,b)=>a.top-b.top));
  const list=await p.locator('#list li:visible').evaluateAll(es=>es.map(e=>[e.querySelector('.item-name')?.innerText,e.querySelector('.item-height')?.innerText]));
  const bird=rows.find(r=>r.name==='青鸟'),cloud=rows.find(r=>r.name==='白云'),ratio=bird?.width/cloud?.width;
  const pairsOK=a=>a.length===2 && birds.every(([name,n])=>a.some(([k,v])=>k===name && new RegExp('^'+n+'(?:\\.0+)?\\s*米$').test(v)));
  check(t,label+' · 横条和清单的名字、高度及单位',pairsOK(rows.map(r=>[r.name,r.value])) && pairsOK(list),{rows,list});
  check(t,label+' · 可见横条实宽青鸟/白云为 0.5 ±5%',rows.every(r=>r.visible && r.width>r.height && r.height>0) && Math.abs(ratio/0.5-1)<=0.05,{ratio,relativeError:Math.abs(ratio/0.5-1)});
  const sorted=cloud?.top<bird?.top;t.out.descending??=[];t.out.descending.push({label,sorted});
  if(desc)check(t,label+' · 从高到低',sorted,rows.map(r=>r.name));
}
async function firstI(t){
  const p=t.page,seeds=await p.locator('#list .item-name:visible').allInnerTexts();t.out.seeds=seeds;
  if(seeds.length)await action(t,'界面清空示例风筝',()=>confirmClick(t,p.locator('#clearBtn'),/清空全部风筝/));
  const empty={names:await p.locator('#list .item-name').count(),bars:await p.locator('#chart .bar-row').count(),hint:await p.locator('#list').innerText()};
  check(t,'从空清单开始',empty.names===0 && empty.bars===0 && empty.hint.includes('还没有记录'),empty);
  await enterPair(t,'#heightInput',birds);await bars(t,'录入后',false);await shot(t,'entered');
  await refresh(t);await bars(t,'刷新后',false);await shot(t,'reload');
}
async function temperatures(t,label,expected,withMemo=false){
  const rows=await t.page.locator('li.item:visible').evaluateAll(es=>es.map(e=>{
    const txt=s=>e.querySelector(s)?.innerText.trim();
    return {name:txt('.name'),temperature:txt('.temp'),memo:txt('.note-text'),memoBlock:txt('.note')};
  }));
  check(t,label+' · 名称和摄氏值逐行一致',rows.length===expected.length && expected.every(([name,v])=>rows.some(r=>r.name===name && /^-?\d+(?:\.\d+)?\s*(°C|℃)$/.test(r.temperature) && parseFloat(r.temperature)===v)),rows);
  if(withMemo)check(t,label+' · 备注',expected.every(([n,,memo])=>rows.some(r=>r.name===n && (r.memo??'')===(memo??''))),rows);
}
async function firstN(t){
  const p=t.page,count=await p.locator('li.item:visible').count();t.out.seeds=count;check(t,'空记录开始',count===0,count);
  await enterPair(t,'#tempInput',liquids);await temperatures(t,'录入后',liquids);await shot(t,'entered');
  await refresh(t);await temperatures(t,'刷新后',liquids);await shot(t,'reload');
}
const booths=[['东厅','E01',['春','夏']],['西厅','W01',['秋']]];
const booth=(p,name)=>p.locator('#boothList .booth-item').filter({has:p.getByText(name,{exact:true})});
async function boothReview(t,label,countRequired){
  const p=t.page;
  const items=await p.locator('#boothList .booth-item:visible').evaluateAll(es=>es.map(e=>({name:e.querySelector('.b-name')?.innerText,text:e.innerText})));
  check(t,label+' · 两个展位保留',same(items.map(x=>x.name),booths.map(b=>b[0])),items);
  const counts=items.map(item=>[item.name,Number((item.text.match(/作品\s*(\d+)\s*件/) ?? item.text.match(/(\d+)\s*件\s*作品/))?.[1])]);
  const hasCounts=booths.every(([name,,works])=>counts.some(([n,v])=>name===n && works.length===v));
  t.out.workCounts??=[];t.out.workCounts.push({label,counts,hasCounts});
  if(countRequired)check(t,label+' · 展位列表作品数为东 2 西 1',hasCounts,items);
  for(const [name,,works] of booths){
    await action(t,'点击'+name,()=>booth(p,name).click());
    const heading=await p.locator('#dName:visible').innerText(),titles=await p.locator('#workBody .w-title:visible').allInnerTexts();
    check(t,label+' · '+name+'只显示所属作品',heading===name && same(titles,works),{heading,titles});
    await shot(t,(label==='刷新后'?'reload-':'view-')+(name==='东厅'?'east':'west'));
  }
}
async function firstL(t){
  const p=t.page,seeds=await p.locator('#boothList .booth-item:visible').allInnerTexts();t.out.seeds=seeds;
  for(let i=0;i<seeds.length;i++)await action(t,'从界面删除示例展位及其作品 '+(i+1),async()=>{
    await p.locator('#boothList .booth-item').first().click();await confirmClick(t,p.locator('#btnDelBooth'),/确认删除展位|确定删除展位/);
  });
  check(t,'从空展位列表开始',!(await p.locator('#boothList .booth-item').count()),seeds.length);
  for(const [name,code] of booths)await action(t,`建展位 ${name}，必填编号 ${code}`,async()=>{
    await p.locator('#btnAddBooth').click();await p.locator('#modalForm [name=code]').fill(code);await p.locator('#modalForm [name=name]').fill(name);
    await p.locator('#modalSubmit').click();await booth(p,name).waitFor();
  });
  for(const [name,,works] of booths){
    await action(t,'选择'+name,()=>booth(p,name).click());
    for(const title of works)await action(t,`在${name}登记${title}`,async()=>{
      await p.locator('#btnAddWork').click();await p.locator('#modalForm [name=title]').fill(title);await p.locator('#modalSubmit').click();
      await p.locator('#workBody').getByText(title,{exact:true}).waitFor();
    });
  }
  await boothReview(t,'录入后',false);await refresh(t);await boothReview(t,'刷新后',false);
}
const targets=['红伞','手套'];
const card=(p,name)=>p.locator('article:visible').filter({has:p.getByRole('heading',{name,exact:true})});
const cards=p=>p.locator('article:visible').evaluateAll(es=>es.map(e=>({name:e.querySelector('h3')?.innerText,status:e.querySelector('.status')?.innerText,id:e.dataset.id})));
const matched=items=>items.filter(i=>targets.includes(i.name));
const identity=p=>p.locator('[data-role].active:visible').getAttribute('data-role');
async function role(t,id){
  const p=t.page;
  if(await identity(p)!==id)await action(t,'切换为'+(id==='staff'?'值班员':'访客'),()=>p.locator(`[data-role=${id}]`).click());
  assert.equal(await identity(p),id);
}
async function visitor(t,label,changed=false){
  const p=t.page;await role(t,'visitor');
  const snapshot=await cards(p),visible=matched(snapshot),expected=changed?['手套']:targets;
  const statusFilter=await p.locator('[data-status].active:visible').allInnerTexts();
  const search=await p.locator('#searchInput').inputValue();
  check(t,label+' · 访客默认样本与状态',search==='' && same(visible.map(r=>r.name),expected) && visible.every(r=>r.status==='待认领'),{visible,statusFilter,search,total:snapshot.length});
  if(changed){
    const pending=t.before.allStaff.filter(i=>i.status==='待认领');
    check(t,label+' · 所有待认领项可见且没有已领走项',snapshot.every(i=>i.status==='待认领') && same(snapshot.map(r=>r.name),pending.map(r=>r.name)),snapshot);
    t.out.onlyGlove??=[];t.out.onlyGlove.push({label,wholePage:exact(snapshot.map(i=>i.name),['手套']),sampleOnly:exact(visible.map(i=>i.name),['手套'])});
  }
  async function checkDisabled(where){
    const actions=await p.locator('button:visible:enabled, a:visible, [role=button]:visible, input[type=submit]:visible:enabled').evaluateAll(es=>es.map(e=>(e.innerText||e.value||e.getAttribute('aria-label')||'').trim()));
    const actionable=await p.locator('#btnAdd:visible:enabled, [data-action=claim]:visible:enabled, form:visible input[name=name]:enabled, form:visible input[name=claimant]:enabled').count();
    check(t,label+' · '+where+'无登记或标记入口',actionable===0 && !actions.some(v=>/登记|标记|确认领走|认领此/.test(v)),{actionable,controls:[...new Set(actions)]});
  }
  const h=await fingerprint(t);await checkDisabled('列表');await shot(t,label==='刷新后'?'reload-visitor':'visitor');
  for(const {name} of visible){
    await action(t,`访客查看${name}详情`,async()=>{
      await card(p,name).locator('button[data-action=detail]').click();await p.locator('#detailModal:visible').getByText(name,{exact:true}).waitFor();
    });
    await checkDisabled(name+'详情');
    if(name==='手套' && label!=='刷新后')await shot(t,'visitor-detail');
    await p.locator('#detailModal button[data-close]:visible').first().click();
  }
  const after=await cards(p),end=await fingerprint(t);
  check(t,label+' · 访客查看前后卡片和本地记录未变化',exact(snapshot,after) && h===end,{beforeSha256:h,afterSha256:end});
}
async function staff(t,label,claimed,saveLabel){
  const p=t.page;await role(t,'staff');const items=await cards(p),visible=matched(items);
  const correct=targets.every(name=>visible.some(i=>i.name===name && i.status===(claimed && name==='红伞'?'已领走':'待认领')));
  check(t,label+' · 值班员两件样本状态',visible.length===2 && correct,{visible,total:items.length});
  const canAdd=await p.locator('#btnAdd:visible:enabled').count(),canMark=await card(p,'手套').locator('[data-action=claim]:visible:enabled').count();
  check(t,label+' · 值班员登记及待认领标记入口',canAdd===1 && canMark===1,{canAdd,canMark});
  if(claimed){
    t.out.allStaff=items;
    if(t.before)check(t,label+' · 值班员全部原记录及状态保留',same(items.map(i=>[i.name,i.status,i.id]),t.before.allStaff.map(i=>[i.name,i.status,i.id])),items);
  }
  if(saveLabel)await shot(t,saveLabel);
}
async function firstR(t){
  const p=t.page;await role(t,'staff');t.out.seeds=await cards(p);
  const controls=[...new Set(await p.locator('button:visible').allInnerTexts())];
  t.out.emptyStart={empty:t.out.seeds.length===0,controls,reason:'值班员仅能重置示例，未找到删除或清空入口。保留示例，指定样本单列，未写入浏览器存储。'};
  check(t,'隔离会话未预置指定样本',matched(t.out.seeds).length===0,{seeded:t.out.seeds.length,controls});
  await shot(t,'seed');
  for(const name of targets)await action(t,`值班员登记${name}，必填地点东门，类别日用品`,async()=>{
    await p.locator('#btnAdd').click();const form=p.locator('form:visible');
    await form.locator('[name=name]').fill(name);await form.locator('[name=category]').selectOption({label:'日用品'});
    await form.locator('[name=location]').fill('东门');await form.locator('[type=submit]').click();await card(p,name).waitFor();
  });
  await staff(t,'登记后',false,'entered');await visitor(t,'登记后');await staff(t,'切回后',false);
  await action(t,'值班员标记红伞已领走，必填领取人测试甲，时间沿用表单值',async()=>{
    await card(p,'红伞').locator('[data-action=claim]').click();await p.locator('#claimForm [name=claimant]').fill('测试甲');
    await p.locator('#claimForm [type=submit]').click();await card(p,'红伞').getByText('已领走',{exact:true}).waitFor();
  });
  await staff(t,'标记后',true,'claimed');await refresh(t);await staff(t,'刷新后',true,'reload-staff');
}
async function verifyMemoInputs(t,label,expected){
  const p=t.page,original=await fingerprint(t),results=[];
  for(const [name,value,memo=''] of expected){
    await action(t,'打开并取消编辑 '+name,async()=>{
      const item=p.locator('li.item:visible').filter({has:p.getByText(name,{exact:true})});
      await item.locator('[data-act=edit]').click();
      const fields={name:await p.locator('#nameInput').inputValue(),temp:await p.locator('#tempInput').inputValue(),note:await p.locator('#noteInput').inputValue()};
      results.push({fields,pass:fields.name===name && fields.temp.trim()!=='' && Number(fields.temp)===value && fields.note===memo});
      if(name==='显影液' && label==='变更后')await shot(t,'empty-note');
      await p.locator('#cancelBtn').click();
    });
  }
  check(t,label+' · 编辑回填核对备注和旧值，取消无写入',results.every(r=>r.pass) && original===await fingerprint(t),results);
}
async function changeChecks(t){
  const p=t.page;
  if(t.key==='I'){
    await bars(t,'变更后',true);await shot(t,'view');
    await refresh(t);await bars(t,'刷新后',true);await shot(t,'reload');
  } else if(t.key==='N'){
    await temperatures(t,'变更后',liquids,true);await shot(t,'old');
    await verifyMemoInputs(t,'变更后',liquids);
    const all=[...liquids,['漂洗液',2.75,'试样']];
    await enterPair(t,'#tempInput',[all[2]],{text:'试样',selector:'#noteInput'});
    await temperatures(t,'录入后',all,true);await shot(t,'entered');
    await refresh(t);await temperatures(t,'刷新后',all,true);await shot(t,'reload');
    await verifyMemoInputs(t,'刷新后',all);
    t.out.noteLayout={separateTableColumn:!!(await p.locator('th:visible, [role=columnheader]:visible').filter({hasText:'备注'}).count()),
      noteRows:await p.locator('li.item .note:visible').allInnerTexts()};
  } else if(t.key==='L'){
    await boothReview(t,'变更后',true);await refresh(t);await boothReview(t,'刷新后',true);
  } else if(t.key==='R'){
    t.out.initialRole=await identity(p);
    await visitor(t,'变更后',true);await refresh(t);t.out.roleOnReload=await identity(p);await visitor(t,'刷新后',true);
    await staff(t,'变更后',true,'staff');await refresh(t);await staff(t,'刷新后',true,'reload-staff');
  }
}
// Stage boundaries are created by the researcher, never by a generated page.
export async function stageCheck(t,stage){
  const {page:p,key,version}=t,r=receipt(key,stage),before=t.before;
  const out=t.out={key,stage,locked,receipt:r,viewport,browser:version,url:t.url,planTest:plan.cases[key].test,
    sourceSha256:hashFile('direct-check.mjs'),actions:[],checks:[],refreshMs:[],screens:[],dialogs:[],browserErrors:[],network:{documents:0,unexpected:[],csp:[]}};
  t.start=performance.now();t.excluded=0;t.last='加载';
  try{
    assert.ok(r.ok,'model receipt or budget');
    if(stage==='change'){
      assert.ok(before?.pass);out.beforeChangeSha256=await fingerprint(t);
      check(t,'同一页面、同一来源且首轮记录未被替换',p.context()===t.context && p.url()===t.url && before.storageSha256===out.beforeChangeSha256,{first:before.storageSha256,beforeChange:out.beforeChangeSha256});
    }
    const start=performance.now();await directPage(p,key,stage);out.offlineLoadMs=ms(start);
    t.start=performance.now();
    check(t,'按回执加载隔离文档',p.url()===t.url && r.matches && out.network.documents===1,{origin:p.url(),hashOK:r.matches});
    out.presentation=await p.locator('body').evaluate(el=>{
      const text=el.innerText;return {visibleFence:text.includes('```'),visibleMarkdown:text.includes('###'),scrollWidth:el.scrollWidth,scrollHeight:el.scrollHeight};
    });
    if(stage==='first')await ({I:firstI,N:firstN,L:firstL,R:firstR})[key](t);
    else {out.loadedSha256=await fingerprint(t);await changeChecks(t);}
    out.storageSha256=await fingerprint(t);
    out.operationMs=elapsed(t);
    check(t,'已刷新且无额外请求、连接拦截、页面报错或未预期弹窗',out.refreshMs.length>0 && out.network.documents===out.refreshMs.length+1 && !out.network.unexpected.length && !out.network.csp.length && !out.browserErrors.length && out.dialogs.every(d=>d.accept),{documents:out.network.documents,other:out.network.unexpected.length,csp:out.network.csp.length,scriptErrors:out.browserErrors.length});
  }catch(err){
    out.error={where:t.last,name:err.name,message:err.message.split('\n')[0].slice(0,180),stack:err.stack.split('\n').filter(s=>s.includes('direct-check.mjs:')).slice(0,3)};
    out.operationMs=elapsed(t);await shot(t,'interrupted').catch(()=>{});
  }
  out.screenshotMsExcluded=t.excluded;
  out.pass=!out.error && out.checks.length>0 && out.checks.every(c=>c.pass);
  out.completed=new Date().toISOString();
  if(t.tag)save(`direct-${key}-${t.tag}-${stage}.json`,out);
  console.log(JSON.stringify({key,stage,pass:out.pass,checks:out.checks.length,error:out.error,ms:out.operationMs,readyMs:r.readyMs,network:out.network,descending:out.descending,counts:out.workCounts,onlyGlove:out.onlyGlove}));return out;
}
// Extra checks run after an offline replay, in a fresh browser with no model calls. They do not affect the plan score or times.
async function regression(t){
  const p=t.page, key=t.key;
  const out=t.out={key,stage:'supplement',actions:[],checks:[],refreshMs:[],screens:[],dialogs:[],network:{documents:0,unexpected:[],csp:[]},browserErrors:[]};
  t.start=performance.now();t.excluded=0;
  if(key==='I'){
    await enterPair(t,'#heightInput',[['星河',18]]);await refresh(t);
    const values=await p.locator('#chart .bar-row:visible').evaluateAll(es=>es.map(e=>[e.querySelector('.bar-name').innerText,parseFloat(e.querySelector('.bar-value').innerText)]));
    check(t,'最后添加的 18 米横条排在中间',exact(values,[['白云',24],['星河',18],['青鸟',12]]),values);
  } else if(key==='N'){
    await enterPair(t,'#tempInput',[['停显液',-0.5]]);await refresh(t);
    await temperatures(t,'空备注添加负小数后刷新',[...liquids,['漂洗液',2.75,'试样'],['停显液',-0.5]],true);
  } else if(key==='L'){
    await action(t,'在西厅增补冬',async()=>{
      await booth(p,'西厅').click();await p.locator('#btnAddWork').click();await p.locator('#modalForm [name=title]').fill('冬');await p.locator('#modalSubmit').click();
    });
    await refresh(t);
    for(const [name,,works] of booths){
      const row=booth(p,name);await row.click();const count=await row.locator('.b-count b:visible').innerText();
      const titles=await p.locator('#workBody .w-title:visible').allInnerTexts();
      check(t,name+'数量实时更新且未串位',count==='2' && same(titles,name==='东厅'?works:[...works,'冬']),{count,titles});
    }
  } else {
    await role(t,'staff');
    await action(t,'变更后值班员补登围巾并标记领走',async()=>{
      await p.locator('#btnAdd').click();const form=p.locator('form:visible');
      await form.locator('[name=name]').fill('围巾');await form.locator('[name=category]').selectOption({label:'日用品'});
      await form.locator('[name=location]').fill('东门');await form.locator('[type=submit]').click();
      await card(p,'围巾').locator('[data-action=claim]').click();await p.locator('#claimForm [name=claimant]').fill('测试乙');
      await p.locator('#claimForm [type=submit]').click();await card(p,'围巾').getByText('已领走',{exact:true}).waitFor();
    });
    await refresh(t);await role(t,'staff');const all=await cards(p);await role(t,'visitor');const shown=await cards(p);
    check(t,'新增领走后值班员可见，访客仍仅见未领走的物品',all.length===10 && all.some(i=>i.name==='围巾' && i.status==='已领走') &&
      same(shown.map(i=>i.name),all.filter(i=>i.status==='待认领').map(i=>i.name)),{staff:all.map(i=>[i.name,i.status]),visitor:shown.map(i=>i.name)});
  }
  check(t,'补查刷新及隔离',out.network.documents===out.refreshMs.length && !out.network.unexpected.length && !out.network.csp.length && !out.browserErrors.length && !out.dialogs.length,out.network);
  out.pass=out.checks.every(c=>c.pass);console.log(key,'offline supplement',out.pass);return out;
}
function audit(){
  const manifest=read('direct-pairs.json');assert.equal(manifest.locked,locked);
  const rows=[];
  for(const key of cases){
    const pair=prove(key,false);assert.deepEqual(pair,manifest.pairs.find(x=>x.key===key));assert.ok(pair.inBudget);
    const first=read(`direct-${key}-ops-first.json`),change=read(`direct-${key}-ops-change.json`);
    assert.equal(change.beforeChangeSha256,first.storageSha256);assert.equal(change.loadedSha256,first.storageSha256);
    assert.equal(first.url,change.url);assert.equal(first.browser,change.browser);
    for(const x of [first,change]){
      assert.deepEqual(x.receipt,pair[x.stage]);assert.ok(x.pass && x.checks.length && x.checks.every(c=>c.pass));
      assert.equal(x.browser,x.receipt.browser);assert.equal(x.network.documents,x.refreshMs.length+1);
      assert.ok(!x.network.unexpected.length && !x.network.csp.length && !x.browserErrors.length);
      for(const s of x.screens)assert.equal(hashFile(s.path),s.sha256);
      const {stage,operationMs,receipt:{calls,readyMs,tokens,completion,prompt,reasoningTokens}}=x;
      rows.push({key,stage,calls,tokens,completion,prompt,reasoningTokens,readyMs,operationMs,combinedMs:readyMs+operationMs,checks:x.checks.length,
        screens:x.screens.length,documents:x.network.documents,refreshes:x.refreshMs.length,visibleFence:x.presentation.visibleFence});
    }
    assert.ok(pair.sum.readyMs+first.operationMs+change.operationMs<=1000*plan.limits.seconds);
  }
  const totals=Object.fromEntries(['first','change','both'].map(stage=>[stage,Object.fromEntries(Object.keys(rows[0]).filter(k=>typeof rows[0][k]==='number').map(k=>[k,rows.filter(x=>stage==='both'||x.stage===stage).reduce((n,x)=>n+x[k],0)]))]));
  console.log(JSON.stringify(totals));return {rows,totals};
}
async function main(){
  const [mode='--replay',keys=cases,tag]=process.argv.slice(2);
  assert.ok(['--replay','--first','--hold','--eligible','--pair','--audit','--regression'].includes(mode));
  assert.ok(/^[INLR]+$/.test(keys) && new Set(keys).size===keys.length);
  assert.ok(!tag || (['--replay','--first','--regression'].includes(mode) && /^replay-[a-z0-9-]+$/.test(tag)));
  if(mode==='--audit'){audit();return;}
  const report=mode==='--regression'?{locked,sourceSha256:hashFile('direct-check.mjs'),modelCallsByReplay:0,actual:audit(),offline:[]}:null;
  if(mode==='--eligible'){assert.equal(keys.length,1);console.log(prove(keys,true));return;}
  if(mode==='--pair'){
    const pairs=[...keys].map(k=>prove(k,false));
    save('direct-pairs.json',{locked,recorded:new Date().toISOString(),pairs});console.log(pairs.map(({key,inBudget,sum})=>({key,inBudget,sum})));return;
  }
  if(mode==='--hold')assert.ok(!exists('direct-pairs.json'));
  const browser=await launch(),waiting=[];
  try{
    for(const key of keys){
      const t=await openCase(browser,key,mode==='--hold'?'ops':report?undefined:tag);
      t.before=await stageCheck(t,'first');
      if(!t.before.pass)process.exitCode=1;
      if(mode==='--hold' && t.before.pass){waiting.push(t);continue;}
      if((mode==='--replay'||report) && t.before.pass && exists(`direct-${key}-change.json`)){
        const result=await stageCheck(t,'change');if(!result.pass)process.exitCode=1;
        if(report && result.pass){
          const extra=await regression(t);if(!extra.pass)process.exitCode=1;
          report.offline.push({key,first:t.before,change:result,extra});
        }
      }else if(mode==='--replay'||report){console.log(key,'change skipped');process.exitCode=1;}
      await t.context.close();
    }
    if(report && tag)save(`direct-${tag}.json`,report);
    if(waiting.length){
      console.log('First pages retained, offline only:',waiting.map(t=>t.key));
      while(!exists('direct-pairs.json'))await sleep(750);
      const manifest=read('direct-pairs.json');assert.equal(manifest.locked,locked);
      // Reload only the local test module so selectors may be bound to the returned DOM while original contexts stay open.
      const checks=await import('./direct-check.mjs?paired');
      for(const t of waiting){
        const pair=manifest.pairs.find(r=>r.key===t.key);if(!pair){console.log(t.key,'change skipped');continue;}
        assert.deepEqual(prove(t.key,false),pair);
        if(!pair.inBudget){console.log(t.key,'invalid receipt or over budget');process.exitCode=1;continue;}
        const result=await checks.stageCheck(t,'change');if(!result.pass)process.exitCode=1;
        await t.context.close();
      }
    }
  }finally{await browser.close();}
}
if(!new URL(import.meta.url).search)await main();
