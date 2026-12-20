import assert from 'node:assert/strict';import {tasks} from './drive-linked.mjs';
const intent=c=>c.step.src.includes('pi-');
await tasks({
 L2:async c=>{
 const {button,trial,start,fill,shot,send,add,step,f}=c;const alt=intent(c),label=alt?'记录盆花':'添加花盆';
 for(const name of ['甲','乙','丙'])await add(label,{name,[alt?'blooms':'opened']:2});
 const initial=await trial(),[a,b,d]=initial.linkedRecords.tables[0].rows.map(r=>r.id);await button('授粉记录').click();await shot('first');
 const task='记录授粉',choices=async k=>f(k).locator('option').evaluateAll(os=>os.map(o=>({label:o.label,value:o.value,disabled:o.disabled})));
 await add(task,{motherId:a,fatherId:b});await start(task,{motherId:d});step.same=(await choices('fatherId')).find(v=>v.value===d)??null;
 if(step.same&&!step.same.disabled){await fill({fatherId:d});await send('same','denied');await shot('same');}
 await fill({fatherId:a});await send('second');await start(task);
 step.first=await choices('motherId');step.last=await choices('fatherId');step.fullSelectable=[step.first,step.last].map(xs=>xs.some(x=>x.value===a&&!x.disabled));
 await shot('third');if(step.fullSelectable[0]){await fill({motherId:a,fatherId:d});await send('full','denied');await shot('full');}
 await fill({motherId:b,fatherId:d});const t=await send('other pair');assert.equal(t.linkedRecords.tables[1].rows.length,3);await shot('saved');
 },
 K1:async c=>{
 const {button,trial,start,fill,shot,send,add,step,f,row,proto}=c,alt=intent(c);
 await add(alt?'登记伏笔':'录入伏笔',{title:'青铜残片',volume:1});await row('青铜残片').click();await shot('entry');
 await start(alt?'定稿去向':'确定定稿');step.decision=await f('decision').evaluate(n=>[n.tagName,n.type,n.placeholder,n.parentElement.innerText]);await shot('options');
 await fill({decision:'正文留白'});await send('finalize');await shot('finalized');
 await start(alt?'配番外名':'配番外',{[alt?'extraTitle':'extraName']:'青铜之谜'});const r=await send('observed-unstated');assert.equal(r.linkedRecords.tables[0].rows.length,1);
 },
 L1:async c=>{
 const {button,trial,start,fill,shot,send,add,step,f,row,proto}=c,alt=intent(c);
 for(const title of ['第一章','第二章'])await add('新建章节',{title});await row('第一章').click();await shot('before');
 await add(alt?'登记补录':'登记补录条目',{[alt?'sentence':'sentenceNo']:12,reason:'喷麦'});await shot('first');
 }
});
