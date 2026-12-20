import {createRequire} from 'node:module';import assert from 'node:assert/strict';import path from 'node:path';import fs from 'node:fs';
const f=n=>path.join(import.meta.dirname,n);
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const output=[];const label=process.argv[2]||'showcase-check';assert.ok(!fs.existsSync(f(label+'.json')));
const root='http://127.0.0.1:4338';const {defaultSelection}=await (await fetch(root+'/api/models')).json();assert.equal(defaultSelection.model,'deepseek-flash');assert.equal(defaultSelection.reasoningEffort,'high');
try{for(const row of JSON.parse(fs.readFileSync(f('showcase.json'),'utf8'))){
 const trial=await (await fetch(root+'/api/projects/'+row.id+'/requirement-space/trials')).json();assert.deepEqual(trial.working,row.working);
 assert.deepEqual((trial.activity.rows??[]).map(({amount,date})=>({amount,date})),row.samples);
 const page=await browser.newPage({timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(7000);
 const errors=[],posts=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
 for(const width of [1440,1280]){
  const height=width===1440?900:800;await page.setViewportSize({width,height});
  if(width===1440)await page.goto(row.url);
  const target=page.getByTestId('activity-app');await target.waitFor();await page.evaluate(()=>document.fonts.ready);
  const info=await target.evaluate(el=>({title:el.querySelector('h2').textContent,overflow:el.scrollWidth-el.clientWidth,offscreen:[...el.querySelectorAll('input,button')].filter(b=>b.offsetWidth&& (b.getBoundingClientRect().bottom>innerHeight||b.getBoundingClientRect().right>innerWidth||b.scrollWidth>b.clientWidth+1)).map(b=>b.dataset.testid)}));
  if(width===1280||row.key==='G')await page.screenshot({path:f(`${label}-${row.key}-${width}.png`)});
  output.push({key:row.key,id:row.id,width,height,errors,posts,...info});console.log(row.key,width,info);assert.ok(info.overflow<=1);assert.deepEqual(info.offscreen,[]);assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);
 }
 await page.close();
}}finally{await browser.close();fs.writeFileSync(f(label+'.json'),JSON.stringify({defaultSelection,output},null,2)+'\n');}
