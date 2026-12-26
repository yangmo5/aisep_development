import {url, out} from './isolated.mjs';
import {chromium} from '../../../../code/node_modules/playwright/index.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const root=out+'/studio-nine';const browser=await chromium.launch({channel:'chrome'});
const p=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN'});p.setDefaultTimeout(13000);
const notes={mode:'Chrome, synthetic isolated project, no question or answer',steps:[],errors:[],conversationPosts:0};
p.on('pageerror',e=>notes.errors.push(e.message));p.on('request',r=>{if(r.url().includes('/conversation')&&r.method()==='POST')notes.conversationPosts++});
const f=p.frameLocator('iframe').first(),left=f.locator('#btnLeft'),right=f.locator('#btnRight'),reset=f.locator('#btnReset');
const shot=async n=>{await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:root+'/'+n+'.png'})};
async function check(l,r,win=false){await Promise.all([['#numLeft',l],['#numRight',r]].map(([s,v])=>f.locator(s).filter({hasText:new RegExp('^'+v+'$')}).waitFor()));await f.locator(win?'#btnLeft:disabled':'#btnLeft:enabled').waitFor();assert.equal(await right.isDisabled(),win);const status=await f.locator('#stLabel').innerText();if(win)assert.match(status,/结束/);notes.steps.push({l,r,win,status});}
async function add(button,l,r,win=false){await button.click();await check(l,r,win)}
try{await p.goto(url);await p.locator('button').filter({hasText:/排球/}).first().click();await left.waitFor();await f.locator('#btnLeft:enabled,#btnReset:visible').first().waitFor();if(await reset.isVisible())await reset.click();await check(0,0);
for(let i=1;i<=8;i++){await add(left,i,i-1);await add(right,i,i)}await shot('tie');await add(right,8,9,true);await shot('first-nine');await p.reload();await check(8,9,true);await reset.click();await check(0,0);
for(let i=1;i<=9;i++)await add(left,i,0,i===9);await reset.click();await check(0,0);await shot('ready');assert.deepEqual(notes.errors,[]);assert.equal(notes.conversationPosts,0);notes.passed=true;console.log('passed',notes.steps.length)}catch(e){await shot('issue');notes.issue=e.message;throw e}finally{writeFileSync(root+'/browser.json',JSON.stringify(notes,null,2)+'\n');await browser.close()}
