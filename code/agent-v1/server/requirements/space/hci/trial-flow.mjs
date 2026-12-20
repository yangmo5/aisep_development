import {appendedRecord} from './relation-bindings.mjs';
import {trialAudience} from '../../../core/rdl-v2/audience-expectation.mjs';
import {localBusinessDate,clockInput} from '../../calendar.mjs';
import {deriveClaims,interactionTarget} from './business-claims.mjs';
import {withReplayValidationScope} from '../../replay-validation.mjs';
import {handoffPeople} from './reader-slots.mjs';
import {ambiguousRecordTarget} from './record-target.mjs';
// Server-owned preview participants. Scenario names are never client identities.
import {canonicalHash} from '../../identity.mjs';
import {executeRequirementAction} from '../../simulator.mjs';
import {prepareTemporalQuery,temporalNotice} from '../../temporal-relations.mjs';
import {buildInitialState,resolveActorRoles,stepInput,trajectoryExpectations} from '../projectors.mjs';
import {executeQueryWithRecordRules,recordRulesFromCandidate} from './record-rules.mjs';
import {checkRegisterReadback} from './register-readback.mjs';
import {registerBusinessChecks} from '../register-business.mjs';
import {registerFieldIssue,computedRegisterValue} from '../register.mjs';
import {checkHandoffReadback} from './handoff-readback.mjs';
import {checkFlowReadback} from './flow-readback.mjs';
import {flowPeople,flowRole,groupSlots} from '../flow.mjs';
import {calendarDate,processDisplay} from './process-fields.mjs';

