import {at,choices,flag,interaction,pathOf,between} from './interaction-kit.mjs';
import {input,col,compare,int,str,read,update,when,insert,match,requireShape} from './process-kit.mjs';
const owner='role.owner',worker='role.worker',author='role.author',reviewer='role.reviewer';
const nonBlank=value=>({nonBlank:value}),not=v=>({not:v}),eq=(a,b)=>compare('eq',a,b),actor={actorId:true};
const set=(condition,a,b)=>({if:[condition,a,b]});
const absent=(name,query)=>not({hasKey:match(pathOf(name),query)});
const target=(op,field='id')=>at('rows',input(op,field));
const existing=(ref,...requirements)=>when({hasKey:ref},{and:requirements});
const subject=(role,name)=>({id:role,name});
const businessFields=(op,keys)=>Object.fromEntries(keys.map(k=>[k,input(op,k)]));
export function cycleDraft(text,design){
  const zh=/\p{Script=Han}/u.test(text);
  const claim=design.kind==='claim';requireShape(claim?design.decision==='keep':design.kind==='observations'&&design.decision==='reject');
  const plan=claim?{...design,prefix:design.prefix.replace(/-$/,'')}:{closeIntake:false,...design};
  const summary=claim?(zh?'一人认领，只有负责人可以提交，再由登记方复核。退回后仍由原负责人处理。':'Only the claimant submits work. A separate reviewer can close or return it to the same person.'):
    (zh?'同组、同时间、同一对象只记一次。复核人不能自审，退回要写明原因。仅汇总已确认的数量。':'Keep the first entry for each group, time and item. Require independent verification or a reason for return. Count accepted entries only.');
  const ctx=interaction(text,plan,summary);
  if(!claim)return observations(ctx,plan);
  const {tr,id,roles,list,command,test,finish}=ctx;
  roles[0].name=plan.author;roles.push(subject(worker,plan.worker));
  const all=[owner,worker],by=col('by',tr('姓名','Name')),edition=col('edition',plan.edition),reason=col('reason',tr('原因','Reason')),passed=col('passed',tr('通过','Pass'),'bool');
  const columns=[col('title',plan.item),col('area',plan.area),col('level',tr('级别','Level')),col('detail',plan.detail),edition,by,col('date',tr('日期','Date'))];
  list('rows',plan.item,[...columns,col('status',tr('状态','Status')),col('assignee',tr('负责人','Assigned to')),col('holder',tr('认领账号','Assigned account')),col('closedBy',tr('关闭人','Closed by'))],all);
  list('events',tr('办理记录','History'),[col('record',tr('来源','Record')),col('status',tr('状态','Status')),col('actor',tr('操作账号','Account')),by,edition,col('body',tr('说明','Note'))],all);
  const row=op=>target(op),stage=(op,s)=>eq(read(row(op),'status'),str(s));
  const log=(op,status,person,version=str(''),note=str(''))=>insert(pathOf('events'),{
    id:input(op,'event'),record:input(op,'id'),status,actor,by:person,edition:version,body:note});
  // Use the caller's opaque event ID. State ownership comes exclusively from actorId.
  const event=col('event',tr('流水编号','Event ID'));
  const fresh=op=>[nonBlank(input(op,'event')),absent('events',{id:input(op,'event')})];
  const fields=[id,...columns];
  command('report',tr('登记','Report'),fields,[...fields.map(f=>nonBlank(input('report',f.id))),choices(input('report','level'),plan.levels),absent('rows',{id:input('report','id')})],
    [insert(pathOf('rows'),{...businessFields('report',fields.map(f=>f.id)),status:str('open'),assignee:str(''),holder:str(''),closedBy:str('')})]);
  command('claim',tr('认领','Claim'),[id,by,event],[...fresh('claim'),nonBlank(input('claim','by')),existing(row('claim'),stage('claim','open'))],
    [update(row('claim'),{status:str('working'),holder:actor,assignee:input('claim','by')}),log('claim',str('working'),input('claim','by'))],[worker]);
  const sub=row('submit');
  command('submit',tr('提交处理结果','Submit resolution'),[id,edition,col('body',tr('处理说明','Resolution')),event],
    [...fresh('submit'),nonBlank(input('submit','body')),nonBlank(input('submit','edition')),existing(sub,eq(read(sub,'holder'),actor),{or:[stage('submit','working'),stage('submit','returned')]})],
    [update(sub,{status:str('pending')}),log('submit',str('pending'),read(sub,'assignee'),input('submit','edition'),input('submit','body'))],[worker]);
  const ref=row('review'),ok=input('review','passed'),next=set(ok,str('closed'),str('returned'));
  command('review',tr('复核','Review'),[id,by,edition,reason,passed,event],
    [...fresh('review'),nonBlank(input('review','by')),nonBlank(input('review','edition')),{or:[ok,nonBlank(input('review','reason'))]},
      existing(ref,stage('review','pending'),not(eq(read(ref,'holder'),actor)),not(eq(read(ref,'assignee'),input('review','by'))))],
    [update(ref,{status:next,closedBy:set(ok,input('review','by'),str(''))}),log('review',next,input('review','by'),input('review','edition'),input('review','reason'))]);
  const sample={id:'A',title:'A',area:'A',level:plan.levels[0],detail:'A',edition:'1',by:'A',date:'2026-03-05'};
  test('report',sample,s=>s.rows.push({...sample,status:'open',assignee:'',holder:'',closedBy:''}));
  const accept={id:'A',by:'B',event:'e1'},work={id:'A',body:'Fixed',edition:'2',event:'e2'};
  test('claim',accept,s=>{Object.assign(s.rows[0],{status:'working',assignee:'B',holder:'actor.b'});s.events.push({id:'e1',record:'A',status:'working',actor:'actor.b',by:'B',edition:'',body:''});},[worker],'actor.b');
  test('claim',{id:'A',by:'C',event:'e3'},null,[worker],'actor.c');test('submit',work,null,[worker],'actor.c');
  test('submit',work,s=>{s.rows[0].status='pending';s.events.push({id:'e2',record:'A',status:'pending',actor:'actor.b',by:'B',edition:'2',body:'Fixed'});},[worker],'actor.b');
  const review={id:'A',by:'A',passed:true,reason:'',edition:'2',event:'e4'};
  test('review',review,null,[worker],'actor.b');
  test('review',review,s=>{Object.assign(s.rows[0],{status:'closed',closedBy:'A'});s.events.push({id:'e4',record:'A',status:'closed',actor:'actor.a',by:'A',edition:'2',body:''});},[owner],'actor.a');
  return finish(tr('认领、处理与独立复核','Claim, resolve and independently review'));
}
function observations({tr,id,roles,list,command,test,finish},plan){
  roles[0].name=plan.manager;roles.push(subject(author,plan.author),subject(reviewer,plan.reviewer));
  const all=[owner,author,reviewer],by=col('by',tr('姓名','Name')),reason=col('reason',tr('原因','Reason')),passed=col('passed',tr('通过','Accept'),'bool');
  const groups=[col('name',plan.group),col('segment',plan.segment)];
  list('groups',plan.group,[...groups,col('closed',tr('已截止','Closed'),'bool')],all);
  const columns=[col('batch',tr('所属分组','Group')),col('at',tr('时间','Time'),'integer'),col('title',plan.item),col('quantity',plan.unit,'integer'),by,col('note',tr('备注','Note'))];
  list('rows',plan.item,[...columns,col('status',tr('状态','Status')),col('submittedBy',tr('提交账号','Submitted by')),col('verifiedBy',tr('复核账号','Reviewed by')),col('verifier',tr('复核人','Reviewer')),reason],all);
  const g=input('group','id'),group=businessFields('group',['name','segment']);
  command('group',tr('新建分组','New group'),[id,...groups],[nonBlank(g),...Object.values(group).map(nonBlank),absent('groups',{id:g}),absent('groups',group)],
    [insert(pathOf('groups'),{id:g,...group,closed:flag(false)})]);
  const point=businessFields('observe',[id,...columns].map(f=>f.id)),parent=at('groups',point.batch);
  command('observe',tr('提交记录','Submit entry'),[id,...columns],[nonBlank(point.id),nonBlank(point.title),nonBlank(point.by),between(point.at,0,1439),compare('gt',point.quantity,int(0)),
    existing(parent,not(read(parent,'closed'))),absent('rows',{id:point.id}),absent('rows',{batch:point.batch,at:point.at,title:point.title})],
    [insert(pathOf('rows'),{...point,submittedBy:actor,verifiedBy:str(''),verifier:str(''),reason:str(''),status:str('pending')})],[author]);
  const ref=target('verify'),person=input('verify','by'),ok=input('verify','passed'),note=input('verify','reason');
  command('verify',tr('复核记录','Review entry'),[id,by,reason,passed],[nonBlank(person),{or:[ok,nonBlank(note)]},
    existing(ref,eq(read(ref,'status'),str('pending')),not(eq(read(ref,'submittedBy'),actor)),not(eq(read(ref,'by'),person)))],
    [update(ref,{verifiedBy:actor,verifier:person,reason:note,status:set(ok,str('accepted'),str('returned'))})],[reviewer]);
  const campaign={id:'1',name:'Spring',segment:'East'},example={id:'1',batch:'1',at:440,title:'Item',quantity:4,by:'A',note:''};
  test('group',campaign,s=>s.groups.push({...campaign,closed:false}));
  test('observe',example,s=>s.rows.push({...example,submittedBy:'actor.a',verifiedBy:'',verifier:'',reason:'',status:'pending'}),[author],'actor.a');
  test('observe',{...example,id:'2',quantity:30},null,[author],'actor.c');
  if(plan.closeIntake){
    const close=at('groups',input('close','id'));
    command('close',tr('停止收集','Close intake'),[id],[existing(close,not(read(close,'closed')))],[update(close,{closed:flag(true)})]);
    test('close',{id:'1'},s=>s.groups[0].closed=true);
    test('observe',{...example,id:'2',at:480},null,[author],'actor.c');
  }
  const confirm={id:'1',by:'B',passed:true,reason:''};test('verify',{...confirm,passed:false},null,[reviewer],'actor.b');
  test('verify',confirm,s=>Object.assign(s.rows[0],{verifiedBy:'actor.b',verifier:'B',status:'accepted'}),[reviewer],'actor.b');
  return finish(tr('同组去重，复核后汇总','Deduplicate by group and check independently'));
}
