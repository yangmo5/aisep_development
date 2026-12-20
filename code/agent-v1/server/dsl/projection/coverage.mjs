// Requirement coverage artifact for projected DSL candidates.
//
// A coverage report answers, for every active Requirement IR entry: was the requirement
// projected into the candidate, which domain objects carry it, which of its natural
// language semantics are still uncompiled gaps, and is it inside the executable scope?
//
// Invariants:
//   - Exactly one row per active requirement (obsolete requirements are excluded).
//   - Gaps are never counted as passed/compiled; `state` is 'uncompiled' whenever a rule
//     or the acceptance statement has no executable mapping.
//   - Execution scope readiness is reported separately and evidenceRefs stays empty here
//     (evidence is produced by the runner, never by the projector).
import {collectIdentities} from '../schema.mjs';
import {hash} from '../hash.mjs';

export const PROJECTION_COVERAGE_SCHEMA='aisep-requirement-coverage/1';

const asList=value=>Array.isArray(value)?value:[];

/** Deterministic Domain IR node id for a Requirement IR id (REQ-001 -> requirement.REQ_001). */
export function requirementNodeId(requirementId){return `requirement.${String(requirementId).replaceAll('-','_')}`;}
/** Deterministic quality requirement id for a Requirement IR acceptance statement. */
export function requirementQualityId(requirementId){return `quality.${String(requirementId).replaceAll('-','_')}`;}

function parseRequirementIr(requirementIr){
 if(requirementIr&&typeof requirementIr==='object'&&!Array.isArray(requirementIr)&&!Buffer.isBuffer(requirementIr)&&!(requirementIr instanceof Uint8Array))return requirementIr;
 try{
  if(Buffer.isBuffer(requirementIr)||requirementIr instanceof Uint8Array)return JSON.parse(Buffer.from(requirementIr).toString('utf8'));
  if(typeof requirementIr==='string')return JSON.parse(requirementIr);
 }catch{return null;}
 return null;
}

/** Active requirements are the projection contract; obsolete entries stay historical only. */
export function activeRequirements(requirementIr){
 const ir=parseRequirementIr(requirementIr)??{};
 return asList(ir.requirements).filter(requirement=>requirement&&requirement.status!=='obsolete'&&typeof requirement.id==='string');
}

/**
 * Deterministic gap inventory: one gap per natural-language rule plus one for the
 * acceptance statement of every active requirement. Gaps are data, not candidate
 * objects — projected candidates must keep `domain.uncompiled` empty so that a
 * requirement gap can never block the registered fixture execution closure.
 */
export function collectRequirementGaps(requirementIr){
 const gaps=[];
 for(const requirement of activeRequirements(requirementIr)){
  const nodeId=requirementNodeId(requirement.id);
  const sourceRefs=asList(requirement.sourceRefs).map(String);
  asList(requirement.rules).forEach((rule,index)=>gaps.push({id:`${nodeId}.rule.${index+1}`,kind:'rule',ruleIndex:index,ownerId:nodeId,requirementId:requirement.id,rawText:String(rule),sourceRefs:[...sourceRefs],reasonCode:'UNRESOLVED'}));
  const acceptance=typeof requirement.acceptance==='string'?requirement.acceptance.trim():'';
  if(acceptance)gaps.push({id:`${nodeId}.acceptance`,kind:'acceptance',ownerId:nodeId,requirementId:requirement.id,rawText:acceptance,sourceRefs:[...sourceRefs],reasonCode:'UNRESOLVED'});
 }
 return gaps;
}

/** Object graph closure of an execution scope, mirroring the compiler's dependency walk. */
function executionClosure(candidate,scope){
 const objects=new Map(collectIdentities(candidate??{}).map(({object})=>[object?.id,object]));
 const closure=new Set();
 const pending=[...asList(scope?.rootNodeIds),...asList(scope?.commandIds),...asList(scope?.claims).flatMap(claim=>asList(claim.acceptanceSpecIds))];
 const pushExpression=expression=>{
  const stack=[expression];
  while(stack.length){const node=stack.pop();if(!node||typeof node!=='object')continue;
   if(node.op==='field')pending.push(node.id);
   if(node.op==='hasRole')pending.push(node.roleId);
   if(node.valueType?.enumId)pending.push(node.valueType.enumId);
   if(node.valueType?.entityId)pending.push(node.valueType.entityId);
   for(const key of ['arg','left','right'])if(node[key])stack.push(node[key]);
   stack.push(...asList(node.args),...asList(node.options));
  }
 };
 while(pending.length){
  const id=pending.pop();if(typeof id!=='string'||closure.has(id))continue;closure.add(id);
  const object=objects.get(id);if(!object)continue;
  for(const key of ['childIds','dependencyIds','ruleIds','scenarioIds','qualityRequirementIds','inputFields','readFields','requiredCapabilities','nodeIds','prerequisiteIds','expectationIds','coverageRefs','interfaceIds','effectCapabilityIds'])pending.push(...asList(object[key]));
  for(const key of ['entityId','commandId','scenarioId','stepId','assertionRef','outputTypeId'])if(object[key])pending.push(object[key]);
  if(object.valueType?.enumId)pending.push(object.valueType.enumId);
  if(object.valueType?.entityId)pending.push(object.valueType.entityId);
  if(object.condition)pushExpression(object.condition);
  if(object.action?.commandId)pending.push(object.action.commandId);
  for(const step of asList(object.steps))pending.push(step.id);
  for(const assertion of asList(object.assertions))pending.push(assertion.id);
 }
 for(const iface of asList(candidate?.bindings?.interfaces))if(closure.has(iface.commandId)){closure.add(iface.id);for(const key of ['nodeIds','ruleIds','inputFields','effectCapabilityIds'])pending.push(...asList(iface[key]));}
 return closure;
}