export const permitsTrialRole=(op,roles)=>!op.allowedRoles.length || roles.some(r=>op.allowedRoles.includes(r));
export const previewIdentity=(roleId,number=1)=>!roleId?null:number===1?`trial.actor.${roleId}`:`trial.person.${number}.${roleId}`;
const auto=s=>!Array.isArray(s.actorRoles)||s.actorRolesByAction==='auto'||s.actorRolesFrom==='action';
function hasActor(node){
  return node && typeof node==='object' && (node.op==='actorId' || Object.values(node).some(hasActor));
}
function scenarioPlan(trajectory,candidate){
  const steps=trajectory.steps.map(step=>{
    const query=step.kind==='query';
    const declaration=query?candidate.queryModule?.queries.find(q=>q.id===step.queryId):candidate.model.actions.find(a=>a.id===step.actionId);
    const roles=query && auto(step)?[...(declaration?.allowedRoles??[])].sort().slice(0,1):resolveActorRoles(step,candidate.model);
    return {step,declaration,roles};
  });
  // A public action such as registration can precede an actor's first role-bound action.
  // Only infer its role from the same example, never merge a person's permissions.
  const people=new Map();
  for(const item of steps){
    const {step,roles,declaration}=item;
    if(step.actorId && !roles.length && auto(step) && !declaration?.allowedRoles.length){
      const peers=new Set(steps.filter(s=>s.step.actorId===step.actorId && s.roles.length===1).map(s=>s.roles[0]));
      if(peers.size===1)roles.push([...peers][0]);
      else if(!peers.size && candidate.model.roles.length===1)roles.push(candidate.model.roles[0].id);
    }
    const roleId=roles[0]??null;
    if(!people.has(roleId))people.set(roleId,new Map());
    const group=people.get(roleId);
    if(step.actorId && !group.has(step.actorId))group.set(step.actorId,group.size+1);
    Object.assign(item,{roleId,number:group.get(step.actorId)??1});
  }
  return {trajectory,steps};
}
// A two-person trial cannot distinguish several aggregate outcomes (e.g.
// a tie, a strict majority and an abstention). Expand only producers of
// actor-bound records used in an aggregate, never named rosters.
function countedParticipants(model,compact){
  const sources=new Set(),roles=new Set();
  function collect(node){
    if(!node||typeof node!=='object')return;
    if(node.op==='count'||node.op==='sum'){
      let source=node.collection;
      // A generated count of matches on one unique id checks target identity.
      // It does not imply that a quota needs extra simulated contributors.
      const p=source?.predicate;
      if(compact&&node.op==='count'&&source?.op==='filter'&&p?.op==='compare'&&p.operator==='eq'&&
        p.left?.op==='get'&&p.left.fieldId==='id'&&p.left.record?.op==='variable'&&
        p.left.record.name===source.as&&p.right?.op==='field')return;
      while(source?.op==='map'||source?.op==='filter')source=source.collection;
      if(source?.op==='field')sources.add(source.id);
    }
    for(const value of Object.values(node))collect(value);
  }
  for(const action of model.actions){collect(action.effects);collect(action.guard);}
  for(const rule of model.constraints??[])collect(rule.condition);
  for(const action of model.actions)for(const effect of action.effects??[]){
    if(!sources.has(effect.fieldId)||effect.value?.op!=='concat'||!hasActor(effect.value.right))continue;
    for(const role of action.allowedRoles)roles.add(role);
  }
  return roles;
}
export function planTrialPeople(space,candidate,{compact=false,prior}={}){
  const plans=(space.trajectories??[]).filter(t=>Object.entries(t.applicableAssignment??{}).every(([k,v])=>
    Object.hasOwn(candidate.assignment,k)&&canonicalHash(candidate.assignment[k])===canonicalHash(v))).map(t=>scenarioPlan(t,candidate));
  const participants=[],namedPeople=handoffPeople(space,candidate.model.roles);
  const counted=space.id==='space.llm.rules'?countedParticipants(candidate.model,compact):new Set();
  // Scenario actors are scoped to one example. A second reader is still
  // needed when a submission is hidden even from its author until release.
  const audience=compact&&trialAudience(space);
  const source=candidate.queryModule?.queries?.[0]?.source?.id;
  const writers=source&&audience&&!audience.ambiguous&&!audience.reader?new Set(candidate.model.actions.filter(a=>appendedRecord(a,source)).flatMap(a=>a.allowedRoles)):null;
  const comparisonRoles=new Set(space.id==='space.llm.workspace'?deriveClaims({messages:space.sources})
    .filter(c=>c.kind==='duplicate').flatMap(c=>interactionTarget(candidate.model,c)?.allowedRoles??[]):[]);
  for(const role of candidate.model.roles){
    const numbers=plans.flatMap(p=>p.steps.filter(s=>s.roleId===role.id && s.step.actorId).map(s=>s.number));
    // Retain identities that own earlier submissions, drafts or the active session.
    if(compact&&prior){
      if(prior.roleId===role.id)numbers.push(prior.participant??1);
      let highest=1;
      for(const owner of Object.values(prior.submissionOwners??{}))if(owner.roleId===role.id)highest=Math.max(highest,owner.participant??1);
      numbers.push(highest);
    }
    if(writers?.has(role.id)||audience?.otherReviewer!==undefined&&role.name===audience.reviewer)numbers.push(2);
    const explicit=namedPeople.get(role.id);
    const actorBound=explicit===undefined&&candidate.model.actions.some(a=>a.allowedRoles.includes(role.id)&&hasActor(a));
    const roster=space.presentation?.surface?.kind==='roster'&&role.id==='role.member';
    const calendar=space.presentation?.surface?.kind==='schedule'&&role.id==='role.member'?space.presentation.surface.session:null;
    const plan=space.presentation?.surface;
    const people=plan?.kind==='flow'&&plan.roles.find((r,i)=>flowRole(i)===role.id)?.people;
    const count=plan?.kind==='sharedDraft'&&role.id==='role.owner'?plan.people:people?people.length:Math.max(explicit??1,...numbers,calendar?calendar.max+1:roster?32:actorBound?(counted.has(role.id)?5:comparisonRoles.has(role.id)?3:2):1);
    for(let number=1;number<=count;number++)participants.push({roleId:role.id,number});
  }
  return {plans,participants:participants.some(p=>p.number>1)?participants:[]};
}

