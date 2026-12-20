import {createRequire} from 'node:module';import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const {chromium}=createRequire(new URL('../../../code/package.json',import.meta.url))('playwright');
const base='http://127.0.0.1:4360',work='proposal/evidence/2026-12-19-loop/',out=process.argv[2];fs.mkdirSync(out,{recursive:false});
const read=id=>JSON.parse(fs.readFileSync(path.join(work,id,'receipt.json'),'utf8'));
const items=[{key:'board',id:read('board-final').example.project},...read('example-store').items,...process.argv.slice(3).flatMap(folder=>read(folder).items)];
const report={base,health:(await (await fetch(base+'/api/health')).json()).ok,browser:'',checks:[],errors:[]};assert.ok(report.health);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});report.browser=browser.version();
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2));
try{for(const width of [1440,1280]){
 const p=await browser.newPage({viewport:{width,height:width===1440?900:800}});p.setDefaultTimeout(7500);
 const fail=e=>report.errors.push(e.message);p.on('pageerror',fail);p.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/conversation'))report.errors.push('Unexpected conversation');});
 for(const {key,id} of items){const url=base+'/?lang=zh-CN&project='+id;const check={key,width,id,url};report.checks.push(check);
 try{await p.goto(url);const panel=p.getByTestId('project-understanding'),main=p.getByTestId('studio-prototype');await panel.waitFor();await main.waitFor();
 const select={seating:'.ax-place.taken',board:'.lr-row',radar:'.cp-compare-choice',recipes:'.cp-row',soil:'[data-qty-row]',pulse:'[data-preset]',pickup:'.ho-record',procurement:'.lr-row',groups:'.lr-row'}[key];
 await main.locator(select).first().waitFor();check.understanding=await panel.innerText();check.count=await main.locator(select).count();assert.ok(check.count>0);
 if(key==='seating'){assert.equal(check.count,12);assert.match(check.understanding,/视角/);await main.getByTestId('reverse-grid').waitFor();}
 if(key==='radar'){assert.equal(await main.locator('.cp-compare-options input:checked').count(),2);await main.frameLocator('.cp-visual iframe').locator('body').getByText(/江湾里/).first().waitFor();}
 if(key==='board')assert.match(check.understanding,/V3/);
 if(['board','procurement'].includes(key)){assert.match(check.understanding,/已核对/);assert.doesNotMatch(check.understanding,/暂未核实|发现偏差/);}
 if(key==='soil')assert.match(check.understanding,/V2/);
 if(key==='pickup')assert.equal(check.count,3);
 check.projects=await p.locator('button[data-action=select][data-project-id]').count();await p.waitForTimeout(300);
 check.horizontal=await main.evaluate(n=>[n.clientWidth,n.scrollWidth]);assert.ok(check.horizontal[1]<=check.horizontal[0]+1);check.passed=true;
 }catch(error){check.reason=error.message.slice(0,200);process.exitCode=1;}
 finally{save();console.log(key,width,check.passed,check.reason??check.count);await p.screenshot({path:path.join(out,key+'-'+width+'.png')});}
 }
 await p.close();
}}finally{await browser.close();save();}


