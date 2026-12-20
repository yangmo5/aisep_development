// A synthetic trial and its release scenario share inputs and intended observations.
// These functions have no access to saved trials. Every world below starts from
// the declared defaults. A failed probe cannot manufacture a passing example.
import {expectedReviewers,summaryAccessClaim} from './summary-access.mjs';
import {deriveClaims,matchesOwnerAction} from './business-claims.mjs';
import {flowRole,groupSlots} from '../flow.mjs';
import {canonicalHash} from '../../identity.mjs';
import {buildInitialState,candidateSpecification} from '../projectors.mjs';
import {planTrialPeople,previewIdentity,trialOperation} from './trial-flow.mjs';
import {checkFlowReadback} from './flow-readback.mjs';
import {checkRegisterReadback} from './register-readback.mjs';

function audience(world,group){
  const {id,name,...members}=world['field.interaction.groups'].find(g=>g.id===group);
  return members;
}
// Predict state from the domain action and its synthetic inputs before execution.
function predict(plan,world,{op,person,values:v}){
  const rows=world['field.interaction.rows'],row=rows.find(r=>r.id===v.id),actor=person.id;
  if(plan.kind==='flow'){
    if(op==='create')rows.push({...v,author:actor,...(plan.layout==='thread'?{}:{state:plan.start})});
    else if(op==='openGroup')world['field.interaction.groups'].push({...v,owner:actor});
    else if(op==='post')world['field.interaction.posts'].push({...v,author:actor,...audience(world,v.group)});
    else if(/^move\d+$/.test(op))row.state=plan.steps[Number(op.slice(4))-1].state;
    else throw Error('Unknown flow example');
    return;
  }
  const fields=source=>Object.fromEntries(plan.fields.map(f=>[f.key,source[f.key]]));
  if(op==='create')rows.push({id:v.id,...fields(v),stage:plan.stages[0],archived:false});
  else if(op==='edit')Object.assign(row,fields(v));
  else if(op==='attempt'&&plan.progression){
    const {success,total,excluded}=plan.progression;
    if(v.outcome==='excluded'&&excluded)row[excluded]++;
    else if(v.outcome==='pass'||v.outcome==='fail'){
      row[total]++;if(v.outcome==='pass')row[success]++;
    }else throw Error('Unknown attempt outcome');
  }else if(op==='stage'){
    row.stage=v.stage;
    if(plan.zero&&v.stage===plan.stages.at(-1))row[plan.zero]=0;
  }else if(op==='touch')row[plan.elapsed.date]=v.day;
  else if(op==='log')world['field.interaction.events'].push({id:v.event,record:v.id,actor,at:v.at,day:v.day,...(plan.log.performer?{performer:v.performer}:{})});
  else if(/^threshold\d+$/.test(op))world['field.interaction.'+op]=v.value;
  else if(op==='comment')world['field.interaction.notes'].push({id:v.event,record:v.id,by:v.by,body:v.body,at:v.at,actor});
  else if(op==='archive')row.archived=true;
  else if(op==='remove'){
    world['field.interaction.rows']=rows.filter(r=>r.id!==v.id);
    for(const suffix of ['events','changes','notes']){
      const key='field.interaction.'+suffix;
      if(world[key])world[key]=world[key].filter(r=>r.record!==v.id);
    }
  }else throw Error('Unknown register example');
  if(plan.history&&['create','edit','stage','touch','attempt'].includes(op)){
    const current=rows.find(r=>r.id===v.id);
    world['field.interaction.changes'].push({id:v.event,record:v.id,at:v.at,actor,...fields(current),...(plan.move.length?{stage:current.stage}:{})});
  }
}
function mismatchError(objectId,path){
  return Object.assign(Error('Check the indicated prototype step before drafting.'),{status:409,code:'DIRECT_RELEASE_EXAMPLE_FAILED',
    diagnostics:[{code:'RELEASE_EXAMPLE_MISMATCH',objectId,path}]});
}
function expectedRows(plan,world,{queryId,actorId,actorRoles}){
  const table=queryId.split('.').at(-1),rows=world['field.interaction.'+table];
  if(plan.kind==='register')return rows;
  if(table==='rows')return rows.filter(r=>r.author===actorId||
    (plan.address==='team'?actorRoles.includes(flowRole(1)):r.target===actorId));
  return rows.filter(r=>r.owner===actorId||groupSlots(plan).some(key=>r[key]===actorId));
}
// Older register trajectories often specify only allowed/denied. Reconstruct
// the missing values from their inputs. Never use the observed write as the oracle.
export function expectedExampleSteps(plan,initial,trajectory,probes){
  if(!['register','flow'].includes(plan?.kind))return;
  const world=structuredClone(initial),byId=new Map();
  for(const step of [...trajectory.steps,...probes]){
    const opId=step.actionId??step.queryId,op=opId.split('.').at(-1);
    const status=step.expect?.status??(probes.includes(step)?step.id.endsWith('.refused')?'denied':'allowed':null);
    if(!status)throw mismatchError(opId,step.id);
    if(step.queryId){
      const rows=status==='allowed'?expectedRows(plan,world,step):null;
      if(status==='allowed'&&(!step.actorId||step.actorRoles?.length!==1||!Array.isArray(rows)))throw mismatchError(opId,step.id);
      byId.set(step.id,{status,worldUnchanged:true,rows:structuredClone(rows),reasonCodes:status==='allowed'?[]:['ROLE_DENIED']});
    }else{
      const values=Object.fromEntries(Object.entries(step.input??{}).map(([k,v])=>[k.slice(op.length+1),v]));
      if(status==='allowed'){
        try{predict(plan,world,{person:{id:step.actorId},op,values});}catch{throw mismatchError(opId,step.id);}
      }
      byId.set(step.id,{status,state:structuredClone(world),reasonCodes:status==='allowed'?[]:['GUARD_DENIED']});
    }
  }
  return actual=>{
    const expected=byId.get(actual.id),query=actual.kind==='query';
    if(!expected||expected.status!==actual.status||canonicalHash(expected.reasonCodes)!==canonicalHash(actual.reasonCodes)||
      canonicalHash(query?expected.rows:expected.state)!==canonicalHash(query?actual.rows:actual.after))throw mismatchError(actual.actionId??actual.queryId,actual.id);
    return expected;
  };
}
// Named workspaces declare complete row examples in compileWorkspace, including
// two same-name parents. Derive detail membership from those declarations before
// asking the compiled query. A missing predicate must not validate itself.
export function workspaceReads(initial,trajectory,queries,space,model){
  // Derive visibility from the adopted words and declared example state, never
  // from the query predicate or from replay output. Children follow the parent.
  const claims=deriveClaims({messages:space?.sources});
  const access=summaryAccessClaim(space);
  const reader=access&&expectedReviewers(model,access);
  if(access&&(!reader?.size||access.after==='unknown'))throw mismatchError('query.work.q0',trajectory.id);
  const policy=claims.findLast(c=>['hiddenBefore','immediate'].includes(c.kind));
  const removal=claims.findLast(c=>c.removal);
  const deletes=removal?model.actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&matchesOwnerAction(removal,a)):[];
  if(removal&&deletes.length!==1)throw mismatchError('query.work.q0',trajectory.id);
  const removed=new Set();
  const reviewer=model?.roles.find(r=>r.name===policy?.reviewer)?.id;
  const approvals=model?.actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&a.allowedRoles.includes(reviewer)&&!deletes.includes(a));
  if(policy?.kind==='hiddenBefore'&&(!reviewer||approvals?.length!==1))throw mismatchError('query.work.q0',trajectory.id);
  const flag=approvals?.[0]?.id.split('set0')[1];
  const world=structuredClone(initial),expected=new Map();
  for(const step of trajectory.steps){
    if(step.expect?.status==='allowed'&&step.expect.state){
      if(removal&&step.actionId===deletes[0].id){
        // The intended target is in the declared command, independent of
        // whatever row the generated flag or the query actually touches.
        const key=step.input?.[deletes[0].inputFields[0].id];
        if(!key||!world['field.work.rows0'].some(r=>r.id===key&&r.author===step.actorId))throw mismatchError(step.actionId,step.id);
        removed.add(key);
      }
      Object.assign(world,structuredClone(step.expect.state));
    }else if(step.expect?.status!=='denied'||!step.expect.worldUnchanged)throw mismatchError(step.actionId,step.id);
  }
  for(const query of queries){
    const index=/^query\.work\.q(\d+)$/u.exec(query.id)?.[1],rows=world['field.work.rows'+index];
    if(!Array.isArray(rows))throw mismatchError(query.id,trajectory.id);
    const parentKey=query.id+'.parentId';
    const parents=index==='0'?[]:world['field.work.rows0'].map(r=>r.id);
    expected.set(query.id,(parents.length?parents:[null]).map(parent=>({
      input:index==='0'?{}:{[parentKey]:parent??''},
      ...(access&&index==='0'?{readers:model.roles.map(r=>r.id)}:{}),
      rowsFor({actorId,actorRoles}){
        if(access&&index==='0')return rows.map(({id,group,f1,f2,flag1})=>{
          const full=actorRoles.includes(group)||actorRoles.includes(reader.get(group))||(flag1&&access.after==='shared');
          const name=model.roles.find(r=>r.id===group)?.name;
          if(!name)throw mismatchError(query.id,trajectory.id);
          return {id,f1,group:full?name:'',f2:full?f2:Array.isArray(f2)?[]:'',flag1:full&&flag1};
        });
        const visible=row=>!removed.has(row.id)&&(policy?.kind!=='hiddenBefore'||actorRoles.includes(reviewer)||row[flag]===true||!!actorId&&row.author===actorId);
        if(index==='0')return rows.filter(visible);
        if(!world['field.work.rows0'].some(r=>r.id===parent&&visible(r)))return [];
        return rows.filter(row=>row.parentId===parent);
      }
    })));
  }
  return expected;
}
export function checkedWorkspaceRead(step,rows){
  const refused=step.id.endsWith('.refused');
  const expect={status:refused?'denied':'allowed',reasonCodes:refused?['ROLE_DENIED']:[],rows:refused?null:rows,worldUnchanged:true};
  if(step.status!==expect.status||canonicalHash(step.rows??null)!==canonicalHash(expect.rows)||
     canonicalHash(step.reasonCodes)!==canonicalHash(expect.reasonCodes))throw mismatchError(step.queryId,step.id);
  return expect;
}
// Previously saved worksheets only exercised creation and duplicate rejection.
// Build an independent edit example from their declared input, never from a trial or an observed write.
function worksheetEditExample(space,candidate,acceptanceOf){
  const create='action.interaction.run',edit='action.interaction.edit',table='field.interaction.rows';
  const steps=space.trajectories.flatMap(t=>t.steps);
  if(!acceptanceOf.has(edit)||steps.some(s=>s.actionId===edit))return [];
  const example=steps.find(s=>s.actionId===create&&s.expect?.status==='allowed');
  const row=example?.expect.state?.[table]?.[0];
  const initial=buildInitialState(space,candidate,null);
  if(!row||row.credit!==false||row.switched!==false||initial[table]?.length!==0||row.id!==example.input['run.id'])return [];
  const world=structuredClone(initial),rows=world[table],tests=[];
  function step(actionId,id,name,status='allowed'){
    const op=actionId===create?'run':'edit';
    const input=Object.fromEntries(Object.entries(example.input).map(([k,v])=>[k.replace(/^run[.]/,op+'.'),v]));
    input[op+'.id']=id;input[op+'.name']=name;
    if(actionId===create)rows.push({...row,id,name});
    else if(status==='allowed')rows.find(r=>r.id===id).name=name;
    tests.push({id:'example.worksheet.edit.'+(tests.length+1),kind:'command',actionId,input,
      actorRoles:[...example.actorRoles],...(example.actorId?{actorId:example.actorId}:{}),
      expect:{status,reasonCodes:status==='allowed'?[]:['GUARD_DENIED'],state:structuredClone(world)}});
  }
  step(create,'a','A');step(create,'b','A');step(edit,'b','B');step(edit,'absent','C','denied');
  return [{schema:'aisep-rdl-scenario/2',id:'scenario.example.worksheet.edit',name:'Edit only the selected estimate',
    sourceRefs:space.sources.filter(s=>s.kind!=='transcript_archive').map(s=>s.id),initialWorld:initial,steps:tests,
    acceptanceIds:[acceptanceOf.get(create),acceptanceOf.get(edit)]}];
}
export function reviewReadback(space,candidate,acceptanceOf){
  const plan=space.presentation?.surface;
  if(plan?.kind==='worksheet')return worksheetEditExample(space,candidate,acceptanceOf);
  if(!['register','flow'].includes(plan?.kind))return [];
  const check=plan.kind==='flow'?checkFlowReadback:checkRegisterReadback;
  const initial=buildInitialState(space,candidate,null),world=structuredClone(initial),steps=[];
  const resolved={space,candidate,initial,...candidateSpecification(candidate),...planTrialPeople(space,candidate),
    declareExample(example){
      checkConflict=example.stage==='conflict';
      const {person,stage,op,operationId,input,expected:status,expectedRows,query}=example;
      if(!query&&status==='allowed')predict(plan,world,example);
      const allowed=candidate.model.actions.find(a=>a.id===operationId)?.allowedRoles;
      const reasonCodes=status==='allowed'?[]:[allowed?.length&&!allowed.includes(person.roleId)?'ROLE_DENIED':'GUARD_DENIED'];
      const rows=op==='posts'?expectedRows.map(r=>({...r,...audience(world,r.group)})):expectedRows;
      steps.push({id:`example.${plan.kind}.${steps.length+1}.${stage}`,kind:query?'query':'command',
        [query?'queryId':'actionId']:operationId,input,actorId:person.id,actorRoles:[person.roleId],
        expect:{status,reasonCodes,...(query?{rows,worldUnchanged:true}:{state:structuredClone(world)})}});
    }};
  let mismatch,checkConflict=false;
  const report=check(resolved,(scope,request)=>{
    const result=trialOperation(scope,request),step=steps.at(-1);
    const actual=request.query?result.rows:result.state;
    // trialOperation adds one UI explanation to the native GUARD_DENIED on a tuple conflict.
    const reasons=checkConflict?[...step.expect.reasonCodes,'FLOW_DECISION_TAKEN']:step.expect.reasonCodes;
    if(canonicalHash(actual??null)!==canonicalHash(request.query?step.expect.rows:step.expect.state)||
       canonicalHash(result.reasonCodes??[])!==canonicalHash(reasons))mismatch??=step;
    return result;
  },previewIdentity);
  if(report.status==='unchecked')return [];
  if(report.status!=='passed'||mismatch){
    const bad=mismatch??steps.at(-1),objectId=bad?.queryId??bad?.actionId;
    throw mismatchError(objectId,bad?.id);
  }
  return [{schema:'aisep-rdl-scenario/2',id:'scenario.example.'+plan.kind,name:report.name,
    sourceRefs:space.sources.filter(s=>s.kind!=='transcript_archive').map(s=>s.id),initialWorld:initial,steps,
    acceptanceIds:[...new Set(steps.map(s=>acceptanceOf.get(s.queryId??s.actionId)))]}];
}
