import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');const f=name=>path.join(import.meta.dirname,name);
const list=JSON.parse(fs.readFileSync(f('showcase.json')));const folder=f(process.argv[2]||'studio');fs.mkdirSync(folder);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const checks=[];
try{for(const item of list.reverse()){
 const {key,url}=item,errors=[],viewport='DFGHJLNPT'.includes(key)?{width:1280,height:800}:{width:1440,height:900};
 const page=await browser.newPage({viewport,timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(11000);
 const result={key,url,viewport,errors};checks.push(result);
 try{const api=`http://127.0.0.1:4343/api/projects/${item.id}/requirement-space/`;
 const trial=async()=>{const res=await fetch(api+'trials');assert.equal(res.status,200);return res.json();};
 const before=await trial();assert.equal(before.working.hash,item.working);result.world=before.worldHash;
 page.on('pageerror',e=>errors.push(e.message));await page.context().route('**/*',r=>{const req=r.request();if(req.url().startsWith('http://127.0.0.1:4343/')&&(req.method()==='GET'||(req.url()===api+'trials'&&req.postDataJSON()?.kind==='query')))return r.continue();errors.push(req.url());return r.abort();});
 const res=await page.goto(url);assert.equal(res.status(),200);const bp=page.locator('.studio-bp[aria-busy=false]').first();await bp.waitFor();await page.waitForTimeout(350);
 if(key==='M'){await bp.locator('.lr-row').filter({hasText:'晚班'}).first().click();await bp.getByText('乙',{exact:true}).first().waitFor();}
 if(key==='K'){await bp.getByRole('button',{name:'编辑'}).first().click();await bp.locator('.cp-render h2').waitFor();}
 if(key==='E'){await bp.getByRole('button',{name:'编辑'}).first().click();await bp.locator('.cp-swatch').waitFor();}
 const text=await bp.innerText();result.text=text;assert.doesNotMatch(text,/加载失败|无法试用|当前原型还不能试|undefined|NaN/u);
 const check={Q:/36\.50[\s\S]*导出 CSV|导出 CSV[\s\S]*36\.50/,D:/20.*22/,B:/AISEP 中文首页/,K:/小记/,M:/已录取[\s\S]*候补/,N:/导出 SRT/,P:/36\.50/,R:/2\.75/,O:/15/,C:/42/,J:/拖入音频/,T:/00:30:00/}[key];if(check)assert.match(text,check);
 assert.ok((await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth))<4);await page.screenshot({path:path.join(folder,key+'.png')});
 if('QDMTNJ'.includes(key)){
   await page.getByText('需求理解',{exact:true}).first().click();await page.locator('.doc-section').first().waitFor();
   result.readback=(await page.locator('.doc-section').allInnerTexts()).join('\n').slice(0,460);
   if('QNJ'.includes(key))assert.match(result.readback,/可在原型中试/);
 }
 const after=await trial();assert.equal(after.worldHash,before.worldHash);assert.equal(after.working.hash,item.working);assert.deepEqual(errors,[]);result.ok=true;
 }catch(e){result.ok=false;errors.push(e.message.slice(0,330));await page.screenshot({path:path.join(folder,key+'-failed.png')});process.exitCode=1;}
 finally{await page.context().close();fs.writeFileSync(path.join(folder,'checks.json'),JSON.stringify(checks,null,2)+'\n');console.log(key,result.ok,errors);}
}}finally{await browser.close();}
