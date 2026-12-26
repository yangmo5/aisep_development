import {url, out} from './isolated.mjs';
import {chromium} from '../../../../code/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import {writeFileSync,readFileSync,mkdirSync} from 'node:fs';
const root=out+'/studio-score';mkdirSync(root,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});const p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});p.setDefaultTimeout(14000);
const notes={project:project,mode:'Chrome, synthetic answer, isolated trial',steps:[],errors:[],conversationPosts:0};
p.on('pageerror',e=>notes.errors.push(e.message));p.on('request',r=>{if(r.url().includes('/conversation')&&r.method()==='POST')notes.conversationPosts++});
const f=p.frameLocator('iframe').first(),left=f.locator('#leftBtn'),right=f.locator('#rightBtn'),reset=f.locator('#resetBtn'),who=p.getByRole('button',{name:/切换试用身份 ·/});
const shot=async n=>{await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:root+'/'+n+'.png'})};
const text=(sel,v)=>f.locator(sel).filter({hasText:new RegExp('^'+v+'$')}).waitFor();
async function check(l,r,win){await Promise.all([text('#leftScore',String(l)),text('#rightScore',String(r))]);if(win)await text('#winner',win);if(!win)await f.locator('#leftBtn:enabled').waitFor();assert.equal(await left.isDisabled(),!!win);assert.equal(await right.isDisabled(),!!win);for(const e of ['#leftScore','#rightScore'])assert.ok(await f.locator(e).evaluate(n=>{const a=n.getBoundingClientRect(),b=n.closest('button').getBoundingClientRect();return a.top>=b.top-1&&a.bottom<=b.bottom+1&&a.left>=b.left-1&&a.right<=b.right+1}),`visible score ${e}`);}
async function mark(note,l,r,win){await check(l,r,win);const status=await f.locator('#status').innerText();notes.steps.push({note,actor:await who.getAttribute('aria-label'),scores:[l,r],status,locked:await left.isDisabled(),win});console.log(note,l,r,status);}
async function score(btn,l,r,win){await btn.click();await check(l,r,win)}
async function switchUser(){const prev=await who.getAttribute('aria-label');await who.click();const group=p.getByRole('group',{name:'切换试用身份'});const btn=group.locator('button[aria-pressed="false"]').first();await btn.waitFor();const name=await btn.locator('b').innerText();await btn.focus();await p.keyboard.press('Enter');await p.getByRole('button',{name:new RegExp('切换试用身份 · '+name)}).waitFor();assert.notEqual(prev,await who.getAttribute('aria-label'));}
try{
 await p.goto(url);await p.locator('button').filter({hasText:/乒乓球/}).first().click();await who.waitFor();await f.locator('#leftBtn:enabled,#resetBtn:enabled').first().waitFor();
 if(await reset.isEnabled())await reset.click();await mark('initial',0,0);
 for(let i=1;i<=10;i++){await score(left,i,i-1);await score(right,i,i)}await mark('deuce',10,10);await shot('deuce');await score(left,11,10);await mark('lead only',11,10);await shot('lead');
 await p.reload();await mark('reload',11,10);await switchUser();await f.locator('#leftBtn:enabled').waitFor();const second=await f.locator('#leftScore').innerText();console.log('second',second);if(second==='0'){await mark('independent second person',0,0);await score(right,0,1);await reset.click();await check(0,0)}else{await mark('same match',11,10);}
 await switchUser();await mark('back',11,10);await score(left,12,10,'左侧胜');await mark('win',12,10,'左侧胜');await shot('win');await reset.click();await mark('reset',0,0);
 for(let i=1;i<=11;i++)await score(right,0,i,i===11?'右侧胜':undefined);await mark('regular win',0,11,'右侧胜');await reset.click();await mark('ready',0,0);await shot('ready');
 assert.deepEqual(notes.errors,[]);assert.equal(notes.conversationPosts,0);notes.passed=true;
}catch(e){await shot('problem');notes.issue=e.message;throw e;}finally{writeFileSync(root+'/browser.json',JSON.stringify(notes,null,2));await browser.close();}
