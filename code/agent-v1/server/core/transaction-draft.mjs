import {validSequence} from '../requirements/space/surface.mjs';
import {interaction,at,pathOf,flag} from './interaction-kit.mjs';
import {compare,col,read,input,int,str,insert,update,match,when,requireShape} from './process-kit.mjs';

import {previewIdentity} from '../requirements/space/hci/trial-flow.mjs';
const numeric=(id,name)=>col(id,name,'integer');
const ref=(field,op,key='id')=>at(field,input(op,key));
const exists=r=>({hasKey:r});
const above=(value,min)=>compare('gte',value,int(min));
const owner='role.owner';
export const transactionRules={sharedDraft:'confirm',sequenceFlow:'states',stockFlow:'hold',partsLoan:'single',pairedNotes:'early'};
export function transactionDraft(text,design){
 const {kind,item,hold,order,single,early,writer,editor}=design;
 const zh=/\p{Script=Han}/u.test(text),local=(cn,en)=>zh?cn:en;
 if(kind==='sharedDraft')return sharedDraft(text,design);
 if(kind==='sequenceFlow')return sequenceDraft(text,design);
 requireShape(Object.hasOwn(transactionRules,kind)&&typeof design[transactionRules[kind]]==='boolean');
 if(kind==='stockFlow'){
  const summary=hold?local('接单预占，取消只释放本单的预占量。','Reserve at order time. Cancellation releases that order’s hold.'):
   local('只在取货时扣一次库存。取消没有预占的订单不改变库存。','Deduct once at collection. Cancelling an order with no hold leaves stock unchanged.');
  const {tr,list,id,add,command,test,finish}=interaction(text,design,summary);
  const name=col('name',tr('名称','Name')),stock=ref('stock','book','sku'),units=input('book','units');
  list('stock',item,[name,numeric('balance',tr('可用库存','Available'))]);
  list('rows',order,[name,col('sku',item),numeric('units',tr('数量','Quantity')),col('held',tr('预占下单','Reserved at order'),'bool'),col('status',tr('状态','Status'))]);
  add('stock',tr('登记库存','Record stock'),'stock',{checks:[above(input('stock','balance'),0)]});
  const key=input('book','id'),customer=input('book','name');
  command('book',tr('接单','Place order'),[id,name,col('sku',item),numeric('units',tr('数量','Quantity'))],
   [{nonBlank:key},{nonBlank:customer},{not:exists(at('rows',key))},above(units,1),exists(stock),...(hold?[compare('gte',read(stock,'balance'),units)]:[])],
   [insert(pathOf('rows'),{id:key,name:customer,sku:input('book','sku'),units,held:flag(hold),status:str('open')}),
    ...(hold?[update(stock,{balance:{sub:[read(stock,'balance'),units]}})]:[])]);
  // The saved order carries the policy it was created with. Closing it never
  // looks up the current policy or changes another order's reservation.
  for(const op of ['collect','cancel']){
   const row=ref('rows',op),sku=at('stock',read(row,'sku')),available=read(sku,'balance'),amount=read(row,'units'),held=read(row,'held'),pickup=op==='collect';
   const pending=compare('eq',read(row,'status'),str('open'));
   const next=pickup?{if:[held,available,{sub:[available,amount]}]}:{if:[held,{add:[available,amount]},available]};
   command(op,pickup?tr('取货','Collect'):tr('取消订单','Cancel order'),[id],[when(exists(row),{and:[pending,exists(sku),above(next,0)]})],
    [update(row,{status:str(pickup?'collected':'cancelled')}),update(sku,{balance:next})]);
  }
  const sample={id:'s',name:item,balance:5};test('stock',sample,s=>s.stock.push({...sample}));
  for(const [id,op] of [['a','cancel'],['b','collect']]){
   const row={id,name:id,sku:'s',units:1};
   test('book',row,s=>{s.rows.push({...row,held:hold,status:'open'});if(hold)s.stock[0].balance--;});
   test(op,{id},s=>{s.rows.at(-1).status=op==='cancel'?'cancelled':'collected';s.stock[0].balance=op==='cancel'?5:4;});test(op,{id});
  }
  return finish(tr('按下单时规则结算一次','Apply the order policy once'));
 }
 if(kind==='partsLoan'){
  const {tr,list,add,test,command,finish,id}=interaction(text,design,local('按件登记归还，最后一件回来才结清。','Return individual items. Close only after the final return.'));
  const size=input('lend','size'),loan=input('back','loan'),part=input('back','part'),src=at('rows',loan),receipt=input('back','id');
  list('rows',item,[col('name',tr('借用人','Borrower')),numeric('size',tr('件数','Pieces')),numeric('remaining',tr('未还','Outstanding'))]);
  list('returns',tr('归还明细','Returns'),[col('loan',tr('借用单','Loan')),numeric('part',tr('件号','Piece'))]);
  add('lend',tr('登记借出','Lend'),'rows',{defaults:{remaining:size},checks:[above(size,single?1:2)]});
  command('back',tr('归还一件','Return one'),[id,col('loan',tr('借用单','Loan')),numeric('part',tr('件号','Piece'))],
   [{nonBlank:receipt},{not:exists(at('returns',receipt))},{not:exists(match(pathOf('returns'),{loan,part}))},above(part,1),when(exists(src),compare('lte',part,read(src,'size')))],
   [insert(pathOf('returns'),{id:receipt,loan,part}),update(src,{remaining:{sub:[read(src,'remaining'),int(1)]}})]);
  const a={id:'a',name:'A',size:2};test('lend',a,s=>s.rows.push({...a,remaining:2}));
  for(const part of [2,1]){const r={id:'p'+part,loan:'a',part};test('back',r,s=>{s.returns.push(r);s.rows[0].remaining--;});test('back',{...r,id:'repeat'});}
  return finish(tr('同一件只能归还一次','Count each piece once'));
 }
 const {tr,list,roles,command,test,finish,id}=interaction(text,design,local('两人分别提交，同一份材料交齐后互见批注。','Both contributors must submit on the same record before comments are shared.'));
 roles[0].name=editor;roles.push({id:'role.first',name:writer+tr('甲',' A')},{id:'role.second',name:writer+tr('乙',' B')});
 const all=roles.map(r=>r.id),note=col('note',tr('批注','Comments'));
 list('rows',item,[col('title',tr('标题','Title'))],all);
 list('released',tr('双方批注','Shared comments'),[col('first',roles[1].name),col('second',roles[2].name),col('complete',tr('交齐','Ready'),'bool')],all,[{fieldId:'complete',equals:true}]);
 const subject=input('register','id'),title=input('register','title');
 command('register',tr('登记材料','Register'),[id,col('title',tr('标题','Title'))],
  [{nonBlank:subject},{nonBlank:title},{not:exists(at('rows',subject))}],
  [insert(pathOf('rows'),{id:subject,title}),insert(pathOf('released'),{id:subject,first:str(''),second:str(''),complete:flag(false)})]);
 for(const [op,other,i] of [['first','second',1],['second','first',2]]){
  const who=roles[i].id;list(op,roles[i].name+tr('的批注',' comments'),[note],early?[who,owner]:[who]);
  const entry=input(op,'id'),value=input(op,'note'),peer=at(other,entry);
  // A filtered result table gates the paired projection. Individual notes
  // remain in separate role-scoped queries even after the pair is complete.
  command(op,tr('提交批注','Submit comments')+' '+roles[i].name,[id,note],
   [exists(at('rows',entry)),{nonBlank:value},{not:exists(at(op,entry))}],
   [insert(pathOf(op),{id:entry,note:value}),update(at('released',entry),{[op]:value,complete:exists(peer)})],[who]);
 }
 const row={id:'one',title:'A'};
 test('register',row,s=>{s.rows.push(row);s.released.push({id:row.id,first:'',second:'',complete:false});});
 for(const [op,i] of [['first',1],['second',2]]){
  const v={id:'one',note:'Note '+i};test(op,v,s=>{s[op].push(v);s.released[0][op]=v.note;s.released[0].complete=i===2;},[roles[i].id]);test(op,v,undefined,[roles[i].id]);
 }
 return finish(tr('双方交齐后互见批注','Release comments when both submit'));
}