function compileReadiness(compilation){
 const slices=asList(compilation?.slices)??[];
 const nested=asList(compilation?.compilation?.slices);
 const effective=slices.length?slices:nested;
 if(effective.length)return effective.every(slice=>slice?.readiness==='ready')?'ready':'blocked';
 if(typeof compilation?.readiness==='string')return compilation.readiness;
 return 'unknown';
}

/**
 * Requirement rule gaps resolved by projected rules. A projected rule is a rule carrying
 * `annotations.{projectedRule:true, requirementId, ruleIndex}` and is deliberately NOT
 * registered in its command's ruleIds, so it never enters the executable closure.
 */
function projectedRuleIndex(candidate){
 const index=new Map();
 for(const rule of asList(candidate?.domain?.rules)){
  const annotations=rule?.annotations??{};
  if(annotations.projectedRule===true&&typeof annotations.requirementId==='string'&&Number.isSafeInteger(annotations.ruleIndex)){
   index.set(`${annotations.requirementId}\u0000${annotations.ruleIndex}`,rule.id);
  }
 }
 return index;
}
function mountedRuleIds(candidate){
 const mounts=asList(candidate?.domain?.annotations?.projection?.assembly?.guardMounts);
 const commands=asList(candidate?.domain?.symbols).filter(symbol=>symbol.kind==='command');
 return new Set(mounts.filter(mount=>commands.some(command=>asList(command.ruleIds).includes(mount.ruleId))).map(mount=>mount.ruleId));
}

function quotationSpecBinding(requirement,spec,candidate){
 const nodeId=requirementNodeId(requirement.id);
 const node=asList(candidate?.domain?.nodes).find(item=>item.id===nodeId);
 const scenario=asList(candidate?.acceptance?.scenarios).find(item=>item.id===spec.scenarioId);
 const step=asList(scenario?.steps).find(item=>item.id===spec.stepId);
 if(spec.automation!=='automatic'||spec.layer==='ui'||!asList(spec.coverageRefs).includes(nodeId)||!node||!step||step.action?.commandId!=='quote.convert')return null;
 if(!asList(step.expectationIds).includes(spec.id))return null;
 if(!asList(spec.oracle?.sourceRefs).some(id=>asList(node.sourceRefs).includes(id)))return null;
 const actor=step.actorId??scenario?.actorId;
 if(spec.actorId&&spec.actorId!==actor)return null;
 const assertions=asList(spec.assertions);
 const has=(path,expected)=>assertions.some(item=>item.actualPath===path&&item.comparator==='eq'&&item.expected===expected);
 const unchanged=assertions.some(item=>item.actualPath==='/after'&&item.comparator==='unchanged'&&asList(item.statePaths).length===7);
 const quoteId=step.action.input?.quoteId;
 return {actor,assertions,has,unchanged,quoteId};
}

/** Narrow quotation recognizer. Unknown prose remains a gap for independent review. */
function relevantQuotationSpec(requirement,spec,candidate){
 const text=String(requirement.acceptance??'');
 const binding=quotationSpecBinding(requirement,spec,candidate);
 if(!binding)return false;
 const {actor,has,unchanged,quoteId}=binding;
 // The fixed quotation seed has QA accepted by A, QP pending for A, and QB accepted by B.
 if(/销售员?\s*B.*销售员?\s*A|销售\s*B.*销售\s*A/.test(text)&&/denied|拒绝/.test(text))return actor==='B'&&quoteId==='QA'&&has('/response/status','denied')&&unchanged;
 if(/已接受|accepted/.test(text)&&/succeeded|成功/.test(text)){
  const linked=/orderId.*指向|关联.*订单/.test(text);
  return actor==='A'&&quoteId==='QA'&&has('/response/status','succeeded')&&has('/orderCount',1)&&(!linked||has('/quality/atomic/passed',true));
 }
 if(/重复|再次/.test(text)&&/订单/.test(text))return actor==='A'&&quoteId==='QA'&&has('/quality/repeat/passed',true);
 return false;
}

