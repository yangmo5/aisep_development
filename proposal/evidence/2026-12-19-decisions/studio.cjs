const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const [id,out,port='4362',name='discount',widthArg='1440',branch='2']=process.argv.slice(2);const folder=path.join(__dirname,out);fs.mkdirSync(folder);const width=Number(widthArg),base='http://127.0.0.1:'+port+'/?lang=zh-CN';
const tests={discount:'做个折扣计算器，先打八折，再减 10 元。',price:'明天花束涨价，还有一批已经接单、明天来取的预订。',stock:'鲜花预订单只在取花时扣库存，接单不预占，取消未取的订单别把库存加回来。',loan:'给演出服做借还登记，整套借走、可以分件归还，最后一件回来才算结清，不收押金。',room:'排练室按半小时预约，前一场结束时下一场可开始，同一间不能撞时间。',notes:'翻译社做双人校对。两人都交稿后互见批注，主编随时可看，别加审批。',vote:'展厅要做个作品投票器，得防止重复投。'};
const report={width,name,errors:[],post:[],branch};const print=()=>fs.writeFileSync(path.join(folder,'receipt.json'),JSON.stringify(report,null,2));
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});const p=await b.newPage({viewport:{width,height:width===1440?900:800}});p.setDefaultTimeout(30000);const screen=async file=>p.screenshot({path:path.join(folder,file+'.png')});const card=p.getByTestId('studio-intake-card'),main=p.getByTestId('studio-prototype');
try{p.on('pageerror',e=>report.errors.push(e.message));p.on('response',async r=>{if(r.request().method()==='POST'){const endpoint=r.url().split('/').at(-1),row={endpoint,status:r.status()};report.post.push(row);if(endpoint==='conversation'){const v=await r.json().catch(()=>({}));row.response=v.status??v.turn?.status??Object.keys(v).slice(0,6);}}});await p.goto(base+(id==='new'?'':'&project='+id));
if(id==='new'){if(!await p.getByTestId('studio-start-input').isVisible())await p.getByRole('button',{name:'新建项目'}).first().click();await p.getByTestId('studio-start-input').fill(tests[name]);await p.getByTestId('studio-start-submit').click();}
if(['discount','price','vote'].includes(name)&&branch!=='resume'){
 await card.waitFor({timeout:65000});report.url=p.url();report.card=await card.innerText();assert.equal(await card.locator('input:checked').count(),0);const n=report.post.length;await screen('card');
 const option=card.locator('fieldset:visible input[type=radio]');if(branch==='pending'){report.ok=true;return;}
 if(name==='vote'){
  await option.first().check();await card.getByText('下一题',{exact:true}).click();await option.nth(1).check();await card.getByText('上一题',{exact:true}).click();assert.ok(await option.first().isChecked());await option.nth(1).check();await p.reload();await card.waitFor();assert.ok(await option.nth(1).isChecked());await card.getByText('下一题',{exact:true}).click();assert.ok(await option.nth(1).isChecked());await screen('second');report.ok=true;return;
 }
 await option.first().check();await option.last().check();await card.locator('textarea:visible').fill(name==='price'?'只给已付定金的旧单保价，其他按取货价。':'减完最低收 1 元。折后不足 1 元就收折后价。原价 10 元 → 实付 1 元。');
 if(branch!=='custom')await option.nth(+branch-1).check();await p.reload();await card.waitFor();const selected=branch==='custom'?option.last():option.nth(+branch-1);await selected.waitFor();assert.ok(await selected.isChecked());
 for(const language of ['en','zh-CN']){await p.locator('#studio-language').selectOption(language);await p.waitForFunction(lang=>document.documentElement.lang===lang,language);await card.waitFor();assert.ok(await selected.isChecked());}
 report.readPosts=report.post.length-n;assert.equal(report.readPosts,0);await screen('selected');const done=p.getByTestId('studio-intake-submit');await done.focus();await p.keyboard.press('Enter');}
 const ready=['discount','price'].includes(name)?p.getByTestId('ws-view'):name==='room'?main.locator('.ax-agenda'):main.getByTestId('peer-view');await ready.waitFor({timeout:78000});report.url=p.url();report.summary=await p.getByTestId('project-understanding').innerText({timeout:9000});const n=report.post.length;
 report.fields=await main.locator('input,select').evaluateAll(ns=>ns.map(n=>[n.name,n.parentElement.innerText.slice(0,32)]));
 if(name==='discount'){
  const field=main.locator('.ws-input:not([name=name])').first();report.values={};for(const x of ['100','12.50','10']){await field.fill(x);await p.waitForTimeout(130);report.values[x]=await main.locator('.ws-preview').innerText();}assert.match(report.values['100'],/70\.00/);
 }else if(name==='price'){
  const fill=async obj=>{for(const [key,x] of Object.entries(obj)){const input=main.locator(`[name="${key}"]`);if(!await input.count())continue;if(await input.evaluate(n=>n.tagName)==='SELECT')await input.selectOption(x);else await input.fill(x);}};
  await fill({name:'周六预订',effective:'2',created:'1',fulfilled:'2',agreed:'80',current:'90',paid:'1'});report.values=[];for(const [created,paid] of [['1','1'],['1','0'],['2','1']]){await fill({created,paid});await p.waitForTimeout(120);report.values.push(await main.locator('.ws-preview').innerText());}await fill({created:'1',paid:'1'});
 }
 await screen('result');report.horizontal=await main.evaluate(n=>[n.clientWidth,n.scrollWidth]);assert.ok(report.horizontal[1]<=report.horizontal[0]+1);report.trialPosts=report.post.slice(n);report.ok=report.errors.length===0;
}catch(e){report.failure=String(e.message).slice(0,370);report.body=(await p.locator('body').innerText()).slice(-570);await screen('error');process.exitCode=1;}
finally{report.url=p.url();print();console.log(JSON.stringify(report).slice(-800));await b.close()}})();
