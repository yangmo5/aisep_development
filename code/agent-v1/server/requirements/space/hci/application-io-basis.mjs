// Exact anchors ground a separately reviewed engineering choice. They never
// prove that source prose prescribed inference or extend native business rules.
import {canonicalHash} from '../../identity.mjs';
import {normalizeSpan} from '../../source-obligations.mjs';
import {buildSemanticTargets,resolveRelativePointer} from '../../semantic-plan.mjs';
import {assertEvolution as assert,closed,same} from './evolution-candidate-store.mjs';

const fail=message=>assert(false,'APPLICATION_ENVIRONMENT_IO_BASIS_INVALID',message);
const requireValue=(ok,message)=>{if(!ok)fail(message);};
const unique=items=>new Set(items.map(item=>canonicalHash(item))).size===items.length;
const exactIds=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&unique(a)&&a.every(id=>b.includes(id));
function matchesObligation(input,id,span){
  const native=input.specification.provenance?.obligations?.items?.find(item=>item.id===id);
  if(native)return same(native.sourceSpan,span)||native.sourceSpan?.sourceId===span.sourceId&&native.sourceSpan?.text===span.text
    &&native.sourceSpan?.start===span.start&&native.sourceSpan?.end===span.end;
  const ledger=input.reviewedSourceLedger??input.sourceLedger,obligation=ledger?.obligations.find(item=>item.id===id);
  const clause=ledger?.clauses.find(item=>item.id===obligation?.clauseId);
  return !!obligation&&!!clause&&obligation.basis.includes(span.sourceId)&&clause.text===span.text;
}
function validateChoices(input,contract,choices){
  const classifications=contract.ioBindings?.filter(binding=>binding.kind==='classification')??[];
  // The existing adoption protocol accepts 64 exact reviewed change IDs; reserve
  // one for the application environment itself so every prepared choice fits.
  requireValue(Array.isArray(choices)&&choices.length===classifications.length&&choices.length<=63
    &&choices.every(choice=>typeof choice?.bindingId==='string')&&unique(choices.map(choice=>choice.bindingId)),
    'Provide exactly one separately reviewed engineering basis for every classification binding; omit no bindings and add no extras.');
  const targets=buildSemanticTargets(input.specification);
  for(const choice of choices){
    requireValue(closed(choice,['bindingId','operationIds','anchors','rationale'])&&typeof choice.rationale==='string'
      &&choice.rationale.trim().length>0&&choice.rationale.length<=1600,'Each IO engineering choice needs a bounded rationale and exact typed anchors.');
    const binding=classifications.find(binding=>binding.id===choice.bindingId);
    requireValue(binding&&binding.operationIds.length>0&&exactIds(choice.operationIds,binding.operationIds),
      'The engineering basis must cover exactly the classification binding native operation IDs.');
    requireValue(Array.isArray(choice.anchors)&&choice.anchors.length>0&&choice.anchors.length<=128&&unique(choice.anchors),
      'Each classification engineering choice requires unique source-to-operation anchors.');
    for(const anchor of choice.anchors){
      requireValue(closed(anchor,['operationId','semanticPlanId','obligationIds','sourceSpans','mapping'])
        &&choice.operationIds.includes(anchor.operationId),'Each IO anchor must belong to its exact native operation.');
      const plan=input.specification.semanticPlans.find(plan=>plan.id===anchor.semanticPlanId),mapping=anchor.mapping;
      requireValue(plan&&plan.mappings.some(item=>same(item,mapping))&&mapping.objectId===anchor.operationId
        &&['command','query'].includes(mapping.targetKind),'Join each IO anchor to an exact adopted operation semantic mapping.');
      const target=targets.get(mapping.objectId)?.find(target=>target.kind===mapping.targetKind)?.object;
      const pointer=target&&resolveRelativePointer(target,mapping.path);
      requireValue(pointer?.found&&pointer.value!==null&&!(Array.isArray(pointer.value)&&pointer.value.length===0),
        'The IO basis semantic mapping must resolve inside the exact native operation.');
      requireValue(Array.isArray(anchor.obligationIds)&&anchor.obligationIds.length>0&&unique(anchor.obligationIds)
        &&anchor.obligationIds.every(id=>plan.obligationIds.includes(id)),'Retain exact source obligation IDs from the adopted semantic plan.');
      requireValue(Array.isArray(anchor.sourceSpans)&&anchor.sourceSpans.length>0&&anchor.sourceSpans.length<=16&&unique(anchor.sourceSpans),
        'Retain nonempty unique exact original-source spans for each IO anchor.');
      for(const span of anchor.sourceSpans){
        requireValue(closed(span,['sourceId','start','end','text']),'IO source spans are closed exact UTF-16 source locations.');
        try{normalizeSpan({sources:input.sources},span.sourceId,span.start,span.end,span.text);}catch{fail('The IO basis source quote or location does not match the exact scoped original source.');}
        requireValue(plan.sourceSpans.some(item=>same(item,span))&&plan.slots[mapping.slot]?.some(item=>item.sourceSpans.some(item=>same(item,span)))
          &&target.sourceRefs?.includes(span.sourceId)&&anchor.obligationIds.some(id=>matchesObligation(input,id,span)),
          'Join every source span to the same adopted plan slot, source obligation and operation source reference.');
      }
      requireValue(anchor.obligationIds.every(id=>anchor.sourceSpans.some(span=>matchesObligation(input,id,span))),
        'Every IO basis obligation must retain its own exact original source quote.');
    }
    requireValue(choice.operationIds.every(id=>choice.anchors.some(anchor=>anchor.operationId===id)),
      'Every classification operation requires its own exact source-to-semantic mapping anchor.');
  }
}
export function sealApplicationIoBasis(input,contract,choices=[]){
  validateChoices(input,contract,choices);
  return choices.length?{schema:'aisep-application-io-basis/1',working:structuredClone(input.working),inputHash:input.inputHash,
    contractHash:canonicalHash(contract),choices:structuredClone(choices)}:null;
}
export function validateApplicationIoBasis(input,contract,basis){
  requireValue(closed(basis,['schema','working','inputHash','contractHash','choices'])&&basis.schema==='aisep-application-io-basis/1'
    &&same(basis.working,input.working)&&basis.inputHash===input.inputHash&&basis.contractHash===canonicalHash(contract)
    &&Array.isArray(basis.choices)&&basis.choices.length>0,
    'Bind the separate IO engineering proposal to the exact current working and reviewed source/semantic closure.');
  validateChoices(input,contract,basis.choices);
}