function acceptanceBoundNodeIds(requirement,candidate){
 const bound=new Map();
 const text=String(requirement.acceptance??'');
 const mixed=/已接受|accepted/.test(text)&&/pending/.test(text)&&/succeeded|成功/.test(text)&&/denied|拒绝/.test(text);
 if(mixed){
  const matching=asList(candidate?.acceptance?.specs).map(spec=>({spec,binding:quotationSpecBinding(requirement,spec,candidate)})).filter(row=>row.binding);
  const success=matching.find(row=>row.binding.actor==='A'&&row.binding.quoteId==='QA'&&row.binding.has('/response/status','succeeded')&&row.binding.has('/orderCount',1));
  const denied=matching.find(row=>row.binding.actor==='A'&&row.binding.quoteId==='QP'&&row.binding.has('/response/status','denied')&&row.binding.unchanged);
  if(success&&denied)bound.set(requirementNodeId(requirement.id),success.spec.id);
  return bound;
 }
 for(const spec of asList(candidate?.acceptance?.specs))if(relevantQuotationSpec(requirement,spec,candidate))for(const ref of asList(spec.coverageRefs))if(!bound.has(ref))bound.set(ref,spec.id);
 return bound;
}

/**
 * Classify requirement gaps into resolved vs unresolved. Resolution is evidence of a
 * deterministic projection (projected rule / bound acceptance spec), never of a passed test;
 * `passed` stays 0 in every report.
 */
export function resolveRequirementGaps(requirement,candidate){
 const projectedRules=projectedRuleIndex(candidate);
 const mountedRules=mountedRuleIds(candidate);
 const boundNodes=acceptanceBoundNodeIds(requirement,candidate);
 const all=collectRequirementGaps({requirements:[requirement]});
 const resolved=[];
 const unresolved=[];
 for(const gap of all){
  if(gap.kind==='rule'){
   const ruleId=projectedRules.get(`${gap.requirementId}\u0000${gap.ruleIndex}`);
   if(ruleId&&mountedRules.has(ruleId))resolved.push({...gap,resolvedBy:ruleId,resolvedKind:'mounted_rule'});
   else unresolved.push(ruleId?{...gap,reasonCode:'MAPPED_NOT_MOUNTED'}:gap);
  }else{
   const nodeId=`requirement.${String(gap.requirementId).replaceAll('-','_')}`;
   const specId=boundNodes.get(nodeId);
   if(specId)resolved.push({...gap,resolvedBy:specId,resolvedKind:'acceptance_spec'});
   else unresolved.push(gap);
  }
 }
 return {all,resolved,unresolved};
}


/**
 * Build the REQ <-> DSL coverage artifact.
 * @param {object} options
 * @param {object|Buffer|string} options.requirementIr parsed engine2-dialect requirement IR
 * @param {object} options.candidate sealed projected candidate (domain/acceptance/bindings/bundle)
 * @param {object} options.compilation compileRequirements result or workspace compilation record
 * @param {object} [options.acceptance] candidate.acceptance or compileAcceptance result (report metadata only)
 * @param {object} options.scope exact execution scope
 * @param {object} options.baseline exact fixture adoption baseline
 * @param {string} options.frozenHash frozen requirement IR content hash
 * @param {string} [options.generatedAt] caller supplied generation timestamp (report only)
 */
