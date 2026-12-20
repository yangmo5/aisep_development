import {read,file,launch} from './kit.mjs';import assert from 'node:assert/strict';import fs from 'node:fs';
const {projects}=read('showcase.json'),browser=await launch(),report={steps:[],errors:[],unexpected:[]};const p=await browser.newPage({viewport:{width:1280,height:800}});p.setDefaultTimeout(8000);
const label=process.argv[2]??'journey';const {id,url}=projects.L;const view=p.locator('.studio-bp[aria-busy=false]'),button=id=>p.getByTestId(id),ready=()=>view.locator('.lr-body').waitFor();
p.on('pageerror',e=>report.errors.push(e.message));p.on('request',r=>{if(r.method()!=='GET'&&!r.url().endsWith('/trials'))report.unexpected.push([r.method(),r.url().split('/').pop()])});
const trial=async()=>{const res=await fetch(`http://127.0.0.1:4345/api/projects/${id}/requirement-space/trials`);assert.ok(res.ok);return res.json()};
try{
 const {worldHash,working}=await trial();await p.goto('http://127.0.0.1:4345/?lang=zh-CN');const project=p.getByText('给书展登记展位和每个展位的参展作品',{exact:false});await project.first().click();await ready();assert.equal(new URL(p.url()).searchParams.get('project'),id);
 const start=async()=>{await view.locator('.lr-row').first().click();await view.locator('.lr-child').nth(2).waitFor();await view.locator('button[data-op-id="action.work.add1"]').click()};await start();const input=p.locator('.lr-form input:visible');const raw='未提交的草稿 · Chapter 3';await input.fill(raw);
 const check=async name=>{await ready();await input.waitFor();const actual=await trial();assert.equal(actual.worldHash,worldHash);assert.equal(actual.working.hash,working.hash);assert.equal(await input.inputValue(),raw);report.steps.push(name);await p.screenshot({path:file(`${label}-${name}.png`)})};
 for(const lang of ['en','zh-CN']){await button('studio-language').selectOption(lang);await p.waitForURL(u=>u.searchParams.get('lang')===lang);await check(lang);await button('studio-review-open').click();await button('prototype-flow').waitFor();if(lang==='en')await p.keyboard.press('Escape');else{await p.reload();await button('prototype-flow').waitFor();await button('studio-review-close').click()}await check(lang+'-return')}
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.unexpected,[]);report.pass=true;
}catch(e){report.errors.push(e.stack.slice(0,350));await p.screenshot({path:file(label+'-error.png')});console.log((await p.locator('body').innerText()).slice(-180));process.exitCode=1}
finally{console.log(report);fs.writeFileSync(file(label+'.json'),JSON.stringify(report,null,2));await browser.close()}