function today(){
  const now=new Date();return Math.floor((+now-now.getTimezoneOffset()*60000)/86400000);
}
// HTTP commands and non-persistent checks share date rules, record scope and actor resolution.
export function trialOperation(resolved,{query,declaration,state,input,roleId,number=1,actor=null,calendar,replay=false,actorRoles=roleId?[roleId]:[]}){
  const {candidate,specification,specIdentity,space}=resolved;
  const previewActorId=!actor && permitsTrialRole(declaration,actorRoles)?previewIdentity(roleId,number):null;
  const identity={actorRoles,...(actor?{actor}:{})};
  if(query){
    const read=permitsTrialRole(declaration,actorRoles)?prepareTemporalQuery(candidate.model,declaration,state,input):{state,input};
    if(read.denial)return {status:'denied',rows:null,reasonCodes:[read.denial],notices:[temporalNotice(declaration,read.denial)]};
    return executeQueryWithRecordRules({candidate,specification,specIdentity,world:read.state,queryId:declaration.id,input:read.input,...identity},{previewActorId}).result;
  }
  const clock=clockInput(declaration);
  if(clock && !replay){
    if(Object.hasOwn(input,clock))return {status:'denied',state,reasonCodes:['SERVER_OWNED_DATE'],notices:[]};
    input={...input,[clock]:calendar??localBusinessDate()};
  }
  const plan=space.presentation?.surface;
  if(plan?.kind==='register'&&permitsTrialRole(declaration,actorRoles)){
    const denied=(reason,notices=[])=>({status:'denied',state,reasonCodes:['REGISTER_'+reason],notices});
    if(declaration.id==='action.interaction.log'&&input['log.day']>today())return denied('FUTURE');
    if(['action.interaction.create','action.interaction.edit'].includes(declaration.id)){
      const op=declaration.id.split('.').at(-1),day=today(),values={};
      for(const field of plan.fields){
        const value=input[op+'.'+field.key],issue=registerFieldIssue(field,value,day);
        if(issue)return denied(issue.toUpperCase(),[field.label]);
        values[field.key]=value;
      }
      if(plan.calculation&&!(plan.progression&&values[plan.progression.total]===0&&values[plan.progression.success]===0)&&computedRegisterValue(plan,values)===null)return denied('RESULT_INVALID');
    }
  }
  if(plan?.kind==='flow'&&plan.groups&&declaration.id==='action.interaction.openGroup'){
    const ids=new Set(flowPeople(plan,previewIdentity).map(p=>p.id));
    if(groupSlots(plan).some(k=>input['openGroup.'+k]!==''&&!ids.has(input['openGroup.'+k])))
      return {status:'denied',state,reasonCodes:['INVALID_PARTICIPANT'],notices:[]};
  }
  if(plan?.kind==='flow'&&declaration.id==='action.interaction.create'&&permitsTrialRole(declaration,actorRoles)){
    const denied=reason=>({status:'denied',state,reasonCodes:[reason],notices:[]});
    if(plan.address==='person' && !flowPeople(plan,previewIdentity).some(p=>
      p.roleId===flowRole(plan.roles.length-1)&&p.id===input['create.target']&&p.id!==previewActorId))return denied('INVALID_PARTICIPANT');
    for(const [i,f] of plan.fields.entries()){
      const value=input[`create.f${i+1}`];
      if(f.kind==='date'&&!calendarDate(value))return denied('INVALID_DATE');
      if(f.kind==='time'&&!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))return denied('INVALID_TIME');
    }
  }
  const rules=recordRulesFromCandidate(candidate);
  if(!rules.ok)throw Object.assign(new Error('Invalid trial record rules.'),{status:409,code:'TRIAL_SPEC_INVALID'});
  const form=space.id==='space.llm.process'?space.presentation.recordForm:null;
  const invalid=declaration.allowedRoles.includes(roleId) && declaration.inputFields.find(field=>
    (processDisplay(form,field.id)==='date' || space.presentation?.activity?.measure && field.id==='add.date') && !calendarDate(input[field.id]));
  if(invalid)return {status:'denied',state,reasonCodes:['INVALID_DATE'],notices:[`${invalid.name} · YYYY-MM-DD`]};
  const result=executeRequirementAction(candidate.model,{entityId:declaration.entityId,actionId:declaration.id,state,input,...identity,recordRules:rules.rules},{previewActorId,includeConstraintFailures:true});
  if(result.status==='denied'&&!result.notices?.length&&result.violatedConstraintIds?.length){
    const notices=result.violatedConstraintIds
      .map(id=>candidate.model.constraints.find(c=>c.id===id)?.text)
      .filter(text=>typeof text==='string'&&text.trim().length>0);
    if(notices.length)return {...result,notices};
  }
  if(result.status==='allowed'&&ambiguousRecordTarget(candidate,declaration,input,state)){
    return {status:'denied',state,reasonCodes:['AMBIGUOUS_RECORD_TARGET'],notices:[/\p{Script=Han}/u.test(space.title)?
      '这个编号对应多条记录，未做更改。请使用可区分的编号，或在对话中要求按选中的单条记录处理。':
      'This identifier matches multiple records. Nothing changed. Use a distinct identifier or request selection of one record.']};
  }
  // Explain a conflict only for a pending request this person could act on.
  // The RDL guard remains the sole decision. Never disclose the other row.
  if(result.status==='denied'&&result.reasonCodes?.includes('GUARD_DENIED')&&plan?.kind==='flow'&&
     plan.uniqueOn.length&&declaration.id==='action.interaction.move1'&&permitsTrialRole(declaration,actorRoles)){
    const rows=state['field.interaction.rows'],request=rows.find(row=>row.id===input['move1.id']);
    if(request?.state===plan.start&&(plan.address==='team'||request.target===previewActorId)){
      const keys=plan.uniqueOn.map(label=>'f'+(plan.fields.findIndex(f=>f.label===label)+1));
      if(rows.some(row=>row.state!==plan.start&&keys.every(k=>row[k]===request[k])))
        return {...result,reasonCodes:[...result.reasonCodes,'FLOW_DECISION_TAKEN']};
    }
  }
  if(result.status==='denied' && !result.notices?.length){
    const notice=temporalNotice(declaration,result.reasonCodes[0]);
    if(notice)return {...result,notices:[notice]};
  }
  return result;
}

