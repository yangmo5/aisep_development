const {run,assert,fs,dir}=require('./role-lib.cjs');
run(async({goto,loc,shot,right,page,txt,posts})=>{
 const id=await goto('9c0f43'),btn=name=>right.getByRole('button',{name,exact:true});
 const row=x=>right.locator(`[data-row-key="${x}"]`),chip=loc('#hci-conversation-reference'),focus=chip.getByRole('button',{name:'定位引用对象'});
 const snapshot=async()=>{const trial=await (await page.request.get(`${page.url().split('/?')[0]}/api/projects/${id}/requirement-space/trials`)).json();return {status:trial.linkedRecords.tables[1].rows.find(r=>r.orderNo==='X2').status,stock:trial.linkedRecords.tables[0].rows.map(r=>r.remainingDoses),bills:trial.linkedRecords.tables[2].rows.map(r=>r.amount)}};
 const before=await snapshot();await btn('接种单').click();await row('X2').click();await btn('选择元素').click();await btn('取消未确认单').click();assert.match(await chip.innerText(),/X2/);assert.deepEqual(posts,[]);await txt.fill('保留确认前草稿');
 await btn('取消未确认单').click();await right.locator('form.lr-form [type=submit]').click();await right.locator('.lr-feedback:visible').waitFor();assert.equal(await btn('取消未确认单').count(),0);const after=await snapshot();assert.notEqual(before.status,after.status);assert.deepEqual(before.bills,after.bills);assert.deepEqual(before.stock,after.stock);
 await focus.click();const unavailable=page.getByText(/当前身份或页面找不到此对象/).first();await unavailable.waitFor();assert.equal(await right.locator('form.lr-form').count(),0);await shot('stale');
 await btn('接种单').click();await btn('选择元素').click();await row('X0').click();await focus.click();await right.locator('article[data-feedback-located=true]').waitFor();await unavailable.waitFor({state:'hidden'});assert.equal(await txt.inputValue(),'保留确认前草稿');assert.deepEqual(posts,['trials']);await shot('recovered');
 fs.writeFileSync(dir+'/stale.json',JSON.stringify({before,after,posts,recovered:true,draftPreserved:true},null,2));
}).catch(e=>{console.error(e);process.exitCode=1});
