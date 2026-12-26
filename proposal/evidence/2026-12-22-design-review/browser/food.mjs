import {url, out} from './isolated.mjs';
import {chromium} from '../../../../code/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import {writeFileSync,readFileSync,mkdirSync} from 'node:fs';
const root=out+'/studio-food';mkdirSync(root,{recursive:true});
const browser=await chromium.launch({channel:'chrome'}), notes={project:project,mode:'isolated synthetic trial with two independent Chrome contexts',steps:[],post:0,errors:[]};
async function open(width,height){const p=await browser.newPage({viewport:{width,height},locale:'zh-CN'});p.setDefaultTimeout(10000);p.on('pageerror',e=>notes.errors.push(e.message));p.on('request',r=>{if(r.url().includes('/conversation')&&r.method()==='POST')notes.post++});await p.goto(url);await p.locator('button').filter({hasText:/共享冰箱/}).first().click();const f=p.frameLocator('iframe').first(),who=p.getByRole('button',{name:/切换试用身份 ·/});await who.waitFor();await f.locator('#btnRefresh').waitFor();return {p,f,who}}
async function change({p,who,f},index){await who.click();const group=p.getByRole('group',{name:'切换试用身份'});const b=group.locator('button').nth(index);await b.waitFor();const name=await b.locator('b').innerText();await b.focus();await p.keyboard.press('Enter');await p.getByRole('button',{name:new RegExp('切换试用身份 · '+name)}).waitFor();if(index>=2)await f.locator('#fname').waitFor({state:'hidden'});else await f.locator('#fname').waitFor();return name;}
const row=(s,id)=>s.f.locator(`[data-aisep-entity="Food"][data-aisep-id="${id}"]`);
const shot=async ({p},name)=>{await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:root+'/'+name+'.png'})};
async function snap(s,stage){const rows=await s.f.locator('[data-aisep-entity="Food"]').evaluateAll(rows=>rows.map(r=>({id:r.dataset.aisepId,name:r.querySelector('.name')?.textContent,claimed:r.querySelector('[data-aisep-field="claimed"]')?.textContent,canClaim:r.tagName==='BUTTON'&&!r.disabled})));notes.steps.push({stage,who:await s.who.getAttribute('aria-label'),rows});console.log(stage,JSON.stringify(rows));return rows;}
const stage=async (s,id,value)=>row(s,id).locator('[data-aisep-field="claimed"]').filter({hasText:value}).waitFor();
let a,b;
try{
 a=await open(1440,900);await a.f.locator('#fname').waitFor();await a.f.locator('#list > *').first().waitFor();let initial=await snap(a,'volunteer');if(!initial.length)await shot(a,'empty');
 if(!initial.length){for(const [i,name] of ['燕麦面包','燕麦面包','苹果'].entries()){await a.f.locator('#fname').fill(name);await a.f.locator('#btnReg').click();await row(a,i+1).waitFor();}}
 const items=await snap(a,'registered');assert.equal(items.length,3);assert.ok(items.every(i=>!i.canClaim));assert.equal(items[0].name,items[1].name);assert.equal(items[0].claimed,'待认领');await shot(a,'registered');
 b=await open(1280,800);const participants=await Promise.all([change(a,2),change(b,3)]);assert.notEqual(...participants);
 for(const s of [a,b]){await row(s,1).waitFor();await s.f.locator('button[data-aisep-command="claimFood"]').first().waitFor();assert.equal((await snap(s,'before')).filter(i=>i.canClaim).length,3);await s.f.locator('#fname').waitFor({state:'hidden'});}
 await shot(a,'before');await Promise.all([row(a,1).click(),row(b,1).click()]);await Promise.all([stage(a,1,'已被认领'),stage(b,1,'已被认领')]);
 await Promise.all([a.f.locator('#msg.show').waitFor(),b.f.locator('#msg.show').waitFor()]);const results=await Promise.all([a.f.locator('#msg').innerText(),b.f.locator('#msg').innerText()]);notes.outcomes=results;console.log(results);assert.equal(results.filter(t=>t.includes('认领成功')).length,1);assert.equal(results.filter(t=>/无法再次认领|已不存在/.test(t)).length,1);
 await Promise.all([shot(a,'person-a'),shot(b,'person-b')]);
 for(const s of [a,b]){const states=await snap(s,'after');assert.deepEqual(states.map(x=>x.canClaim),[false,true,true]);assert.deepEqual(states.map(x=>x.claimed),['已被认领','待认领','待认领']);const t=await s.f.locator('#list').innerText();for(const name of participants)assert.equal(t.includes(name),false);}
 await change(a,0);await stage(a,1,'已被认领');assert.equal((await snap(a,'volunteer after')).some(x=>x.canClaim),false);await a.p.reload();await stage(a,1,'已被认领');await snap(a,'reload');await shot(a,'after-reload');assert.deepEqual(notes.errors,[]);assert.equal(notes.post,0);notes.passed=true;
}catch(e){notes.issue=e.message;if(a)await shot(a,'issue');throw e;}finally{writeFileSync(root+'/browser.json',JSON.stringify(notes,null,2));await browser.close();}
