import {dutyDraft} from './duty-draft.mjs';
import {validRoster} from '../requirements/space/roster.mjs';
import {interaction,at,between,flag,pathOf} from './interaction-kit.mjs';
import {input,col,compare,read,when,update,insert,int,str,requireShape} from './process-kit.mjs';
const owner='role.owner',member='role.member',verifier='role.verifier',everyone=[owner,member,verifier];
const eq=(a,b)=>compare('eq',a,b),not=x=>({not:x}),and=(...args)=>args.length===1?args[0]:{and:args},or=(...args)=>args.length===1?args[0]:{or:args};
const variable=fieldId=>({get:{record:{var:'entry'},fieldId}}),actor={actorId:true};
const fresh=(id,table)=>and({nonBlank:id},not({hasKey:at(table,id)}));
const rows=(table,where)=>({from:{field:pathOf(table)},as:'entry',where});
const count=(id,slot)=>({count:{filter:rows('claims',and(eq(variable('group'),id),eq(variable('slot'),str(slot))))}});
const active=event=>when({hasKey:event},eq(read(event,'status'),str('open')));
const fromInput=(op,fields)=>Object.fromEntries(fields.map(f=>[f.id,input(op,f.id)]));
export function rosterDraft(text,{title,...design}){
 if(design.mode==='duty')return dutyDraft(text,{title,...design});
 const p={swap:false,...design};requireShape(validRoster(p));
 const ctx=interaction(text,{title,...p},/\p{Script=Han}/u.test(text)?
  `按${p.item}分配名额，${p.single?'每人限一项':'允许兼任'}。满员且完成全部核对后可锁定，取消时保留名单。`:
  `Limit signups per ${p.item}. ${p.single?'One slot per member.':'Members may take distinct positions.'} Require all checks and capacity before locking. Cancellation keeps the roster.`);
 const {id,list,command,roles,tr,finish}=ctx;roles.splice(0,1,...everyone.map(id=>({id,name:p[id.slice(5)]})));
 const caps=p.slots.map((s,i)=>col('cap'+(i+1),s.name,'integer')),checks=p.checks.map((label,i)=>col('c'+(i+1),label,'bool'));
 const status=col('status',tr('状态','Status')),name=col('name',tr('名称','Name')),group=col('group',p.item),slot=col('slot',tr('岗位','Position'));
 const source=col('source',tr('申请人记录','Requester')),target=col('target',tr('对方记录','Recipient'));
 list('rows',p.item,[name,status,...caps,...checks],everyone);
 list('claims',tr('认领','Assignments'),[group,slot,name,col('actor',p.member)],everyone);
 list('exchanges',tr('调换','Exchanges'),[group,source,target,col('before',tr('原岗位','Original position')),col('after',tr('目标岗位','Target position')),status],everyone);
 const scope=op=>{const v=k=>input(op,k),key=v('id'),event=at('rows',key);return {v,key,event,stage:s=>eq(read(event,'status'),str(s))};};
 {
  const {key,v}=scope('create'),values=fromInput('create',caps),terms=Object.values(values);const total=terms.reduce((a,b)=>({add:[a,b]}));
  command('create',tr('创建','Create ')+p.item,[id,name,...caps],[fresh(key,'rows'),{nonBlank:v('name')},...terms.map(v=>between(v,1,32)),compare('lte',total,int(32))],
   [insert(pathOf('rows'),{id:key,name:v('name'),status:str('draft'),...values,...Object.fromEntries(checks.map(c=>[c.id,flag(false)]))})],[owner]);
 }
 for(const [op,label,next] of [['open',tr('开放认领','Open signups'),'open'],['lock',tr('锁定名单','Lock roster'),'locked'],['cancel',tr('取消并保留名单','Cancel and retain roster'),'cancelled']]){
  const {event,stage,key}=scope(op);
  const guard=op==='cancel'?not(stage('cancelled')):op==='open'?stage('draft'):and(stage('open'),and(...checks.map(c=>eq(read(event,c.id),flag(true)))),and(...caps.map((c,i)=>eq(count(key,'s'+(i+1)),read(event,c.id)))));
  command(op,label,[id],[when({hasKey:event},guard)],[update(event,{status:str(next)})],[owner]);
 }
 {
  const {event}=scope('verify');command('verify',tr('更新检查项','Update checks'),[id,...checks],[active(event)],[update(event,fromInput('verify',checks))],[verifier]);
 }
 {
  const {key,v}=scope('join'),g=v('group'),place=v('slot'),event=at('rows',g);
  const duplicate=and(eq(variable('group'),g),eq(variable('actor'),actor),...(p.single?[]:[eq(variable('slot'),place)]));
  const room=or(...caps.map((c,i)=>{const code='s'+(i+1);return and(eq(place,str(code)),compare('lt',count(g,code),read(event,c.id)))}));
  command('join',tr('认领','Claim'),[id,group,slot,name],[fresh(key,'claims'),{nonBlank:v('name')},not({some:rows('claims',duplicate)}),when(active(event),room)],
   [insert(pathOf('claims'),{id:key,group:g,slot:place,name:v('name'),actor})],[member]);
 }
 {
  const key=input('leave','id'),claim=at('claims',key);
  command('leave',tr('退出','Withdraw'),[id],[when({hasKey:claim},and(eq(read(claim,'actor'),actor),active(at('rows',read(claim,'group')))))],
   [{fieldId:pathOf('claims'),expr:{filter:rows('claims',not(eq(variable('id'),key)))}}],[member]);
 }
 if(p.swap){
  requireShape(p.single);
  const pair=(a,b)=>and(active(at('rows',read(a,'group'))),eq(read(a,'group'),read(b,'group')),not(eq(read(a,'actor'),read(b,'actor'))),not(eq(read(a,'slot'),read(b,'slot'))));
  const v=k=>input('request',k),a=at('claims',v('source')),b=at('claims',v('target'));
  command('request',tr('申请调换','Request exchange'),[id,source,target],[fresh(v('id'),'exchanges'),when(and({hasKey:a},{hasKey:b}),and(eq(actor,read(a,'actor')),pair(a,b)))],
    [insert(pathOf('exchanges'),{id:v('id'),source:v('source'),target:v('target'),group:read(a,'group'),before:read(a,'slot'),after:read(b,'slot'),status:str('requested')})],[member]);
  for(const op of ['consent','approve']){
   const approve=op==='approve',exchange=at('exchanges',input(op,'id')),get=k=>read(exchange,k),a=at('claims',get('source')),b=at('claims',get('target'));
   const valid=and(pair(a,b),eq(read(a,'slot'),get('before')),eq(read(b,'slot'),get('after')),...(approve?[]:[eq(actor,read(b,'actor'))]));
   const guard=when({hasKey:exchange},and(eq(get('status'),str(approve?'accepted':'requested')),when(and({hasKey:a},{hasKey:b}),valid)));
   const value={update:{record:{var:'entry'},fields:{slot:{if:[eq(variable('id'),get('source')),get('after'),{if:[eq(variable('id'),get('target')),get('before'),variable('slot')]}]}}}};
   const swap={fieldId:pathOf('claims'),expr:{map:{from:{field:pathOf('claims')},as:'entry',value}}};
   command(op,approve?tr('批准调换','Approve exchange'):tr('同意调换','Accept exchange'),[id],[guard],
    [update(exchange,{status:str(approve?'approved':'accepted')}),...(approve?[swap]:[])],[approve?owner:member]);
  }
 }
 const result=finish('roster'),steps=[];
 const step=(op,role,values,ok=true,n=1)=>steps.push({id:'step.roster.s'+(steps.length+1),actorRoles:[role],actorId:'actor.'+role.slice(5)+n,actionId:'action.interaction.'+op,
  input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 step('create',owner,{id:'D',name:'A',...Object.fromEntries(caps.map(c=>[c.id,1]))});step('open',owner,{id:'D'});step('lock',owner,{id:'D'},false);
 step('join',member,{id:'A',group:'D',slot:'s1',name:'A'});step('join',member,{id:'B',group:'D',slot:'s1',name:'B'},false,2);
 step('verify',verifier,{id:'D',...Object.fromEntries(checks.map(c=>[c.id,true]))});
 step('cancel',owner,{id:'D'});step('leave',member,{id:'A'},false);
 result.draft.scenarios=[{id:'scenario.roster.flow',name:tr('核对容量、资格和取消后保留','Capacity, identity and cancellation'),steps:[...steps]}];
 if(p.swap&&caps.length>1){steps.splice(4);steps.splice(2,1);step('join',member,{id:'B',group:'D',slot:'s2',name:'B'},true,2);step('request',member,{id:'R',source:'A',target:'B'});step('approve',owner,{id:'R'},false);step('consent',member,{id:'R'},true,2);step('approve',owner,{id:'R'});result.draft.scenarios.push({id:'scenario.roster.swap',name:tr('调换经双方及组织者确认','Exchange after both confirmations'),steps:steps.map((s,i)=>({...s,id:'step.roster.x'+(i+1)}))});}
 return result;
}
