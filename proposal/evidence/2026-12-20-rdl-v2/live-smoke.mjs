import {createRequire} from 'node:module';import {readFileSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');const dir=import.meta.dirname;
const live=JSON.parse(readFileSync(join(dir,'studio.json')));const b=await chromium.launch({channel:'chrome'});
const rows=[];try{for(const [width,height] of [[1440,900],[1280,800]]){
 const page=await b.newPage({viewport:{width,height}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(9000);
 for(const {key,pid,worldHash,revision,contract} of live.receipts.slice().reverse()){
  const response=await page.goto('http://127.0.0.1:4397/?project='+pid);assert.equal(response.status(),200);let record={key,pid,width,height};
  if(key==='brief'){
   await page.getByText('留言板最主要的使用方式是哪一种？',{exact:false}).first().waitFor();const all=await page.locator('body').innerText();assert.match(all,/AI 建议|AI建议/);record.questions=1;
  }else{
   await page.locator('.lr-app').waitFor();const summary=page.getByTestId('project-understanding');await summary.waitFor();
   const t=await (await page.request.get('http://127.0.0.1:4397/api/projects/'+pid+'/requirement-space/trials')).json();
   assert.equal(t.worldHash,worldHash);assert.equal(t.contract.hash,contract);assert.equal(t.revision,revision);
   if(key==='a-V2-kiln'){
    assert.match(await summary.innerText(),/另一位学员/);assert.equal(await page.locator('.lr-shortcut').count(),2);assert.equal(t.contract.peerCheck.status,'passed');
   }
   record.bound=t.contract.version;record.revision=t.revision;
  }
  record.overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);assert.equal(record.overflow,false);assert.equal(errors.length,0);
  if(key==='brief'||key==='a-V2-kiln')await page.screenshot({path:join(dir,key+'-'+width+'.png')});
  rows.push(record);console.log(width,key,'ok');
 }
 await page.close();
}}finally{await b.close();writeFileSync(join(dir,'live-smoke.json'),JSON.stringify({browser:b.version(),rows},null,2));}
