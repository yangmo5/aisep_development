import fs from 'node:fs';import assert from 'node:assert/strict';import {launch,plan,file,read} from './common.mjs';
const b=await launch();const {projects}=read('showcase.json');const report={browser:b.version(),tests:[],errors:[],scope:'live local Studio on isolated synthetic projects, no generation or adoption'};
const legacy='http://127.0.0.1:4343/?lang=zh-CN&project=p_20261215_a5345a';const stamp=process.argv[2]||'final';
try{for(const size of [{width:1440,height:900},{width:1280,height:800}]){
 const p=await b.newPage({viewport:size});p.setDefaultTimeout(15500);p.on('pageerror',e=>report.errors.push(e.message));
 p.on('request',r=>{if(r.method()==='POST'&&/(conversation|linked-display|collection-view|optional-column|\/build)/.test(r.url()))report.errors.push('unexpected POST '+r.url())});
 for(const [key,{url}] of Object.entries(projects)){
  const check={key,size,url};report.tests.push(check);const shot=async label=>p.screenshot({path:file(`showcase-${stamp}-${size.width}-${key}${label}.png`)});
  try{const res=await p.goto(url);assert.equal(res.status(),200);const pane=p.locator('.studio-bp[aria-busy=false]');await pane.waitFor();
  const log=p.locator('#hci-conversation-log .requirement-message');await log.nth(1).waitFor();check.messages=await log.allTextContents();assert.deepEqual(check.messages,[plan.cases[key].input,plan.cases[key].change]);
  if(key==='I'){
   const frame=p.locator('.cp-visual iframe:visible').contentFrame();const bars=frame.locator('.bar-fill');await bars.nth(1).waitFor();check.bars=await bars.evaluateAll(nodes=>nodes.map(n=>({label:n.parentNode.parentNode.innerText,width:n.getBoundingClientRect().width})));assert.match(check.bars[0].label,/白云\s+24/);assert.match(check.bars[1].label,/青鸟\s+12/);assert.ok(Math.abs(check.bars[0].width/check.bars[1].width-2)<.05);
   await p.locator('.cp-visual iframe:visible').scrollIntoViewIfNeeded();assert.equal(await p.locator('.cp-row').count(),2);
  }
  if(key==='N'){await pane.locator('.cp-row').nth(2).waitFor();check.rows=await pane.locator('.cp-row').allInnerTexts();assert.deepEqual(check.rows,read('new-N-check.json').steps.at(-1).rows);assert.ok(!(await pane.innerText()).includes('合计'));}
  if(key==='L'){await pane.locator('.lr-count').nth(1).waitFor();check.rows=await pane.locator('.lr-row').allInnerTexts();assert.deepEqual(check.rows,['西厅\n参展作品 · 1','东厅\n参展作品 · 2']);}
  if(key==='R'){
    const role=p.locator('.studio-bp select[aria-label="试用角色"]');const start=await role.inputValue();const select=async label=>{await role.selectOption({label});await p.waitForFunction(x=>document.querySelector('.studio-bp[aria-busy=false] select')?.selectedOptions[0]?.textContent===x,label);await pane.locator('.lr-body').waitFor()};
    await select('Visitor');check.visitor=await pane.locator('.lr-row').allInnerTexts();assert.deepEqual(check.visitor,['手套']);await shot('-visitor');await select('Duty staff');check.staff=await pane.locator('.lr-row').allInnerTexts();assert.equal(check.staff.length,2);assert.ok(check.staff[1].includes('红伞'));await shot('-staff');if(start!==await role.inputValue()){await role.selectOption(start);await pane.locator('.lr-body').waitFor();}
  }
  check.overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);assert.ok(check.overflow<=0);await shot('');check.passed=true;console.log(size.width,key,'OK');
  }catch(e){await shot('-error');check.error=e.message.slice(0,360);console.log(key,check.error);process.exitCode=1;}
 }
 if(size.width===1440){const r=await p.goto(legacy);await p.locator('.studio-bp[aria-busy=false]').first().waitFor();report.legacy={url:legacy,http:r.status(),opened:true};}
 await p.close();}
 assert.deepEqual(report.errors,[]);
}finally{fs.writeFileSync(file('showcase-'+stamp+'.json'),JSON.stringify(report,null,2)+'\n');await b.close();}