export function buildProjectionCoverage({requirementIr,candidate,compilation,acceptance,scope,baseline,frozenHash,generatedAt}={}){
 const ir=parseRequirementIr(requirementIr);
 const diagnostics=[];
 if(!ir)diagnostics.push({code:'PROJECTION_IR_UNREADABLE',severity:'error',category:'invalid',objectId:'',path:'/requirementIr',sourceRefs:[],relatedIds:[],message:'Requirement IR bytes are not parseable JSON'});
 const domain=candidate?.domain??{};
 const nodeByRequirement=new Map();
 for(const node of asList(domain.nodes))if(typeof node?.annotations?.requirementId==='string')nodeByRequirement.set(node.annotations.requirementId,node);
 const qualityByRequirement=new Map();
 for(const quality of asList(domain.qualityRequirements))if(typeof quality?.annotations?.requirementId==='string')qualityByRequirement.set(quality.annotations.requirementId,quality);
 const closure=executionClosure(candidate,scope);
 const rows=[];
 for(const requirement of activeRequirements(ir??{})){
  const node=nodeByRequirement.get(requirement.id);
  const {all,resolved,unresolved}=resolveRequirementGaps(requirement,candidate);
  // A fully resolved REQ is 'projected', a partially resolved one 'partial'; gaps never pass.
  const state=!node?'missing':resolved.length===0?'uncompiled':resolved.length<all.length?'partial':'projected';
  const ruleIndex=projectedRuleIndex(candidate);
  const mappedRules=collectRequirementGaps({requirements:[requirement]}).filter(gap=>gap.kind==='rule').map(gap=>ruleIndex.get(`${gap.requirementId}\u0000${gap.ruleIndex}`)).filter(Boolean);
  const mountedRules=resolved.filter(gap=>gap.kind==='rule').map(gap=>gap.resolvedBy);
  rows.push({
   reqId:requirement.id,
   title:typeof requirement.title==='string'?requirement.title:'',
   nodeId:node?.id??null,
   state,
   sourceRefs:[...asList(node?.sourceRefs)],
   mappedRules,
   mountedRules,
   mappedQuality:[...asList(node?.qualityRequirementIds)],
   gaps:unresolved.map(gap=>({kind:gap.kind,rawText:gap.rawText,reasonCode:gap.reasonCode,uncompiledId:gap.id})),
   resolvedGaps:resolved.map(gap=>({kind:gap.kind,rawText:gap.rawText,resolvedBy:gap.resolvedBy,resolvedKind:gap.resolvedKind})),
   projectedRules:mappedRules,
   executionInScope:node?closure.has(node.id):false,
  });
 }
 const summary={total:rows.length,projected:0,uncompiled:0,partial:0,missing:0,gaps:0,resolvedGaps:0,projectedRules:0,mountedRules:0,totalRules:0,passed:0,mappedNodes:0,qualityMapped:0};
 for(const row of rows){
  summary[row.state]+=1;summary.gaps+=row.gaps.length;summary.resolvedGaps+=row.resolvedGaps.length;summary.projectedRules+=row.projectedRules.length;summary.mountedRules+=row.mountedRules.length;
  if(row.nodeId)summary.mappedNodes+=1;summary.qualityMapped+=row.mappedQuality.length;
  summary.totalRules+=row.mountedRules.length+row.gaps.filter(gap=>gap.kind==='rule').length;
 }
 const nestedSlices=asList(compilation?.slices);
 const effective=nestedSlices.length?nestedSlices:asList(compilation?.compilation?.slices);
 const blockingDiagnostics=effective.flatMap(slice=>asList(slice?.diagnostics)).filter(item=>item?.severity==='error');
 const acceptanceDoc=candidate?.acceptance??(acceptance&&typeof acceptance==='object'&&!Array.isArray(acceptance)?acceptance:null);
 const executionScope={
  scopeId:scope?.id??null,
  commandIds:[...asList(scope?.commandIds)],
  rootNodeIds:[...asList(scope?.rootNodeIds)],
  mode:scope?.mode??null,
  readiness:compileReadiness(compilation),
  blockingDiagnosticCount:blockingDiagnostics.length,
  blockingDiagnosticCodes:[...new Set(blockingDiagnostics.map(item=>item.code))].sort(),
  evidenceRefs:[],
 };
 const report={
  schema:PROJECTION_COVERAGE_SCHEMA,
  frozenHash:typeof frozenHash==='string'?frozenHash:null,
  generatedAt:typeof generatedAt==='string'?generatedAt:null,
  candidate:{
   domainId:domain.id??null,
   acceptanceId:candidate?.acceptance?.id??acceptanceDoc?.id??null,
   bindingsId:candidate?.bindings?.id??null,
   bundleId:candidate?.bundle?.id??null,
   candidateHash:candidate?hash(candidate):null,
  },
  scope:{id:scope?.id??null,revision:scope?.revision??null,mode:scope?.mode??null},
  baseline:{id:baseline?.id??null,revision:baseline?.revision??null,mode:baseline?.mode??null,entryCount:asList(baseline?.entries).length},
  acceptanceSpecCount:asList(acceptanceDoc?.specs).length,
  // `reqs` is the primary field consumed by the workspace/API, viz and P2 E2E scripts;
  // `rows` is kept as an alias of the same array for callers of the initial contract.
  reqs:rows,
  rows,
  summary,
  gaps:rows.flatMap(row=>row.gaps.map(gap=>({...gap,ownerId:row.nodeId,requirementId:row.reqId}))),
  resolvedGaps:rows.flatMap(row=>row.resolvedGaps.map(gap=>({...gap,ownerId:row.nodeId,requirementId:row.reqId}))),
  executionScope,
  diagnostics,
 };
 return report;
}
