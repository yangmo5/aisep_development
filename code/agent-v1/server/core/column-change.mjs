// Widen the installed collection in a copy. Keep guards, existing expressions,
// display units, permissions and examples from the current working revision.
import {parseOptionalColumn} from '../../ui/shared/optional-column.js';
import {canonicalHash} from '../requirements/identity.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
import {appendSource,validateStructuralEvolutionSpace} from '../requirements/space/hci/structural-evolution.mjs';
import {assertEvolution as check,closed,adoptEvolutionCandidate,prepareEvolutionCandidate,previewEvolutionCandidate,
  currentEvolutionSpace,readEvolutionCandidate,same} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {collectionSnapshot,readPrototypeTrial,continueWorkingPrototypeTrial} from '../requirements/space/hci/prototype-trials.mjs';
import {chooseWorkingCandidate} from '../requirements/space/hci/projection.mjs';
import {buildCandidates} from '../requirements/space/materialize.mjs';
import {readSpaceRecord} from '../requirements/space/space-store.mjs';
import {collectionPresentation} from './collection-presentation.mjs';
import {columnPrefix,rowsId,queryId} from './collection-columns.mjs';

const type='structural';
const supported=ok=>check(ok,'EVOLUTION_REQUEST_INVALID','Only one optional text column on a current personal collection is supported.');
const get=(name,fieldId)=>({op:'get',record:{op:'variable',name},fieldId});

const propose=proposeColumns;
export function proposeColumns(base,{text,column,form,candidateId}){
  const next=structuredClone(base),columns=form?.extra??[column],{id,label}=column??{},sourceId=`source.evolution.${candidateId}`;
  const model=next.base.model;
  const rows=model.entities.find(e=>e.id==='entity.collection')?.fields.find(f=>f.id===rowsId);
  const query=model.queries.find(q=>q.id===queryId);
  const actions=model.actions.filter(a=>['action.collection.add','action.collection.edit','action.collection.stage'].includes(a.id));
  const old=rows?.valueType?.elementType;
  supported(old?.kind==='record'&&columns.every(col=>!old.fields.some(f=>f.id===col.id))&&query?.source?.id===rowsId&&
    same(query.resultType,rows.valueType)&&actions.some(a=>a.id==='action.collection.add'));
  const objectRefs=[rowsId,queryId,...actions.map(a=>a.id)];
  const interpretations=splitInputClauses(text).map(()=>({kind:'behavior',objectRefs,
    text:form?text:`Append optional text column ${label}. Leave this column blank on existing rows.`}));
  appendSource(next,{text,interpretations},candidateId);

  const changes=[];
  function revise(kind,item,update){
    const beforeHash=canonicalHash(item);
    update();
    if(kind!=='trajectory')item.sourceRefs=[...new Set([...(item.sourceRefs??[]),sourceId])];
    changes.push({id:`change.optional.${item.id}`,kind,objectId:item.id,beforeHash,afterHash:canonicalHash(item),
      provenance:{origin:'user-stated',sourceId}});
  }
  const fields=columns.map(c=>({id:c.id,valueType:c.kind==='integer'?{kind:'integer',unit:'1'}:{kind:c.kind==='bool'?'bool':'text'},
    nullable:c.kind==='integer',nonEmpty:false}));
  const record={...old,fields:[...old.fields,...fields]};
  function extend(expr,value){
    supported(expr?.op==='record'&&same(expr.valueType,old));
    expr.valueType=record;
    for(const {id} of fields)expr.fields[id]=value(id);
  }
  if(form){
    const prior=next.presentation.collectionForm??{added:[],rules:{}};
    const rules=structuredClone(prior.rules);
    for(const [key,rule] of Object.entries(form.rules))rules[key]={...rules[key],...rule};
    next.presentation.collectionForm={...prior,added:[...prior.added,...fields.map(f=>f.id)],rules,
      ...(form.hideWhen?{hideWhen:form.hideWhen}:{})};
  }
  revise('field',rows,()=>{rows.valueType={kind:'list',elementType:record};});
  for(const action of actions)revise('action',action,()=>{
    const op=action.id.split('.').at(-1),input=id=>({op:'field',id:`${op}.${id}`});
    const expr=action.effects.find(e=>e.fieldId===rowsId)?.value;
    if(op!=='stage'){
      fields.forEach((field,i)=>action.inputFields.push({...field,id:input(field.id).id,nullable:false,name:columns[i].label,sourceRefs:[sourceId]}));
      const checks=[];
      for(const [id,rule] of Object.entries(form?.rules??{})){
        const left=input(id);
        for(const [key,operator] of [['min','gte'],['max','lte'],['atMost','lte']]){
          if(rule[key]===undefined)continue;
          const right=key==='atMost'?input(rule[key]):{op:'literal',valueType:{kind:'integer',unit:'1'},value:rule[key]};
          checks.push({op:'compare',operator,left,right});
        }
      }
      if(checks.length)action.guard={op:'all',args:[action.guard,...checks]};
    }
    if(op==='add'){
      supported(expr?.op==='concat'&&expr.right?.op==='list'&&expr.right.items.length===1&&same(expr.right.elementType,old));
      expr.right.elementType=record;
      extend(expr.right.items[0],input);
    }else{
      supported(expr?.op==='map'&&expr.value?.op==='if');
      extend(expr.value.then,op==='stage'?id=>get(expr.as,id):input);
    }
  });
  revise('query',query,()=>{
    extend(query.projection,id=>get(query.rowVariable,id));
    query.resultType=rows.valueType;
    for(const col of columns)next.presentation.queryLabels[queryId][col.id]=col.label;
  });
  // Examples use valid sample inputs. Only the migration of real existing
  // records can produce an unknown quantity. It never invents a total.
  const samples=Object.fromEntries(columns.map(c=>[c.id,c.kind==='integer'?c.initial??Math.min(c.max??Number.MAX_SAFE_INTEGER,Math.max(c.min??1,1)):c.kind==='bool'?false:'']));
  for(const [key,rule] of Object.entries(form?.rules??{}))if(rule.atMost&&Object.hasOwn(samples,rule.atMost)){
    for(const t of next.trajectories)for(const step of t.steps){
      const value=step.input?.[step.actionId?.split('.').at(-1)+'.'+key];
      if(Number.isSafeInteger(value))samples[rule.atMost]=Math.max(value,samples[rule.atMost]);
    }
  }
  for(const trajectory of next.trajectories)revise('trajectory',trajectory,()=>{
    for(const step of trajectory.steps){
      if(['action.collection.add','action.collection.edit'].includes(step.actionId)){
        const op=step.actionId.split('.').at(-1);
        for(const [key,value] of Object.entries(samples))step.input[`${op}.${key}`]=value;
      }
      for(const row of step.expect?.state?.[rowsId]??[])Object.assign(row,samples);
    }
  });
  // Exercise a changed bound against a known good action and the identical
  // prior world. Inserting the refusal immediately before that action also
  // checks that a rejected edit does not make the next edit impossible.
  for(const [key,rule] of Object.entries(form?.rules??{})){
    if(!rule.atMost)continue;
    for(const op of ['add','edit']){
      const id=`action.collection.${op}`;
      const trajectory=next.trajectories.find(t=>t.steps.some(s=>s.actionId===id&&s.expect.status==='allowed'));
      if(!trajectory)continue;
      const index=trajectory.steps.findIndex(s=>s.actionId===id&&s.expect.status==='allowed');
      const match=trajectory.steps[index],bound=match.input[`${op}.${rule.atMost}`];
      if(!Number.isSafeInteger(bound+1))continue;
      const rejected={...match,id:`${match.id}.limit.${key}`,label:`${match.label} > ${rule.atMost}`,
        input:{...match.input,[`${op}.${key}`]:bound+1},expect:{status:'denied',worldUnchanged:true}};
      if(trajectory.steps.some(s=>s.id===rejected.id))continue;
      trajectory.steps.splice(index,0,rejected);
      changes.find(c=>c.kind==='trajectory'&&c.objectId===trajectory.id).afterHash=canonicalHash(trajectory);
    }
  }
  const validation=validateStructuralEvolutionSpace(next);
  check(validation.valid&&!validation.warnings?.length,'EVOLUTION_VALIDATION_FAILED','Check the working collection and its examples.',{diagnostics:validation.diagnostics});
  return {space:next,changes,impact:form?{queryId,form}:{queryId,fieldId:id,label,existingValue:''}};
}

