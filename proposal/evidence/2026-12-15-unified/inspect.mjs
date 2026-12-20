import {file,read,open,dataDir,launch} from './kit.mjs'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const [arm,key,tag]=process.argv.slice(2);const ref=read(`${arm}-${key}-0.json`);const id=ref.id,target=`${arm}-trial-${tag}`;
const dir=(a,k)=>file('../../../code/'+dataDir(a,k));assert.ok(!fs.existsSync(dir(target,key)));fs.cpSync(dir(arm,key),dir(target,key),{recursive:true});
const browser=await launch(),{app,model}=await open(target,key);const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(3400);const proof={id,key,errors:[],steps:[],modelCalls:0};model.config.fetchImpl=()=>{proof.modelCalls++;throw Error('Unplanned model call')};page.on('pageerror',e=>proof.errors.push(String(e).slice(0,120)));
const pane=page.locator('.studio-bp'),snap=async(name)=>{await page.screenshot({path:file(`${tag}-${name}.png`)});proof.steps.push({name,text:(await pane.innerText()).slice(-580)});};
try{await page.goto(`${app.baseUrl}/?lang=zh-CN&project=${id}`);await page.locator('.studio-bp[aria-busy=false]').waitFor();await page.waitForTimeout(350);await snap('empty');
 if(key==='C'){
 const add=async name=>{const input=pane.locator('form :is(input,textarea):visible').first();await input.fill(name);await input.press('Enter');await pane.getByText(name,{exact:true}).first().waitFor();await page.locator('.studio-bp[aria-busy=false]').waitFor()};
 for(const name of ['小梅','小竹','小兰'])await add(name);await page.waitForTimeout(800);await snap('filled');
 const frame=page.frameLocator('.cp-visual iframe');const readView=async()=>frame.locator('body').innerText();proof.views=[await readView()];
 for(let i=0;i<4;i++){const btn=frame.getByRole('button',{name:/抽一位|抽取|上台|新.*轮|再来|重.*轮/}).first();if(i%2)await btn.press('Enter');else{
 const box=await page.locator('.cp-visual iframe').boundingBox();const b=await btn.evaluate(el=>{const {x,y,width,height}=el.getBoundingClientRect();return {x:x+width/2,y:y+height/2,w:innerWidth}});await page.mouse.click(box.x+b.x*box.width/b.w,box.y+b.y*box.width/b.w);
}await page.waitForTimeout(300);proof.views.push(await readView());await snap('draw'+(i+1))}
 await page.reload();await pane.getByText('小梅',{exact:true}).first().waitFor();await page.waitForTimeout(700);proof.reload=await readView();await snap('reload');
 }else{const inputs=async()=>pane.locator('form :is(input,textarea,select):visible').evaluateAll(items=>items.map(el=>[el.name,el.outerHTML.slice(0,110)]));const btn=pane.getByRole('button',{name:'Register lost item'}).first();await btn.click();proof.inputs=await inputs();await snap('form');
const add=async()=>{await pane.locator('input:visible').first().fill('雨伞');await pane.locator('form:visible').getByRole('button',{name:'Register lost item'}).click();await page.waitForTimeout(500);await snap('added'+proof.steps.length)};
const back=async()=>{await pane.getByRole('button',{name:/Back to records/}).click();await page.waitForTimeout(300)};const start=Date.now();await add();proof.firstActionMs=Date.now()-start;await back();await btn.click();await add();await back();await snap('registered');
await pane.getByRole('button',{name:'Mark lost item as claimed'}).first().click();await pane.locator('input:visible').first().fill('雨伞');await pane.locator('form:visible').getByRole('button',{name:'Mark lost item as claimed'}).click();await page.waitForTimeout(400);await snap('claimed');await back();await page.reload();await page.locator('.studio-bp[aria-busy=false]').waitFor();await page.waitForTimeout(400);await snap('reload');proof.totalMs=Date.now()-start;}


}catch(e){proof.errors.push(String(e).slice(0,280));if(await pane.count())await snap('error')}
finally{console.log(JSON.stringify({errors:proof.errors,views:proof.views?.map(v=>v.slice(-28)),last:proof.steps.at(-1),inputs:proof.inputs}).slice(0,900));fs.writeFileSync(file(`${tag}.json`),JSON.stringify(proof,null,2));await app.close();await browser.close()}
