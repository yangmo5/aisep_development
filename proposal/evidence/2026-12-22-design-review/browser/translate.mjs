import {url, out} from './isolated.mjs';
import {chromium} from '../../../../code/node_modules/playwright/index.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const b=await chromium.launch({channel:'chrome'});const dir=out+'/studio-food';
const p=await b.newPage({viewport:{width:1440,height:900}});const data={explicitTest:true,posts:[],errors:[]};p.on('pageerror',err=>data.errors.push(err.message));p.on('request',r=>{if(r.method()==='POST')data.posts.push(new URL(r.url()).pathname)});
const trigger=p.locator('button[aria-label^="切换试用身份 ·"]');const current=async()=>{await trigger.waitFor();return await trigger.getAttribute('aria-label')};
const rows=async()=>{const f=p.frameLocator('iframe').first();await f.getByText('燕麦面包',{exact:true}).first().waitFor();return await f.locator('body').innerText()};
try{await p.goto(url);await p.locator('button').filter({hasText:/共享冰箱/}).first().click();data.before=await current();data.beforeRows=await rows();
await p.locator('button.language').click();const menu=p.getByRole('button',{name:'翻译此项目为中文'});await menu.waitFor();await menu.click();await p.locator('button[aria-label^="切换试用身份 ·"][aria-label*="志愿"]').waitFor({timeout:75000});
await p.reload();data.after=await current();data.afterRows=await rows();await trigger.click();data.picker=await p.getByRole('group',{name:'切换试用身份'}).innerText();await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:dir+'/translated.png'});assert.equal(data.beforeRows,data.afterRows);assert.match(data.picker,/志愿/);assert.match(data.picker,/居民/);assert.deepEqual(data.errors,[]);data.ok=true;
} catch(e){data.issue=e.message;await p.screenshot({path:dir+'/translation-issue.png'});throw e}finally{console.log(data);writeFileSync(dir+'/translation-test.json',JSON.stringify(data,null,2)+'\n');await b.close();}
