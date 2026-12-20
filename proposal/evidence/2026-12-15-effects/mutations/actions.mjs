// A single driver per task. These actions do not know which browser got the fault.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {parseCsv} from './assertions.mjs';

export async function exercise({code,page,api,localOrigin,calendar,folder,run}){
  const root=page.locator('.studio-bp[aria-busy="false"]').first();
  const panel=root.getByTestId(({M:'linked-records',D:'activity-app'})[code]||'collection');
  const ready=()=>panel.waitFor();
  async function reload(){await page.reload();await ready();}
  async function shot(label,which=page){
    const name=label+'.png';await which.screenshot({path:path.join(folder,name),animations:'disabled'});
    run.screens.push(name);
  }
  async function send(button,status='allowed'){
    const [response]=await Promise.all([page.waitForResponse(r=>r.url()===api&&r.request().method()==='POST'&&r.request().postDataJSON().kind==='command'),button.click()]);
    assert.equal(response.status(),200);const v=await response.json(),post=response.request().postDataJSON();
    run.actions.push({action:post.actionId,input:post.input,revision:v.revision,status:v.last?.status,world:v.worldHash});
    assert.equal(v.last?.status,status);await ready();return v;
  }
  async function fill(form,values){
    const fields=form.locator('input,textarea');assert.equal(await fields.count(),values.length);
    for(const [i,x] of values.entries())await fields.nth(i).fill(String(x));
  }
  async function addRow(values){
    const form=panel.locator('form.cp-form');await fill(form,values);
    await send(form.locator('button[type=submit]'));
    await panel.locator('.cp-row').filter({hasText:values[0]}).waitFor();
  }
  const o=run.observation;
  await ready();
  if(code==='B'){
    const entries=[['书店','/bookshop'],['图书馆','/library']];o.localOrigin=localOrigin;o.stored={};o.visits=[];
    for(const [name,link] of entries)await addRow([name,localOrigin+link]);
    await reload();await panel.locator('.cp-row').nth(1).waitFor();await shot('saved');
    for(const [title,link] of entries){
      o.stored[title]=await panel.locator('.cp-row').filter({hasText:title}).innerText();
      for(const how of ['click','Enter']){
        const target=panel.getByRole('link',{name:title,exact:true}),popup=await target.getAttribute('target')==='_blank';
        const navigation=page.context().waitForEvent('response',r=>r.request().isNavigationRequest()&&new URL(r.url()).origin===localOrigin);
        const [to,r]=await Promise.all([popup?page.waitForEvent('popup'):page,navigation,how==='click'?target.click():target.press('Enter')]);
        await to.waitForLoadState('load');const h=to.getByRole('heading',{level:1});await h.waitFor();
        o.visits.push({title,how,url:to.url(),marker:await h.innerText(),http:r.status(),networkUrl:r.url()});
        await shot(link.slice(1)+'-'+how,to);
        if(popup){await to.close();await page.bringToFront();}else{await page.goBack();await ready();}
      }
    }
  }else if(code==='D'){
    o.calendar=calendar;
    for(const [date,amount] of [[calendar[5],21],[calendar[6],20],[calendar[6],22],[calendar[4],0]]){
      await panel.getByTestId('activity-date').fill(date);await panel.getByTestId('activity-amount').fill(String(amount));
      await send(panel.getByTestId('activity-add'));
      await panel.locator('.act-detail summary').filter({hasText:`（${run.actions.length}）`}).waitFor();
    }
    async function readings(phase,name){
      const columns=panel.getByTestId('activity-history').locator('.act-column:visible');await columns.first().waitFor();
      const days=[];
      for(const c of await columns.all()){
        const dots=c.locator('.act-point:visible');
        days.push({date:await c.getAttribute('data-date'),label:await c.locator('b:visible').innerText(),points:await dots.count(),
          titles:await dots.evaluateAll(nodes=>nodes.map(n=>n.title))});
      }
      o[phase]={total:await panel.locator('[data-testid="activity-total"]:visible').innerText(),unit:await panel.getByTestId('activity-unit').innerText(),days};
      await shot(name);
    }
    await readings('即时','immediate');await reload();await readings('刷新','reload');
    await panel.locator('.act-detail summary').click();await panel.locator('.act-detail time:visible').first().waitFor();
    o.history=await panel.locator('.act-detail > div:visible').evaluateAll(nodes=>nodes.map(n=>[n.querySelector('time').innerText,n.querySelector('b').innerText]));
    await shot('raw');
  }else if(code==='Q'){
    await addRow(['青釉杯','36.50']);await reload();const row=panel.locator('.cp-row').filter({hasText:'青釉杯'});
    o.row=await row.innerText();await shot('saved');
    // Listen from before the click. Give both runs the same full observation window.
    o.downloads=[];o.windowMs=4000;const received=[];const start=performance.now();
    function onDownload(download){received.push({download,ms:Math.round(performance.now()-start)});}
    page.on('download',onDownload);
    await panel.getByRole('button',{name:'导出 CSV',exact:true}).click();
    const clicked=performance.now();await wait(o.windowMs);page.off('download',onDownload);
    o.observedAfterClickMs=Math.round(performance.now()-clicked);o.notice=await panel.locator('.cp-notice').innerText();
    await shot('after-click');
    for(const [i,{download,ms}] of received.entries()){
      const file=`received-${i+1}.csv`,dest=path.join(folder,file);await download.saveAs(dest);assert.equal(await download.failure(),null);
      const bytes=fs.readFileSync(dest);o.downloads.push({name:download.suggestedFilename(),file,ms,bytes:bytes.length,
        sha256:createHash('sha256').update(bytes).digest('hex'),parsed:parseCsv(bytes)});
    }
  }else if(code==='M'){
    const form=panel.locator('form'),button=name=>panel.getByRole('button',{name,exact:true});
    async function command(name,values,status){
      await button(name).click();await fill(form,values);return send(form.locator('button[type=submit]'),status);
    }
    async function roster(phase,name){
      // Presence synchronizes with the end of the current detail read. Only genuinely
      // displayed rows count as evidence; attached hidden rows are diagnostic only.
      const table=panel.locator('table.lr-table');await table.waitFor({state:'attached'});
      const visible=await table.isVisible();
      const visibleRows=await table.locator('tbody tr:visible').evaluateAll(rows=>rows.map(r=>[...r.cells].map(c=>c.innerText.trim())));
      o[phase]={className:await panel.locator('article.lr-detail h3').innerText(),visible,visibleRows,
        attachedRows:await table.locator('tbody tr').count(),panelText:await panel.innerText()};
      await shot(name);
    }
    async function group(title,size,people){
      await command('新建班级',[title,size]);await panel.getByText(title,{exact:true}).waitFor();
      for(const person of people){await command('报名',[person]);await panel.locator('table.lr-table').getByText(person,{exact:true}).waitFor();}
    }
    await group('早班',2,['丁','甲','戊']);await roster('另班之前','other-before');
    await group('晚班',1,['甲','乙','丙']);await roster('候补','waiting');
    const queued=run.actions.length,world=run.actions.at(-1).world;
    const denied=await command('退出报名',['丁'],'denied');
    o.denial={status:denied.last.status,unchanged:world===denied.worldHash,draft:await form.locator('input').inputValue()};
    await shot('denied');await fill(form,['甲']);await send(form.locator('button[type=submit]'));
    await roster('即时','promoted');await reload();await roster('刷新','reload');
    await button('← 返回列表').click();await panel.locator('.lr-row').filter({hasText:'早班'}).press('Enter');
    await roster('另班之后','other-after');o.commandsAfterQueue=run.actions.slice(queued).map(a=>a.action);
  }
}