function sequenceDraft(text,design){
 const {item,states,original=states,reopen,reason}=design;
 requireShape(validSequence(design),'Invalid progression');
 const {tr,list,id,add,command,test,finish}=interaction(text,design,states.join(' → '));
 const status=col('status',tr('当前阶段','Stage')),note=col('reason',tr('最近一次重开原因','Last reason'));
 list('rows',item,[col('name',item),status,numeric('count',tr('重开次数','Reopened')),note]);
 add('create',tr('新建','Create'),'rows',{defaults:{status:str(states[0]),count:int(0),reason:str('')}});
 const row=ref('rows','advance'),target=input('advance','target');
 // The client must name its expected destination. A stale second click cannot advance twice.
 const edges=original.slice(0,-1).map((source,i)=>({and:[compare('eq',read(row,'status'),str(source)),
   compare('eq',target,str(original.slice(i+1).find(name=>states.includes(name))))]}));
 command('advance',tr('进入下一步','Continue'),[id,col('target',tr('下一阶段','Next stage'))],
   [when(exists(row),{or:edges})],[update(row,{status:target})]);
 const prior=ref('rows','reopen'),count=read(prior,'count'),why=input('reopen','reason');
 const checks=[compare('eq',read(prior,'status'),str(states.at(-1)))];
 if(reopen>=0)checks.push(compare('lt',count,int(reopen)));
 if(reason)checks.push({nonBlank:why});
 command('reopen',tr('重开','Reopen'),[id,note],[when(exists(prior),checks.length===1?checks[0]:{and:checks})],
  [update(prior,{status:str(states.at(-2)),count:{add:[count,int(1)]},reason:why})]);
 const sample={id:'a',name:'A'};
 test('create',sample,s=>s.rows.push({...sample,status:states[0],count:0,reason:''}));
 test('advance',{id:'a',target:states.length>2?states[2]:states[0]});
 for(const target of states.slice(1))test('advance',{id:'a',target},s=>{s.rows[0].status=target;});
 if(reason)test('reopen',{id:'a',reason:''});
 test('reopen',{id:'a',reason:'Test'},reopen?s=>Object.assign(s.rows[0],{status:states.at(-2),count:1,reason:'Test'}):undefined);
 return finish(tr('逐步流转，按规则重开原单','Advance in order and reopen the same record under its policy'));
}