// An example can use the same text for an actor, an opinion and a record key.
// Only rebind values in slots whose expressions actually refer to actorId.
function actorBindings(candidate,ids){
  const columns=new Map(),scalars=new Set();
  const alias=value=>ids.get(value)??value;
  function collect(node,field){
    if(!node || typeof node!=='object')return;
    if(node.op==='record'){
      for(const [key,expr] of Object.entries(node.fields))if(expr.op==='actorId'){
        if(!columns.has(field))columns.set(field,new Set());
        columns.get(field).add(key);
      }
      return;
    }
    for(const part of Object.values(node))collect(part,field);
  }
  for(const action of candidate.model.actions)for(const effect of action.effects){
    if(effect.value.op==='actorId')scalars.add(effect.fieldId);
    else collect(effect.value,effect.fieldId);
  }
  const map=(value,change)=>value && Object.fromEntries(Object.entries(value).map(([k,v])=>[k,change(k,v)]));
  const state=values=>map(values,(field,value)=>{
    if(scalars.has(field))return alias(value);
    const keys=columns.get(field);
    if(!keys)return value;
    const row=r=>map(r,(key,v)=>keys.has(key)?alias(v):v);
    return Array.isArray(value)?value.map(row):row(value);
  });
  function fromActor(expr,scope){
    return expr?.op==='actorId' || expr?.op==='field' && scalars.has(expr.id) ||
      expr?.op==='get' && expr.record.op==='variable' && columns.get(scope.get(expr.record.name))?.has(expr.fieldId);
  }
  function forStep(declaration){
    const scope=new Map(),inputs=new Set();
    if(declaration.source?.op==='field')scope.set(declaration.rowVariable,declaration.source.id);
    function visit(expr,vars){
      if(!expr || typeof expr!=='object')return;
      if(expr.collection?.op==='field' && expr.as)vars=new Map(vars).set(expr.as,expr.collection.id);
      if(expr.op==='compare' && expr.operator==='eq'){
        for(const [a,b] of [[expr.left,expr.right],[expr.right,expr.left]])if(a.op==='field' && fromActor(b,vars))inputs.add(a.id);
      }
      for(const node of Object.values(expr))visit(node,vars);
    }
    visit(declaration.guard??declaration.predicate,scope);
    return {input:values=>map(values,(key,v)=>inputs.has(key)?alias(v):v),
      row:values=>map(values,(key,v)=>fromActor(declaration.projection?.fields?.[key],scope)?alias(v):v)};
  }
  return {state,forStep};
}
function runCheck(resolved,{trajectory,steps}){
  const {space,candidate,participants,roles}=resolved;
  const report={id:trajectory.id,name:trajectory.name,origin:'declared-example',independent:false,steps:[],status:'unchecked'};
  const ids=new Map();
  for(const {step,roleId,number} of steps){
    if(!step.actorId || !roleId)continue;
    const id=previewIdentity(roleId,number);
    if(ids.has(step.actorId)&&ids.get(step.actorId)!==id)return {...report,status:'failed',reason:'incompatible-roles'};
    ids.set(step.actorId,id);
  }
  const initial=buildInitialState(space,candidate,trajectory);
  report.seeded=canonicalHash(initial)!==canonicalHash(resolved.initial);
  const bindings=actorBindings(candidate,ids);
  let state=bindings.state(initial);
  const observations=[],expectations=[];
  for(const {step,declaration,roleId,number,roles:required} of steps){
    const receipt={id:step.id,operationId:step.actionId??step.queryId,roleId,number,expected:step.expect?.status??null};
    report.steps.push(receipt);
    if(!declaration || (step.entityId && step.entityId!==declaration.entityId))receipt.reason='operation';
    else if(required.length>1 || roleId && !roles.some(r=>r.id===roleId) ||
      step.actorId && !roleId && permitsTrialRole(declaration,[]) && hasActor(declaration) ||
      number>1 && !participants.some(p=>p.roleId===roleId && p.number===number))receipt.reason='participant';
    if(receipt.reason)break;
    const fields=bindings.forStep(declaration);
    const input=fields.input(stepInput(step,state));
    const before=structuredClone(state);
    const result=trialOperation(resolved,{replay:true,query:step.kind==='query',declaration,state,input,roleId,number});
    state=result.state??state;
    receipt.status=result.status;receipt.changed=canonicalHash(state)!==canonicalHash(before);
    observations.push({id:step.id,status:result.status,before,after:state,rows:result.rows,notices:result.notices??[]});
    expectations.push({...step,expect:step.expect?{...step.expect,state:bindings.state(step.expect.state),includesRow:fields.row(step.expect.includesRow)}:undefined});
    if(result.status==='denied' && receipt.changed)receipt.reason='denied-write';
    else if(!['allowed','denied'].includes(result.status))receipt.reason='execution';
    else if(!step.expect && result.status==='denied')receipt.reason='unexpected-denial';
    if(receipt.reason)break;
  }
  for(const check of trajectoryExpectations({steps:expectations},observations).checks){
    if(!check.passed)report.steps.find(s=>s.id===check.stepId).reason??='expectation';
  }
  report.status=report.steps.some(s=>s.reason)?'failed':report.steps.length && report.steps.every(s=>s.expected)?'passed':'unchecked';
  return report;
}
// Bounded memoization of value-free receipts. No state, sample input, query rows or private context is cached.
const checks=new Map();
export function checkTrialFlows(resolved){
  return withReplayValidationScope(()=>checkTrialFlowsOnce(resolved));
}
function checkTrialFlowsOnce(resolved){
  if(resolved.context)return {status:'unchecked',reason:'installed-context',scenarios:[]};
  const key=canonicalHash([resolved.record.version,resolved.space.trajectories,resolved.space.presentation,resolved.initial,
    resolved.candidate.assignment,resolved.participants,resolved.candidate.model.roles,resolved.space.id,
    resolved.space.presentation?.surface?.kind==='register'?[today(),resolved.space.sources]:null]);
  if(checks.has(key))return structuredClone(checks.get(key));
  const scenarios=resolved.plans.map(plan=>{
    try{return runCheck(resolved,plan);}
    catch{return {id:plan.trajectory.id,name:plan.trajectory.name,status:'failed',reason:'execution',steps:[]};}
  });
  const plan=resolved.space.presentation?.surface;
  if(plan?.kind==='handoff')scenarios.push(checkHandoffReadback(resolved,trialOperation,previewIdentity));
  if(plan?.kind==='flow')scenarios.push(checkFlowReadback(resolved,trialOperation,previewIdentity));
  if(plan?.kind==='register'&&(plan.edit?.length||plan.remove?.length||plan.history||plan.log||plan.elapsed||plan.latest||plan.calculation||plan.share||plan.signals))
    scenarios.push(checkRegisterReadback(resolved,trialOperation,previewIdentity));
  const business=registerBusinessChecks(plan,resolved.space.sources);
  const status=business.some(b=>b.status==='conflict')||scenarios.some(s=>s.status==='failed')?'failed':scenarios.length && scenarios.every(s=>s.status==='passed')?'passed':'unchecked';
  const report={status,scenarios,...(business.length?{business}:{})};
  if(checks.size>=64)checks.delete(checks.keys().next().value);
  checks.set(key,structuredClone(report));return report;
}
