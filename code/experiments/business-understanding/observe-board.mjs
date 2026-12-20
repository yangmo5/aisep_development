import fs from 'node:fs';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {inflateRawSync,crc32} from 'node:zlib';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
import {applicationSubject,matchesApplicationCase} from '../../agent-v1/server/engine2/business-release.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
// Only a fresh archive produced in the isolated experiment may enter here.
// Verify every executable input against the registered release before launch.
export async function verifyBoardArchive({archive,basis,projectId,dispatch,out,revision,buildHash}){
 fs.mkdirSync(out,{recursive:true});
 const root=createTempDir('aisep-board-install-'),installation=path.join(root,'install'),data=path.join(root,'empty-data');
 const receipt={revision,buildHash,modelCalls:0,userApproved:false,simulatedAdoption:true,node:process.version,checks:[],errors:[]};
const save=(name,data)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(data,null,2)+'\n');
const write=(base,relative,bytes)=>{const target=path.resolve(base,relative);assert.ok(target.startsWith(base+path.sep));fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'});};
const read=(base,relative)=>fs.readFileSync(path.join(base,relative));
const run=(cwd,args)=>{const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8',windowsHide:true,timeout:25000});if(r.status!==0)throw Error('Generated command failed: '+r.stderr.slice(0,450));return r.stdout;};
function unzip(bytes){let pos=0;const names=[];while(bytes.readUInt32LE(pos)===0x04034b50){
 const size=bytes.readUInt32LE(pos+18),len=bytes.readUInt16LE(pos+26),start=pos+30+len+bytes.readUInt16LE(pos+28);
 const file=bytes.subarray(pos+30,pos+30+len).toString(),content=inflateRawSync(bytes.subarray(start,start+size));
 assert.equal(crc32(content),bytes.readUInt32LE(pos+14));write(installation,file,content);names.push(file);pos=start+size;
 }return names;}
let child,browser,baseUrl,phase='release',page,subject;
const step=id=>{phase=id;console.log(id);};
const pass=caseId=>receipt.checks.push({...subject,phase:'app',caseId,status:'passed'});
const accounts=new Map(['studentA','studentB','teacher'].map(name=>[name,randomBytes(18).toString('hex')]));
const cwd=path.join(installation,'application');
async function boot(){
 child=spawn(process.execPath,['server.mjs','--host','127.0.0.1','--port','0','--data-dir',data],{cwd,stdio:['ignore','pipe','pipe'],windowsHide:true});
 const lines=createInterface({input:child.stdout});let error='';child.stderr.on('data',bytes=>error+=bytes);
 const timer=setTimeout(()=>child.kill(),12000);
 try{for await(const line of lines){const r=JSON.parse(line);if(r.port){baseUrl=`http://127.0.0.1:${r.port}`;return;}}throw Error('Application startup failed '+error.slice(-380));}
 finally{clearTimeout(timer);lines.close();}
}
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const closed=once(child,'exit');child.kill();await closed;}child=null;}
const buttons=(locator,name)=>locator.getByRole('button',{name,exact:true});
const cards=p=>p.locator('.records .work-row');
async function login(name){
 const p=page=await browser.newPage({viewport:{width:name==='studentB'?1280:1440,height:name==='studentB'?800:900}});p.setDefaultTimeout(5000);
 p.on('pageerror',e=>receipt.errors.push(e.message));await p.goto(baseUrl);
 await p.locator('input[name=username]').fill(name);await p.locator('input[name=password]').fill(accounts.get(name));await buttons(p,'登录').click();
 await p.locator('#lists .records').waitFor();return p;
}
async function refresh(p){page=p;await buttons(p,'刷新数据').click();await p.locator('#notice').getByText('已刷新',{exact:true}).waitFor();}
async function act(p,target,name,text){
 page=p;await buttons(target,name).click();const modal=p.locator('dialog[open]');await modal.waitFor();
 if(text)await modal.locator('textarea').fill(text);
 const response=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/commands/'));
 await buttons(modal,name).click();const r=await response;assert.equal(r.status(),200);assert.equal((await r.json()).row,null);
 await modal.waitFor({state:'detached'});await p.locator('#notice').getByText(name+'成功',{exact:true}).waitFor();
}
const screenshot=(p,id)=>p.screenshot({path:path.join(out,id+'.png')});
try{
 step('validate-download');
 receipt.package={sha256:sha(archive),files:unzip(archive)};assert.equal(receipt.package.files.some(f=>/sqlite$|trial|project\.json|business-versions/.test(f)),false);
 const files=receipt.package.files.filter(f=>f.startsWith('application/')||f==='rdl/generated/business-service.mjs')
   .map(file=>({path:file,sha256:sha(read(installation,file))}));
 subject=applicationSubject(basis,projectId,files);receipt.subject=subject;
 assert.equal(basis.businessVersion.id,'V3');assert.equal(dispatch.checks.length,basis.requiredCases.length);
 for(const id of basis.requiredCases)assert.ok(matchesApplicationCase(subject,id,dispatch.checks.find(c=>c.caseId===id)));
 assert.equal(JSON.parse(run(cwd,['manage.mjs','user','list','--data-dir',data])).accounts.length,0);
 for(const [name,password] of accounts)run(cwd,['manage.mjs','user','add','--username',name,'--password',password,'--roles',name==='teacher'?'role.r2':'role.r1','--data-dir',data]);
 step('empty');await boot();browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});receipt.browser=browser.version();
 const a=await login('studentA'),b=await login('studentB'),teacher=await login('teacher');
 for(const p of [a,b,teacher])assert.equal(await cards(p).count(),0);pass('empty-install');
 await screenshot(a,'empty');assert.match(await a.locator('#role').innerText(),/studentA/);
 assert.equal(await a.locator('.records svg.lr-illustration').count(),1);
 assert.equal(await a.locator('#forms button').count(),1);
 const item='周五读书会，大家想读哪本书？',message='下周一在图书馆集合。',reply='我想读《城南旧事》。';
 step('before');await act(a,a,'发布留言',item);await cards(a).first().waitFor();await act(a,a,'发布留言',item);await cards(a).nth(1).waitFor();
 await refresh(b);assert.equal(await cards(b).count(),0);await refresh(teacher);assert.equal(await cards(teacher).count(),2);pass('other-reader-before');
 step('direct');await act(teacher,teacher,'发布留言',message);await cards(teacher).nth(2).waitFor();await refresh(b);
 assert.equal(await cards(b).count(),1);assert.ok((await cards(b).first().innerText()).includes(message));pass('direct-with-old-pending');await screenshot(teacher,'teacher');
 step('approval');await act(teacher,cards(teacher).nth(1),'审核通过');await refresh(b);assert.equal(await cards(b).count(),2);pass('other-reader-after');
 step('keyboard-detail');
 const search=b.locator('.records input[type=search]');await search.fill('图书馆');assert.equal(await cards(b).count(),1);
 await search.fill('xyz');assert.equal(await cards(b).count(),0);await buttons(b,'清空搜索').click();assert.equal(await cards(b).count(),2);
 const open=buttons(cards(b).filter({hasText:item}),'查看详情');await open.focus();await open.press('Enter');await b.locator('.work-detail').waitFor();
 await b.keyboard.press('Escape');await b.locator('.work-detail').waitFor({state:'detached'});
 assert.ok(await open.evaluate(e=>e===document.activeElement));
 step('reply');await cards(b).filter({hasText:item}).locator('.work-text p').click();await act(b,b.locator('.work-detail'),'回复',reply);
 await b.getByText(reply,{exact:true}).waitFor();await screenshot(b,'peer');assert.ok(await b.locator('.work-detail').evaluate(node=>node.contains(document.activeElement)));
 await b.locator('input[type=search]').fill('图书馆');assert.equal(await cards(b).count(),1);
 assert.equal(await b.locator('.work-detail').count(),0,'filtered-out row must lose its detail actions');
 await b.locator('input[type=search]').fill('');await buttons(b,'我的').click();assert.equal(await cards(b).count(),0);
 await buttons(b,'显示全部').click();assert.equal(await cards(b).count(),2);
 await buttons(teacher,'待审核').click();assert.equal(await cards(teacher).count(),1);
 await buttons(teacher,'全部').click();assert.equal(await cards(teacher).count(),3);
 for(const p of [a,b,teacher])assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 receipt.interactions=['recognize signed-in account','search and clear','keyboard details and Escape restore focus','click body to read','desktop width'];
 await refresh(a);
 const show=async(p,status)=>{page=p;const wait=p.waitForResponse(r=>r.url().includes('/queries/query-work-q1?'));await buttons(cards(p).filter({hasText:item}).filter({hasText:status}),'查看详情').click();await wait;await p.locator('.work-detail').waitFor();};
 await show(a,'已通过');await a.getByText(reply,{exact:true}).waitFor();await show(a,'待审核');await a.locator('.work-detail').getByText('回复 · 0').waitFor();assert.equal(await a.getByText(reply,{exact:true}).count(),0);pass('same-name-parent');
 step('restart');for(const p of [a,b,teacher])await p.close();await stop();await boot();const after=await login('studentB');assert.equal(await cards(after).count(),2);
 await show(after,'已通过');await after.getByText(reply,{exact:true}).waitFor();pass('restart');await after.close();await stop();
 step('negative-control');const client=path.join(cwd,'public','app.js'),original=fs.readFileSync(client,'utf8');
 const wrong=original.replace('rows=entries.slice().reverse()','rows=entries.filter(row=>row.author===principal.actorId).reverse()');assert.notEqual(wrong,original);
 fs.writeFileSync(client,wrong);try{await boot();const bad=await login('studentB');const seen=await cards(bad).count();
  receipt.negativeControl={kind:'hide-approved-and-direct',expected:2,observed:seen,detected:seen!==2,changedClientHash:sha(wrong)};assert.equal(seen,0);await bad.close();
 }finally{await stop();fs.writeFileSync(client,original);}
 assert.deepEqual(receipt.errors,[]);assert.ok(receipt.checks.every(c=>matchesApplicationCase(subject,c.caseId,c)));
 fs.writeFileSync(path.join(out,'board-v3-experiment.zip'),archive,{flag:'wx'});receipt.passed=true;console.log('Verified',receipt.checks.map(c=>c.caseId));return receipt;
}catch(error){receipt.failedAt=phase;receipt.failure=String(error.message).slice(0,450);receipt.cause=error.cause??error.code;
 if(page&&!page.isClosed()){await screenshot(page,'failure').catch(()=>{});console.log((await page.locator('body').innerText().catch(()=>'')).slice(-400));}throw error;
}finally{save('receipt',receipt);await browser?.close();await stop();removeTempDir(root);}
}
