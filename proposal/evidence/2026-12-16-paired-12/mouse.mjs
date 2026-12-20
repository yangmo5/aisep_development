import {audit} from './audit.mjs';import {read,has,now} from './base.mjs';import assert from 'node:assert/strict';
async function exercise({p,root,trial,log,idle,reload,snap}){
 const source=read('trials/'+log.source+'.json'),commands=source.commands;
 async function wait(){await p.waitForTimeout(440);await idle()}
 async function touch(e,text){await e.first().click();log.actions.push(text);await wait()}
 async function row(id){const back=root.getByRole('button',{name:/返回列表/});if(await back.isVisible())await touch(back,'back');await touch(root.locator(`[data-row-key="${id}"]`),'row '+id)}
 async function tab(i){const q=source.queries[i];await touch(root.locator(`[data-query-id="${q.id}"]`),q.name)}
 async function as(label){const e=root.locator('select').first();await e.selectOption({label});log.actions.push(['role',label]);await wait()}
 async function act(i,values,expected='allowed'){
 const cmd=commands[i];const before=(await trial()).worldHash;await touch(root.getByRole('button',{name:cmd.name,exact:true}),cmd.name);
 const form=root.locator('form.lr-form');for(const [n,x] of values.entries()){
 if(x===null)continue;const f=form.locator(`[name="${cmd.inputs[n].id}"]`);const ty=await f.evaluate(e=>[e.tagName,e.type]);if(ty[0]==='SELECT'){const options=await f.locator('option').evaluateAll(os=>os.map(o=>[o.value,o.textContent]));log.actions.push(['choices',options]);const value=options.find(([v,t])=>v===String(x)||t===(x?'是':'否'))[0];await f.selectOption({value})}else if(ty[1]==='checkbox')await f.setChecked(x);else await f.fill(String(x));log.actions.push([cmd.inputs[n].name,x])}
 await touch(form.locator('button[type=submit]'),'submit');const t=await trial();const result={at:now(),name:cmd.name,expected,actual:t.last?.status,before,after:t.worldHash,rows:t.linkedRecords.tables.map(q=>q.rows)};(log.receipts??=[]).push(result);console.log(log.source,i,result.actual,expected);assert.equal(result.actual,expected);if(expected==='denied')assert.equal(result.before,result.after);
 }
 if(log.source==='E1cA'||log.source==='E1rA'){
 const item='猫三联疫苗';const prior=(await trial()).linkedRecords.tables.map(q=>q.rows);log.prior=prior;
 await tab(0);await act(0,['XD61',item,60,6]);await tab(1);await act(1,['X4','小新',item,'XD61','2026-12-16',1]);await row('X4');await act(2,[]);await reload();await tab(2);await row('X4');await snap('new');await row('X0');await snap('old');
 }else if(log.source==='C3xA'){
 log.prior=(await trial()).linkedRecords.tables.map(q=>q.rows);if((await trial()).roleId!=='role.submitter')await as('Submitter');
 await act(0,['J15']);await row('J15');await act(1,[]);await as('Printer');await row('J15');await act(2,[]);await as('Filament spool manager');await row('J15');await act(3,[null,true]);await as('Printer');await row('J15');await act(4,[]);await snap('afterStart');await reload();await snap('reopened');log.available=(await trial()).commands.map(c=>[c.name,c.inputs.map(i=>i.name)]);
 }else if(log.source==='E1mA'){
 const v='猫三联疫苗';await act(0,['XA61',v,60,8]);await act(0,['XB51',v,50,1]);await tab(1);
 for(const [i,name,batch] of [[0,'豆丁','XA61'],[1,'花点','XB51'],[2,'小黑','XB51'],[3,'布丁','XA61']]){
 const id='X'+i;await tab(1);await act(1,[id,name,v,batch,'2026-12-16',1]);await row(id);await act(i===3?3:2,[],i===2?'denied':'allowed');if(i===2)await snap('deny');}
 await reload();await tab(2);await row('X0');await snap('first');await row('X1');await snap('second');await tab(0);await row('XB51');await snap('stock');
 }else{
 for(const [job,ok] of [['J12',true],['J13',false]]){
 if((await trial()).roleId!=='role.submitter')await as('Submitter');await act(0,[job]);await row(job);await act(1,[]);
 for(const [role,i] of [['Printer',2],['Filament spool manager',3],['Printer',4]]){await as(role);await row(job);await act(i,i===3?[null,ok]:[],i===4&&!ok?'denied':'allowed')}
 await snap(job);await reload();await snap('reopen'+job);
 }}
 await reload();const t=await trial();log.final=t.linkedRecords.tables.map(q=>q.rows);log.world=t.worldHash;
}
const tag=process.argv[2]??'mouse';const queue=process.argv.slice(3);await Promise.all(queue.filter(k=>!has('checks/'+k+'/'+tag+'.json')).map(k=>audit(k,exercise,tag)));

