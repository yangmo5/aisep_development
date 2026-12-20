import {interaction,at,between,choices,pathOf,flag} from './interaction-kit.mjs';
import {input,col,compare,read,when,update,insert,int,str,requireShape} from './process-kit.mjs';
import {validDuty} from '../requirements/space/roster.mjs';
const owner='role.owner',member='role.member',all=[owner,member],actor={actorId:true};
const eq=(a,b)=>compare('eq',a,b),not=x=>({not:x}),has=ref=>({hasKey:ref});
const f=fieldId=>({get:{record:{var:'other'},fieldId}});
const empty=str(''),available=person=>{const q=at('members',person);return when(has(q),not(read(q,'disabled')));};
const taken=(row,person)=>({some:{from:{field:pathOf('rows')},as:'other',where:{and:[
 not(eq(f('id'),read(row,'id'))),eq(f('holder'),person),not(eq(f('status'),str('done'))),eq(f('day'),read(row,'day')),eq(f('period'),read(row,'period'))]}}});
export function dutyDraft(text,design){
 const {title,...p}=design;requireShape(validDuty(p));
 const ctx=interaction(text,design,/\p{Script=Han}/u.test(text)?`每项一人，${p.conflicts?'同一时段不重复认领':'允许同时认领多项'}。提交后由${p.owner}复核。`:
  `One member per task. ${p.conflicts?'Block concurrent assignments.':'Allow concurrent assignments.'} Review by ${p.owner}.`);
 const {id,list,command,tr,roles,finish}=ctx;roles.splice(0,roles.length,{id:owner,name:p.owner},{id:member,name:p.member});
 const name=col('name',tr('名称','Name')),note=col('note',tr('说明','Note')),period=col('period',tr('时段','Period')),day=col('day',tr('日期','Date'),'integer'),target=col('target',tr('接收人','Recipient'));
 list('rows',p.item,[name,day,period,col('status',tr('状态','State')),col('holder',tr('认领人','Assignee')),target,note],all);
 list('members',p.member,[name,col('disabled',tr('停用','Inactive'),'bool')],all);
 list('history',tr('历史','History'),[col('parent',p.item),col('op',tr('操作','Action')),col('by',tr('操作人','By')),col('before',tr('原认领人','Previous assignee')),target,note],all);
 const c=k=>input('create',k);
 command('create',tr('发布','Create ')+p.item,[id,name,day,period],[not(has(at('rows',c('id')))),{nonBlank:c('name')},between(c('day'),-100000,1000000),choices(c('period'),p.periods)],
  [insert(pathOf('rows'),{id:c('id'),name:c('name'),day:c('day'),period:c('period'),status:str('open'),note:empty,holder:empty,target:empty})],[owner]);
 command('enroll',tr('登记身份','Register name'),[name],[not(has(at('members',actor))),{nonBlank:input('enroll','name')}],[insert(pathOf('members'),{id:actor,name:input('enroll','name'),disabled:flag(false)})],[member]);
 const key=input('deactivate','id'),ref=at('members',key);
 command('deactivate',tr('停用身份','Deactivate'),[id],[available(key),not({some:{from:{field:pathOf('rows')},as:'other',where:{and:[not(eq(f('status'),str('done'))),{or:[eq(f('holder'),key),eq(f('target'),key)]}]}}})],[update(ref,{disabled:flag(true)})],[owner]);
 function op(code,label,role,from,to,fields=[]){
  const v=k=>input(code,k),row=at('rows',v('id')),r=k=>read(row,k);
  const needsNote=fields.includes(note),reason=needsNote?v('note'):empty;
  const checks=[eq(r('status'),str(from))],changes={status:str(to)};
  if(needsNote)checks.push({nonBlank:reason});
  if(role===member)checks.push(available(actor));
  if(code==='take'){
   if(p.conflicts)checks.push(not(taken(row,actor)));
   Object.assign(changes,{holder:actor,target:empty,note:empty});
  }else if(code==='offer'){
   checks.push(eq(r('holder'),actor),eq(r('target'),empty),available(v('target')),not(eq(v('target'),actor)));changes.target=v('target');
  }else if(['accept','decline','conflict'].includes(code)){
   checks.push(eq(r('target'),actor));changes.target=empty;
   if(code==='accept'){if(p.conflicts)checks.push(not(taken(row,actor)));changes.holder=actor;}
   if(code==='conflict')checks.push(taken(row,actor));
  }else if(code==='submit'){
   checks.push(eq(r('holder'),actor),eq(r('target'),empty),compare('lte',{textLength:reason},int(p.limit)));changes.note=reason;
  }else if(code==='absent')Object.assign(changes,{holder:empty,target:empty,note:empty});
  const event=v('event');
  command(code,label,[id,col('event',tr('流水号','Event')),...fields],[{nonBlank:event},not(has(at('history',event))),when(has(row),{and:checks})],
   [update(row,changes),insert(pathOf('history'),{id:event,parent:v('id'),op:str(code),by:actor,before:r('holder'),target:code==='offer'?v('target'):r('target'),note:code==='conflict'?str('conflict'):reason})],[role]);
 }
 op('take',tr('认领','Claim'),member,'open','taken');op('submit',tr('提交完成说明','Submit work'),member,'taken','review',[note]);
 op('approve',tr('确认完成','Approve'),owner,'review','done');op('return',tr('退回','Return'),owner,'review','taken',[note]);
 if(p.transfer){op('offer',tr('提出转交','Offer task'),member,'taken','taken',[target]);op('accept',tr('接受','Accept'),member,'taken','taken');op('decline',tr('拒绝转交','Decline'),member,'taken','taken',[note]);
  if(p.conflicts)op('conflict',tr('记录时段冲突，保留原认领人','Record conflict and preserve original assignment'),member,'taken','taken');}
 if(p.absence)op('absent',tr('登记缺席并重新开放','Mark absent and reopen'),owner,'taken','open',[note]);
 const result=finish('tasks'),steps=[];
 const step=(op,role,values,ok=true,n=1)=>steps.push({id:'step.duty.s'+(steps.length+1),actorRoles:[role],actorId:'actor.'+role.slice(5)+n,actionId:'action.interaction.'+op,
  input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 step('create',owner,{id:'A',name:'A',day:21000,period:p.periods[0]});step('enroll',member,{name:'A'});step('take',member,{id:'A',event:'1'});step('take',member,{id:'A',event:'2'},false,2);
 if(p.absence){step('absent',owner,{id:'A',event:'3',note:'X'});step('take',member,{id:'A',event:'4'});}
 step('submit',member,{id:'A',event:'5',note:'X'});step('approve',owner,{id:'A',event:'6'});
 result.draft.scenarios=[{id:'scenario.duty.flow',name:tr('独占认领并复核','Claim and review'),steps}];return result;
}
