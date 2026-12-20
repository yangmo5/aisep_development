import {audit} from './audit.mjs';
import {desk} from './desk.mjs';
import {read,put,now,has} from './base.mjs';
import assert from 'node:assert/strict';
const label='after';
async function clinicA({p,root,trial,log,reload,snap}){
 const cmds=read('trials/E1mA.json').commands;
 const show=async(i,name)=>{await reload();const t=await trial();await root.getByText(t.queries[i].name,{exact:true}).first().click();await p.waitForTimeout(420);await root.getByRole('button',{name:new RegExp(name)}).first().click();await p.waitForTimeout(350);await snap('row'+i+name)};
 const write=async(i,values)=>{const t=await trial(),cmd=cmds[i];const payload={kind:'command',actionId:cmd.id,roleId:t.roleId,version:t.version,requestId:crypto.randomUUID(),expectedRevision:t.revision,input:Object.fromEntries(cmd.inputs.map((x,n)=>[x.id,values[n]]))};const res=await p.request.post(p.url().split('/?')[0]+'/api/projects/'+log.project+'/requirement-space/trials',{data:payload});const j=await res.json();log.actions.push({at:now(),payload,status:res.status(),result:j.last?.status,before:t.worldHash,after:(await trial()).worldHash});assert.equal(res.status(),200)};
 log.before=(await trial()).worldHash;assert.equal(log.before,read('checks/E1mA/details.json').after);
 if(log.source==='E1mA'){
 for(const [n,key] of [[0,'XB51'],[1,'花点'],[1,'小黑'],[1,'布丁'],[2,'XB51']])await show(n,key);
 }else{
 const item='猫三联疫苗';await write(0,['XD61',item,60,6]);await write(1,['X4','小新',item,'XD61','2026-12-16',1]);await write(2,['X4']);
 for(const [n,key] of [[0,'XD61'],[1,'小新'],[2,'XD61'],[2,'XA61'],[2,'XB51']])await show(n,key);
 }
 log.after=(await trial()).worldHash;
}
async function lenses({root,fill,click,log,snap,reload}){
 await snap('old');await fill({name:'新记录',left_pd:34,right_pd:30,frame_center:64,left_rim:55});await snap('left');
 const right=root.locator('[name=right_rim]:visible').first();log.inferredRight=await right.inputValue();
 if(!log.inferredRight){await fill({right_rim:55});log.sameInputs=true}
 await click('ws-save');await reload();await snap('sameInputs');
 await fill({name:'手动指定右侧',left_pd:34,right_pd:30,frame_center:64,left_rim:55,right_rim:50});await click('ws-save');await reload();await snap('manual');
}
async function verifyButton(){const d=await desk('C3rD');try{await d.view('beforeTask');await d.page.locator('#newTaskBtn').click();d.log.actions.push('newTaskBtn');await d.page.waitForTimeout(650);await d.view('afterTask');await d.go();await d.view('afterReload');}finally{put('checks/C3rD/button.json',d.log);await d.close()}}
async function clinicD(){const d=await desk('E1cD');const {page:p,view,log,go}=d;const act=async s=>{await p.locator(s).first().click();log.actions.push(s);await p.waitForTimeout(230)};const fill=async(key,x)=>{await p.locator('#'+key).fill(String(x));log.actions.push([key,x])};
 const select=async(s,txt)=>{const options=await p.locator(s+' option').allTextContents();const index=options.findIndex(x=>x.includes(txt));assert.ok(index>=0);await p.locator(s).selectOption({index});log.actions.push([s,options[index]]);await p.waitForTimeout(250)};
 async function add(no,pet){await act('[data-nav-view="inventory"]');await act('[data-action="add-batch"]');await select('#batchVaccine','猫三联');await fill('batchNo',no);await fill('batchPrice',60);await fill('batchStock',6);await view('form-'+no);await act('#modalForm [type=submit]');await act('[data-nav-view="orders"]');await fill('orderPetName',pet);await select('#orderVaccine','猫三联');await select('#orderBatch',no);await act('#orderSubmitBtn');await p.locator('tr').filter({hasText:pet}).first().locator('[data-action=confirm-order]').click();log.actions.push(['confirm',pet]);await view('paid-'+no);await go();await act('[data-nav-view="orders"]');await view('retained-'+no)}
 try{await go('E1mD');await add('XA61','豆丁');await go('E1cD');await add('XD61','小新');await go('E1rD');await add('XF61','小新二号')}
 catch(e){log.error=e.message.slice(0,280);console.log(log.error);await view('failure')}finally{log.end=now();put('checks/E1cD/after.json',log);await d.close()}}
const jobs=[['E1mA','details-c',clinicA],['E1cA',label,clinicA],['P3xA',label,lenses],['C3rD','button',verifyButton],['E1cD',label,clinicD]];
import fs from 'node:fs';
import path from 'node:path';
import {data} from './base.mjs';
const dir=path.join(data,'studio','details-c-E1mA');
if(!fs.existsSync(dir))fs.cpSync(path.join(data,'studio','operate-E1mA'),dir,{recursive:true,errorOnExist:true,force:false});
const work=async()=>{while(jobs.length){const [k,tag,fn]=jobs.shift();if(!has('checks/'+k+'/'+tag+'.json'))await(k.endsWith('D')?fn():audit(k,fn,tag))}};await Promise.all([work(),work(),work()]);

