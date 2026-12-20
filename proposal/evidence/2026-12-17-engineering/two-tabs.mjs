// Two independently deployed applications open in one normal browser profile.
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import assert from 'node:assert/strict';
import {locate} from './application.mjs';
const [suffix,tag]=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);
const {chromium}=createRequire(import.meta.url)('playwright'),browser=await chromium.launch({channel:'chrome',headless:true});
const result={date:new Date().toISOString(),steps:[],suffix,ok:false};
try{
 const ctx=await browser.newContext({viewport:{width:1280,height:800}}),pages=[];
 for(const [k,role,cell]of [['9c0f43','role.nurse','V-A'],['08b8b7','role.printer','J-201']]){
  const {url,credentials,revision}=locate(suffix,'p_20261216_'+k);
  const account=JSON.parse(fs.readFileSync(credentials)).find(a=>a.roles.includes(role));
  const p=await ctx.newPage();p.setDefaultTimeout(8000);await p.goto(url);await p.locator('[name=username]').fill(account.username);
  await p.locator('[name=password]').fill(account.password);await p.locator('#login button').click();await p.locator('#lists table').waitFor();
  result.steps.push({role,revision,login:true});pages.push({p,role,cell});
 }
 for(const {p,role,cell}of pages){await p.reload({waitUntil:'networkidle'});const present=await p.locator('#lists table').isVisible();result.steps.push({role,recordsVisible:present,loginAgain:await p.locator('#login [name=username]').isVisible()});}
 assert.ok(result.steps.filter(s=>s.recordsVisible).length===2,'both apps keep their signed-in desktop after refresh');result.ok=true;
}finally{await browser.close();console.log(result.steps);fs.writeFileSync(path.join(import.meta.dirname,tag+'.json'),JSON.stringify(result,null,2),{flag:'wx'})}
