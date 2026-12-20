import {canonicalHash} from '../requirements/identity.mjs';

// Only generated examples belonging to the process compiler can be adapted.
// Never alter an asserted outcome, an earlier user-authored scenario, an
// acceptance step, or any saved trial data. Each changed example is part of the
// normal structural proposal and must be included in its reviewed change IDs.
export function adaptProcessSamples(space,request,items){
  if(space.id!=='space.llm.process'||!space.presentation.recordForm)return [];
  const edits=[];
  for(const original of space.trajectories){
    if(!/^scenario\.process\.(?:request|workflow\d+)$/u.test(original.id))continue;
    if(!original.steps.every(step=>step.kind==='action' && step.actorRolesByAction==='auto' &&
        step.id.startsWith('step.process.') && step.actionId.startsWith('action.process.')))continue;
    if(space.events.some(e=>e.changes?.some(c=>c.objectId===original.id&&!c.id.startsWith('change.sample.'))))continue;
    const trajectory=structuredClone(original);
    const start=edits.length;
    for(const step of trajectory.steps){
      if(step.expect.status!=='allowed')continue;
      for(const item of items.filter(i=>i.id===step.actionId)){
        const before=step.input[item.field];
        let after=before;
        if(item.threshold && original.id==='scenario.process.request' && Number.isSafeInteger(before)){
          if(before>=item.prior && before<item.threshold)after=item.threshold;
        }else if(Number.isInteger(item.max)&&item.max>=1&&typeof before==='string'&&Array.from(before.trim()).length>item.max){
          after=Array.from(before.trim()).slice(0,item.max).join('');
        }
        if(before===after)continue;
        step.input[item.field]=after;
        edits.push({trajectoryId:trajectory.id,stepId:step.id,field:item.field,before,after});
      }
    }
    if(edits.length===start)continue;
    request.targets.push({kind:'trajectory',id:original.id});
    request.changes.push({id:`change.sample.${edits.length}`,kind:'trajectory',objectId:original.id,
      expectedObjectHash:canonicalHash(original),value:trajectory,
      provenance:{origin:'ai-decided',basisType:'engineering-choice',rationale:'Adjust synthetic example inputs to exercise the same steps and expected outcomes after the reviewed rule change.',
        clauseIndexes:request.source.interpretations.map((_,i)=>i)}});
  }
  return edits;
}
