// Trigger only the explicit local draft action in a throwaway copy. Never click
// accept, approval, application generation or deployment controls.
import {desktop} from './browser.mjs';
import {load,dir} from './common.mjs';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const [tag,...sources]=process.argv.slice(2);
await desktop(tag,sources,async({page,open,trial,proto,guide,snap,dump,width,rec,write})=>{
 page.setDefaultTimeout(13000);
 const starts=page.getByTestId('studio-review-open'),close=page.getByTestId('studio-review-close'),panel=page.locator('#studio-release-panel');
 const local=panel.getByRole('button',{name:'按原型整理验收条件',exact:true});
 const text=(key,suffix,body)=>writeFileSync(join(dir,tag,width+'-'+key+'-'+suffix+'.txt'),body+'\n');
 for(const [i,name] of sources.entries()){
  const {key}=load(name);const result={key,name};rec.steps.push(result);write();
  try{
   await open(i);const before=await trial();result.working=before.working.hash;result.workingRev=before.working.revision;result.initialVersion=before.version;result.initialBusiness=before.businessCheck;result.world=before.worldHash;result.status=before.businessCheck?.status;
   result.guide=await guide.innerText();assert.equal(await starts.getAttribute('data-destination'),'review');
   await starts.focus();await page.keyboard.press('Enter');await panel.waitFor();await close.waitFor();
   result.initial=await panel.innerText();
   if(await local.count()){
    await local.focus();const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.request().postDataJSON()?.action==='suggest-process-review'),page.keyboard.press('Enter')]);
    result.http=response.status();const data=await response.json();result.draft=data;await page.waitForLoadState('networkidle');
    await panel.waitFor();result.review=await panel.innerText();text(key,'draft',await panel.ariaSnapshot());await snap(key+'-draft');
   }else{result.blocked='No local draft option';await snap(key+'-blocked')}
   await close.focus();await page.keyboard.press('Enter');await panel.waitFor({state:'hidden'});await proto.waitFor();
   const after=await trial();result.after={hash:after.working.hash,revision:after.working.revision,world:after.worldHash,version:after.version,guide:await guide.innerText(),business:after.businessCheck};
   assert.equal(after.working.hash,result.draft?.working?.hash??result.working);assert.equal(after.worldHash,result.world);
   result.localDraft=result.http===200&&result.draft?.ok===true;
   await page.reload();await proto.waitFor();await guide.waitFor();const reloaded=await trial();result.reload={hash:reloaded.working.hash,world:reloaded.worldHash,guide:await guide.innerText(),business:reloaded.businessCheck?.status};
   assert.equal(reloaded.working.hash,after.working.hash);assert.equal(reloaded.worldHash,result.world);
   result.guideChanged=(await guide.innerText())!==result.guide;assert.equal(rec.models.length,0);result.ok=true;
  }catch(e){result.error=e.message.slice(0,450);result.ok=false;await snap(key+'-oops').catch(()=>{});console.error(key,result.error)}
  write();
 }
 assert(rec.steps.every(s=>s.ok));
},[1440]);
