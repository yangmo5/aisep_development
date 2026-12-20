const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [name,port='4377']=process.argv.slice(2);assert.ok(/^[a-z-]+$/.test(name)&&/^437[6-9]$/.test(port));
const report={errors:[],posts:[]};
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME_PATH});const p=await b.newPage({viewport:{width:1280,height:800},locale:'en-US'});p.setDefaultTimeout(6500);
 const proto=p.getByTestId('studio-prototype'),summary=p.getByTestId('project-understanding'),pick=proto.locator('.studio-bp-select-element');
 const go=async key=>{await p.goto('http://127.0.0.1:'+port+'/?lang=zh-CN&project=p_20261219_'+key);await summary.waitFor()};
 p.on('request',q=>{if(q.method()==='POST')report.posts.push(q.url().split('/').at(-1))});p.on('pageerror',e=>report.errors.push(e.message));
 const check=async(key,fn)=>{try{await fn();report[key]=true;}catch(e){report[key]=e.message.slice(0,210);process.exitCode=1;}};
 try{
  await go('d9f3b0');const date=proto.locator('input[type=date]');await date.waitFor();const original='2026-12-19';await date.fill(original);await p.reload();await date.waitFor();
  await check('sameResource',async()=>assert.match(await summary.innerText(),/同一资源/));
  await check('keyboardDate',async()=>{
   await date.focus();await p.keyboard.press('ArrowRight');await p.keyboard.press('ArrowRight');await p.keyboard.press('ArrowUp');const a=await date.inputValue();await p.keyboard.press('ArrowUp');const c=await date.inputValue();
   report.dates=[original,a,c];assert.equal(a,'2026-12-20');assert.equal(c,'2026-12-21');
  });
  await check('partialDate',async()=>{
   await date.fill(original);await date.fill('');assert.equal(await proto.locator('.ax-week button').count(),7);await p.reload();await date.waitFor();assert.equal(await date.inputValue(),original);
  });
  await check('secondView',async()=>{
   // Create an earlier visible control to catch a document-wide focus query.
   await date.fill(original);await proto.evaluate(host=>host.before(host.querySelector('.ax-interval').cloneNode(true)));
   await proto.locator('.ax-day').first().click();assert.equal(await proto.locator('.ax-day:focus').count(),1);
  });
  await go('39c665');const price=proto.locator('[name=price]'),preview=proto.locator('.ws-preview'),chip=p.locator('.studio-element-reference-label:visible');
  await check('emptyOutput',async()=>{await price.fill('');await pick.click();await preview.locator('.ws-featured').click();assert.match(await chip.innerText(),/实付/);});
  await check('invalidOutput',async()=>{
   await price.fill('0');assert.equal(await price.getAttribute('aria-invalid'),'true');await summary.getByRole('button',{name:/若原价/}).click();
   assert.ok(await preview.evaluate(n=>n.getAnimations({subtree:true}).length>0));assert.doesNotMatch(await preview.innerText(),/8\.00|70\.00/);
   assert.equal(await price.inputValue(),'0');await proto.getByTestId('ws-edit0').click();await price.fill('');
   await summary.getByRole('button',{name:/若原价/}).click();assert.ok(await preview.evaluate(n=>n.getAnimations({subtree:true}).length>0));
  });
  // Display-only fixture: capacity and release on a copy of an authorized response. No service writes.
  await p.route('**/requirement-space/trials',async route=>{
   if(route.request().method()!=='GET')return route.abort();
   const response=await route.fetch(),data=await response.json();data.surface.plan.capacity=3;data.surface.plan.release=true;
   data.surface.rows=data.surface.rows.slice(0,2).map(r=>({...r,resource:'1'}));await route.fulfill({response,json:data});
  });
  await go('d9f3b0');await proto.locator('select[name=resource]').waitFor();await date.fill(original);await proto.getByTestId('release').nth(1).waitFor();
  await check('capacityConflict',async()=>{
   await proto.locator('input[name=start]').fill('14:00');await proto.locator('input[name=end]').fill('14:30');await proto.getByTestId('reserve').click();
   assert.match(await proto.getByTestId('allocation-error').innerText(),/研讨间 1/);
  });
  await check('secondCancelReference',async()=>{
   await pick.click();await proto.getByTestId('release').nth(1).click();assert.match(await chip.innerText(),/取消预留/);
   await chip.locator('..').locator('button').first().click();assert.equal(await proto.getByTestId('release').nth(1).getAttribute('data-feedback-located'),'true');
  });
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.posts,[]);
 }finally{await b.close();console.log(report);fs.writeFileSync(path.join(__dirname,name+'.json'),JSON.stringify(report,null,2),{flag:'wx'});}
})().catch(e=>{console.error(e);process.exitCode=1});
