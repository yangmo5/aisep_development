import test from 'node:test';import assert from 'node:assert/strict';import {exercise} from './interaction-exercise.mjs';
const draft={kind:'sharing',title:'课题组共用开支',member:'组员',item:'采购',currency:'元',remainder:'first',maximum:'999999.99',proxy:true};
const initial=async t=>{
 const {sharingDraft}=await import('../server/core/sharing-draft.mjs');const {shareProjection}=await import('../server/requirements/space/sharing.mjs');const a=await exercise(t,draft,sharingDraft);
 a.run('book',{id:'b',name:'首期'});for(const id of ['A','B','C'])a.run('member',{book:'b',id,name:id});
 const post=(id,amount,payer,people,ok=true,book='b')=>a.run('expense',[
  ...people.map((member,i)=>({'part.id':id+i,'part.entry':id,'part.member':member,'part.book':book})),
  {'expense.id':id,'expense.book':book,'expense.day':'2026-01-01','expense.title':id,'expense.amount':amount,'expense.payer':payer}],ok);
 const project=()=>shareProjection(a.state(),'b');return {...a,post,project};
};
test('members are joined by durable ID. No partial rows survive a bad selection or an amount outside the limit',async t=>{
 const {run,post,project,state}=await initial(t);run('member',{id:'D',book:'b',name:'A'},false);
 run('book',{id:'c',name:'二期'});run('member',{id:'D',book:'c',name:'A'});
 post('wrong',500,'A',['A','D'],false);post('wrong',500,'A',['C','C'],false);post('wrong',500,'D',['C','B'],false);
 post('wrong',500,'A',[],false);post('wrong',100000000,'A',['B','C'],false);
 run('part',{id:'orphan',book:'b',entry:'wrong',member:'A'},false);assert.equal(state().parts.length,0);
 post('pass',101,'A',['C','B']);assert.deepEqual(project().members.map(m=>m.net),[101,-51,-50]);
 run('removeMember',{id:'B'},false);run('removeMember',{id:'A'},false);run('disable',{id:'B'});post('test',200,'C',['B','C'],false);assert.equal(project().total,101);
 run('remove',{id:'pass'});assert.deepEqual([state().rows.length,state().parts.length],[0,0]);
});
test('void requires an explanation. Past shares stay visible, active balances and suggested transfers always reconcile to cents',async t=>{
 const {post,run,project,revise,state}=await initial(t);post('L',90000,'C',['C','A','B']);post('D',21000,'A',['B','A','C']);post('T',12000,'B',['B','A']);
 const before=state();await revise('改为作废，不再直接删除，原因必填。保留旧凭证，排除作废项。',{void:true});assert.deepEqual(state().rows,before.rows);
 run('remove',{id:'D'},false);run('void',{id:'D',reason:'  '},false);run('void',{id:'D',reason:'重复'});run('void',{id:'D',reason:'再记'},false);
 const after=project();assert.deepEqual([after.original,after.total],[123000,102000]);assert.deepEqual(after.members.map(m=>m.net),[-36000,-24000,60000]);assert.equal(after.transfers.length,2);
 post('G',9000,'A',['A','B','C']);const all=project();assert.equal(all.total,111000);assert.deepEqual(all.members.map(m=>m.net),[-30000,-27000,57000]);assert.equal(all.transfers.reduce((t,v)=>t+v.amount,0),57000);
});
