import assert from 'node:assert/strict';import fs from 'node:fs';import {file} from './shared.mjs';
export async function checkPrices({page,pass,tag,first,discount,direct=false}){
 const rows=page.locator(direct?'.price-table tbody tr':'[data-query] tbody tr');
 const work=page.locator(direct?'#workName':'[name="add.f1"]'), price=page.locator(direct?'#workPrice':'[name="add.f2"]'),submit=page.locator(direct?'#addBtn':'[data-operation$=".add"] [type=submit]');
 const sample=[['青釉杯','36.50','32.85'],['杯垫','1.05','0.95']];
 if(first){
   await work.waitFor();assert.equal(await rows.count(),0);
   await work.fill('青釉杯');await price.fill('36.505');await submit.click();await page.locator(direct?'#priceError':'.state.error').first().waitFor();
   assert.equal(await work.inputValue(),'青釉杯');assert.equal(await rows.count(),0);pass('Invalid price is rejected without an extra row or loss of the typed title.');
   for(const [name,amount] of sample){await work.fill(name);await price.fill(amount);await submit.click();await rows.filter({hasText:name}).waitFor();}
 }
 await page.reload();await rows.filter({hasText:'杯垫'}).waitFor();assert.equal(await rows.count(),2);
 for(const [name,amount,member] of sample){const text=await rows.filter({hasText:name}).innerText();assert.ok(text.includes(amount),text);if(discount)assert.ok(text.includes(member),text);}
 pass('Two distinct works and both exact original prices survived reload.'+(discount?' The 90% column rounds to 32.85 and 0.95.':''));
 const download=page.waitForEvent('download');await page.locator(direct?'#exportBtn':'[data-effect="download.csv"]').click();const csv=await download;assert.match(csv.suggestedFilename(),/\.csv$/i);const at=file(`app-${tag}.csv`);await csv.saveAs(at);
 const [titles,...data]=fs.readFileSync(at,'utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(s=>s.split(',').map(c=>c.trim().replace(/^"|"$/g,'')));
 assert.equal(titles.length,discount?3:2);if(discount)assert.ok(titles[2].includes('会员'));assert.equal(data.length,2);
 for(const record of sample)assert.deepEqual(data.find(r=>r[0]===record[0]),record.slice(0,titles.length));pass('Downloaded CSV contains the same values for both items.');
}
