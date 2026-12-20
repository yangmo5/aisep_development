import assert from 'node:assert/strict';
import path from 'node:path';
import {checkStudio} from './studio-helper.mjs';
const select=run=>!process.argv[2]||process.argv.includes(run);
if(select('list'))await checkStudio('list','list-v1',async({page,loc,find,shot,pass,trial,submit})=>{
 const fill=(n,v)=>loc(`.cp-app [name=f${n}]`).fill(v),save=()=>loc('.cp-app .cp-primary').first().click(),rows=loc('.cp-row');
 const initial=await trial();await fill(2,'暮雨');await save();assert.equal((await trial()).revision,initial.revision);assert.equal(await loc('.cp-app [name=f2]').inputValue(),'暮雨');
 await fill(1,'山水');await submit(save);await fill(1,'山水');await submit(save);assert.equal(await rows.count(),2);
 await loc('.cp-search input').fill('暮雨');assert.equal(await rows.count(),1);await rows.locator('[aria-label*=编辑]').click();await fill(3,'第三章');await submit(save);
 await page.reload();await rows.nth(1).waitFor();assert.equal(await rows.filter({hasText:'第三章'}).count(),1);await shot('two');
 await rows.filter({hasText:'暮雨'}).locator('[aria-label*=删除]').click();await submit(()=>loc('.cp-danger').click());assert.equal(await rows.count(),1);assert.doesNotMatch(await rows.innerText(),/第三章/);
 pass('Empty title retains author. Two same-title rows remain distinct through search, edit, reload and delete.');
 await find('collection-export-menu').click();const done=page.waitForEvent('download');await page.getByText('下载空白原型',{exact:true}).click();const d=await done;await d.saveAs(path.join(import.meta.dirname,'list-studio.html'));pass('Blank offline HTML exported for independent browser replay.');
});
if(select('board'))await checkStudio('board',process.env.BOARD_RUN||'board-v1',async({page,loc,shot,pass,submit})=>{
 assert.deepEqual(await loc('.cp-lane').evaluateAll(x=>x.map(t=>t.getAttribute('aria-label'))),['待安排','执行中','已完成']);
 await loc('.cp-app [name=f1]').fill('场地预定');await loc('.cp-app [name=f2]').fill('张江');await submit(()=>loc('.cp-app .cp-primary').click());
 assert.equal(await loc('.cp-row[draggable=true],.cp-row [aria-label*=删除]').count(),0);
 await submit(()=>loc('.cp-stage').selectOption({label:'执行中'}));await loc('.cp-row [aria-label*=编辑]').click();await loc('.cp-app [name=f2]').fill('江雨');await submit(()=>loc('.cp-app .cp-primary').click());
 await page.reload();await loc('.cp-row').waitFor();assert.equal(await loc('.cp-stage').inputValue(),'执行中');assert.match(await loc('.cp-row').innerText(),/江雨/);await shot('done');pass('Three named columns, edit and selector preserve state and owner with drag and delete disabled.');
});
if(select('calc'))await checkStudio('calc','calc-v1',async({page,loc,shot,pass,trial,submit})=>{
 const fill=(n,v)=>loc(`.cp-app [name=f${n}]`).fill(v);const save=()=>loc('.cp-app .cp-primary').click();
 await fill(1,'展板');await fill(2,'12.34');await fill(3,'-1');const start=await trial();await save();assert.equal((await trial()).worldHash,start.worldHash);await fill(3,'3');await submit(save);await page.reload();await loc('.cp-row').waitFor();assert.match(await loc('.cp-row .cp-amount').innerText(),/37\.02/);await shot('total');pass('Negative count refused, CNY 12.34 x 3 = 37.02 saved and reloaded.');
});
