const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const dest=path.join(__dirname,process.argv[2]);fs.mkdirSync(dest);const log=[];
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});try{for(const key of process.argv.slice(3)){
 const name=key.split('-')[0],url=require('./live-'+name+'/receipt.json').url;
 const p=await b.newPage({viewport:{width:name==='price'||name==='room'?1280:1440,height:name==='price'||name==='room'?800:900}});p.setDefaultTimeout(13000);
 const r={name:key,url,errors:[],posts:[],readings:[]};log.push(r);p.on('pageerror',e=>r.errors.push(e.message));p.on('response',resp=>{if(resp.request().method()==='POST')r.posts.push([resp.url().split('/').at(-1),resp.status(),resp.request().postDataJSON()?.mode||'']);});
 const main=p.getByTestId('studio-prototype'),summary=p.getByTestId('project-understanding'),field=n=>main.locator(`[name="${n}"]`),fill=async(k,x)=>field(k).fill(await field(k).getAttribute('type')==='date'?`2026-12-${18+Number(x)}`:String(x)),btn=text=>main.getByRole('button',{name:text,exact:true}).first(),shot=s=>p.screenshot({path:path.join(dest,key+'-'+s+'.png')}),read=async()=>{const v=await main.innerText();r.readings.push(v.slice(0,510));return v;};
 async function action(fn){const response=p.waitForResponse(v=>v.request().method()==='POST'&&v.url().includes('/trials'));await fn();assert.equal((await response).status(),200);await p.waitForTimeout(260);}
 const act=text=>action(()=>btn(text).click()),feedback=async text=>{await p.locator('textarea[placeholder="说说你的想法…"]').fill(text);await p.getByRole('button',{name:'发送',exact:true}).click();};
 const apply=p.getByTestId('surface-apply');
 try{await p.goto(url);await summary.waitFor();await main.waitFor();await p.waitForTimeout(250);
 if(key==='draft'){
 const role=main.locator('select').first(),who=i=>action(()=>role.selectOption({index:i})),make=async (title,body)=>{await fill('title',title);await fill('body',body);await act('保存草稿');};
 await make('早午餐 · 第一版','新增南瓜浓汤');await make('下午茶 · 草稿','抹茶卷限量供应');await fill('body','个人未保存内容');await who(1);assert.doesNotMatch(await read(),/南瓜|抹茶|下午茶/);assert.equal(await field('body').inputValue(),'');await shot('private');await who(0);assert.equal(await field('body').inputValue(),'个人未保存内容');await fill('body','');
 const card=main.locator('.pr-entry').filter({hasText:'早午餐'});await action(()=>card.getByRole('button',{name:'提交',exact:true}).click());assert.equal(await btn('确认生效').count(),0);await who(1);assert.match(await read(),/南瓜/);assert.doesNotMatch(await read(),/抹茶/);await shot('pending');await act('确认生效');await who(0);await make('晚餐 · 第二版','主食改成米饭');await act('提交');
 await feedback('新提交的文案以后直接生效，不用对方确认。之前待确认的版本保持原状。');await apply.waitFor({timeout:32000});r.preview=await p.locator('dialog[open]').innerText();await apply.click();await p.waitForFunction(()=>document.querySelector('[data-testid=project-understanding]')?.innerText.includes('V2'));
 await make('厨房推荐 · 第三版','时令蔬菜拼盘');await act('提交');await who(1);await p.reload();await main.locator('.pr-entry').first().waitFor();assert.doesNotMatch(await read(),/抹茶/);assert.equal(await btn('确认生效').count(),1);assert.match(await main.locator('.pr-entry').filter({hasText:'时令蔬菜'}).innerText(),/已生效/);assert.match(await main.locator('.pr-entry').filter({hasText:'主食'}).innerText(),/待确认/);r.after=await summary.innerText();
 }else if(key==='sequence'){
 await fill('record','A 区机器');await action(()=>main.getByTestId('peer-create').click());assert.equal(await main.getByText('→ 已换好',{exact:true}).count(),0);await act('→ 已上门');assert.match(await read(),/已上门/);
 await feedback('去掉“已上门”这步，只留“待上门→已换好”。');await apply.waitFor({timeout:30000});r.preview=await p.locator('dialog[open]').innerText();await shot('preview');await apply.click();await p.waitForFunction(()=>document.querySelector('[data-testid=project-understanding]')?.innerText.includes('V2'));
 await p.reload();await main.locator('.pr-entry').first().waitFor();assert.match(await read(),/已上门/);await fill('record','B 区机器');await action(()=>main.getByTestId('peer-create').click());await act('→ 已换好');assert.match(await read(),/已上门/);r.after=await summary.innerText();
 }else if(key==='gap'){
 const set=async (a,b)=>{await fill('resource','301');await fill('start',a);await fill('end',b);};await set('14:00','14:30');await act('加入排期');await set('14:30','15:00');const n=r.posts.length;await btn('加入排期').click();assert.equal(r.posts.length,n);assert.match(await read(),/至少留 10/);await shot('denied');
 await feedback('把必须空出的 10 分钟改成 5 分钟。');await apply.waitFor({timeout:30000});r.preview=await p.locator('dialog[open]').innerText();await apply.click();await p.waitForFunction(()=>document.querySelector('[data-testid=project-understanding]')?.innerText.includes('V2'));await set('14:35','15:05');await act('加入排期');await p.reload();await main.locator('.ax-line').first().waitFor();assert.equal(await main.locator('.ax-line').count(),2);r.after=await summary.innerText();await read();
 }else if(key==='stock'){
 await fill('item','白玫瑰');await fill('qty',5);await act('入库');const row=main.locator('.pr-entry').first();
 for(const text of ['取货单 A','取货单 B']){await row.locator('input').first().fill(text);await act('接单');assert.equal(await row.locator('.pr-result').innerText(),'5');}
 await read();await act('取消');assert.equal(await row.locator('.pr-result').innerText(),'5');await act('取货');assert.equal(await row.locator('.pr-result').innerText(),'4');assert.equal(await btn('取货').count(),0);await p.reload();await row.waitFor();assert.equal(await row.locator('.pr-result').innerText(),'4');await read();
 }else if(key==='loan'){
 await fill('name','林同学 · 蓝色套装');await fill('size',3);await act('借出');await act('还 2 号');assert.match(await read(),/未还 2 \/ 3/);assert.equal(await btn('还 2 号').count(),0);await p.reload();await main.locator('.pr-entry').first().waitFor();assert.match(await read(),/未还 2 \/ 3/);
 }else if(key==='notes'){
 const role=main.locator('select').first(),switchTo=label=>action(()=>role.selectOption({label}));await fill('title','春日译稿');await act('登记');
 await switchTo('校对员甲');await main.locator('textarea').fill('甲建议改用过去时');await act('提交批注');await switchTo('校对员乙');assert.doesNotMatch(await read(),/甲建议/);await shot('hidden');await switchTo('主编');assert.match(await read(),/甲建议/);await switchTo('校对员乙');await main.locator('textarea').fill('乙建议保留原意');await act('提交批注');await switchTo('校对员甲');assert.match(await read(),/乙建议/);
 }else if(key==='room'){
 await fill('resource','一号厅');await fill('start','09:00');await fill('end','09:10');const n=r.posts.length;await btn('加入排期').click();assert.match(await read(),/整数倍/);assert.equal(n,r.posts.length);await fill('end','09:30');await act('加入排期');await read();
 }else if(key==='price'){
 const data={effective:2,created:1,fulfilled:2,agreed:80,current:90};for(const [name,x] of Object.entries(data))await fill(name,x);
 for(const [created,paid,title,value] of [[1,'1','已付定金的旧单',80],[1,'0','未付定金的旧单',90],[2,'1','调价后的新单',90]]){
  for(const [name,x] of Object.entries({...data,created}))await fill(name,x);await field('paid').selectOption(paid);await fill('name',title);assert.ok((await main.locator('.ws-preview').innerText()).includes(value+'.00'));await action(()=>p.getByTestId('ws-save').click());
 }await read();
 }else if(key==='discount'){
 const price=main.locator('.ws-input:not([name=name])').first();if(!(await main.innerText()).includes('低价商品 10 元')){await price.fill('10');await fill('name','低价商品 10 元');await action(()=>p.getByTestId('ws-save').click());}await read();
 const text='折后不足 10 元的处理方式改成最低付 0 元，满 10 仍然减 10。';await feedback(text);await apply.waitFor({timeout:45000});const dialog=p.locator('dialog[open]');r.preview=await dialog.innerText();await shot('preview');assert.match(r.preview,/8.00 → 0.00/);await dialog.getByRole('button',{name:'取消'}).click();assert.match(await read(),/8.00/);assert.match(await summary.innerText(),/V1/);
 await feedback(text);await apply.waitFor({timeout:45000});await apply.click();await p.waitForFunction(()=>document.querySelector('[data-testid=project-understanding]')?.innerText.includes('V2'));r.adopted=await summary.innerText();assert.doesNotMatch(r.adopted,/已试算/);await p.reload();await summary.waitFor();await price.fill('10');assert.match(await main.locator('.ws-preview').innerText(),/0.00/);await read();
 }else if(key==='discount-question'){
 await feedback('想重新调整低价商品的优惠方式，现在小额订单的处理不太合理。');const card=p.getByTestId('studio-feedback-question-card');await card.waitFor({timeout:30000});r.card=await card.innerText();assert.equal(await card.locator('input:checked').count(),0);await card.locator('input[type=radio]').last().check();await card.locator('textarea:visible').fill('如果八折后不足 10 元，就不减 10，仍然收八折价。原价 10 元 → 实付 8 元。');await p.reload();await card.waitFor();assert.ok(await card.locator('input[type=radio]').last().isChecked());await shot('feedback');await p.getByTestId('studio-feedback-submit').click();await apply.waitFor({timeout:45000});r.preview=await p.locator('dialog[open]').innerText();assert.match(r.preview,/0.00 → 8.00/);await shot('preview');await apply.click();await p.waitForFunction(()=>document.querySelector('[data-testid=project-understanding]')?.innerText.includes('V3'));r.adopted=await summary.innerText();await read();
 }
 await shot('result');r.passed=true;}catch(e){r.failure=String(e.message).slice(0,335);r.body=(await p.locator('body').innerText()).slice(-320);await shot('failed');process.exitCode=1;}finally{console.log(key,r.passed??r.failure);fs.writeFileSync(path.join(dest,'receipt.json'),JSON.stringify(log,null,2));await p.close();}
}}finally{await b.close()}})();