// One editable draft per record. Submission freezes that version. The audience
// is enforced on the query, separately from the write and confirmation guards.
function sharedDraft(text,design){
 const {item,writer,sharing,confirm,teamEdit}=design,privateUntilSubmit=sharing==='submit';
 const zh=/\p{Script=Han}/u.test(text);
 const {tr,roles,list,id,command,test,finish}=interaction(text,design,privateUntilSubmit?
  (zh?'提交前仅作者可见。':'Only authors see drafts until submission.'):(zh?'所有成员可见已保存的草稿。':'Saved drafts are visible to all contributors.'));
 roles[0].name=writer;
 const title=col('name',item),body=col('body',tr('内容','Content'));
 list('rows',item,[title,body,col('author',tr('作者','Author')),col('submitted',tr('已提交','Submitted'),'bool'),col('active',tr('已生效','Active'),'bool')]);
 const v=k=>input('create',k),actor={actorId:true};
 command('create',tr('保存草稿','Save draft'),[id,title,body],[{nonBlank:v('id')},{nonBlank:v('name')},{nonBlank:v('body')},{not:exists(at('rows',v('id')))}],
  [insert(pathOf('rows'),{id:v('id'),name:v('name'),body:v('body'),author:actor,submitted:flag(false),active:flag(false)})]);
 const mine=row=>compare('eq',read(row,'author'),actor);
 const edit=ref('rows','edit'),value=input('edit','body');
 command('edit',tr('保存修改','Save changes'),[id,body],[{nonBlank:value},when(exists(edit),{and:[{not:read(edit,'submitted')},teamEdit?flag(true):mine(edit)]})],
  [update(edit,{body:value})]);
 if(privateUntilSubmit){
   const row=ref('rows','submit'),target=ref('rows','confirm');
   command('submit',tr('提交','Submit'),[id],[when(exists(row),{and:[mine(row),{not:read(row,'submitted')}]})],
    [update(row,{submitted:flag(true),active:flag(!confirm)})]);
   command('confirm',tr('确认生效','Confirm'),[id],[when(exists(target),{and:[{not:mine(target)},read(target,'submitted'),{not:read(target,'active')}]})],
    [update(target,{active:flag(true)})]);
 }
 const a=previewIdentity(owner,1),b=previewIdentity(owner,2),sample={id:'a',name:'A',body:'Text'};
 test('create',sample,s=>s.rows.push({...sample,author:a,submitted:false,active:false}),[owner],a);
 test('edit',{id:'a',body:'B'},teamEdit?s=>{s.rows[0].body='B';}:undefined,[owner],b);
 if(privateUntilSubmit){
   test('confirm',{id:'a'},undefined,[owner],b);
   test('submit',{id:'a'},s=>Object.assign(s.rows[0],{submitted:true,active:!confirm}),[owner],a);
   test('confirm',{id:'a'},undefined,[owner],a);
   test('confirm',{id:'a'},confirm?s=>{s.rows[0].active=true;}:undefined,[owner],b);
 }
 const result=finish(tr('分开核对草稿读写与提交','Check draft visibility, editing and submission'));
 if(privateUntilSubmit)result.draft.queries[0].audience={actorFields:['author'],whenTrue:'submitted'};
 return result;
}
