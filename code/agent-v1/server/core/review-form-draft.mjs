import {validReviewForm} from '../requirements/space/measured-tools.mjs';
import {interaction,at,pathOf,between,choices} from './interaction-kit.mjs';
import {col,input,compare,read,when,update,insert,str,int,requireShape} from './process-kit.mjs';
const eq=(a,b)=>compare('eq',a,b),not=x=>({not:x}),blank=str(''),actor={actorId:true},present=v=>({nonBlank:v});
const editor='role.owner',reviewer='role.reviewer';
export function reviewFormDraft(text,{title,...plan}){
 // A reference is already requested by the form. Coalesce only the exact
 // same mandatory text input. Optional, numeric or annotated keys conflict.
 if(Array.isArray(plan.fields))plan.fields=plan.fields.filter(f=>!(f?.name===plan.key&&f?.type==='text'&&
   Object.keys(f).every(k=>['name','type','optional'].includes(k))&&!f.optional));
 // Keep a concrete readiness label when the brief supplies an unambiguous
 // short outcome and the model merely repeats the approval verb.
 if(!plan.approved||/^(?:已)?(?:审核|复核)?通过$/u.test(plan.approved)){
   const outcomes=[...text.matchAll(/(?<![未不没])通过(?:后)?(?:才|方|即|就)?(可(?:以)?[\p{Script=Han}]{2,6})(?=[，,。；;！!\s]|$)/gu)];
   if(outcomes.length===1)plan.approved=outcomes[0][1];
 }
 requireShape(validReviewForm(plan));
 const direct=plan.direct&&(/\p{Script=Han}/u.test(text)?
   `${plan.editor}按${plan.key}提交${plan.item}，${plan.reviewer}可通过或写明原因退回。原提交人可修改后重提，历次意见和提交版本保留。`:
   `${plan.editor} submits each ${plan.item} using ${plan.key}. ${plan.reviewer} approves or returns it with a reason. The author can revise and resubmit. Keep every submission and note.`);
 const ctx=interaction(text,{title,...plan},direct||(/\p{Script=Han}/u.test(text)?
   `按${plan.key}查重，只有认领人可编辑并提交。每次提交保留快照，${plan.reviewer}复核后通过或写明原因退回。`:
   `Use unique ${plan.key}. Only the claimant edits. Snapshot every submission. ${plan.reviewer} can approve or return it with a reason.`));
 const {id,tr,roles,list,command,finish}=ctx;roles[0].name=plan.editor;roles.push({id:reviewer,name:plan.reviewer});
 const fields=plan.fields.map((f,i)=>col('v'+(i+1),f.name,f.type==='text'?'text':'integer'));
 const record=col('record',plan.key),event=col('event',tr('事件编号','Event ID')),time=col('at',tr('时间','Time'),'integer');
 const status=col('status',tr('状态','Status')),by=col('actor',tr('成员','Participant')),reason=col('reason',tr('意见','Reason')),field=col('field',tr('批注字段','Field'));
 list('rows',plan.item,[...fields,status,col('holder',tr('认领人','Claimant'))],[editor,reviewer]);
 list('versions',tr('提交快照','Submissions'),[record,by,time,...fields],[editor,reviewer]);
 list('events',tr('历史','History'),[record,by,time,status,reason,field],[editor,reviewer]);
 function define(op,name,extra,role,build){
   const v=k=>input(op,k),key=v('id'),row=at('rows',key),current=k=>read(row,k),atStage=s=>eq(current('status'),str(s));
   const fresh=not({hasKey:at('events',v('event'))}),stamp={id:v('event'),record:key,actor,at:v('at')};
   const {guard,values,stage,snapshot}=build({key,v,row,current,atStage});
   const change=op==='register'?insert(pathOf('rows'),{id:key,...values}):update(row,values);
   const log=insert(pathOf('events'),{...stamp,status:typeof stage==='string'?str(stage):stage,reason:extra.includes(reason)?v('reason'):blank,field:extra.includes(field)?v('field'):blank});
   command(op,name,[id,event,time,...extra],[present(key),present(v('event')),fresh,op==='register'?(guard?.length?{and:[not({hasKey:row}),...guard]}:not({hasKey:row})):when({hasKey:row},{and:guard})],
     [change,log,...(snapshot?[insert(pathOf('versions'),{...stamp,...snapshot})]:[])],[role]);
 }
 const empty=Object.fromEntries(fields.map(f=>[f.id,f.type==='text'?blank:int(0)]));
 const payload=v=>Object.fromEntries(fields.map(f=>[f.id,v(f.id)]));
 const typed=(v,required)=>fields.flatMap((f,i)=>{
   const field=plan.fields[i];
   if(field.type==='date')return [between(v(f.id),-719162,2932896)];
   return required&&f.type==='text'&&!field.optional?[present(v(f.id))]:[];
 });
 if(plan.direct){
   define('register',tr('提交'+plan.item,'Submit '+plan.item),fields,editor,({v})=>({stage:'pending',guard:typed(v,true),
     values:{...payload(v),status:str('pending'),holder:actor},snapshot:payload(v)}));
 }else{
 define('register',tr('新建编号','New reference'),[],editor,()=>({stage:'open',values:{...empty,status:str('open'),holder:blank}}));
 define('claim',tr('认领','Claim'),[],editor,({atStage})=>({stage:'editing',guard:[atStage('open')],values:{status:str('editing'),holder:actor}}));
 }
 if(plan.recheck){
   define('revise',tr('修改已通过的'+plan.item,'Amend approved '+plan.item),fields,editor,({v,current,atStage})=>{
     const changed=plan.recheck.map(name=>fields[plan.fields.findIndex(f=>f.name===name)]).map(f=>not(eq(current(f.id),v(f.id))));
     const different=changed.length===1?changed[0]:{or:changed};
     const decide=(a,b)=>({if:[different,str(a),str(b)]});
     return {stage:decide('reopened','corrected'),guard:[eq(current('holder'),actor),atStage('approved'),...typed(v,true)],
       values:{...payload(v),status:decide('editing','approved')}};
   });
 }
 for(const op of ['save','submit']){
   define(op,op==='save'?tr('保存草稿','Save draft'):tr('提交复核','Submit for review'),fields,editor,({v,current,atStage})=>{
     const data=payload(v),submit=op==='submit';
     const guard=[eq(current('holder'),actor),{or:[atStage('editing'),atStage('returned')]}];
     guard.push(...typed(v,submit));
     return {stage:submit?'pending':'saved',guard,values:{...data,...(submit?{status:str('pending')}:{})},snapshot:submit?data:null};
   });
 }
 const operations=[['approve',tr('通过','Approve'),[]],['return',tr('退回','Return'),[reason]]];
 if(plan.fieldNotes)operations.push(['annotate',tr('按字段退回','Return with field note'),[reason,field]]);
 for(const [op,name,extra] of operations)define(op,name,extra,reviewer,({v,current,atStage})=>{
   const stage=op==='approve'?'approved':'returned';
   const guard=[atStage('pending'),not(eq(current('holder'),actor)),...extra.map(f=>present(v(f.id)))];
   if(op==='annotate')guard.push(choices(v('field'),fields.map(f=>f.id)));
   return {stage,guard,values:{status:str(stage)}};
 });
 const sample=Object.fromEntries(fields.map(f=>[f.id,f.type==='text'?'Example':123]));
 const result=finish('Review'),steps=[];let sequence=0;
 const step=(op,values={},role=editor,ok=true,who=role===editor?'actor.editor':'actor.reviewer')=>{
   const n=++sequence;steps.push({id:'step.form.f'+n,actionId:'action.interaction.'+op,actorRoles:[role],actorId:who,
    input:Object.fromEntries(Object.entries({id:'A',event:'E'+n,at:123,...values}).map(([key,value])=>[op+'.'+key,value])),
    expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 };
 const first=()=>{if(plan.direct)step('register',sample);else{step('register');step('claim');step('submit',sample);}};
 if(plan.direct){first();step('register',sample,editor,false);step('approve',{},editor,false);}
 else{step('register');step('register',{},editor,false);step('claim');step('save',sample,editor,false,'actor.other');step('submit',sample);}
 step('save',sample,editor,false);
 step('return',{reason:''},reviewer,false);
 const restricted=steps.splice(0);
 first();if(plan.fieldNotes)step('annotate',{field:'v1',reason:'Check'},reviewer);else step('return',{reason:'Check'},reviewer);
 step('save',sample);
 step('submit',sample);step('approve',{},reviewer);step('save',sample,editor,false);
 const verify=steps.splice(0);
 if(plan.recheck){
   first();step('approve',{},reviewer);
   const changed={...sample};
   const key=fields[plan.fields.findIndex(f=>f.name===plan.recheck[0])].id;
   changed[key]=typeof changed[key]==='string'?'Revision':124;
   if(plan.direct)step('revise',sample);
   step('revise',changed);step('approve',{},reviewer,false);step('submit',changed);step('approve',{},reviewer);
 }
 result.draft.scenarios=[{id:'scenario.form.readonly',name:plan.direct?tr('提交人和复核人各自操作','Author and reviewer roles'):tr('认领人限制与只读保护','Exclusive ownership and read-only submissions'),steps:restricted},{id:'scenario.form.verify',name:plan.direct?tr('退回、保存修改、重提并通过','Return, save, resubmit and approve'):tr('认领后提交、退回重提和只读结案','Claim, submit, return and approve'),steps:verify}];
 if(plan.recheck)result.draft.scenarios.push({id:'scenario.form.recheck',name:tr('通过后实质修改重新送审','Review substantive edits again'),steps:steps.splice(0)});
 if(plan.fieldNotes){
   steps.length=0;first();step('return',{reason:'Check'},reviewer);
   result.draft.scenarios.push({id:'scenario.form.general',name:tr('整单退回','Return with a general comment'),steps:steps.splice(0)});
 }
 return result;
}
