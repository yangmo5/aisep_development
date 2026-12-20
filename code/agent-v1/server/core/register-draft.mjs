import {effectiveRegister} from '../requirements/space/register-business.mjs';
import {inferRegisterProgression} from './register-intake.mjs';
import {maxProgressCount,validRegister,registerRole,registerUnits,missingRegisterDay,computedRegisterValue} from '../requirements/space/register.mjs';
import {interaction,choices,at,flag,pathOf,between} from './interaction-kit.mjs';
import {compare,requireShape,input,col,insert,update,read,str,int,when} from './process-kit.mjs';
const eq=(a,b)=>compare('eq',a,b),ne=(a,b)=>compare('ne',a,b),not=x=>({not:x}),present=x=>({nonBlank:x});
const variable=k=>({get:{record:{var:'row'},fieldId:k}});
function all(items){if(items.length===1)return items[0];if(items.length<=12)return {and:items};return {and:[{and:items.slice(0,12)},all(items.slice(12))]};}
const without=(name,key,id)=>({fieldId:pathOf(name),expr:{filter:{from:{field:pathOf(name)},as:'row',where:ne(variable(key),id)}}});
// A harmless example must not create a zero divisor or violate a declared
// parent count just because every numeric field was initialized to one.
function exampleRow(p){
 let sample;
 for(const seed of [1,2,3,7]){
  sample={id:'A'};
  for(const [index,f] of p.fields.entries()){
   if(f.type==='date')sample[f.key]=20000;
   else if(f.type==='choice')sample[f.key]=f.options[0];
   else if(f.type==='text')sample[f.key]=f.flag?'':'A';
   else{
    const n=Math.min(f.max??Infinity,Math.max(f.min??-Infinity,seed===1?1:seed+index));
    sample[f.key]=f.type==='decimal'?registerUnits(f,n):n;
   }
  }
  for(const {field,maxField} of p.bounds??[])if(sample[field]>sample[maxField]){
   const f=p.fields.find(f=>f.key===maxField);
   const limit=f.max===undefined?Infinity:f.type==='decimal'?registerUnits(f,f.max):f.max;
   if(limit>=sample[field])sample[maxField]=sample[field];else sample[field]=sample[maxField];
  }
  if(!p.calculation||computedRegisterValue(p,sample)!==null)break;
 }
 return sample;
}
export function registerDraft(text,{title,...p},{inferProgression=true}={}){
 // A single composite key may have been attached to its last column. Move
 // it only when the target is unambiguous. Never infer a combination of keys.
 if(Array.isArray(p.fields)&&p.unique===undefined){
  const nested=p.fields.filter(f=>Array.isArray(f?.unique));
  if(nested.length===1&&nested[0].unique.includes(nested[0].key)){
   p.unique=nested[0].unique;
   const {unique,...field}=nested[0];
   p.fields=p.fields.map(f=>f===nested[0]?field:f);
  }
 }
 requireShape(validRegister(p),'Invalid register declaration');
 p=effectiveRegister(p,[{kind:'user_stated',text}]);
 if(inferProgression){const inferred=inferRegisterProgression(p,text);if(inferred)p.progression=inferred;}
 const g=p.progression,levels=g&&p.fields.find(f=>f.key===g.level).options;
 const counters=g&&[g.total,g.success,g.excluded].filter(Boolean);
 const cap=k=>int(Math.min(maxProgressCount,p.fields.find(f=>f.key===k).max??Infinity));
 const qualified=get=>all([compare('gte',get(g.total),int(g.min)),compare('gte',{mul:[get(g.success),int(100)]},{mul:[get(g.total),int(g.percent)]})]);
 const exists=(level,...extra)=>({some:{from:{field:pathOf('rows')},as:'row',where:all([eq(variable(g.level),str(level)),...extra])}});
 // RDL literals use integers. Persist the exact decimal bounds as text in
 // presentation and emit comparisons against scaled integers below.
 p.fields=p.fields.map(f=>f.type!=='decimal'?f:{...f,...Object.fromEntries(['min','max'].filter(k=>f[k]!==undefined).map(k=>[k,String(f[k])]))});
 const chinese=/\p{Script=Han}/u.test(text);
 const {id,tr,list,command,roles,finish}=interaction(text,{title,...p},chinese?
  `逐条管理${p.item}，${p.stages.join(' → ')}。${p.deadline?`距到期 ${p.deadline.days} 天内提示。`:''}${p.load?`同日满 ${p.load.limit} 项时提示，不拦截。`:''}`:
  `Track ${p.item} with ${p.stages.join(' → ')}. ${p.deadline?`Warn within ${p.deadline.days} days.`:''}${p.load?`Warn at ${p.load.limit} per group and day.`:''}`);
 roles.splice(0,1,...p.roles.map((name,i)=>({id:registerRole(i),name})));
 const everyone=roles.map(r=>r.id),who=k=>p[k].map(name=>registerRole(p.roles.indexOf(name)));
 const fields=p.fields.map(f=>col(f.key,f.label,['integer','date','decimal'].includes(f.type)?'integer':'text'));
 const stage=col('stage',tr('状态','Status')),archived=col('archived',tr('已归档','Archived'),'bool'),final=p.stages.at(-1);
 list('rows',p.item,[...fields,stage,archived],everyone);
 const notes=!!p.comment?.length,by=col('by',tr('署名','Display name')),body=col('body',tr('评论','Comment')),atTime=col('at',tr('时间','Time'),'integer');
 // Keep the last value in rows. The ordered history is a separate, read-only
 // query and never contributes to a current count or proportion.
 const facts=p.move.length?[...fields,stage]:fields;
 if(p.history)list('changes',tr('更新历史','Change history'),[col('record',p.item),col('actor',tr('成员','Member')),atTime,...facts],everyone);
 function write(op,name,params,guards,effects,allowed,patch){
  if(p.history){
   const key=input(op,'id'),event=input(op,'event');
   params.push(col('event',tr('记录号','Entry ID')),atTime);
   guards.push(present(event),not({hasKey:at('changes',event)}));
   const snapshot=Object.fromEntries(facts.map(({id})=>[id,patch[id]??read(at('rows',key),id)]));
   effects.push(insert(pathOf('changes'),{id:event,record:key,actor:{actorId:true},at:input(op,'at'),...snapshot}));
  }
  command(op,name,params,guards,effects,allowed);
 }
 const performer=p.log?.performer?[col('performer',p.log.performer)]:[];
 if(p.log)list('events',p.log.item,[col('record',p.item),col('actor',tr('成员','Member')),...performer,atTime,col('day',tr('日期','Date'),'integer')],everyone);
 if(notes)list('notes',tr('评论','Comments'),[col('record',p.item),by,body,col('actor',tr('成员','Member')),atTime],everyone);
 const ctx=op=>{const a=k=>input(op,k),key=a('id'),row=at('rows',key),open=(...guards)=>when({hasKey:row},all([not(read(row,'archived')),...guards]));return {a,key,row,open};};
 const unlocked=value=>({or:levels.map((level,i)=>i===0?eq(value,str(level)):
  all([eq(value,str(level)),exists(levels[i-1],eq(variable('stage'),str(final)))]))});
 for(const op of ['create','edit']){
  if(!p[op]?.length)continue;
  const fresh=op==='create',{a,key,row,open}=ctx(op),values={},guards=[present(key),fresh?not({hasKey:row}):open(...(p.zero?[ne(read(row,'stage'),str(final))]:[]))];
  for(const f of p.fields){const v=a(f.key);values[f.key]=v;
   if(f.type==='text'&&!f.optional)guards.push(present(v));
   if(f.type==='date')guards.push(between(v,f.optional?missingRegisterDay:-719162,2932896));
   if(f.limit)guards.push(compare('lte',{textLength:v},int(f.limit)));
   if(f.flag)guards.push(choices(v,['',f.flag]));
   if(f.type==='decimal'){
    if(f.min!==undefined)guards.push(compare('gte',v,int(registerUnits(f,f.min))));
    if(f.max!==undefined)guards.push(compare('lte',v,int(registerUnits(f,f.max))));
   }
   if(f.type==='integer'){
    if(f.min!==undefined)guards.push(compare('gte',v,int(f.min)));
    if(f.max!==undefined)guards.push(compare('lte',v,int(f.max)));
   }
   if(f.type==='choice')guards.push(choices(v,f.options));
  }
  for(const b of p.bounds??[])guards.push(compare('lte',a(b.field),a(b.maxField)));
  if(p.calculation?.op==='divide')guards.push(ne(a(p.calculation.right),int(0)));
  if(g){
   guards.push(...counters.map(k=>compare('lte',a(k),cap(k))));
   guards.push(unlocked(a(g.level)));
   if(!fresh)guards.push(open(eq(a(g.level),read(row,g.level)),{or:[ne(read(row,'stage'),str(final)),qualified(a)]}));
  }
  if(p.unique)guards.push(not({some:{from:{field:pathOf('rows')},as:'row',where:all([ne(variable('id'),key),...p.unique.map(k=>eq(variable(k),a(k)))])}}));
  write(op,fresh?tr('新增','Add ')+p.item:tr('保存修改','Save changes'),[id,...fields],[all(guards)],
   [fresh?insert(pathOf('rows'),{id:key,...values,stage:str(p.stages[0]),archived:flag(false)}):update(row,values)],who(op),fresh?{...values,stage:str(p.stages[0])}:values);
 }
 if(p.log){
  const {a,key,open}=ctx('log'),day=a('day'),event=a('event');
  const guards=[open(),present(event),not({hasKey:at('events',event)}),between(day,-719162,2932896)];
  if(performer.length)guards.push(present(a('performer')));
  if(p.log.oncePerDay)guards.push(not({some:{from:{field:pathOf('events')},as:'row',where:all([eq(variable('record'),key),eq(variable('day'),day)])}}));
  command('log',p.log.action,[id,...performer,col('event',tr('记录号','Entry ID')),atTime,col('day',tr('日期','Date'),'integer')],guards,
   [insert(pathOf('events'),{id:event,record:key,actor:{actorId:true},...(performer.length?{performer:a('performer')}:{}),at:a('at'),day})],p.log.roles.map(name=>registerRole(p.roles.indexOf(name))));
 }
 if(p.elapsed?.action){
  const {a,row,open}=ctx('touch'),patch={[p.elapsed.date]:a('day')};
  write('touch',p.elapsed.action,[id,col('day',tr('今天','Today'),'integer')],[open(),between(a('day'),-719162,2932896)],
   [update(row,patch)],who('edit'),patch);
 }
 const limits=[];
 for(const [i,s] of (p.signals??[]).entries())if(s.adjustable){
  const op='threshold'+(i+1),value=input(op,'value');
  limits.push({...col(pathOf(op),s.label,'integer'),default:s.value});
  command(op,tr('修改阈值','Adjust threshold')+' · '+s.label,[col('value',s.label,'integer')],
   [compare('gte',value,int(0))],[{fieldId:pathOf(op),expr:value}],who(p.edit?.length?'edit':'create'));

 }
 if(g){
  const {a,row,open}=ctx('attempt'),outcome=a('outcome'),positive=eq(outcome,str('pass')),skip=eq(outcome,str('excluded'));
  const increment=(k,condition)=>({if:[condition,{add:[read(row,k),int(1)]},read(row,k)]});
  const patch={[g.total]:increment(g.total,not(skip)),[g.success]:increment(g.success,positive)};
  if(g.excluded)patch[g.excluded]=increment(g.excluded,skip);
  write('attempt',tr('登记一次','Record attempt'),[id,col('outcome',tr('结果','Outcome'))],
   [choices(outcome,g.excluded?['pass','fail','excluded']:['pass','fail']),open(ne(read(row,'stage'),str(final)),unlocked(read(row,g.level)),...counters.map(k=>compare('lte',patch[k],cap(k))))],
   [update(row,patch)],who('edit'),patch);
 }
 if(p.move.length){
  const {a,row,open}=ctx('stage'),value=a('stage'),patch={stage:value},guards=[ne(read(row,'stage'),value)];
  if(g){
   const canReopen={or:levels.map((level,i)=>i===levels.length-1?eq(read(row,g.level),str(level)):
    all([eq(read(row,g.level),str(level)),not(exists(levels[i+1]))]))};
   guards.push(unlocked(read(row,g.level)),{if:[eq(value,str(final)),qualified(k=>read(row,k)),canReopen]});
  }
  if(p.zero){guards.push(ne(read(row,'stage'),str(final)));patch[p.zero]={if:[eq(value,str(final)),int(0),read(row,p.zero)]};}
  write('stage',tr('更新状态','Change status'),[id,stage],[choices(value,p.stages),open(...guards)],[update(row,patch)],who('move'),patch);
 }
 if(notes){const {a,key,open}=ctx('comment'),event=col('event',tr('记录号','Entry ID'));
  command('comment',tr('发表评论','Comment'),[id,event,atTime,by,body],[open(),present(a('event')),present(a('by')),present(a('body')),not({hasKey:at('notes',a('event'))})],
   [insert(pathOf('notes'),{id:a('event'),record:key,body:a('body'),by:a('by'),at:a('at'),actor:{actorId:true}})],who('comment'));}
 if(p.archive?.length){const {row,open}=ctx('archive');command('archive',tr('归档','Archive'),[id],[open(eq(read(row,'stage'),str(final)))],[update(row,{archived:flag(true)})],who('archive'));}
 if(p.remove?.length){const {row,key}=ctx('remove');command('remove',tr('删除','Delete'),[id],[{hasKey:row}],[without('rows','id',key),...(notes?[without('notes','record',key)]:[]),...(p.history?[without('changes','record',key)]:[]),...(p.log?[without('events','record',key)]:[])],who('remove'));}
 const result=finish('Register');result.draft.entities[0].fields.push(...limits);const steps=[];
 const step=(op,values,ok=true)=>{
  if(p.history&&['create','stage','attempt'].includes(op))values={...values,event:'H'+steps.length,at:steps.length+1};
  const role=op==='log'?registerRole(p.roles.indexOf(p.log.roles[0])):who(op==='stage'?'move':op==='attempt'?'edit':op)[0];steps.push({id:'step.register.r'+(steps.length+1),actionId:'action.interaction.'+op,actorRoles:[role],actorId:'actor.'+role.slice(5),input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});};
 const sample=exampleRow(p);
 if(g)sample[g.success]=sample[g.total]=g.min-1;
 step('create',sample);step('create',sample,false);if(p.unique)step('create',{...sample,id:'B'},false);
 if(p.log){
  const event={id:'A',at:2,day:20000,...(performer.length?{performer:'A'}:{})};
  step('log',{...event,id:'missing',event:'E0'},false);step('log',{...event,event:'E1'});
  step('log',{...event,event:'E2'},!p.log.oncePerDay);
 }
 if(notes){const note={id:'A',event:'E',at:1,by:'A'};step('comment',{...note,body:''},false);step('comment',{...note,body:'A'});}
 if(g){
  step('stage',{id:'A',stage:final},false);
  step('create',{...sample,id:'B',[g.level]:levels[1]},false);
  const outcome=(g.min-1)*100>=g.min*g.percent?'fail':'pass';
  step('attempt',{id:'A',outcome});
 }
 if(p.move.length){step('stage',{id:'A',stage:final});step('stage',{id:'A',stage:final},false);}
 if(p.archive?.length)step('archive',{id:'A'});
 result.draft.scenarios=[{id:'scenario.register.updates',name:tr('单件更新，冲突不写入','Single-record changes reject conflicts'),steps}];return result;
}
