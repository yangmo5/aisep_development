import {launch,open,dataDir,file,read} from './kit.mjs';import assert from 'node:assert/strict';import fs from 'node:fs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const [tag='sample',keys='DFG']=process.argv.slice(2);const browser=await launch();
try{for(const key of keys){const arm='dev2',target=`trial-${tag}`,summary=read(`${arm}-${key}-0.json`),id=summary.id;const dir=a=>file('../../../code/'+dataDir(a,key));
assert.ok(!fs.existsSync(dir(target)));fs.cpSync(dir(arm),dir(target),{recursive:true});const project=dir(target)+'/projects/'+id;
const {app,model}=await open(target,key),p=await browser.newPage({viewport:key==='F'?{width:1280,height:800}:{width:1440,height:900}});p.setDefaultTimeout(8500);
const pane=p.locator('.studio-bp'),wait=()=>p.locator('.studio-bp[aria-busy=false]').waitFor(),btn=name=>pane.getByRole('button',{name,exact:true}),readData=()=>readPrototypeTrial(project);
const proof={id,key,steps:[],modelCalls:0,errors:[]};model.config.fetchImpl=()=>{proof.modelCalls++;throw Error('unexpected trial model request')};p.on('pageerror',e=>proof.errors.push(e.message.slice(0,150)));
const snap=async name=>{await p.screenshot({path:file(`${tag}-${key}-${name}.png`)});proof.steps.push({name,text:await pane.innerText(),overflow:await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth)})};
const rows=pane.locator('.lr-row'),act=async(op,value)=>{await pane.locator(`button[data-op-id="action.work.${op}"]`).first().click();const form=pane.locator('.lr-form:visible');await form.waitFor();if(value)await form.locator('input:visible,textarea:visible').fill(value);await form.locator('button[type=submit]').click();await form.waitFor({state:'detached'});await wait()};
const back=()=>btn('← 返回列表').click(),role=async name=>{await pane.locator('select[aria-label="试用角色"]').selectOption({label:name});await wait();await p.waitForTimeout(300);if(await btn('← 返回列表').count())await back()};
try{await p.goto(`${app.baseUrl}/?lang=zh-CN&project=${id}`);await wait();await snap('empty');
if(key==='D'){
 const fields=pane.locator('form :is(input,textarea):visible');for(const [n,v] of ['白鹭','北湖','2'].entries())await fields.nth(n).fill(v);await fields.nth(2).press('Enter');await pane.getByText('白鹭',{exact:true}).first().waitFor();await snap('created');await btn('编辑').first().click();await fields.nth(2).fill('4');await btn('保存修改').click();await pane.getByText('数量 · 4',{exact:true}).first().waitFor();await p.reload();await wait();await pane.getByText('数量 · 4',{exact:true}).first().waitFor();assert.ok((await pane.innerText()).includes('北湖'));await snap('edited');
}else if(key==='F'){
 for(const [name,items] of [['一号窑',['茶壶','瓷盏']],['二号窑',['圆盘']]]){await act('add0',name);await rows.filter({hasText:name}).click();for(const item of items)await act('add1',item);await back()}
 await p.reload();await wait();await rows.nth(1).waitFor();const order=await rows.allInnerTexts();assert.match(order[0],/二号窑[\s\S]*1/);assert.match(order[1],/一号窑[\s\S]*2/);await snap('ascending');await rows.first().click();await pane.locator('.lr-child').waitFor();assert.ok((await pane.innerText()).includes('圆盘'));assert.ok(!(await pane.innerText()).includes('茶壶'));await snap('detail');
}else{
 const commands=()=>pane.locator('button[data-op-id]').allInnerTexts();await act('add0','选场地');await act('add0','讨论预算');await rows.first().click();assert.ok(!(await commands()).some(s=>s.includes('标记')));await back();await role('记录员');assert.equal((await commands()).length,0);await rows.filter({hasText:'选场地'}).click();await act('set0flag1');await back();await snap('clerk');await role('旁听人员');assert.deepEqual(await commands(),[]);await rows.first().click();assert.deepEqual(await commands(),[]);await back();await p.reload();await wait();await rows.nth(1).waitFor();assert.equal(await rows.filter({hasText:'已讨论'}).count(),1);await snap('audience');
 const data=readData(),row=data.linkedRecords.tables[0].rows.find(r=>!r.flag1);const copy=fs.mkdtempSync(file('../../../tmp/role-check-'));fs.cpSync(project,copy,{recursive:true});
 const result=updatePrototypeTrial(copy,{}, {kind:'command',actionId:'action.work.set0flag1',input:{'set0flag1.id':row.id},requestId:crypto.randomUUID(),version:data.version,expectedRevision:data.revision});assert.equal(result.last.status,'denied');assert.equal(data.worldHash,result.worldHash);proof.denied=true;
}
assert.equal(proof.modelCalls,0);assert.equal(app.store.listRuns(id).filter(r=>r.scope!=='requirements_candidate_only').length,0);assert.equal(proof.steps.some(s=>s.overflow),false);assert.deepEqual(proof.errors,[]);proof.pass=true;console.log(key,'pass');
}catch(e){proof.errors.push(e.stack.slice(0,420));console.log(key,e.message.slice(0,250),(await pane.innerText()).slice(-220));await snap('failed');process.exitCode=1}
finally{fs.writeFileSync(file(`${tag}-${key}.json`),JSON.stringify(proof,null,2));await p.close();await app.close()}
}}finally{await browser.close()}

