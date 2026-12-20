// Pure requirement inventory, reviewed coverage and development readiness.
// Hosts compile current pins and verify immutable reports before supplying them.
import {hash} from '../hash.mjs';
import {nodeSemanticHash} from './model.mjs';

const SCHEMA='aisep-requirements-workflow/1';
const PLAN_SCHEMA='aisep-requirements-acceptance/1';
const PROFILE='sales-recorded-reserve-release-v1';
const SHA256=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;
const POINTER=/^(?:\/(?:[^~/]|~[01])*)*$/;
// This inventory names syntax only. Runtime roles and handlers stay in the host.
const OPERATION_KEYS={accept:['quoteId','quoteRevision'],revoke:['quoteId'],confirm:['quoteId'],'cancel-quote':['quoteId'],reserve:['outboundId'],release:['outboundId'],'cancel-order':['quoteId']};
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const nonempty=value=>typeof value==='string'&&value.trim().length>0;
const list=value=>Array.isArray(value)?value:[];
const activeNodes=state=>list(state?.nodes).filter(node=>node.status!=='obsolete');
const unique=values=>[...new Set(values)];
const clone=value=>value===undefined?null:structuredClone(value);
const same=(a,b)=>{try{return a!==undefined&&b!==undefined&&hash(a)===hash(b);}catch{return false;}};
const exact=(value,keys)=>plain(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
function fail(code,message){const error=new Error(`${code}: ${message}`);error.code=code;throw error;}
const coverageInvalid=message=>fail('INTERACTION_COVERAGE_INVALID',message);
function nodeFor(state,nodeId){
 const node=activeNodes(state).find(item=>item.id===nodeId);
 if(!node)fail('INTERACTION_NODE_NOT_FOUND',`Unknown active requirement ${String(nodeId)}`);
 return node;
}
function refsFor(state,refs){const ids=new Set(list(state?.sources).map(source=>source.id));return unique(list(refs).filter(ref=>ids.has(ref)));}
function nodeSourceRefs(node){
 return unique([...list(node.sourceRefs),...list(node.rules).flatMap(rule=>list(rule.sourceRefs)),...list(node.examples).flatMap(example=>list(example.sourceRefs)),...list(node.questions).flatMap(question=>[...list(question.sourceRefs),question.answer?.sourceId].filter(Boolean))]);
}

/** The raw authored denominator; no compiler or model infers prose coverage. */
export function requirementClauses(state,nodeId){
 const node=nodeFor(state,nodeId),clauses=[],nodeRefs=refsFor(state,node.sourceRefs);
 const add=(id,kind,text,sourceRefs)=>clauses.push({id,kind,text,sourceRefs:refsFor(state,sourceRefs)});
 add('statement','statement',node.statement??node.title,nodeRefs);
 if(nonempty(node.acceptance))add('acceptance','acceptance',node.acceptance,nodeRefs);
 for(const rule of list(node.rules))add(`rule:${rule.id}`,'rule',rule.text,rule.sourceRefs);
 for(const example of list(node.examples))add(`example:${example.id}`,'example',`Given: ${example.given}\nWhen: ${example.when}\nThen: ${example.then}`,example.sourceRefs);
 for(const question of list(node.questions)){
  const answer=question.answer?`\nAnswer: ${question.answer.text}`:'';
  add(`question:${question.id}`,'question',question.text+answer,[...list(question.sourceRefs),question.answer?.sourceId].filter(Boolean));
 }
 const attached=new Set(nodeSourceRefs(node));
 const first=activeNodes(state)[0]?.id===node.id;
 const allAttached=new Set(activeNodes(state).flatMap(nodeSourceRefs));
 for(const source of list(state?.sources)){
  if(source.kind!=='imported_requirement')continue;
  const original=source.id==='source.original'||source.sourceRef==='context.original';
  const global=original||(nonempty(source.sourceRef)&&!allAttached.has(source.id));
  if(original){if(!first)continue;}
  else if(!attached.has(source.id)&&!(first&&global))continue;
  add(`source:${source.id}`,'source',source.text,[source.id]);
 }
 return clauses;
}

function validRefs(refs,allowed,{min=1,max=200}={}){
 return Array.isArray(refs)&&refs.length>=min&&refs.length<=max&&new Set(refs).size===refs.length&&refs.every(ref=>typeof ref==='string'&&allowed.has(ref));
}
function planValid(state,nodeId,plan){
 if(!exact(plan,['schema','nodeId','fixture','criteria','scenarios'])||plan.schema!==PLAN_SCHEMA||plan.nodeId!==nodeId||plan.fixture!=='sales-inventory-v1')return false;
 try{hash({content:plan});}catch{return false;}
 if(!Array.isArray(plan.criteria)||!plan.criteria.length||plan.criteria.length>100||!Array.isArray(plan.scenarios)||!plan.scenarios.length||plan.scenarios.length>50)return false;
 const clauses=requirementClauses(state,nodeId),clauseIds=new Set(clauses.map(clause=>clause.id));
 const sourceIds=new Set([...clauses.flatMap(clause=>clause.sourceRefs),...list(state.sources).filter(source=>source.nodeId===nodeId).map(source=>source.id)]);
 const scenarioIds=new Set(plan.scenarios.map(scenario=>scenario?.id));
 if(scenarioIds.size!==plan.scenarios.length||new Set(plan.criteria.map(criterion=>criterion?.id)).size!==plan.criteria.length)return false;
 for(const scenario of plan.scenarios){
  if(!exact(scenario,['id','title','sourceRefs','steps'])||!ID.test(scenario.id??'')||!nonempty(scenario.title)||!validRefs(scenario.sourceRefs,sourceIds)||!Array.isArray(scenario.steps)||!scenario.steps.length||scenario.steps.length>30)return false;
  if(new Set(scenario.steps.map(step=>step?.id)).size!==scenario.steps.length)return false;
  for(const step of scenario.steps){
   if(!exact(step,['id','operation','input','expect'])||!ID.test(step.id??'')||!Object.hasOwn(OPERATION_KEYS,step.operation??'')||!exact(step.input,OPERATION_KEYS[step.operation])||!Array.isArray(step.expect)||!step.expect.length||step.expect.length>30)return false;
   if(Object.entries(step.input).some(([key,value])=>key==='quoteRevision'?!Number.isSafeInteger(value)||value<1:!ID.test(value??'')||['constructor','prototype','__proto__'].includes(value)))return false;
   if(!step.expect.every(expect=>exact(expect,['path','equals'])&&typeof expect.path==='string'&&POINTER.test(expect.path)))return false;
   if(!step.expect.some(expect=>expect.path==='/response/status'))return false;
  }
 }
 return plan.criteria.every(criterion=>exact(criterion,['id','description','sourceRefs','clauseIds','scenarioIds'])&&ID.test(criterion.id??'')&&nonempty(criterion.description)&&validRefs(criterion.sourceRefs,sourceIds)&&validRefs(criterion.clauseIds,clauseIds,{max:100})&&validRefs(criterion.scenarioIds,scenarioIds,{max:50}));
}

/** Validate explicit human mappings; a criterion must itself claim the clause. */
export function validateCoverageReview(state,nodeId,plan,entries){
 const clauses=requirementClauses(state,nodeId);
 if(!planValid(state,nodeId,plan))coverageInvalid('A valid current nonempty acceptance plan is required');
 if(!Array.isArray(entries)||entries.length!==clauses.length)coverageInvalid('Every current clause must occur exactly once');
 const allowed=new Set(clauses.map(clause=>clause.id)),seen=new Set(),criteria=new Map(plan.criteria.map(criterion=>[criterion.id,criterion]));
 for(const entry of entries){
  if(!plain(entry)||Object.keys(entry).length!==4||!['clauseId','status','criterionIds','rationale'].every(key=>Object.hasOwn(entry,key)))coverageInvalid('Coverage entries have exact clauseId, status, criterionIds and rationale fields');
  if(!allowed.has(entry.clauseId)||seen.has(entry.clauseId))coverageInvalid('Unknown or duplicate clause');
  seen.add(entry.clauseId);
  if(!['covered','gap'].includes(entry.status)||!nonempty(entry.rationale)||entry.rationale.length>20000)coverageInvalid('Coverage needs a supported status and a nonempty rationale');
  if(!Array.isArray(entry.criterionIds)||entry.criterionIds.length>100||new Set(entry.criterionIds).size!==entry.criterionIds.length)coverageInvalid('Coverage criterion references must be unique');
  if(entry.status==='covered'&&!entry.criterionIds.length)coverageInvalid('A covered clause needs an independent criterion');
  for(const criterionId of entry.criterionIds){
   const criterion=criteria.get(criterionId);
   if(!criterion||!criterion.clauseIds.includes(entry.clauseId))coverageInvalid('Coverage criteria must explicitly reference this clause');
  }
 }
 return structuredClone(entries);
}

function reviewValid(review){
 return plain(review)&&review.provenance==='local_human_review'&&nonempty(review.reviewText)&&review.reviewText.length<=4000&&typeof review.reviewedAt==='string'&&Number.isFinite(Date.parse(review.reviewedAt))&&plain(review.pins);
}
function templatesValid(templates){
 if(!plain(templates)||!plain(templates.lock)||!nonempty(templates.lock.id)||!Array.isArray(templates.lock.packs)||!templates.lock.packs.length||!Array.isArray(templates.selected)||!templates.selected.length)return false;
 if(list(templates.diagnostics).some(diagnostic=>diagnostic.severity==='error'))return false;
 const selectedIds=templates.selected.map(pack=>pack?.id),lockIds=templates.lock.packs.map(pack=>pack?.id);
 if(new Set(selectedIds).size!==selectedIds.length||new Set(lockIds).size!==lockIds.length)return false;
 return templates.selected.every(pack=>{
  const lock=templates.lock.packs.find(item=>item.id===pack?.id);
  return plain(pack)&&nonempty(pack.id)&&nonempty(pack.version)&&SHA256.test(pack.bundleHash??'')&&lock?.version===pack.version&&lock?.bundleHash===pack.bundleHash;
 });
}
function suppliedPinsCurrent(state,node,plan,pins,compilation){
 if(!plain(pins)||pins.planHash!==hash({content:plan})||pins.semanticHash!==nodeSemanticHash(node))return false;
 if(state.sourceIrHash!==undefined&&pins.sourceIrHash!==state.sourceIrHash)return false;
 if((pins.interactionEpoch??null)!==(state.interactionEpoch??null))return false;
 if(!plain(compilation)||compilation.valid!==true||!SHA256.test(compilation.contractHash??'')||pins.contractHash!==compilation.contractHash)return false;
 const templates=compilation.templates;
 return plain(templates)&&pins.templateLockHash===hash(templates.lock??null)&&pins.templatesHash===hash({profile:templates.profile??null,lock:templates.lock??null,selected:templates.selected??[],bindings:templates.bindings??[],gaps:templates.gaps??[]});
}
function runValid(run){
 const report=run?.report;
 return plain(run)&&plain(run.reference)&&nonempty(run.reference.artifactRef)&&SHA256.test(run.reference.contentHash??'')&&plain(report)&&typeof run.passed==='boolean'&&report.passed===run.passed&&Number.isSafeInteger(run.total)&&run.total>=0&&report.total===run.total&&same(report.pins,run.pins)&&report.planHash===run.pins?.planHash;
}
function workflowValid(workflow){
 if(workflow===undefined)return true;
 return plain(workflow)&&workflow.schema===SCHEMA&&Array.isArray(workflow.nodes)&&Array.isArray(workflow.feedbackResolutions)&&Array.isArray(workflow.releases)&&new Set(workflow.nodes.map(entry=>entry?.nodeId)).size===workflow.nodes.length;
}
function feedbackBlockers(state,node){
 const blockers=[],resolutions=list(state.requirementsWorkflow?.feedbackResolutions),proposals=list(state.proposals).filter(proposal=>proposal.nodeId===node.id);
 for(const source of list(state.sources).filter(source=>source.kind==='user_feedback'&&source.nodeId===node.id)){
  const resolved=resolutions.some(resolution=>plain(resolution)&&(resolution.nodeId===undefined||resolution.nodeId===node.id)&&resolution.sourceId===source.id&&resolution.sourceHash===hash(source)&&resolution.semanticHash===nodeSemanticHash(node)&&['no-change','out-of-scope'].includes(resolution.disposition)&&nonempty(resolution.reason)&&resolution.provenance==='local_human_review');
  const related=proposals.filter(proposal=>proposal.sourceId===source.id);
  if(!resolved&&(!related.some(proposal=>proposal.status==='applied')||related.some(proposal=>proposal.status!=='applied')))blockers.push(`Unresolved feedback: ${source.id}`);
 }
 for(const proposal of proposals){
  if(proposal.status==='applied'||list(state.sources).some(source=>source.id===proposal.sourceId&&source.kind==='user_feedback'&&source.nodeId===node.id))continue;
  blockers.push(`Unresolved proposal: ${proposal.id}`);
 }
 return blockers;
}
function traces(clauses,plan,coverageReview,compilation){
 const criteria=list(plan?.criteria),reviews=list(coverageReview?.entries),templates=compilation?.templates;
 return clauses.map(clause=>{
  const review=reviews.find(entry=>entry.clauseId===clause.id),linked=criteria.filter(criterion=>list(criterion.clauseIds).includes(clause.id));
  const criterionIds=review?list(review.criterionIds):linked.map(criterion=>criterion.id);
  return {clauseId:clause.id,kind:clause.kind,text:clause.text,sourceRefs:[...clause.sourceRefs],criterionIds:[...criterionIds],scenarioIds:unique(criteria.filter(criterion=>criterionIds.includes(criterion.id)).flatMap(criterion=>list(criterion.scenarioIds))),status:review?.status??'unreviewed',rationale:review?.rationale??null,current:coverageReview?.current===true,contractHash:compilation?.contractHash??null,templateRefs:list(templates?.selected).map(({id,version,bundleHash})=>({id,version,bundleHash})),templateGaps:clone(templates?.gaps)??[]};
 });
}

/** Assemble all active requirements. No files, compiler calls, or runtime access. */
export function assessRequirements(state,{runs={},pins={},compilations={}}={}){
 const nodes=[],blockers=[],validWorkflow=workflowValid(state?.requirementsWorkflow);
 for(const node of activeNodes(state)){
  const clauses=requirementClauses(state,node.id),record=list(state.requirementsWorkflow?.nodes).find(entry=>entry.nodeId===node.id),plan=record?.plan??null,compilation=compilations[node.id],currentPins=pins[node.id],nodeBlockers=[];
  const supported=node.binding?.kind==='sales-inventory'&&node.binding.profile===PROFILE;
  if(!node.binding)nodeBlockers.push('No executable requirement binding');
  else if(!supported)nodeBlockers.push('Independent requirements acceptance does not support this binding');
  if(node.binding?.confirmed!==true)nodeBlockers.push('Requirement binding is unconfirmed');
  const sources=new Map(list(state.sources).map(source=>[source.id,source]));
  if(!list(node.sourceRefs).length||list(node.sourceRefs).some(ref=>sources.get(ref)?.kind!=='imported_requirement')||nodeSourceRefs(node).some(ref=>!sources.has(ref)))nodeBlockers.push('Requirement source references are incomplete or unresolved');
  if(clauses.some(clause=>!clause.sourceRefs.length))nodeBlockers.push('A requirement clause has no real source');
  for(const question of list(node.questions))if(question.required&&(question.status!=='answered'||!question.answer))nodeBlockers.push(`Unresolved required question: ${question.id}`);
  if(list(node.assumptions).some(assumption=>assumption.confirmed!==true))nodeBlockers.push('Requirement policy is unconfirmed');
  if(!validWorkflow)nodeBlockers.push('Requirements workflow metadata is invalid');
  let validPlan=false;
  try{validPlan=planValid(state,node.id,plan);}catch{}
  if(!validPlan)nodeBlockers.push('Missing or invalid independent acceptance plan');
  let pinsCurrent=false;
  try{pinsCurrent=validPlan&&suppliedPinsCurrent(state,node,plan,currentPins,compilation);}catch{}
  if(!pinsCurrent)nodeBlockers.push('Missing or stale acceptance and compilation pins');
  const approval=clone(record?.approval),coverageReview=clone(record?.coverageReview);
  if(approval)approval.current=validWorkflow&&pinsCurrent&&reviewValid(approval)&&same(approval.pins,currentPins);
  if(!approval?.current)nodeBlockers.push('Independent acceptance plan has no current human approval');
  let coverageValid=false;
  try{if(coverageReview){validateCoverageReview(state,node.id,plan,coverageReview.entries);coverageValid=true;}}catch{}
  if(coverageReview)coverageReview.current=validWorkflow&&pinsCurrent&&reviewValid(coverageReview)&&same(coverageReview.pins,currentPins)&&coverageValid;
  if(!coverageReview?.current)nodeBlockers.push('Missing, stale or invalid human coverage review');
  else for(const entry of coverageReview.entries)if(entry.status==='gap')nodeBlockers.push(`Uncovered requirement clause: ${entry.clauseId}`);
  // A stored reference remains inspectable when a host could not supply evidence.
  const run=clone(runs[node.id]??record?.run);
  if(run)run.current=validWorkflow&&pinsCurrent&&same(run.pins,currentPins)&&runValid(run);
  if(!run?.current||run.passed!==true||run.total<1)nodeBlockers.push('Independent acceptance run is missing, stale, failed or empty');
  if(!compilation||compilation.valid!==true)nodeBlockers.push(`Requirement compilation is invalid${compilation?.error?`: ${compilation.error}`:''}`);
  if(!templatesValid(compilation?.templates))nodeBlockers.push('Current exact template lock and selected packs are invalid');
  nodeBlockers.push(...feedbackBlockers(state,node));
  const gate={ready:nodeBlockers.length===0,blockers:nodeBlockers};
  nodes.push({nodeId:node.id,clauses,plan:clone(plan),approval,coverageReview,run,gate,traceability:traces(clauses,plan,coverageReview,compilation)});
  blockers.push(...nodeBlockers.map(message=>`${node.id}: ${message}`));
 }
 if(!nodes.length)blockers.push('No active sourced requirements');
 return {ready:nodes.length>0&&blockers.length===0,blockers,nodes};
}
