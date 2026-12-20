import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {code,dir,read,digest} from './meter.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const model=read('direct-list-compact');
const sourceFile=path.join(code,'data',model.workspace,'workspace/index.html');
const saved=path.join(dir,'list-direct-interrupted.html');
if(!fs.existsSync(saved))fs.copyFileSync(sourceFile,saved,fs.constants.COPYFILE_EXCL);
assert.equal(digest(fs.readFileSync(saved)),digest(fs.readFileSync(sourceFile)));
assert.equal(model.requirement,read('list-v1').request);
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{for(const direct of [true,false]){
 const label=direct?'direct':'studio',file=direct?saved:path.join(dir,'list-studio.html');
 const result={label,input:read('list-v1').request,conditions:'Local file, fresh profile, offline, 1280 x 800, same steps, synthetic values. Different delivery prompts and model identifiers. No inference of general superiority.',run:direct?model.run:'list-v1',sha256:digest(fs.readFileSync(file)),bytes:fs.statSync(file).size,artifact:direct?'partial candidate saved before metering cutoff, provider completion unconfirmed':'downloaded empty offline prototype',checks:[],errors:[],external:[]};
 const ctx=await browser.newContext({viewport:{width:1280,height:800},offline:true});const page=await ctx.newPage();page.setDefaultTimeout(3000);
 page.on('request',r=>{if(/^https?:/.test(r.url()))result.external.push(new URL(r.url()).protocol);});page.on('dialog',d=>d.accept());page.on('pageerror',e=>result.errors.push(e.message));
 try{
  await page.goto(pathToFileURL(file).href);const loc=s=>page.locator(s),fields=direct?['#title','#author','#note']:['[name=f1]','[name=f2]','[name=f3]'];
  const save=()=>loc(direct?'#saveBtn':'.cp-primary').first().click(),rows=loc(direct?'article.book':'.cp-row');
  const pass=n=>result.checks.push(read('additional').list.expected[n]);const title=loc(fields[0]),author=loc(fields[1]),note=loc(fields[2]);
  await author.fill('暮雨');await save();assert.equal(await author.inputValue(),'暮雨');assert.equal(await rows.count(),0);pass(0);
  await title.fill('山水');await save();await title.fill('山水');await save();assert.equal(await rows.count(),2);pass(1);
  const search=loc(direct?'#search':'.cp-search input');await search.fill('暮雨');assert.equal(await rows.count(),1);pass(2);
  await rows.locator(direct?'[data-edit]':'[aria-label*=编辑]').click();await note.fill('第三章');await save();await page.reload();await rows.nth(1).waitFor();assert.equal(await rows.filter({hasText:'第三章'}).count(),1);pass(3);
  await page.screenshot({path:path.join(dir,'compare-'+label+'.png')});
  await rows.filter({hasText:'暮雨'}).locator(direct?'[data-del]':'[aria-label*=删除]').click();if(!direct)await loc('.cp-danger').click();
  await page.reload();await rows.first().waitFor();assert.equal(await rows.count(),1);assert.match(await rows.innerText(),/山水/);assert.doesNotMatch(await rows.innerText(),/暮雨|第三章/);pass(4);
  assert.deepEqual(result.external,[]);assert.deepEqual(result.errors,[]);result.ok=true;
 }catch(e){result.ok=false;result.error=e.message.slice(0,310);await page.screenshot({path:path.join(dir,'compare-'+label+'-failure.png')});process.exitCode=1;}
 finally{await ctx.close();console.log(label,result.ok,result.checks.length,result.error??'');fs.writeFileSync(path.join(dir,'compare-'+label+'.json'),JSON.stringify(result,null,2)+'\n');}
}}finally{await browser.close();}
