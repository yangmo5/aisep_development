import {url, out} from './isolated.mjs';
import {chromium} from '../../../../code/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import {writeFileSync,readFileSync} from 'node:fs';
import {openKernel} from '../../../../code/kernel/runtime/runtime.mjs';
const root=out+'/studio-board';const get=f=>JSON.parse(readFileSync(new URL('../studio-board/'+f,import.meta.url),'utf8'));
const notes={mode:'isolated Studio Chrome with synthetic members, plus in-memory kernel probe',steps:[],conversationPosts:0,errors:[]};
const c=get('answer/contract.json'),k=openKernel(c);const a={id:'a',roles:['member']},b={id:'b',roles:['member']},x={id:'other',roles:[]};const read=actor=>k.query(c.queries[0].id,actor);
try{
 const post=k.command('post_message',a,{text:'作品交流会'});assert.equal(post.status,'ok');const before=read(b);assert.equal(before.rows.length,1);const id=before.rows[0]._id;
 const other=k.command('delete_message',b,{messageId:id});assert.equal(other.status,'denied');assert.deepEqual(read(a),before);
 const outsider=read(x);assert.equal(outsider.status,'denied');const mine=k.command('delete_message',a,{messageId:id});assert.equal(mine.status,'ok');assert.deepEqual(read(b).rows,[]);
 notes.probe={id,other:other.status,afterRejectedUnchanged:true,outsider:outsider.status,mine:mine.status,afterOwnRemoval:read(b).rows};
}finally{k.close()}
const browser=await chromium.launch({channel:'chrome'}),p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});p.setDefaultTimeout(11500);
p.on('pageerror',e=>notes.errors.push(e.message));p.on('request',r=>{if(r.url().includes('/conversation')&&r.method()==='POST')notes.conversationPosts++});
const f=p.frameLocator('iframe').first(),who=p.getByRole('button',{name:/切换试用身份 ·/}), txt=f.locator('#post-text'),send=f.locator('#send'),rows=f.locator('li.note');
const first='周三的作品交流会改到三楼小剧场，下午四点开始。',second='收到！我带上新剪的短片，放映后一起聊聊。',extra='先占个位，稍后补上片名。';
const row=t=>rows.filter({hasText:t});
async function note(action){notes.steps.push({action,actor:await who.getAttribute('aria-label'),records:await rows.evaluateAll(es=>es.map(e=>({id:e.dataset.aisepId,text:e.querySelector('.txt').textContent,author:e.querySelector('.who').textContent,canDelete:!!e.querySelector('.del')})))});}
async function create(t){await txt.fill(t);await send.click();await row(t).locator('.del').waitFor();await note('post')}
async function change(){await who.click();const pick=p.getByRole('group',{name:'切换试用身份'}).locator('button[aria-pressed=false]').first();const actor=await pick.locator('b').innerText();await pick.focus();await p.keyboard.press('Enter');await p.getByRole('button',{name:new RegExp('切换试用身份 · '+actor)}).waitFor();}
async function shot(n){await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:root+'/'+n+'.png'});}
try{await p.goto(url);await p.locator('nav button').filter({hasText:/留言/}).filter({hasNotText:'样例'}).first().click();await txt.waitFor();await note('initial');assert.equal(await rows.count(),0);
 await create(first);await create(extra);await change();await row(extra).waitFor();await row(first).locator('.del').waitFor({state:'detached'});await note('second member reads');assert.equal(await rows.locator('.del').count(),0);await create(second);assert.equal(await rows.locator('.del').count(),1);await shot('second');
 await change();await row(extra).locator('.del').waitFor();await row(second).waitFor();assert.equal(await row(second).locator('.del').count(),0);await row(extra).locator('.del').click();await row(extra).waitFor({state:'detached'});await note('remove own');await p.reload();await row(first).locator('.del').waitFor();await row(second).waitFor();assert.equal(await rows.count(),2);await note('reload');await shot('first');
 await change();await row(second).locator('.del').waitFor();await row(first).waitFor();assert.equal(await rows.count(),2);assert.equal(await row(first).locator('.del').count(),0);await note('other member after deletion');await shot('final');assert.equal(notes.conversationPosts,0);assert.deepEqual(notes.errors,[]);notes.passed=true;console.log(notes.probe,notes.steps.length);
} catch(e){notes.issue=e.message;await shot('issue');throw e}finally{writeFileSync(root+'/browser.json',JSON.stringify(notes,null,2)+'\n');await browser.close();}
