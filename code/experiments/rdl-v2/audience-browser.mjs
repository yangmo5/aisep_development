// User-facing behavior is checked through Studio, independently of generated examples.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,cpSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=resolve(import.meta.dirname,'../../..'),out=join(root,'proposal/evidence/2026-12-20-audience'),tmp=join(root,'tmp/audience');
const [run,source='final',size='1440',groups='review,public,watch',mode='discard']=process.argv.slice(2);
assert.ok(mode==='discard'||['fixtureAdopt','afterDraft'].includes(mode)&&groups==='watch');
assert.match(run,/^\w+$/);assert.match(source,/^\w+$/);assert.ok(['1440','1280'].includes(size));
const config=readStudioConfig({root:join(root,'code')});
const results=[],browser=await chromium.launch({channel:process.env.AISEP_TEST_BROWSER||'chrome'});
async function test(page,id,record){
 const prefix=(source==='archive'?({news:'final',review:'labels',public:'labels2',handler:'updated',team:'updated',watch:'fresh'})[id]:source)+'-'+id;
 const {pid}=JSON.parse(readFileSync(join(out,prefix+'.json'),'utf8'));
 const dataRoot=mkdtempSync(join(tmp,'desk-'));
 cpSync(join(tmp,prefix,'projects',pid),join(dataRoot,'projects',pid),{recursive:true});
 const edit=JSON.parse(readFileSync(join(out,'modifyLive.json'),'utf8'));
 const app=await startServer({...config.options,dataRoot,port:0,modelClient:{async chat(messages){
  if(id==='watch'&&!record.replayed&&JSON.parse(messages.at(-1).content).request===edit.text){record.replayed=1;return {content:edit.content};}
  record.calls++;throw Error('Unexpected model request');
 }}});
 const view=page.locator('.lr-app'),row=name=>view.locator('.lr-row').filter({hasText:name}),role=page.locator('.studio-bp-role select');
 const snap=step=>page.screenshot({path:join(tmp,run+'-'+id+'-'+step+'.png')});
 const command=async fn=>{
  const [r]=await Promise.all([page.waitForResponse(r=>r.url().includes('/trials')&&r.request().method()==='POST'),fn()]);
  assert.equal(r.status(),200);const t=await r.json();assert.equal(t.contract?.version,'rdl/2');return t;
 };
 const writes=[];page.on('request',r=>{if(r.url().endsWith('/trials')&&r.method()==='POST'&&r.postDataJSON()?.kind==='command')writes.push(r.postDataJSON().actionId);});
 const change=async (id,n=1)=>{
  const value=await role.locator('option').evaluateAll((opts,{id,n})=>opts.find(o=>o.value===id+(n===1?'':'#'+n)||o.value===id+'#'+n)?.value,{id,n});
  assert.ok(value,id+' #'+n+' '+await role.innerText());
  const t=await command(()=>role.selectOption(value));await page.waitForFunction(x=>document.querySelector('.studio-bp-role select')?.value===x&&!document.querySelector('.studio-bp-role select').disabled,value);
  assert.equal(t.roleId,id);assert.equal(t.participant,n);return t;
 };
 const watch=id==='watch',open=id==='public',restricted=['handler','team'].includes(id),form=view.locator('form');
 const submit=async(name,place)=>{
  await view.locator('.lr-actions button.primary').first().click();const fields=form.locator('input[type=text],textarea');
  await fields.first().fill(name);if(place)await fields.nth(1).fill(place);
  const r=await command(()=>form.locator('[type=submit]').click());assert.equal(r.last.status,'allowed');assert.notEqual(r.last.before,r.last.after);await form.waitFor({state:'hidden'});return r;
 };
 const check=(key,ok)=>{assert.ok(ok,key);record.observed.push(key);};
 try{
  await page.goto(app.baseUrl+'/?project='+pid);await view.waitFor();const guide=page.getByTestId('project-understanding');await guide.waitFor();
  record.guide=await guide.innerText();record.people=await role.innerText();
  check('the guide and trial agree',!record.guide.includes('发现偏差')&&!record.guide.includes('没有找到对应操作'));
  const A=watch?'黑翅长脚鹬':'周末会开放吗',B=watch?'红嘴鸥':'周日几点关门',C=watch?'白鹭':'有志愿者报名表吗';
  if(id==='news'){
   const first=await submit('周日开放');
   check('publish has no review step',first.commands.length===1&&await row('周日开放').count()===1);
   const visitor=await command(()=>role.selectOption('role.r2'));
   await row('周日开放').waitFor();
   check('visitor reads without a publish button',!await view.locator('.lr-actions button').count());
   await row('周日开放').click();await view.locator('article').waitFor();check('visitor detail',(await view.innerText()).includes('周日开放'));
   const op=first.commands[0],values=Object.fromEntries(op.inputs.map(f=>[f.id,f.id.endsWith('.id')?'new-entry':'周五闭馆']));
   const url=app.baseUrl+'/api/projects/'+pid+'/requirement-space/trials';
   const denied=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:'test.reader',version:visitor.version,expectedRevision:visitor.revision,roleId:visitor.roleId,kind:'command',actionId:op.id,input:values})});
   const result=await denied.json();record.refusal={status:result.last?.status,http:denied.status};
   check('reader command refused, stored rows unchanged',result.last?.status==='denied'&&result.worldHash===first.worldHash&&result.linkedRecords.tables[0].rows.length===1);
   await page.reload();await view.waitFor();const back=await command(()=>role.selectOption('role.r1'));
   check('publisher sees no unintended addition',back.worldHash===first.worldHash&&back.linkedRecords.tables[0].rows.length===1);
   await row('周日开放').waitFor();await snap('publisher');return;
  }
  if(restricted){
   const team=id==='team';
   check('no duplicate scope warnings',!record.guide.includes('暂未核实'));
   check('guide distinguishes the two reviewer scopes',record.guide.includes(team?'另一位维修员也能':'另一位维修员看不到')&&!record.guide.includes('未处理的那条仍不可见')&&!record.guide.includes('未落实'));
   await submit('打印机','漏墨');await submit('投影仪','无图像');
   check('writer cannot close',!await view.locator('.lr-shortcut').count());
   await change('role.r1',2);await row('打印机').waitFor();check('employees see both open orders',await row('投影仪').count()===1);
   await row('打印机').click();await view.locator('article').waitFor();
   await change('role.r2');await row('打印机').waitFor();await snap('open');
   await row('打印机').locator('..').locator('.lr-shortcut').click();await form.waitFor();
   const done=await command(()=>form.locator('[type=submit]').click());assert.equal(done.last.status,'allowed');await row('打印机').waitFor();
   check('handler sees own closure',/已结单/.test(await row('打印机').innerText()));
   check('no repeat by handler',await view.locator('.lr-shortcut').count()===1);
   await change('role.r2',2);await row('投影仪').waitFor();await snap('other');
   check('second handler scope matches selected answer',await row('打印机').count()===(team?1:0));
   await page.reload();await row('投影仪').waitFor();check('second handler refresh',await row('打印机').count()===(team?1:0));
   await change('role.r1',2);await row('投影仪').waitFor();
   check('previously open detail removed',!(await view.innerText()).includes('打印机')&&!(await view.innerText()).includes('漏墨'));
   check('loss of access explained without disclosing status',(await view.innerText()).includes('当前列表中已无法查看')&&!(await view.innerText()).includes('已结单'));
   await change('role.r1');await row('打印机').waitFor();check('author retains closed record',/已结单/.test(await row('打印机').innerText()));
   return;
  }
  const x=await submit(A,watch?'东湖':'');record.afterCreate=await view.innerText();await snap('submitted');
  check('writer reads only when permitted',await row(A).count()===(open||watch?1:0));
  await page.reload();await view.waitFor();record.afterReload=await view.innerText();
  if(id==='review')check('a saved submission has a scoped receipt after refresh',/已提交/.test(record.afterReload)&&!/还没有记录|从上方/.test(record.afterReload));
  if(watch&&mode==='discard'){
   const composer=page.locator('#hci-conversation-form');await composer.locator('textarea').fill(edit.text);await composer.locator('.studio-send').click();
   const preview=page.getByTestId('rule-preview');await preview.locator('.lr-app').waitFor({timeout:12000});
   const understanding=page.getByTestId('project-understanding');
   await page.getByTestId('apply-rule').waitFor();await snap('preview');
   record.previewGuide=await understanding.innerText();
   check('new scope matches understanding and hides existing row in preview',!record.previewGuide.includes('只有本人和社长能看')&&!record.previewGuide.includes('发现偏差')&&!record.previewGuide.includes('本人提交')&&!(await preview.innerText()).includes(A));
   await page.reload();await preview.locator('.lr-app').waitFor();
   check('preview restored without generation',!(await preview.innerText()).includes(A)&&record.replayed===1);
   await page.getByTestId('discard-rule').click();await preview.waitFor({state:'hidden'});await row(A).waitFor();
   check('discard restores original guide and existing row',(await understanding.innerText()).includes('本人提交')&&await row(A).count()===1);
   await page.reload();await row(A).waitFor();check('discard survives refresh',!await preview.count()&&await row(A).count()===1);
  }
  if(!open)await submit(B,watch?'西湖':'');
  const peer=await change('role.r1',2);
  check('second writer visibility',await row(A).count()===(open?1:0)&&!await row(B).count());
  check('no inherited receipt',!peer.last&&!peer.history.length&&!(await view.innerText()).includes('已提交'));
  if(open){check('the guide explains immediate sharing',record.guide.includes('立即'));await row(A).click();check('reader can open public detail',(await view.locator('article').innerText()).includes(A));return;}
  if(watch){await submit(C,'南湖');check('peer has own control',await row(C).count()===1&&!await row(A).count());}
  const inbox=await change('role.r2');await row(A).waitFor();await row(B).waitFor();await snap('inbox');
  const actions=name=>view.locator('.lr-object').filter({has:page.locator('.lr-row').filter({hasText:name})}).locator('.lr-shortcut');
  const rejectBranch=id==='review'&&source!=='corrected';
  check('review choices per pending row',await actions(A).count()===(rejectBranch?2:1));
  const count=writes.length;
  const openAction=async(name,word)=>{await actions(name).filter({hasText:word}).press('Enter');await form.waitFor();assert.ok((await form.innerText()).includes(name));};
  await openAction(A,/通过|公开/);check('editor explicitly asks for confirmation',/确认/.test(await form.locator('[type=submit]').innerText()));await form.getByRole('button',{name:'取消'}).click();await row(A).waitFor();
  check('no write when opening or cancelling',writes.length===count);
  const previous=await change('role.r1',2);check('cancelled approval still invisible',previous.worldHash===inbox.worldHash&&!await row(A).count());
  await change('role.r2');await openAction(A,/通过|公开/);const approved=await command(()=>form.locator('[type=submit]').click());assert.equal(approved.last.status,'allowed');await row(A).waitFor();
  if(rejectBranch){await openAction(B,/驳回/);const rejected=await command(()=>form.locator('[type=submit]').click());assert.equal(rejected.last.status,'allowed');}
  await page.reload();await view.waitFor();await row(A).waitFor();
  check('no repeat control after reload',await actions(A).count()===0);await snap('reviewed');
  if(!rejectBranch)check('unprocessed control still actionable',await actions(B).count()===1);
  const changed=await change('role.r1',2);await row(A).waitFor();
  check('peer sees selected release and no rejected or pending control',!await row(B).count()&&(!watch||await row(C).count()===1));
  check('no control row in reader results',changed.linkedRecords.tables[0].rows.every(r=>!Object.values(r).includes(B)));
  await row(A).click();check('released detail accessible',(await view.locator('article').innerText()).includes(A));
  await page.reload();await view.waitFor();check('refresh restores only authorized content',!(await view.innerText()).includes(B));
  if(mode==='fixtureAdopt'||mode==='afterDraft'){
   // Disposable fixture only. Exercise the same persisted working version with
   // one public record and two private ones. This is not a real user adoption.
   record.simulated=true;record.simulatedAdoptions=0;
   const old=await change('role.r1');await row(B).waitFor();
   const before=old.worldHash;
   const startDraft=page.getByRole('button',{name:'按原型整理验收条件',exact:true});
   const criteria=page.locator('.process-criteria textarea');
   const draft=async key=>{
    await page.getByTestId('studio-review-open').click();await startDraft.waitFor({timeout:10000});
    check('prior draft absent '+key,!await criteria.count());
    await startDraft.click();await criteria.first().waitFor({timeout:10000});
    record[key]=await criteria.evaluateAll(fields=>fields.map(f=>f.value).join('\n'));
    await page.getByTestId('studio-review-close').click();await view.waitFor();
   };
   if(mode==='afterDraft'){
    await draft('priorDraft');check('previous criteria include own pending rows',record.priorDraft.includes('本人提交'));
    await page.reload();await row(B).waitFor();
   }
   const composer=page.locator('#hci-conversation-form');await composer.locator('textarea').fill(edit.text);await composer.locator('.studio-send').click();
   const preview=page.getByTestId('rule-preview');await preview.locator('.lr-app').waitFor({timeout:12000});
   await preview.locator('.lr-row').filter({hasText:A}).waitFor();
   check('preview keeps approved row and hides pending rows',!(await preview.innerText()).includes(B)&&!(await preview.innerText()).includes(C));
   const [adoption]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/linked-display')&&r.request().method()==='POST'&&r.request().postDataJSON().mode==='adopt'),page.getByTestId('apply-rule').click()]);
   assert.equal(adoption.status(),200);record.simulatedAdoptions++;
   await preview.waitFor({state:'hidden'});await row(A).waitFor();await page.reload();await row(A).waitFor();
   record.adoptedGuide=await guide.innerText();
   check('applied scope persists in both panels',!await row(B).count()&&!await row(C).count()&&!record.adoptedGuide.includes('本人提交')&&!record.adoptedGuide.includes('发现偏差')&&!record.adoptedGuide.includes('试用副本'));
   if(mode==='afterDraft'){
    await draft('newDraft');check('changed visibility replaces old criterion',!record.newDraft.includes('本人提交')&&record.newDraft.includes('已通过'));
    await page.reload();await row(A).waitFor();check('drafting does not restore visibility',!await row(B).count()&&!await row(C).count());
   }
   const second=await change('role.r1',2);await row(A).waitFor();
   check('second author loses access to own pending record',!await row(C).count()&&!await row(B).count()&&second.contract.peerCheck.ownVisible===false);
   const kept=await change('role.r2');await row(B).waitFor();await row(C).waitFor();
   check('all three original records survive with unchanged data',kept.worldHash===before&&kept.linkedRecords.tables[0].rows.length===3);
   check('only the two pending items are actionable',!await actions(A).count()&&await actions(B).count()===1&&await actions(C).count()===1);
   await openAction(B,/通过/);const released=await command(()=>form.locator('[type=submit]').click());assert.equal(released.last.status,'allowed');
   await change('role.r1',2);await row(B).waitFor();await page.reload();await row(B).waitFor();
   check('previously pending row can still be released, peer control stays hidden',await row(A).count()===1&&!await row(C).count());
   check('the change uses one replay and no extra requests',record.replayed===1&&record.calls===0);
   await snap('adopted');
  }
 }catch(e){record.visible=(await view.innerText({timeout:500}).catch(()=>'' )).slice(-450);await snap('error');throw e;}
 finally{record.writes=writes;await app.close();}
}
try{for(const id of groups.split(',')){
 assert.ok(['public','review','watch','team','handler','news'].includes(id));const r={id,size,observed:[],calls:0,browser:browser.version(),errors:[],approvals:0};results.push(r);
 const page=await browser.newPage({viewport:{width:+size,height:size==='1440'?900:800}});page.setDefaultTimeout(5000);page.on('pageerror',e=>r.errors.push(e.message));
 try{await test(page,id,r);assert.deepEqual(r.errors,[]);assert.equal(r.calls,0);r.status='passed';}
 catch(e){r.status='failed';r.failure=e.message.slice(0,270);console.log(e.stack.slice(0,430),r.visible);process.exitCode=1;}
 finally{await page.close();console.log(id,r.status,r.observed.length);}
}}finally{await browser.close();writeFileSync(join(out,run+'.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});}


