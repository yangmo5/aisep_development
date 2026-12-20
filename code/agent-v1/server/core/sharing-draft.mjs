import {interaction,at,pathOf,between,flag} from './interaction-kit.mjs';
import {col,input,compare,read,when,update,str,requireShape} from './process-kit.mjs';
import {moneyUnits,validSharing} from '../requirements/space/sharing.mjs';
const eq=(a,b)=>compare('eq',a,b),not=x=>({not:x}),exists=ref=>({hasKey:ref});
const f=k=>({get:{record:{var:'line'},fieldId:k}});
const where=(name,check)=>({from:{field:pathOf(name)},as:'line',where:check});
const any=(name,check)=>({some:where(name,check)});
const drop=(name,check)=>({fieldId:pathOf(name),expr:{filter:where(name,not(check))}});
const fields=op=>k=>input(op,k);
export function sharingDraft(text,design){
 const {title,...p}=design;requireShape(validSharing(p));const early=p.remainder==='first';
 const {tr,id,list,add,command,test,finish}=interaction(text,design,/\p{Script=Han}/u.test(text)?
   `每笔按选中成员均摊，按加入${early?'顺序':'逆序'}分余分，按整数分汇总净额。`:
   `Split each expense among participants. Distribute spare cents in ${early?'':'reverse '}join order. Reconcile balances in cents.`);
 const book=col('book',tr('账本','Book')),name=col('name',tr('名称','Name'));
 list('books',tr('账本','Books'),[name]);list('members',p.member,[book,name,col('disabled',tr('停用','Inactive'),'bool')]);
 list('parts',tr('分摊明细','Participants'),[book,col('entry',p.item),col('member',p.member)]);
 list('rows',p.item,[book,col('title',tr('说明','Description')),col('day',tr('日期','Date')),col('payer',tr('付款人','Payer')),col('amount',tr('金额（分）','Amount in cents'),'integer'),col('voided',tr('作废','Void'),'bool'),col('reason',tr('作废原因','Reason'))]);
 add('book',tr('新建账本','Create book'),'books');const m=fields('member');
 add('member',tr('添加','Add ')+p.member,'members',{defaults:{disabled:flag(false)},checks:[exists(at('books',m('book'))),not(any('members',{and:[eq(f('book'),m('book')),eq(f('name'),m('name'))]}))]});
 const memberActive=(person,book)=>{const ref=at('members',person);return when(exists(ref),{and:[eq(read(ref,'book'),book),not(read(ref,'disabled'))]});};
 const entry=fields('expense'),part=fields('part');
 add('part',tr('选择分摊成员','Select participant'),'parts',{checks:[not(exists(at('rows',part('entry')))),memberActive(part('member'),part('book')),
  not(any('parts',{and:[eq(f('entry'),part('entry')),eq(f('member'),part('member'))]}))]});
 add('expense',tr('登记','Record ')+p.item,'rows',{defaults:{voided:flag(false),reason:str('')},checks:[
  memberActive(entry('payer'),entry('book')),between(entry('amount'),1,moneyUnits(p.maximum)),
  any('parts',eq(f('entry'),entry('id'))),not(any('parts',{and:[eq(f('entry'),entry('id')),not(eq(f('book'),entry('book')))]})),
  ...(p.proxy?[]:[any('parts',{and:[eq(f('entry'),entry('id')),eq(f('member'),entry('payer'))]})])]});
 const who=input('removeMember','id'),inactive=at('members',input('disable','id'));
 command('removeMember',tr('删除未使用的成员','Delete unused member'),[id],[exists(at('members',who)),not(any('parts',eq(f('member'),who))),not(any('rows',eq(f('payer'),who)))],[drop('members',eq(f('id'),who))]);
 command('disable',tr('停用成员','Deactivate member'),[id],[when(exists(inactive),not(read(inactive,'disabled')))],[update(inactive,{disabled:flag(true)})]);
 const key=input('remove','id');command('remove',tr('删除记录','Delete entry'),[id],[flag(!p.void),exists(at('rows',key))],[drop('parts',eq(f('entry'),key)),drop('rows',eq(f('id'),key))]);
 if(p.void){const item=at('rows',input('void','id')),reason=input('void','reason');command('void',tr('作废记录','Void entry'),[id,col('reason',tr('原因','Reason'))],[when(exists(item),not(read(item,'voided'))),{nonBlank:reason}],[update(item,{voided:flag(true),reason})]);}
 test('book',{id:'b',name:'A'},s=>s.books.push({id:'b',name:'A'}));const person={id:'a',book:'b',name:'M'};
 test('member',person,s=>s.members.push({...person,disabled:false}));test('member',{...person,id:'c'});
 const sample={id:'e',book:'b',title:'X',day:'2026-01-01',amount:1,payer:'a'},line={id:'p',book:'b',entry:'e',member:'a'};
 test('expense',sample);test('part',line,s=>s.parts.push(line));test('expense',sample,s=>s.rows.push({...sample,voided:false,reason:''}));if(!p.void)test('removeMember',{id:'a'});
 if(p.void){test('remove',{id:'e'});test('void',{id:'e',reason:'X'},s=>Object.assign(s.rows[0],{voided:true,reason:'X'}));}
 return finish(tr('分摊人有效，重复人名和无参与人的支出不落账','Require valid participants and reject duplicate members and empty selections'));
}
