// Browser inspection of Studio's first review step only. Block writes and off-host requests.
const fs=require('node:fs'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const items=JSON.parse(fs.readFileSync(__dirname+'/readiness.json','utf8')),output=[];
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true});
try{for(const c of items){
 const p=await b.newPage({viewport:{width:1440,height:900}}),writes=[],errors=[];p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',route=>{const req=route.request();if(['GET','HEAD'].includes(req.method())&&new URL(req.url()).origin==='http://127.0.0.1:4356')return route.continue();writes.push(req.method());return route.abort()});
 await p.goto('http://127.0.0.1:4356/?lang=zh-CN&project='+c.project);await p.locator('.project-summary').waitFor();await p.getByTestId('studio-review-open').click();const r=p.locator('#studio-release-host');await r.getByRole('button',{name:/起草验收条件/}).first().waitFor();
 const buttons=await r.getByRole('button').allTextContents();const local=buttons.includes('按原型整理验收条件');const obj={project:c.project,local,buttons,errors,writes};output.push(obj);console.log(c.project,local,buttons.join(' / '));if(c.project.endsWith('9c0f43')||c.project.endsWith('b9997e'))await p.screenshot({path:__dirname+'/'+c.project+'.png'});
 assert.equal(local,c.offeredLocal);assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);await p.close();
}}finally{fs.writeFileSync(__dirname+'/entry.json',JSON.stringify(output,null,2));await b.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
