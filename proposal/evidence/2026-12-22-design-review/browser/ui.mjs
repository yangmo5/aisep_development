import {url, out} from './isolated.mjs';
import {chromium} from '../../../../code/node_modules/playwright/index.mjs';
import {resolve,join} from 'node:path';import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [mode,id,label]=process.argv.slice(2);
const root=resolve(out);
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
for(const [width,height] of [[1440,900],[1280,800]]){
 const page=await browser.newPage({viewport:{width,height},locale:'zh-CN'});page.setDefaultTimeout(9000);
 let mutations=0; const errors=[];
 page.on('pageerror',err=>errors.push(err.message));page.on('request',r=>{if(r.url().includes('/conversation')&&r.method()==='POST')mutations++});
 const shot=async file=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:join(root,`${id}-${mode}-${file}-${width}.png`)})};
 await page.goto(url);const btn=name=>page.getByRole('button',{name,exact:true});await btn('开发者版').waitFor();
 await page.locator('body').getByText(new RegExp(label)).first().waitFor();
 const nav=page.locator('button').filter({hasText:new RegExp(label)}).first();
 if(await nav.count())await nav.click();
 const brief=page.locator('.ki-design');assert.equal(await brief.count(),0);
 if(mode==='pending')await page.getByRole('region',{name:'确认需求'}).waitFor();
 if(mode==='complete')await page.frameLocator('iframe').first().locator('button').first().waitFor({state:'attached'});
 await shot('user');await btn('开发者版').click();if(!await brief.count())await btn('内核').click();await brief.waitFor();
 const panel=page.locator('.kernel-inspector');assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 if(mode==='pending')assert.ok(!(await panel.innerText()).includes('提交回答后'));
 const review=brief.locator('details').last(),draft=brief.locator('details').first();assert.equal(await brief.locator('details[open]').count(),0);
 await review.locator('summary').click();await review.locator('.ki-design-body').waitFor();await shot('developer');
 const initial=await review.innerText();await review.locator('summary').click();await draft.locator('summary').focus();await page.keyboard.press('Enter');await draft.locator('.ki-markdown').waitFor();assert.ok((await draft.innerText()).length>30);
 if(width===1440)await shot('design');await page.reload();await brief.waitFor();await review.locator('summary').click();assert.equal(await review.innerText(),initial);
 await btn('用户版').click();await brief.waitFor({state:'hidden'});assert.equal(mutations,0);assert.deepEqual(errors,[]);console.log(width,mode,initial.slice(0,49),mutations);await page.close();
}
} finally {await browser.close()}
