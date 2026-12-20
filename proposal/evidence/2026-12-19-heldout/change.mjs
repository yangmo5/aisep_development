export async function amend({page,r,trial,settle,snap,ask}){
 const text=page.locator('#hci-conversation-form textarea[name=message]');const before=await trial();r.before={world:before?.worldHash,working:before?.working};r.http=[];page.on('response',res=>{if(res.request().method()==='POST')r.http.push([res.url().split('/').pop(),res.status()])});
 const apply=page.getByTestId('surface-apply').or(page.getByTestId('collection-change-apply')).or(page.locator('dialog[open]').getByRole('button',{name:'采用',exact:true})).first();
 if(!await text.isVisible())await text.waitFor({timeout:3200});await text.fill(r.prompt);await page.locator('#hci-conversation-form .studio-send').click();r.sent=now();await page.waitForTimeout(1600);await settle();
 r.preview=await page.locator('body').innerText();await snap('preview');
 if(await apply.isVisible()&&await apply.isEnabled()){r.adoption='simulation on a test copy';await apply.click();await page.waitForTimeout(1200);await settle()}
 await page.waitForTimeout(450);const t=await trial();r.after={world:t?.worldHash,working:t?.working};await snap('feedback');await page.reload();await page.waitForTimeout(1350);await snap('reopen');r.reopen=await page.locator('body').innerText();
}
