import {declareGroups} from './flow-groups.mjs';
import {interaction,at,pathOf,choices} from './interaction-kit.mjs';
import {col,compare,requireShape,insert,input,read,str,when,update,label} from './process-kit.mjs';
import {validFlow,flowRole} from '../requirements/space/flow.mjs';
import {previewIdentity} from '../requirements/space/hci/trial-flow.mjs';

const eq=(left,right)=>compare('eq',left,right),present=arg=>({nonBlank:arg}),not=arg=>({not:arg});
const actor={actorId:true};
const fieldId=i=>'f'+(i+1);
function normalizeFlow(text,proposal){
  const zh=/\p{Script=Han}/u.test(text);
  const {subject,submit,address,layout,fields,steps=[],start='',uniqueOn=[],pending=[],accent='blue'}=proposal;
  const roles=proposal.roles.map((role,i)=>{
    requireShape(Object.keys(role).every(k=>['name','people'].includes(k)),'Unknown role rule');
    const {name,people=[]}=role;
    const samples=zh?(i?['许晨','陈舟','唐宁']:['林夏','顾言','苏禾','秦悦']):(i?['Robin','Alex','Sam']:['Kai','Mira','Jo','Finn']);
    const names=people.map(label),min=layout==='thread'?(proposal.groups?4:3):2;
    for(const suggestion of samples)if(names.length<min&&!names.includes(suggestion))names.push(suggestion);
    return {name:label(name),people:names};
  });
  const plan={kind:'flow',subject,submit,address,layout,roles,fields,start,steps:steps.map(s=>({by:'receiver',...s})),uniqueOn,pending,accent,
    ...(proposal.groups?{groups:proposal.groups}:{}),...(proposal.excluded?.length?{excluded:proposal.excluded}:{}),
    ...(proposal.search!=null?{search:proposal.search}:{}),...(proposal.submitKey?{submitKey:proposal.submitKey}:{})};
  requireShape(validFlow(plan),'Unsupported participant, field, transition or layout');
  return plan;
}

// Compile one shared record stream. Its audience and its current state decide
// who can see it and what they can do next, regardless of the display layout.
export function compileFlow(text,proposal){
  // A single-role stream has just one possible roster. Keep explicit policy
  // decisions intact when there is any doubt about their intended scope.
  if(proposal.layout==='thread'&&proposal.roles?.length===1){
    if(Array.isArray(proposal.people)&&!Object.hasOwn(proposal.roles[0],'people')){
      const {people,...rest}=proposal;proposal={...rest,roles:[{...rest.roles[0],people}]};
    }
    if(['联系人','个人','指定人员','单人','contact','individual'].includes(proposal.address))proposal={...proposal,address:'person'};
  }
  requireShape(Object.keys(proposal).every(k=>['title','summary','subject','address','layout','fields','roles','submit','start','steps','uniqueOn','pending','accent','search','submitKey','groups','excluded'].includes(k)), 'Unknown flow condition');
  const plan=normalizeFlow(text,proposal);
  if(/(?:同一|相同).{0,32}(?:只能|仅可|最多).{0,10}(?:一次|1次)|(?:only once|at most once|one (?:confirmation|decision) per)/iu.test(text))
    requireShape(plan.uniqueOn.length>0,'A distinct decision key is required');
  const {title,summary}=proposal;
  const ctx=interaction(text,{title,...plan},summary);
  const {id,tr,roles,list,command,test,finish}=ctx;
  const direct=plan.address==='person',thread=plan.layout==='thread';
  const sender=flowRole(0),receiver=flowRole(plan.roles.length-1);
  roles.splice(0,1,...plan.roles.map((r,i)=>({name:r.name,id:flowRole(i)})));
  const fields=plan.fields.map((f,i)=>col(fieldId(i),f.label,f.kind==='integer'?'integer':'text'));
  const target=col('target',tr('接收人','Recipient'));
  list('rows',plan.subject,[col('author',tr('发起人','Author')),...(direct?[target]:[]),...fields,
    ...(thread?[]:[col('state',tr('状态','Status'))])],roles.map(r=>r.id));
  const v=key=>input('create',key),params=[id,...(direct?[target]:[]),...fields];
  const guards=[present(v('id')),not({hasKey:at('rows',v('id'))})];
  if(direct)guards.push(present(v('target')),not(eq(v('target'),actor)));
  for(const [i,f] of plan.fields.entries()){
    const value=v(fieldId(i));
    if(f.kind==='choice')guards.push(choices(value,f.options));
    else if(f.kind!=='integer')guards.push(present(value));
  }
  command('create',plan.submit,params,guards,[insert(pathOf('rows'),{
    ...Object.fromEntries(params.map(p=>[p.id,v(p.id)])),author:actor,...(thread?{}:{state:str(plan.start)}),
  })],[sender]);
  const rowValue=fieldId=>({get:{record:{var:'item'},fieldId}});
  for(const [index,step] of plan.steps.entries()){
    const op='move'+(index+1),row=at('rows',input(op,'id')),current=k=>read(row,k);
    const checks=[eq(current('state'),str(index?plan.steps[index-1].state:plan.start))];
    if(step.by==='sender')checks.push(eq(current('author'),actor));
    else if(direct)checks.push(eq(current('target'),actor));
    // A pending request occupies nothing. The first decision claims its tuple
    // atomically. Later stages keep the claim until the flow is reset.
    if(!index&&plan.uniqueOn.length){
      const terms=plan.uniqueOn.map(key=>fieldId(plan.fields.findIndex(f=>f.label===key))).map(k=>eq(rowValue(k),current(k)));
      checks.push(not({some:{from:{field:pathOf('rows')},as:'item',where:{and:[not(eq(rowValue('state'),str(plan.start))),...terms]}}}));
    }
    command(op,step.action,[id],[when({hasKey:row},checks.length===1?checks[0]:{and:checks})],
      [update(row,{state:str(step.state)})],[step.by==='sender'?sender:receiver]);
  }
  const groupAudience=plan.groups?declareGroups(plan,ctx):null;
  const a=previewIdentity(sender),b=previewIdentity(receiver,thread?2:1);
  const data=Object.fromEntries(plan.fields.map((f,i)=>[fieldId(i),f.kind==='integer'?27:f.kind==='date'?'2030-01-07':f.kind==='time'?'10:15':f.options?.[0]??tr('试用内容','Sample')]));
  const values={id:'r1',...(direct?{target:b}:{}),...data};
  test('create',values,({rows})=>rows.push({...values,author:a,...(thread?{}:{state:plan.start})}),[sender],a);
  if(thread){
    const reply={...values,id:'r2',target:a};
    test('create',reply,({rows})=>rows.push({...reply,author:b}),[receiver],b);
  }
  for(const [i,step] of plan.steps.entries()){
    const bySender=step.by==='sender';
    test('move'+(i+1),{id:values.id},({rows})=>{rows[0].state=step.state},[bySender?sender:receiver],bySender?a:b);
  }
  const result=finish([plan.submit,...plan.steps.map(s=>s.action)].join(' → ').slice(0,79));
  if(groupAudience)for(const query of result.draft.queries.slice(1))query.audience=structuredClone(groupAudience);
  result.draft.queries[0].audience=direct?{actorFields:['author','target']}:{actorFields:['author'],wholeRoles:[receiver]};
  return result;
}
