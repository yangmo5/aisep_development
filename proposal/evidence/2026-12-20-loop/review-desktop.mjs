// Desktop read-only handoff boundary: only enter the review, never confirm it.
import {desktop} from './browser.mjs';
import {load,dir} from './common.mjs';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const [tag,sizes,...sources]=process.argv.slice(2);
await desktop(tag,sources,async({page,open,trial,proto,guide,snap,dump,width,rec,write})=>{
 page.setDefaultTimeout(9500);
 const starts=page.getByTestId('studio-review-open'),close=page.getByTestId('studio-review-close'),panel=page.locator('#studio-release-panel');
 const chat=page.locator('textarea[name=message]:visible');
 const text=(key,suffix,body)=>writeFileSync(join(dir,tag,width+'-'+key+'-'+suffix+'.txt'),body+'\n');
 const inspect=async el=>el.evaluate(n=>{const r=n.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height),overflow:n.scrollWidth>n.clientWidth+1,scrollY:n.scrollHeight-n.clientHeight}});
 for(const [i,name] of sources.entries()){
  const {key}=load(name);const result={key,name};rec.steps.push(result);write();
  try{
   await open(i);const before=await trial();result.working=before.working.hash;result.world=before.worldHash;result.status=before.businessCheck?.status;
   result.guide=await guide.innerText();text(key,'understanding',await guide.ariaSnapshot());await dump(key);result.layout={prototype:await inspect(proto),chat:await inspect(chat),guide:await inspect(guide)};
   await snap(key);assert.equal(result.layout.prototype.overflow,false);
   const draft='先留着这句，等会儿再改 '+key;await chat.fill(draft);assert.equal(await starts.getAttribute('data-destination'),'review');
   result.trigger=await starts.innerText();await starts.focus();await page.keyboard.press('Enter');await panel.waitFor();await close.waitFor();
   result.review=await panel.innerText();text(key,'handoff',await panel.ariaSnapshot());result.reviewLayout=await inspect(panel);await snap(key+'-review');
   result.focusOnEntry=await page.locator('#studio-release-title').evaluate(n=>n===document.activeElement);
   await close.focus();await page.keyboard.press('Enter');await panel.waitFor({state:'hidden'});await proto.waitFor();
   result.focusOnReturn=await starts.evaluate(n=>n===document.activeElement);
   const after=await trial();assert.equal(after.working.hash,result.working);assert.equal(after.worldHash,result.world);
   assert.equal(await chat.inputValue(),draft);assert.equal(await guide.innerText(),result.guide);await chat.fill('');
   assert(result.focusOnEntry&&result.focusOnReturn);assert.equal(rec.models.length,0);assert.equal(rec.posts.length,0);result.ok=true;
  }catch(e){result.error=e.message.slice(0,450);result.ok=false;await snap(key+'-oops').catch(()=>{});console.error(key,result.error)}
  write();
 }
 assert(rec.steps.every(s=>s.ok));
},sizes==='all'?[1440,1280]:[1440]);
