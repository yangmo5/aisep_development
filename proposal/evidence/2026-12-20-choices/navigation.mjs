import {desktop} from './browser.mjs';
import assert from 'node:assert/strict';
const [tag]=process.argv.slice(2);
await desktop(tag,['answerwords-S2','answerscope-L2','fresh-N2'],async({page,proto,guide,rec,open,trial,snap})=>{
  const choice=guide.locator('.summary-choice'),start=guide.locator('[data-first-action]');
  for(const [i,lang] of [[0,'zh-CN'],[1,'zh-CN'],[2,'zh-CN'],[0,'en'],[0,'zh-CN']]){
    await open(i,lang);const t=await trial();
    if(i!==2){await choice.waitFor();assert.equal(await choice.count(),1);assert.match(await choice.innerText(),lang==='en'?/Your choice/:/你的选择/);
      const original=(await page.request.get(new URL(page.url()).origin+'/api/projects/'+rec.ids[i]+'/requirement-space/conversation').then(r=>r.json())).turns.find(r=>r.status==='prototype'&&r.answers);
      const history=page.locator('.requirement-turn>.studio-question-receipt');
      assert.equal(await history.count(),1);assert.equal(await history.evaluate(e=>e.open),false);
      await history.locator('summary').click();for(const {text} of original.answers)assert((await history.innerText()).includes(text));
      await history.locator('summary').click();
      if(await choice.locator('summary').count())await choice.locator('summary').click();
      for(const {text} of original.answers)assert((await choice.innerText()).includes(text));
      if(await choice.locator('summary').count())await choice.locator('summary').click();
    }else assert.equal(await choice.count(),0);
    await start.waitFor();const first=t.linkedRecords.tables[0].create[0].actionId;
    assert.equal(await start.getAttribute('data-first-action'),first);
    if(i===1)await start.click();else {await start.focus();await page.keyboard.press('Enter')}
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.opId),first);
    assert.equal(await proto.locator('form.lr-form').count(),0);
    assert(await guide.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    const after=await trial();assert.equal(t.revision,after.revision);assert.equal(t.worldHash,after.worldHash);
    assert.equal(t.roleId,after.roleId);assert.equal(t.working.hash,after.working.hash);
    rec.steps.push({i,lang,first,revision:t.revision,hash:t.worldHash});await snap(i+'-'+lang+'-'+rec.steps.length);
    if(rec.steps.length===1){await page.keyboard.press('Enter');const field=proto.locator('form.lr-form input[name$=".itemName"]');await field.fill('尚未提交的虚构物品');
      await start.click();assert.equal(await field.inputValue(),'尚未提交的虚构物品');await page.reload();await choice.waitFor();assert.equal(await field.inputValue(),'尚未提交的虚构物品');
      await proto.locator('form.lr-form').getByRole('button',{name:'取消',exact:true}).click();}
  }
  assert.deepEqual(rec.posts,[]);
});
