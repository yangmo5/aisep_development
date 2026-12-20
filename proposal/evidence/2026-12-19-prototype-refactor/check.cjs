// Run only against an isolated copy of the archived 4364 projects.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [run,w,port='4376',mode='read']=process.argv.slice(2), width=Number(w);
assert.ok([1280,1440].includes(width)&&/^437[6-9]$/.test(port)&&/^[a-z0-9-]+$/.test(run));
const folder=path.join(__dirname,run);fs.mkdirSync(folder);
const base=`http://127.0.0.1:${port}`, url=key=>`${base}/?lang=zh-CN&project=p_20261219_${key}`;
const viewport={width,height:width===1440?900:800},records=[];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
 async function check(name,id,fn){
  const page=await browser.newPage({viewport}), record={name,viewport,posts:[],errors:[]};records.push(record);
  page.setDefaultTimeout(3500);page.on('pageerror',e=>record.errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')record.posts.push(new URL(r.url()).pathname.split('/').at(-1));});
  const proto=page.getByTestId('studio-prototype'),summary=page.getByTestId('project-understanding'),field=k=>proto.locator(`[name="${k}"]`);
  const shot=part=>page.screenshot({path:path.join(folder,name+'-'+part+'.png')});
  const trial=async()=>{const r=await page.request.get(base+'/api/projects/p_20261219_'+id+'/requirement-space/trials');assert.ok(r.ok());return r.json()};
  const post=async fn=>{const [r]=await Promise.all([page.waitForResponse(s=>s.url().endsWith('/trials')&&s.request().method()==='POST'),fn()]);assert.ok(r.ok());await proto.locator(':scope > :not([inert])').first().waitFor();return r.json()};
  try{
   await page.goto(url(id));await summary.waitFor();await proto.locator(':scope > :not(.studio-bp-host)').last().waitFor();
   await fn({page,record,proto,summary,field,shot,trial,post});
   assert.deepEqual(record.errors,[]);assert.ok(record.posts.every(v=>v==='trials'));if(mode==='read')assert.deepEqual(record.posts,[]);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   assert.ok(await proto.evaluate(n=>n.scrollWidth<=n.clientWidth+1));record.ok=true;
  }catch(e){record.failure=e.message.slice(0,460);await shot('failed');process.exitCode=1;}
  finally{console.log(name,record.ok||record.failure,record.posts);await page.close();fs.writeFileSync(path.join(folder,'receipt.json'),JSON.stringify(records,null,2));}
 }
 try{
 await check('agenda','d9f3b0',async({page,proto,field,summary,record,shot,trial,post})=>{
  const list=proto.locator('.ax-agenda'),rows=list.locator('.ax-line');await list.waitFor();
  const before=await trial();record.initial=before.surface.rows.map(r=>[r.resource,r.start,r.end]);
  assert.equal(await rows.count(),2);assert.match(await list.innerText(),/15:05\s*[–—-]\s*15:10/);
  assert.doesNotMatch(await proto.innerText(),/同一时段，每项资源|前后须留出|预约时长以/);await shot('initial');
  await field('resource').fill('301');await field('start').fill('15:05');await field('end').fill('15:35');
  const locate=summary.getByRole('button',{name:/5 分钟/});await locate.focus();await page.keyboard.press('Enter');
  assert.equal(await field('start').inputValue(),'15:05');assert.equal(await rows.count(),2);
  assert.ok(await list.evaluate(n=>n.getAnimations({subtree:true}).length>0));
  const old=page.getByTestId('understanding-history').first();await old.locator('summary').click();await old.locator('dl').waitFor();
  assert.equal(await old.locator('dl button').count(),0);await page.keyboard.press('Escape');
  await proto.getByTestId('reserve').click();const issue=proto.getByTestId('allocation-error');await issue.waitFor();
  assert.match(await issue.innerText(),/15:10/);assert.equal(await field('start').inputValue(),'15:05');
  assert.equal((await trial()).worldHash,before.worldHash);assert.deepEqual(record.posts,[]);await shot('conflict');
  await issue.getByRole('button').click();assert.equal(await field('start').inputValue(),'15:10');assert.equal(await field('end').inputValue(),'15:40');
  assert.deepEqual(record.posts,[]);
  if(mode==='write'){
   const saved=await post(()=>proto.getByTestId('reserve').click());assert.equal(saved.last.status,'allowed');
   await page.reload();await rows.nth(2).waitFor();assert.equal(await rows.count(),3);
   record.final=(await trial()).surface.rows.map(r=>[r.resource,r.start,r.end]);assert.deepEqual(record.final,[...record.initial,['301',910,940]]);
   await shot('saved');
  }
 });
 await check('select','d9f3b0',async({page,proto,summary,field,record,trial,shot})=>{
  const before=await trial(),second=proto.locator('.ax-agenda .ax-line').nth(1);await second.waitFor();
  await field('resource').fill('草稿 7');const pick=proto.locator('.studio-bp-select-element');await pick.click();
  await second.locator('strong').click();const chip=page.locator('.studio-element-reference-label:visible');
  record.selected=await chip.allTextContents();assert.equal(record.selected.length,1);assert.match(record.selected[0],/14:35/);assert.match(record.selected[0],/301/);
  await pick.click();await proto.locator('.ax-gap').nth(1).click();assert.match(await chip.innerText(),/15:05.*15:10/);
  assert.equal((await trial()).worldHash,before.worldHash);assert.deepEqual(record.posts,[]);await shot('reference');
  for(const lang of ['en','zh-CN']){await page.locator('#studio-language').selectOption(lang);await page.waitForFunction(l=>document.documentElement.lang===l,lang);await second.waitFor();assert.equal(await field('resource').inputValue(),'草稿 7');assert.match(await summary.innerText(),/V2/);}
  await page.reload();await second.waitFor();assert.equal(await field('resource').inputValue(),'草稿 7');
  const day=await field('group').inputValue();await proto.locator('.ax-week button[aria-pressed=false]').first().click();
  assert.equal(await proto.locator('.ax-agenda .ax-line').count(),0);assert.equal(await field('resource').inputValue(),'草稿 7');
  await proto.locator('.ax-week button[data-day="'+day+'"]').click();await second.waitFor();
 });
 await check('nogap','b12802',async({proto,field,record,trial,post})=>{
  const list=proto.locator('.ax-agenda');await list.waitFor();assert.equal(await list.locator('.ax-gap').count(),0);
  assert.doesNotMatch(await proto.innerText(),/同一时段，每项资源|预约时长以/);
  if(mode==='write'){
   await field('resource').fill('一号厅');await field('start').fill('09:30');await field('end').fill('10:00');
   assert.equal((await post(()=>proto.getByTestId('reserve').click())).last.status,'allowed');assert.equal((await trial()).surface.rows.length,2);
  }
 });
 await check('discount','39c665',async({page,proto,field,summary,record,shot})=>{
  const preview=proto.locator('.ws-preview');await preview.waitFor();assert.doesNotMatch(await preview.innerText(),/后可预览结果/);assert.match(await preview.innerText(),/实付/);
  for(const [v,due] of [['100','70.00'],['12.50','0.00'],['10','8.00']]){await field('price').fill(v);assert.ok((await preview.innerText()).includes(due));}
  await summary.getByRole('button',{name:/若原价/}).click();assert.ok(await preview.evaluate(n=>n.getAnimations({subtree:true}).length>0));await shot('value');
  await proto.locator('.studio-bp-select-element').click();await preview.locator('.ws-featured strong').click();
  record.selected=await page.locator('.studio-element-reference-label:visible').allTextContents();assert.match(record.selected.join(' '),/实付.*8\.00/);
  await page.reload();await preview.waitFor();assert.match(await preview.innerText(),/8\.00/);assert.match(await summary.innerText(),/V3/);
 });
 await check('draft','213d7c',async({page,proto,field,summary,record,trial,shot,post})=>{
  const board=proto.getByTestId('peer-view');await board.waitFor();assert.doesNotMatch(await board.innerText(),/只有你能看到自己的草稿/);
  assert.match(await board.innerText(),/仅自己可见/);assert.match(await board.innerText(),/待确认/);assert.match(await board.innerText(),/已生效/);
  await summary.getByRole('button',{name:/提交前/}).click();await shot('versions');
  if(mode==='write'){
   const switcher=proto.locator('.studio-bp-role select'),original=await switcher.inputValue();
   const other=(await switcher.locator('option').evaluateAll(ns=>ns.map(n=>n.value))).find(id=>id!==original);assert.ok(other);
   const name='本轮菜单',text='今日甜点配柠檬茶';await field('title').fill(name);await field('body').fill(text);
   await post(()=>proto.getByTestId('peer-draft').click());const entry=board.locator('.pr-entry').filter({hasText:name});await entry.waitFor();
   const id=(await trial()).surface.rows.find(r=>r.name===name).id;
   await post(()=>switcher.selectOption(other));assert.equal((await trial()).surface.rows.some(r=>r.id===id),false);assert.equal(await entry.count(),0);
   await field('title').fill('另一人的草稿');await post(()=>switcher.selectOption(original));await entry.waitFor();assert.equal(await field('title').inputValue(),'');
   const submit=entry.getByRole('button',{name:/提交/});assert.match(await submit.innerText(),/生效/);assert.match(await entry.innerText(),/锁定/);
   await post(()=>submit.click());await post(()=>switcher.selectOption(other));await entry.waitFor();assert.equal(await field('title').inputValue(),'另一人的草稿');
   const saved=(await trial()).surface.rows;assert.ok(saved.some(r=>r.id===id&&r.active&&r.body===text));assert.ok(saved.some(r=>r.submitted&&!r.active));
   await page.reload();await entry.waitFor();assert.match(await entry.innerText(),/已生效/);await shot('published');
  }
 });
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