export function changeColumn(directory,body){
  const {mode,text,working,receipt,requestId}=body??{};
  supported(['preview','adopt'].includes(mode)&&typeof text==='string'&&text.length<=180);
  const adopt=changes=>{
    const result=adoptEvolutionCandidate(directory,type,{...receipt,expectedWorking:working,requestId,
      reviewedChanges:changes.map(c=>c.id)},{trustedUser:true},propose);
    return {revision:result.revision,proposalHash:result.proposalHash,replayed:result.replayed};
  };
  if(mode==='adopt'){
    supported(closed(receipt,['candidateId','proposalHash'])&&typeof receipt.candidateId==='string'&&
      receipt.candidateId.startsWith(columnPrefix)&&typeof requestId==='string'&&requestId);
    if(readSpaceRecord(directory)?.space.events.some(e=>e.kind==='space-evolution-adopted'&&e.requestId===requestId)){
      const saved=readEvolutionCandidate(directory,type,{...receipt,expectedWorking:working});
      check(saved.request.text===text,'EVOLUTION_CANDIDATE_INVALID','The reviewed request changed.');
      return adopt(saved.changes);
    }
  }
  const space=currentEvolutionSpace(directory,working);
  const plan=collectionPresentation(directory,space,chooseWorkingCandidate(buildCandidates(space),space));
  const column=parseOptionalColumn(text,plan);
  supported(column);
  const {worldHash}=readPrototypeTrial(directory),snapshot=collectionSnapshot(directory,worldHash);
  const rows=snapshot[rowsId];
  const candidateId=columnPrefix+canonicalHash({working,text,worldHash}).slice(0,24);
  const request={candidateId,expectedWorking:working,text,column,worldHash};
  if(mode==='adopt')check(receipt.candidateId===candidateId,'EVOLUTION_WORK_STALE','The request or records changed. Review again.');
  const {proposalHash}=mode==='preview'?prepareEvolutionCandidate(directory,type,request,propose):receipt;
  const preview=previewEvolutionCandidate(directory,type,{candidateId,proposalHash,expectedWorking:working},propose);
  check(same(request,preview.request),'EVOLUTION_CANDIDATE_INVALID','The reviewed column changed.');
  const carried=continueWorkingPrototypeTrial(directory,preview.space);
  if(rows.length)check(carried?.worldHash===canonicalHash({...snapshot,[rowsId]:rows.map(row=>({...row,[column.id]:''}))}),
    'EVOLUTION_WORK_STALE','The records cannot be preserved. Review again.');
  return mode==='adopt'?adopt(preview.changes):{receipt:{candidateId,proposalHash},count:rows.length,label:column.label};
}
