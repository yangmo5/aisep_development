import {url, out} from './isolated.mjs';
import {chromium} from '../../../../code/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import {writeFileSync,readFileSync} from 'node:fs';
const root=out+'/studio-board';const get=f=>JSON.parse(readFileSync(new URL('../studio-board/'+f,import.meta.url),'utf8'));
const original=get('browser.json').steps.at(-1).records;
const browser=await chromium.launch({channel:'chrome'});const p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});p.setDefaultTimeout(11000);
const notes={mode:'Chrome on existing synthetic project, no writes',steps:[],errors:[],conversationPosts:0};
p.on('pageerror',e=>notes.errors.push(e.message));p.on('request',r=>{if(r.url().includes('/conversation')&&r.method()==='POST')notes.conversationPosts++});
const f=p.frameLocator('iframe').first(),who=p.locator('.k-people > button'),txt=f.locator('#post-text'),rows=f.locator('li.note');
const change=async()=>{await who.click();const pick=p.locator('.k-people .dropdown button[aria-pressed=false]').first();const actor=await pick.locator('b').innerText();await pick.focus();await p.keyboard.press('Enter');await p.getByRole('button',{name:new RegExp('切换试用身份 · '+actor)}).waitFor()};
async function check(label,active,en=false){const names=en?['Lin Xia','Chen Chen']:['林夏','陈晨'];await txt.waitFor();await rows.locator('.who').filter({hasText:names[0]}).first().waitFor();await rows.locator('.who').filter({hasText:names[1]}).first().waitFor();await rows.nth(active).locator('button.del').waitFor();
 const records=await rows.evaluateAll(es=>es.map(e=>({id:e.dataset.aisepId,text:e.querySelector('.txt').textContent,author:e.querySelector('.who').innerText,canDelete:!!e.querySelector('.del')})));
 assert.deepEqual(records,original.map((r,i)=>({...r,author:names[i],canDelete:i===active})));assert.ok((await who.getAttribute('aria-label')).includes(names[active]));notes.steps.push({label,actor:await who.getAttribute('aria-label'),records});await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:root+'/'+label+'.png'});}
const language=async name=>{await p.locator('button.language').click();await p.locator('.side-bottom .dropdown button').filter({hasText:name}).first().click()};
try{await p.goto(url);await p.locator('nav button').filter({hasText:/留言墙/}).first().click();await check('author-zh',0);await change();await check('author-second',1);await language('English');await check('author-en',1,true);await language('简体中文');await p.reload();await check('author-reload',1);assert.equal(notes.conversationPosts,0);assert.deepEqual(notes.errors,[]);notes.passed=true;console.log('names, owners and records match after switching twice',notes.steps.length);
} catch(e){await p.screenshot({path:out+'/alias-issue.png'});throw e}finally{if(notes.passed)writeFileSync(root+'/names.json',JSON.stringify(notes,null,2)+'\n');await browser.close();}
