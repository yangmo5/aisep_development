import {adaptProcessSamples} from './process-sample-change.mjs';
import {processTextFields} from '../requirements/space/hci/record-board.mjs';
// A narrow author for a single text rule. Preparation and adoption both replay
// the native structural review. The client supplies a field, never a guard.
import {parseTextLimit} from '../../ui/shared/text-limit-request.js';
import {canonicalHash} from '../requirements/identity.mjs';
import {directTextLimits} from '../requirements/text-limits.mjs';
import {executeRequirementAction} from '../requirements/simulator.mjs';
import {buildCandidates} from '../requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../requirements/space/hci/projection.mjs';
import {runTrajectory} from '../requirements/space/projectors.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
import {assertEvolution as assert,closed,currentEvolutionSpace,same} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {prepareStructuralEvolution,previewStructuralEvolution,adoptStructuralEvolution} from '../requirements/space/hci/structural-evolution.mjs';
import {readSpaceRecord} from '../requirements/space/space-store.mjs';
import {compareSourceTextRanges} from './source-text-ranges.mjs';
import {collectionPresentation} from './collection-presentation.mjs';

const candidateOf=space=>chooseWorkingCandidate(buildCandidates(space),space);
const check=ok=>assert(ok,'TEXT_RULE_UNAVAILABLE','Select one unambiguous text field and a new limit between 1 and 4000.');
const compare=(id,operator,value)=>({op:'compare',operator,left:{op:'textLength',arg:{op:'field',id}},
  right:{op:'literal',valueType:{kind:'integer',unit:'1'},value}});

function targets(directory,space,candidate,selection,zh) {
  if(closed(selection,['clauseId','actionId','field'])) {
    const rows=compareSourceTextRanges(space,candidate.model).filter(row=>row.field===selection.field &&
      row.clauseId===selection.clauseId && row.actionId===selection.actionId);
    const row=rows[0];
    check(rows.length===1 && row.status==='missing' && row.actionId && row.field);
    const {min,max}=row.requested;
    check((row.actual?.min??0)<=min);
    return {source:row.sourceText,clauseId:row.clauseId,items:[{id:row.actionId,field:row.field,min,max}]};
  }
  check(closed(selection,['field','max'],['request']));
  if(space.presentation?.recordForm){
    const fields=processTextFields(space,candidate);
    const field=fields.find(f=>f.id===selection.field);
    check(field && field.max!==selection.max);
    if(Object.hasOwn(selection,'request'))check(same(parseTextLimit(selection.request,fields),selection));
    const source=selection.request??(zh?`将「${field.label}」的上限设为 ${selection.max} 字。`:
      `Limit “${field.label}” to ${selection.max} characters.`);
    return {source,items:[{id:field.actionId,field:field.inputId,min:field.min??0,max:selection.max}]};
  }
  const plan=collectionPresentation(directory,space,candidate);
  const field=plan?.fields.find(f=>f.id===selection.field && f.kind==='text');
  check(field && field.max!==selection.max);
  if(Object.hasOwn(selection,'request'))check(same(parseTextLimit(selection.request,plan.fields),selection));
  const ops=plan.edit?['add','edit']:['add'];
  return {source:selection.request??(zh?`将「${field.label}」的字符上限设为 ${selection.max}，去掉首尾空白后按 Unicode 码点计数。`:
    `Limit “${field.label}” to ${selection.max} Unicode code points after trimming surrounding whitespace.`),
    items:ops.map(op=>({id:`action.collection.${op}`,field:op+'.'+field.id,min:field.required?1:0,max:selection.max}))};
}

function revise(action,{field,min,max}) {
  check(action && Number.isSafeInteger(max) && max>=1 && max<=4000 && min>=0 && min<=max);
  check(action.inputFields.some(f=>f.id===field && f.valueType?.kind==='text' && !f.nullable));
  const value=structuredClone(action), prior=directTextLimits(action)[field]??{};
  const matches=[];
  function find(node) {
    if(node?.op==='all')node.args.forEach(find);
    else if(node?.op==='compare' && node.operator==='lte' && node.left?.op==='textLength' &&
      node.left.arg?.op==='field' && node.left.arg.id===field && node.right?.op==='literal')matches.push(node);
  }
  find(value.guard);
  check(matches.length<=1 && (prior.max===undefined || matches.length===1));
  const extra=[];
  if(matches.length)matches[0].right.value=max;
  else extra.push(compare(field,'lte',max));
  if(min>(prior.min??0))extra.push(min===1?{op:'nonBlank',arg:{op:'field',id:field}}:compare(field,'gte',min));
  if(extra.length)value.guard={op:'all',args:[...(value.guard?[value.guard]:[]),...extra]};
  const result=directTextLimits(value)[field];
  check(result?.max===max && (result.min??0)===min);
  return value;
}

