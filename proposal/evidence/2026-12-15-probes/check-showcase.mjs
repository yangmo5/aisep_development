import assert from 'node:assert/strict';import fs from 'node:fs';import {read,write,f,cases} from './inputs.mjs';import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const label=process.argv[2];assert.match(label,/^[a-z0-9]+$/);assert.ok(!fs.existsSync(f(label+'.json')));
const project=read('showcase.json'),result=[];
try{for(const entry of project){const {key,id,url}=entry,width='BDFHJLNP'.includes(key)?1280:1440;
 const page=await browser.newPage({viewport:{width,height:width===1280?800:900},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(7500);
 const item={key,id,width,errors:[],posts:[]};result.push(item);page.on('pageerror',e=>item.errors.push(e.message));
 await page.route('**/*',route=>{const r=route.request(),u=new URL(r.url());if(u.origin!=='http://127.0.0.1:4342')return route.abort();if(r.method()==='POST'){item.posts.push(u.pathname);if(!u.pathname.endsWith('/requirement-space/trials'))return route.abort();}return route.continue()});
 try{
  const response=await page.goto(url);item.http=response.status();assert.equal(item.http,200);
  if(key==='N')await page.getByText('工具的校对功能必须提供到什么程度？',{exact:true}).first().waitFor();else await page.locator('.studio-bp[aria-busy=false]').first().waitFor();
  await page.waitForTimeout(250);const body=await page.locator('body').innerText();item.visible=body.includes(cases[key]);item.screen=key==='N'?body.slice(-340):await page.locator('.studio-bp').first().innerText();
  if(key==='D'){await page.locator('.act-detail summary').click();await page.screenshot({path:f(label+'-D.png')});item.values=await page.locator('.act-detail').innerText();}
  if(key==='Q'){await page.locator('.studio-bp').getByText('CSV export of price list entries',{exact:true}).first().click();await page.waitForTimeout(460);item.csv=await page.locator('.studio-bp').first().innerText();}
  item.scroll=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  if(key!=='N'){const test=await fetch(`http://127.0.0.1:4342/api/projects/${id}/requirement-space/trials`);const t=await test.json();item.same=t.working.hash===entry.working;item.flow=t.flowCheck?.status;assert.ok(item.same);}
  assert.ok(item.visible);item.ok=true;
 }catch(e){item.errors.push(e.message.slice(0,330));process.exitCode=1;}
 finally{console.log(key,item.ok,item.scroll,item.errors);await page.close();write(label+'.json',result)}
}}finally{await browser.close()}
