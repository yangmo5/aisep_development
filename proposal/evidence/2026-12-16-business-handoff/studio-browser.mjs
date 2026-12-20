import {launch} from '../2026-12-16-task-prototypes/fixtures.mjs';
import {manifest} from '../2026-12-16-task-prototypes/lock.mjs';
import {join} from 'node:path';import {readFileSync,writeFileSync} from 'node:fs';import assert from 'node:assert/strict';
const file=f=>join(import.meta.dirname,f), archive=k=>JSON.parse(readFileSync(file(k+'.json'),'utf8'));
const record=process.argv.includes('--record');
const save=obj=>{if(record)writeFileSync(file('studio-browser.json'),JSON.stringify(obj,null,2)+'\n',{flag:'wx'})};
const lock=manifest().sha;assert.equal(archive('studio-projects').lock,lock);
const report={lock,source:'Local 4350 production launcher. Open stored live projects, switch language, navigate to understanding and return from review without approval. Read-only browser checks.',start:new Date().toISOString(),projects:[],errors:[],posts:[]};
const browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});page.setDefaultTimeout(12000);
page.on('pageerror',e=>report.errors.push(e.message));page.on('response',r=>{if(r.status()>=400)report.errors.push([r.status(),new URL(r.url()).pathname]);});page.on('request',r=>{if(r.method()==='POST')report.posts.push(new URL(r.url()).pathname)});
const projects=archive('studio-projects').projects,get=k=>page.getByTestId(k),shot=name=>record&&['talk-scope','blind-retest-numeric','blind-retest-shared'].includes(name)?page.screenshot({path:file('studio-'+name+'.png')}):Promise.resolve();
const loc=s=>page.locator(s),idle=()=>loc('.studio-bp[aria-busy=false] .tf-app,.studio-bp[aria-busy=false] [data-testid=reg-view]').waitFor();
const health=async port=>{assert.ok((await (await fetch(`http://127.0.0.1:${port}/api/health`)).json()).ok);};
try{
 for(const port of [4348,4349,4350])await health(port);
 for(const [i,project] of projects.entries()){
  const {source,id,url}=project,read=async()=>await (await fetch(`http://127.0.0.1:4350/api/projects/${id}/requirement-space/trials`)).json();
  const before=await read();assert.equal(before.worldHash,project.worldHash);assert.equal(before.flowCheck.status,'passed');const start=Date.now();
  await page.setViewportSize(i%2?{width:1280,height:800}:{width:1440,height:900});await page.goto(url);await idle();const elapsed=Date.now()-start;
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(before.surface.plan.kind==='flow')await page.waitForFunction(()=>document.querySelector('.tf-review-status')?.innerText.includes('生成时的 AI 复核'));
  await page.evaluate(()=>document.fonts.ready);await shot(source);
  const p={source,id,elapsedMs:elapsed,playable:true,version:before.working.revision,flowCheck:before.flowCheck.status,isolated:before.flowCheck.scenarios.find(s=>s.independent)?.steps.length,worldHash:before.worldHash};
  if(before.surface.plan.kind==='register'){
    await get('flow-check').locator('summary').click();const expected=({'blind-retest-personal':'核对提醒前一天和当天','blind-retest-numeric':'核对补录旧日期','blind-retest-shared':'占比从 50% 变为 100%','targeted-events':'核对次数与最近一次的操作人'})[source];
    const content=await get('flow-check').innerText();assert.ok(content.includes(expected),source);assert.doesNotMatch(content,/undefined|null|\[object Object\]/);p.projectionChecks=before.flowCheck.scenarios.at(-1).steps.filter(s=>s.kind==='projection').map(s=>s.stage);
    await get('flow-check').scrollIntoViewIfNeeded();await shot(source+'-checks');await get('flow-check').locator('summary').click();
  }
  if(source==='talk-scope'){
   const draft=loc('.tf-compose textarea');await draft.fill('只留在当前浏览器窗口的测试草稿');await page.reload();await idle();assert.match(await draft.inputValue(),/^只留/);await draft.fill('');await get('flow-check').locator('summary').click();await get('task-review').waitFor();assert.match(await get('task-review').innerText(),/生成时的判断/);await get('flow-check').locator('summary').click();p.names=before.surface.people.map(a=>a.display);
  }
  await loc('[data-tab=understanding]').click();await get('doc-trial-inputs').waitFor();assert.match(await get('doc-trial-steps').innerText(),/。/);
  await get('studio-review-open').click();await get('studio-review-close').waitFor();await get('studio-release').waitFor();await page.waitForFunction(()=>document.querySelector('#studio-release-host')?.innerText.length>28);assert.match(await loc('#studio-release-panel').innerText(),/试用流程/);await get('studio-review-close').click();
  await loc('[data-tab=prototype]').click();await idle();await page.goto(url.replace('lang=zh-CN','lang=en'));await idle();await loc('[data-tab=understanding]').click();assert.match(await get('doc-trial-inputs').innerText(),/Required/);await loc('[data-tab=prototype]').click();await idle();
  await page.reload();await idle();p.reopened=true;p.english=true;const current=await read();assert.equal(before.worldHash,current.worldHash);assert.equal(before.revision,current.revision);assert.deepEqual(before.working,current.working);report.projects.push(p);console.log(source,p.elapsedMs,p.isolated);
 }
 assert.equal(report.posts.length,0);assert.deepEqual(report.errors,[]);report.finish=new Date().toISOString();report.lockAfter=manifest().sha;assert.equal(lock,report.lockAfter);save(report);
}catch(e){console.log(report.posts,report.errors);await shot('debug');throw e}finally{await browser.close()}
