import test from 'node:test';
import assert from 'node:assert/strict';
import {exercise} from './interaction-exercise.mjs';
import {transactionDraft} from '../server/core/transaction-draft.mjs';

test('stock is charged once, reservation policy is recorded on each order',async t=>{
 const c=await exercise(t,{kind:'stockFlow',title:'取货',item:'商品',order:'订单',hold:false},transactionDraft);c.role('role.owner');
 const balance=()=>c.state().stock[0].balance;const book=(id,units=1,ok=true)=>c.run('book',{id,sku:'one',name:id,units},ok);
 c.run('stock',{id:'one',name:'库存',balance:5});book('A');book('B');assert.equal(balance(),5);
 c.run('cancel',{id:'A'});assert.equal(balance(),5);c.run('collect',{id:'A'},false);c.run('collect',{id:'B'});assert.equal(balance(),4);
 c.run('collect',{id:'B'},false);c.run('cancel',{id:'B'},false);book('C');
 await c.revise('仅新订单在接单时预占库存。',{hold:true});assert.equal(balance(),4);
 book('D',2);assert.equal(balance(),2);book('excess',3,false);c.run('collect',{id:'C'});assert.equal(balance(),1);
 c.run('cancel',{id:'D'});assert.equal(balance(),3);c.run('cancel',{id:'D'},false);book('E');c.run('collect',{id:'E'});assert.equal(balance(),2);
});
test('each component can be returned once, last component closes the loan, allow new singles',async t=>{
 const c=await exercise(t,{kind:'partsLoan',title:'借还',item:'道具',single:false},transactionDraft);c.role('role.owner');
 c.run('lend',{id:'A',name:'夏',size:2});c.run('back',{id:'r1',loan:'A',part:2});c.run('back',{id:'r2',loan:'A',part:2},false);
 c.run('back',{id:'r3',loan:'A',part:3},false);assert.equal(c.state().rows[0].remaining,1);
 c.run('lend',{id:'B',name:'吴',size:1},false);await c.revise('现在也允许单件借出。',{single:true});
 c.run('lend',{id:'B',name:'吴',size:1});assert.equal(c.state().rows[0].remaining,1);c.run('back',{id:'r2',loan:'A',part:1});assert.deepEqual(c.state().rows.map(r=>r.remaining),[0,1]);
});
test('paired submissions release only the comments for the same subject, editor timing can change',async t=>{
 const c=await exercise(t,{kind:'pairedNotes',title:'校对',item:'稿件',writer:'校对员',editor:'主编',early:true},transactionDraft);
 const who=name=>{c.role('role.'+name);return JSON.stringify(c.state())};who('owner');
 for(const id of ['A','B'])c.run('register',{id,title:'标题'+id});who('first');c.run('first',{id:'A',note:'甲的标注'});c.run('first',{id:'A',note:'重复'},false);
 assert.match(who('first'),/甲的标注/);assert.doesNotMatch(who('second'),/甲的标注/);c.run('second',{id:'B',note:'乙的另一稿'});
 assert.match(who('owner'),/甲的标注/);assert.doesNotMatch(who('first'),/乙的另一稿/);who('owner');
 await c.revise('主编也只能在两人都提交后看批注。',{early:false});assert.doesNotMatch(who('owner'),/甲的标注|乙的另一稿/);
 who('second');c.run('second',{id:'A',note:'乙的标注'});
 for(const name of ['first','second','owner']){const surface=who(name);assert.match(surface,/甲的标注/);assert.match(surface,/乙的标注/);if(name!=='second')assert.doesNotMatch(surface,/乙的另一稿/);}
});
test('a record moves one stage at a time, removed steps remain visible on old records',async t=>{
 const c=await exercise(t,{kind:'sequenceFlow',title:'安装',item:'设备',states:['已接单','已上门','安装完成'],reopen:0,reason:false},transactionDraft);c.role('role.owner');
 const row=id=>c.run('create',{id,name:id}),move=(id,target,ok=true)=>c.run('advance',{id,target},ok);
 row('A');move('A','安装完成',false);move('A','已上门');await c.revise('去掉已上门，保留已接单和安装完成。',{states:['已接单','安装完成']});
 assert.equal(c.state().rows[0].status,'已上门');row('B');move('B','已上门',false);move('B','安装完成');move('A','安装完成');c.run('reopen',{id:'A',reason:''},false);
});
test('reopening updates the same record, retains counts, and can require a reason after revision',async t=>{
 const c=await exercise(t,{kind:'sequenceFlow',title:'维修',item:'工单',states:['待处理','处理中','完成'],reopen:1,reason:false},transactionDraft);c.role('role.owner');
 const id='A',move=target=>c.run('advance',{id,target}),again=(reason,ok=true)=>c.run('reopen',{id,reason},ok);
 c.run('create',{id,name:'原单'});again('test',false);move('处理中');move('完成');again('');move('完成');again('',false);
 await c.revise('允许退回两次。',{reopen:2});assert.equal(c.state().rows[0].count,1);
 await c.revise('重开必须填原因。',{reason:true});again('  ',false);again('部件未到');assert.equal(c.state().rows[0].reason,'部件未到');assert.equal(c.state().rows[0].count,2);assert.equal(c.state().rows.length,1);
});
const common={kind:'sharedDraft',title:'协作',item:'提案',writer:'撰写者',people:2,confirm:true,sharing:'submit',teamEdit:false};
test('private drafts are shared on submission, peer-only confirmation is bound to that version',async t=>{
 const c=await exercise(t,common,transactionDraft),who=n=>c.role('role.owner',n);who(1);
 const draft=id=>c.run('create',{id,name:id,body:'草稿'+id});draft('A');draft('B');who(2);assert.deepEqual(c.state().rows,[]);
 c.run('edit',{id:'A',body:'越权'},false);c.run('confirm',{id:'A'},false);who(1);c.run('submit',{id:'A'});c.run('confirm',{id:'A'},false);c.run('edit',{id:'A',body:'替换'},false);
 who(2);assert.deepEqual(c.state().rows.map(r=>r.body),['草稿A']);c.run('confirm',{id:'A'});c.run('confirm',{id:'A'},false);
 who(1);c.run('submit',{id:'B'});await c.revise('以后新提交的直接生效，旧版待确认不变。',{confirm:false});draft('C');c.run('submit',{id:'C'});
 who(2);assert.deepEqual(c.state().rows.map(r=>r.active),[true,false,true]);c.run('confirm',{id:'B'});
});
test('a visible shared draft does not grant edit permission until a policy change',async t=>{
 const c=await exercise(t,{...common,people:3,sharing:'save',confirm:false},transactionDraft);c.role('role.owner',1);c.run('create',{id:'a',name:'内容',body:'初稿'});
 c.role('role.owner',3);assert.equal(c.state().rows[0].body,'初稿');c.run('edit',{id:'a',body:'改稿'},false);await c.revise('现在任何人都能改已保存的草稿。',{teamEdit:true});
 assert.equal(c.state().rows[0].body,'初稿');c.run('edit',{id:'a',body:'改稿'});c.role('role.owner',1);assert.equal(c.state().rows[0].body,'改稿');
});