function compareActions(space,before,after,items) {
  const steps=space.trajectories.flatMap(t=>runTrajectory(space,before,t.id).steps);
  return items.map(({id,field,min,max})=>{
    const step=steps.find(s=>s.actionId===id && s.status==='allowed');
    assert(step,'TEXT_RULE_NO_EXAMPLE','No successful scenario step is available for this action.');
    const action=c=>c.model.actions.find(a=>a.id===id);
    const limits=c=>directTextLimits(action(c))[field]??{};
    const execute=(c,length)=>{
      const result=executeRequirementAction(c.model,{entityId:step.entityId,state:step.before,actionId:id,
        actorRoles:step.actorRoles,...(step.actorId?{actor:{id:step.actorId}}:{}),input:{...step.input,[field]:length?'文'.repeat(length):'   '}});
      return {status:result.status,written:!same(step.before,result.state)};
    };
    const checks=[...new Set([0,...(min>1?[min-1,min]:[]),max,max+1])].map(length=>({length,before:execute(before,length),after:execute(after,length)}));
    assert(checks.every(c=>c.length<min || c.length>max ? c.after.status==='denied' && !c.after.written : c.after.status==='allowed'),
      'TEXT_RULE_CONFLICT','The proposed range conflicts with other conditions or the example.');
    return {id,field,name:action(before).name,stepId:step.id,before:limits(before),after:limits(after),checks};
  });
}

export function textRuleChange(directory,body) {
  const {mode,working,selection,locale,receipt,requestId}=body??{};
  check(['preview','adopt'].includes(mode) && ['zh-CN','en'].includes(locale));
  const candidateId='text-rule-'+canonicalHash({selection,working,locale}).slice(0,24);
  if(mode==='adopt') {
    assert(receipt?.candidateId===candidateId && typeof requestId==='string','EVOLUTION_CANDIDATE_INVALID','Review this change first.');
    const previous=readSpaceRecord(directory)?.space?.events.find(e=>e.kind==='space-evolution-adopted' && e.requestId===requestId);
    if(previous) {
      const replay=adoptStructuralEvolution(directory,{...receipt,expectedWorking:working,requestId},{trustedUser:true});
      return {revision:replay.revision,replayed:replay.replayed,proposalHash:replay.proposalHash};
    }
  }
  const space=currentEvolutionSpace(directory,working), before=candidateOf(space);
  check(before);
  const {source,clauseId,items}=targets(directory,space,before,selection,locale==='zh-CN');
  const ids=items.map(item=>item.id);
  const interpretations=splitInputClauses(source).map(()=>({kind:'policy',objectRefs:ids,
    text:`Trim surrounding whitespace and count Unicode code points for ${items.map(i=>i.field).join(', ')}. Use range ${items[0].min} to ${items[0].max}.`}));
  const changes=items.map((item,index)=>{
    const action=space.base.model.actions.find(a=>a.id===item.id);
    check(action && same(action.guard,before.model.actions.find(a=>a.id===item.id)?.guard));
    return {id:`change.rule.${index+1}`,kind:'action',objectId:action.id,expectedObjectHash:canonicalHash(action),value:revise(action,item),
      provenance:{origin:clauseId?'ai-decided':'user-stated',basisType:clauseId?'engineering-choice':'user-fact',
        rationale:clauseId?`Proposed counting convention for original clause ${clauseId}.`:selection.request?'Single field limit stated in the change request.':'Explicit field limit selected in Studio.',
        clauseIndexes:interpretations.map((_,i)=>i)}};
  });
  const request={candidateId,expectedWorking:working,source:{text:source,interpretations},targets:ids.map(id=>({kind:'action',id})),changes};
  const sampleEdits=adaptProcessSamples(space,request,items);
  const prepared=prepareStructuralEvolution(directory,request);
  assert(!prepared.warnings?.length,'TEXT_RULE_BASELINE_CONFLICT','Resolve existing scenario conflicts before adopting a rule.');
  const pin={candidateId,proposalHash:prepared.proposalHash,expectedWorking:working};
  const preview=previewStructuralEvolution(directory,pin);
  const actions=compareActions(space,before,candidateOf(preview.space),items);
  const review={candidateId,proposalHash:pin.proposalHash,reviewedChanges:changes.map(c=>c.id)};
  if(mode==='preview')return {receipt:review,actions,source,clauseId,working,...(sampleEdits.length?{sampleEdits}:{})};
  assert(same(receipt,review),'EVOLUTION_CANDIDATE_INVALID','The reviewed proposal changed.');
  const result=adoptStructuralEvolution(directory,{...pin,reviewedChanges:receipt.reviewedChanges,requestId},{trustedUser:true});
  return {revision:result.revision,replayed:result.replayed,proposalHash:result.proposalHash};
}
