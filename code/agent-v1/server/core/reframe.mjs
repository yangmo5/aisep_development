// A narrow first model can be replaced by a more expressive native model
// before a project has records or reviewed decisions. All changes still pass
// through the same versioned preview, explicit adoption, and replay gates.
import {canonicalHash} from '../requirements/identity.mjs';
import {compileDraft} from '../requirements/space/drafting/draft-compiler.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
import {appendSource,validateStructuralEvolutionSpace} from '../requirements/space/hci/structural-evolution.mjs';
import {emptyPrototypeWorld,readPrototypeTrial} from '../requirements/space/hci/prototype-trials.mjs';
import {assertEvolution,closed,currentEvolutionSpace,prepareEvolutionCandidate,adoptEvolutionCandidate,readEvolutionCandidate} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {transferDraft,namedSites} from './transfer-draft.mjs';
import {reviewFormDraft} from './review-form-draft.mjs';
const unreviewed=space=>space.sources.length===1&&space.sources[0].kind==='user_stated'&&
  !space.decisions.length&&!space.evidence.length&&!space.artifacts.length&&!space.base.model.acceptance?.length&&
  !space.scope.environmentSourceIds?.length&&!space.scope.deliveryCapabilityIds?.length&&
  space.events.every(e=>['space-created','space_draft_installed'].includes(e.kind));
const eligible=space=>unreviewed(space)&&(space.presentation?.surface?.kind==='flow'||space.id==='space.llm.collection');
const valid=ok=>assertEvolution(ok,'EVOLUTION_REQUEST_INVALID','Review the complete business workflow before changing the structure.');
const changeId='change.reframe.workflow',type='structural';
export const reframeGuide=`If a new requirement fundamentally changes this empty workflow, use one of the following replacements only when it can express both the original request and ALL feedback. Keep actual fields and business names in the original language. Prior example values, people and field options are not user instructions. Prefer names in the user feedback, including paired places sharing a suffix, to any earlier illustrative values. Never remove any explicit privacy, recipient, identifier, workflow or data requirement. For author submission and independent approval or return with corrections, use {"reframe":{"kind":"reviewForm","title":"short title","item":"record noun","key":"unique reference label","editor":"author role","reviewer":"approving role","direct":true,"approved":"approved status label","fields":[{"name":"field name","type":"text"}]}}. Form entries are one per reference, all visible to both roles, only the original author can edit and resubmit, every return requires a reason and history is kept. Use type text, integer or date. Add multiline:true only for long text. The unique reference is a separate input. Never repeat the label in key as a fields item. Omit key, state and reason from fields. Use the user's exact field labels and role names. For physical quantities transferred between locations, replace a list of movement slips by {"reframe":{"kind":"transfer","title":"short title","item":"item name","keys":["first dimension label","second dimension label"],"locations":["origin name","destination name"],"unit":"unit name"}}. Use 1-4 actual identity dimensions (not quantity, time or location), two to four distinct named places. Each location records its own receipts and outgoing transfers. Both can see the journal. Quantities must be positive whole units. Immediate transfers debit and credit together, checking stock. Only for explicit transit and acknowledgment add inTransit:true. If unsupported return {"unsupported":true}. Return a single JSON object.`;
export function initialStructure(space){return eligible(space)?space.sources[0].text:null;}
function reframe(space,{candidateId,text,design}){
  valid(eligible(space));
  const original=space.sources[0].text;
  // The available shared editors cannot implement individual read scopes.
  const restricted=/(?:只有|仅限?|只允许|只能)[^，。；\n]{0,24}(?:查阅|看|浏览|可见|访问|读取|接收|审阅)|(?:不能|不得|不可|不允许)(?:互相|相互)?(?:查看|浏览|读取|看见|看到)|(?:仅|只)(?:对|给)[^，。；\n]{1,24}可见|指定(?:的)?(?:个人|人员|收件人)|\bonly\b[^.;\n]{0,45}\b(?:see|read|view|access)\b|\b(?:private|confidential|visible only|assigned recipient)\b/iu;
  valid(!restricted.test(original)&&!restricted.test(text));
  const build=design.kind==='transfer'?transferDraft:design.kind==='reviewForm'&&design.direct===true&&!design.recheck?reviewFormDraft:null;
  valid(build);
  let compiled;
  try{compiled=compileDraft(build(original,design).draft);}catch{valid(false);}
  const next=compiled?.space;valid(next);
  for(const k of ['revision','createdAt','updatedAt','title','events'])next[k]=structuredClone(space[k]);
  const model=next.base.model,operations=[...model.actions,...model.queries],refs=operations.map(a=>a.id);
  appendSource(next,{text,interpretations:splitInputClauses(text).map(part=>({text:part.text,kind:'behavior',objectRefs:refs}))},candidateId);
  for(const op of operations)op.sourceRefs=[...new Set([...(op.sourceRefs??[]),'source.evolution.'+candidateId])];
  const validation=validateStructuralEvolutionSpace(next);
  assertEvolution(validation.valid&&!validation.warnings.length,'EVOLUTION_VALIDATION_FAILED','The new workflow cannot be replayed.',{diagnostics:validation.diagnostics});
  const impact={kind:design.kind,plan:next.presentation.surface,before:space.base.model.actions.map(a=>a.name),after:model.actions.map(a=>a.name),roles:model.roles.map(r=>r.name)};
  return {space:next,impact,changes:[{id:changeId,kind:'action',objectId:model.actions[0].id,beforeHash:canonicalHash(space.base.model),afterHash:canonicalHash(model),provenance:{origin:'user-stated',sourceId:'source.evolution.'+candidateId}}]};
}
export function previewReframe(dir,{text,working,worldHash,projectId},reply){
  valid(closed(reply,['reframe'])&&reply.reframe&&initialStructure(currentEvolutionSpace(dir,working))&&emptyPrototypeWorld(dir,worldHash));
  const design=reply.reframe.kind==='transfer'?namedSites(text,reply.reframe):reply.reframe;
  const source={expectedWorking:working,text,worldHash,design,projectId};
  const candidateId='reframe-'+canonicalHash(source).slice(0,24);
  const {proposalHash,impact}=prepareEvolutionCandidate(dir,type,{...source,candidateId},reframe);
  return {receipt:{candidateId,proposalHash},reframe:impact,count:0};
}
export function adoptReframe(dir,{receipt,requestId,working,text},projectId){
  const identity={...receipt,expectedWorking:working};
  const {request}=readEvolutionCandidate(dir,type,identity);
  valid(request.text===text&&request.projectId===projectId);
  if(readPrototypeTrial(dir).working.hash===working.hash)assertEvolution(emptyPrototypeWorld(dir,request.worldHash),'EVOLUTION_WORK_STALE','The original workflow now has records. Review the change again.');
  const result=adoptEvolutionCandidate(dir,type,{...identity,requestId,reviewedChanges:[changeId]},{trustedUser:true},reframe);
  return {revision:result.revision,replayed:result.replayed};
}
