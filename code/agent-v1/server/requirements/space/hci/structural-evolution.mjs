// Explicit typed revisions of installed native Space; no language-model inference.
import {createHash} from 'node:crypto';
import {canonicalHash} from '../../identity.mjs';
import {buildRequirementDependencyIndex,reverseDependencyClosure} from '../../dependency-index.mjs';
import {buildCandidates} from '../materialize.mjs';
import {runTrajectory} from '../projectors.mjs';
import {validateCompiledSpace} from '../drafting/draft-gate.mjs';
import {splitInputClauses} from '../drafting/draft-schema.mjs';
import {isSafeSpaceId,SOURCE_CLAUSE_KINDS} from '../schema.mjs';
import {resolveFeedbackScope} from './feedback-scope.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {fragmentKinds,isFragmentMember,fragmentStructuralEntries,replaceFragmentMember,structuralComponentKey,structuralTargetIdentity} from './fragment-structural-targets.mjs';
import {assertEvolution as assert,closed,plain,same,requireEvolutionWorking,prepareEvolutionCandidate,adoptEvolutionCandidate,previewEvolutionCandidate} from './evolution-candidate-store.mjs';

const sha=text=>createHash('sha256').update(text,'utf8').digest('hex');
const modelKinds={goal:'goals',term:'terms',role:'roles',entity:'entities',action:'actions','model-constraint':'constraints',
  quality:'qualities',question:'questions',acceptance:'acceptance',scenario:'scenarios',query:'queries'};
const spaceKinds={fragment:['fragments'],hole:['holes'],'space-constraint':['constraints'],trajectory:['trajectories'],stage:['stageContracts'],
  observer:['observers'],production:['universe','productions'],obligation:['seeds','obligations'],capability:['base','capabilities'],policyFact:['base','policyFacts']};
const key=(kind,id,parentId)=>structuralComponentKey({kind,id,parentId});
function inventory(space) {
  const result=new Map();
  const add=(kind,value,parentId=null)=>result.set(key(kind,value.id),{kind,id:value.id,value,parentId});
  for(const [kind,collection]of Object.entries(modelKinds))for(const value of space.base.model[collection]??[])add(kind,value);
  for(const entity of space.base.model.entities)for(const field of entity.fields)add('field',field,entity.id);
  for(const [kind,path]of Object.entries(spaceKinds))for(const value of path.reduce((object,part)=>object?.[part],space)??[])add(kind,value);
  for(const [id,value]of Object.entries(space.base.defaults))result.set(key('default',id),{kind:'default',id,value,parentId:null});
  for(const entry of fragmentStructuralEntries(space))result.set(key(entry.kind,entry.id,entry.parentId),entry);
  result.set(key('delivery-capabilities',space.scope.id),{kind:'delivery-capabilities',id:space.scope.id,value:space.scope.deliveryCapabilityIds,parentId:null});
  return result;
}
function nativeIndex(space) {
  const domain=buildCandidates(space,{maxCandidates:4096});
  const indices=domain.candidates.filter(candidate=>candidate.valid).map(candidate=>buildRequirementDependencyIndex(candidate.specification));
  const nodes=new Map(),edges=new Map();
  for(const index of indices){for(const node of index.nodes)nodes.set(node.id,node);for(const edge of index.edges)if(edge.kind!=='sourceBasis')edges.set(canonicalHash(edge),edge);}
  const add=(from,to,slot)=>{if(typeof to==='string'&&to&&from!==to){const edge={from,to,kind:'binds',slot,path:`/${slot}`,reason:`${from} explicitly binds ${to}`};edges.set(canonicalHash(edge),edge);}};
  for(const {kind,id,value,parentId}of inventory(space).values()) {
    if(!nodes.has(id))nodes.set(id,{id,kind});
    if(kind==='field')add(parentId,id,'fields');
    if(kind==='default')continue;
    if(kind==='delivery-capabilities'){for(const ref of value)add(id,ref,'deliveryCapabilityIds');continue;}
    if(kind==='fragment') {
      for(const values of Object.values(value.model??{}))if(Array.isArray(values))for(const object of values)add(id,object.id,'model');
      for(const field of Object.keys(value.defaults??{}))add(id,field,'defaults');
      for(const object of [...(value.capabilities??[]),...(value.policyFacts??[])])add(id,object.id,'overlay');
    }
    if(kind==='fragment')add(id,value.productionId,'productionId');
    if(kind==='hole'){
      for(const option of [...(value.alternatives??[]),...(value.domain??[])])add(id,option.fragmentId,'alternatives');
      for(const ref of value.affects??[])add(id,ref,'affects');
      add(id,value.targetStageId,'targetStageId');add(id,value.activeWhen?.holeId,'activeWhen');
    }
    if(['capability','policyFact','obligation'].includes(kind)){add(id,value.targetId,'targetId');add(id,value.targetStageId,'targetStageId');}
    if(kind==='trajectory')for(const step of value.steps??[]){add(id,step.actionId,'steps');add(id,step.queryId,'steps');}
    if(kind==='stage')for(const slot of ['requiredStageIds','observerIds','mandatoryObligationIds','deferrableObligationIds'])for(const ref of value[slot]??[])add(id,ref,slot);
    if(kind==='observer'){
      for(const slot of ['actions','queries','fields','queryIds'])for(const ref of value.projection?.[slot]??[])add(id,ref,slot);
      add(id,value.projection?.trajectoryId,'trajectoryId');
      for(const observation of value.projection?.observes??[])add(id,observation.fieldId,'observes');
      for(const ref of value.includeIn??[])add(id,ref,'includeIn');
    }
    if(kind==='space-constraint')for(const ref of value.requiresCapabilityIds??[])add(id,ref,'requiresCapabilityIds');
    if(kind==='production')add(id,value.fragmentId,'fragmentId');
  }
  return {nodes:[...nodes.values()],edges:[...edges.values()]};
}
function checkTargets(space,targets) {
  assert(Array.isArray(targets)&&targets.length>0&&targets.length<=32,'EVOLUTION_REQUEST_INVALID','Select one to32 exact current components.');
  const entries=inventory(space),seen=new Set();
  for(const target of targets){const identity=key(target.kind,target.id,target.parentId);assert(closed(target,['kind','id'],isFragmentMember(target.kind)?['parentId']:[])
    &&(!isFragmentMember(target.kind)||isSafeSpaceId(target.parentId))&&entries.has(identity)&&!seen.has(identity),
    'EVOLUTION_SCOPE_OUTSIDE','Each selected target must identify one existing editable component, including its exact fragment parent.');seen.add(identity);}
  return entries;
}
export function structuralEvolutionWorkset(space,{targets,expectedWorking}) {
  const working=requireEvolutionWorking(space,expectedWorking),entries=checkTargets(space,targets),selected=new Map(),sources=new Map();
  for(const target of targets) {
    const scope=resolveFeedbackScope(space,{readOnly:true,reference:{objectId:isFragmentMember(target.kind)?target.parentId:target.id,
      objectKind:isFragmentMember(target.kind)?'fragment':target.kind==='model-constraint'?'constraint':target.kind}});
    for(const item of scope.workset?.related??[]) {
      const match=[...entries.values()].find(entry=>entry.id===item.objectId&&(entry.kind===item.objectKind||entry.kind==='model-constraint'&&item.objectKind==='constraint'));
      if(match)selected.set(key(match.kind,match.id),{...match,ast:item.ast});
    }
    const entry=entries.get(key(target.kind,target.id,target.parentId));
    selected.set(key(target.kind,target.id,target.parentId),{...entry,ast:structuredClone(entry.value)});
    for(const source of scope.workset?.sources??[])sources.set(canonicalHash(source),source);
  }
  const writable=new Set(targets.map(target=>key(target.kind,target.id,target.parentId)));
  const objects=[...selected.values()].map(entry=>({kind:entry.kind,id:entry.id,parentId:entry.parentId,objectHash:canonicalHash(entry.value),
    writable:writable.has(key(entry.kind,entry.id,entry.parentId)),ast:entry.ast}));
  return {schema:'aisep-structural-evolution-workset/1',working,targets:structuredClone(targets),objects,sources:[...sources.values()],
    index:[...entries.values()].filter(entry=>!selected.has(key(entry.kind,entry.id,entry.parentId))).map(entry=>({...structuralTargetIdentity(entry),label:entry.value?.name??entry.value?.title??entry.id}))};
}
export function appendSource(space,source,candidateId) {
  assert(closed(source,['text','interpretations'])&&typeof source.text==='string'&&source.text.trim().length>0&&Buffer.byteLength(source.text)<=64000,
    'EVOLUTION_SOURCE_INVALID','Provide bounded verbatim user feedback and one interpretation for every exact clause.');
  const parts=splitInputClauses(source.text),interpretations=source.interpretations;
  assert(parts.length>0&&Array.isArray(interpretations)&&interpretations.length===parts.length,'EVOLUTION_SOURCE_INVALID','Interpretations must match every split source clause.');
  for(const item of interpretations)assert(closed(item,['text','kind','objectRefs'])&&typeof item.text==='string'&&item.text.trim().length>0
    &&[...item.text].length<=300&&SOURCE_CLAUSE_KINDS.includes(item.kind)&&Array.isArray(item.objectRefs)&&item.objectRefs.length>0&&item.objectRefs.length<=16
    &&item.objectRefs.every(isSafeSpaceId),'EVOLUTION_SOURCE_INVALID','Use an explicit typed interpretation with exact object references.');
  const old=space.sourceLedger;
  const original=old?space.sources.find(source=>sha(source.text)===old.inputTextHash)?.text:'';
  assert(original!==undefined,'EVOLUTION_SOURCE_HISTORY_UNBOUND','The exact previous input transcript is required.');
  const ledger=old??{schema:'aisep-rdl-source-ledger/1',clauses:[],obligations:[]};
  space.sourceLedger=ledger;
  const sourceId=`source.evolution.${candidateId}`,separator=old?'\n':'',combined=original+separator+source.text;
  assert(!space.sources.some(item=>item.id===sourceId),'EVOLUTION_SOURCE_INVALID','This candidate source identifier is already used.');
  space.sources.push({id:sourceId,kind:'feedback',text:source.text,clauseIds:[]});space.scope.sourceIds.push(sourceId);
  if(old)space.sources.push({id:`source.transcript.${sha(combined).slice(0,24)}`,kind:'transcript_archive',text:combined,clauseIds:[]});
  const ids=new Set(ledger.clauses.map(item=>item.id)),obligationIds=new Set(ledger.obligations.map(item=>item.id));
  for(const [index,part]of parts.entries()) {
    const clauseId=`clause.evolution.${candidateId}.${index}`,id=`source-obligation.evolution.${candidateId}.${index}`,interpretation=interpretations[index];
    assert(!ids.has(clauseId)&&!obligationIds.has(id),'EVOLUTION_SOURCE_INVALID','Source clause identifiers must be fresh.');
    ledger.clauses.push({id:clauseId,text:part.text,start:original.length+separator.length+part.start,end:original.length+separator.length+part.end,sourceIds:[sourceId],obligationIds:[id]});
    const preferred=['scope','goal'].includes(interpretation.kind)?'stage.interaction-shape':'stage.behavior';
    const stageId=space.stageContracts.find(stage=>stage.id===preferred)?.id??space.stageContracts[0]?.id;
    ledger.obligations.push({id,clauseId,kind:interpretation.kind,text:interpretation.text,objectRefs:interpretation.objectRefs,
      targetStageId:stageId,basis:[sourceId],status:'pending_review',reviewedAt:null,reviewer:null,note:''});
  }
  ledger.inputTextHash=sha(combined);
  const uncovered=ledger.clauses.filter(clause=>!clause.sourceIds.length).map(clause=>clause.id);
  ledger.coverage={totalClauses:ledger.clauses.length,coveredClauses:ledger.clauses.length-uncovered.length,uncoveredClauseIds:uncovered};
  ledger.coverageHash=canonicalHash({inputTextHash:ledger.inputTextHash,clauses:ledger.clauses,obligations:ledger.obligations});
  return parts;
}
function validateProvenance(provenance,clauseCount) {
  assert(closed(provenance,['origin','basisType','rationale','clauseIndexes'])&&['ai-decided','user-stated'].includes(provenance.origin)
    &&['engineering-choice','user-fact','unknown-fact-policy'].includes(provenance.basisType)
    &&(provenance.origin!=='ai-decided'||provenance.basisType!=='user-fact')&&typeof provenance.rationale==='string'&&provenance.rationale.trim().length>0
    &&provenance.rationale.length<=2000&&Array.isArray(provenance.clauseIndexes)&&provenance.clauseIndexes.length>0
    &&new Set(provenance.clauseIndexes).size===provenance.clauseIndexes.length&&provenance.clauseIndexes.every(index=>Number.isInteger(index)&&index>=0&&index<clauseCount),
    'EVOLUTION_PROVENANCE_INVALID','Preserve explicit origin and source clauses; AI proposals cannot assert a user or physical fact.');
}
export function requireUnchangedEntityFields(value, existing, path) {
  const code='EVOLUTION_SCOPE_OUTSIDE',message='Copy the existing entity fields unchanged. Apply field edits only as individual typed field changes.';
  assert(same(value.fields,existing.fields),code,message,{diagnostics:[{code,path,objectId:existing.id,message}]});
}
export function requireCandidateInputIds(value, existing, namespace, path) {
  let index=0;
  for(const field of value?.inputFields??[]) {
    if(!(existing?.inputFields??[]).some(item=>item.id===field?.id)) {
      const code='EVOLUTION_REQUEST_INVALID',message=`New input field IDs and their references must use the candidate prefix ${namespace}`;
      assert(isSafeSpaceId(field?.id)&&field.id.startsWith(namespace),code,message,{diagnostics:[{code,path:`${path}/${index}/id`,objectId:value.id,message}]});
    }
    index++;
  }
}
function validateFieldParent(change,index,workset) {
  if(change.kind!=='field'||isSafeSpaceId(change.parentId))return;
  const owner=workset.objects.find(item=>item.kind==='field'&&item.id===change.objectId)?.parentId;
  const message='Field changes require a valid parentId entity ID.'+(isSafeSpaceId(owner)?` The current workset owner is ${owner}; supply that exact parentId for this existing field.`:'');
  assert(false,'EVOLUTION_REQUEST_INVALID',message,{diagnostics:[{code:'EVOLUTION_REQUEST_INVALID',path:`/changes/${index}/parentId`,message}]});
}
function upsert(space,change,existing) {
  if(isFragmentMember(change.kind)){replaceFragmentMember(space,change,existing);return;}
  const value=structuredClone(change.value);
  if(change.kind==='delivery-capabilities'){
    assert(Array.isArray(value)&&value.length>0&&new Set(value).size===value.length&&value.every(isSafeSpaceId)
      &&space.scope.deliveryCapabilityIds.every(id=>value.includes(id)),'EVOLUTION_SCOPE_OUTSIDE','Delivery capability scope can only append explicit declared roots.');
    space.scope.deliveryCapabilityIds=value;return;
  }
  if(change.kind==='default'){space.base.defaults[change.objectId]=value;return;}
  let collection;
  if(change.kind==='field'){
    const entity=space.base.model.entities.find(entity=>entity.id===change.parentId);
    assert(entity,'EVOLUTION_SCOPE_OUTSIDE','The field parent must exist in this candidate.');collection=entity.fields;
  }else if(modelKinds[change.kind])collection=space.base.model[modelKinds[change.kind]]??(space.base.model[modelKinds[change.kind]]=[]);
  else if(spaceKinds[change.kind])collection=spaceKinds[change.kind].reduce((object,part)=>object[part],space);
  assert(Array.isArray(collection)&&plain(value)&&value.id===change.objectId,'EVOLUTION_REQUEST_INVALID','Only declared typed component upserts are admitted.');
  const at=collection.findIndex(item=>item.id===change.objectId);
  if(at<0)collection.push(value);else collection[at]=value;
}
// Widen one record shape in place: the request names each new column once and
// every stored row receives that raw default deterministically, so historical
// fixtures never need a separate model-authored rewrite.
const recordColumnKinds=new Set(['field','fragment-field']);
function recordShapeOf(valueType) {
  let current=valueType;
  for(let depth=0;depth<8&&current?.kind==='list';depth++)current=current.elementType;
  return current?.kind==='record'?current:null;
}
function rawColumnIssue(value,column,terms,path) {
  const type=column?.valueType??{},nullable=column?.nullable===true;
  if(value===null)return nullable?'':`${path} must be a non-null raw value`;
  if(type.kind==='bool')return typeof value==='boolean'?'':`${path} must be a raw boolean`;
  if(type.kind==='text')return typeof value==='string'&&(!column?.nonEmpty||value.length>0)?'':`${path} must be a ${column?.nonEmpty?'non-empty ':''}raw string`;
  if(type.kind==='entityRef')return typeof value==='string'&&value.length>0?'':`${path} must be a non-empty entity reference string`;
  if(type.kind==='integer')return Number.isSafeInteger(value)&&!Object.is(value,-0)?'':`${path} must be a safe integer`;
  if(type.kind==='enum') {
    const domain=terms.find(term=>term?.id===type.enumId);
    return typeof value==='string'&&Array.isArray(domain?.members)&&domain.members.includes(value)?''
      :`${path} must be a declared member of enum ${String(type.enumId)}`;
  }
  if(type.kind==='list') {
    if(!Array.isArray(value))return `${path} must be a raw list`;
    return value.map((item,at)=>rawColumnIssue(item,{valueType:type.elementType,nullable:false,nonEmpty:false},terms,`${path}/${at}`))
      .find(Boolean)??'';
  }
  if(type.kind==='record') {
    if(!plain(value))return `${path} must be a raw record`;
    const fields=Array.isArray(type.fields)?type.fields:[];
    if(Object.keys(value).length!==fields.length||fields.some(field=>!Object.hasOwn(value,field.id)))
      return `${path} must declare exactly the record columns ${fields.map(field=>field.id).join(', ')}`;
    return fields.map(field=>rawColumnIssue(value[field.id],field,terms,`${path}/${field.id}`)).find(Boolean)??'';
  }
  return `${path} must use a declared raw value type`;
}
function recordColumnPlan(space,change,existing,index) {
  if(!recordColumnKinds.has(change.kind)||!existing)return null;
  const path=`/changes/${index}/recordColumnDefaults`;
  const fail=message=>assert(false,'EVOLUTION_REQUEST_INVALID',message,{diagnostics:[{code:'EVOLUTION_REQUEST_INVALID',path,objectId:change.objectId,message}]});
  const declared=Object.hasOwn(change,'recordColumnDefaults');
  const before=recordShapeOf(existing.value?.valueType),after=recordShapeOf(change.value?.valueType);
  if(!before||!after){if(declared)fail('recordColumnDefaults requires an existing record or list-of-record field that still has that shape.');return null;}
  const known=new Set(before.fields.map(field=>field.id)),added=after.fields.filter(field=>!known.has(field.id));
  if(!added.length){if(declared)fail('recordColumnDefaults applies only when the field adds new record columns; an existing column cannot be overwritten.');return null;}
  const defaults=declared?change.recordColumnDefaults:{};
  if(declared&&(!plain(defaults)||!Object.keys(defaults).length))fail('recordColumnDefaults must be a nonempty plain object keyed by new column ID.');
  const byId=new Map(added.map(column=>[column.id,column])),effective=new Map();
  for(const [columnId,value] of Object.entries(defaults)) {
    const column=byId.get(columnId);
    if(!column)fail(`recordColumnDefaults may only set new columns; ${columnId} is not a new column of this field.`);
    if(plain(value)&&typeof value.op==='string')fail(`recordColumnDefaults.${columnId} must be a raw JSON value, not an expression.`);
    const issue=rawColumnIssue(value,column,space.base?.model?.terms??[],`${path}.${columnId}`);
    if(issue)fail(`The raw default for new column ${columnId} does not match its declared type. ${issue}`);
    effective.set(columnId,structuredClone(value));
  }
  for(const column of added)if(!effective.has(column.id)&&column.nullable===true)effective.set(column.id,null);
  return {fieldId:change.objectId,parentId:change.kind==='fragment-field'?change.parentId:null,
    addedColumns:added.map(column=>column.id),effective};
}
function containerRows(value) {
  if(Array.isArray(value))return value.map((row,index)=>({row,path:`/${index}`})).filter(item=>plain(item.row));
  return plain(value)?[{row:value,path:''}]:[];
}
function migrateRecordColumns(space,plans) {
  const migrations=[];
  for(const plan of plans) {
    const {fieldId,parentId,addedColumns,effective}=plan,holders=[];
    const add=(path,value,trajectoryId=null)=>{if(value!==undefined)holders.push({path,value,trajectoryId});};
    if(parentId)add(`/fragments/${parentId}/defaults/${fieldId}`,space.fragments?.find(fragment=>fragment?.id===parentId)?.defaults?.[fieldId]);
    else {
      if(space.base?.defaults&&Object.hasOwn(space.base.defaults,fieldId))add(`/base/defaults/${fieldId}`,space.base.defaults[fieldId]);
      for(const [index,fragment] of (space.fragments??[]).entries())
        if(Object.hasOwn(fragment?.defaults??{},fieldId))add(`/fragments/${index}/defaults/${fieldId}`,fragment.defaults[fieldId]);
    }
    for(const [index,trajectory] of (space.trajectories??[]).entries())
      if(Object.hasOwn(trajectory?.initial?.values??{},fieldId))
        add(`/trajectories/${index}/initial/values/${fieldId}`,trajectory.initial.values[fieldId],trajectory.id);
    for(const [index,scenario] of (space.base?.model?.scenarios??[]).entries())
      if(Object.hasOwn(scenario?.initial?.values??{},fieldId))
        add(`/base/model/scenarios/${index}/initial/values/${fieldId}`,scenario.initial.values[fieldId]);
    const migratedTrajectoryIds=new Set();
    for(const holder of holders)for(const {row,path}of containerRows(holder.value)) {
      const missing=addedColumns.filter(column=>!Object.hasOwn(row,column));
      if(!missing.length)continue;
      const undefinedColumn=missing.find(column=>!effective.has(column));
      assert(!undefinedColumn,'EVOLUTION_REQUEST_INVALID',
        `New column ${undefinedColumn} is not nullable and has no raw default; stored rows cannot be migrated without guessing.`,
        {diagnostics:[{code:'EVOLUTION_REQUEST_INVALID',path:`${holder.path}${path}/${undefinedColumn}`,objectId:fieldId,
          message:`A stored row omits the new non-nullable column ${undefinedColumn}; give that column an explicit raw default in recordColumnDefaults or declare it nullable.`}]});
      for(const column of missing)row[column]=structuredClone(effective.get(column));
      if(holder.trajectoryId)migratedTrajectoryIds.add(holder.trajectoryId);
    }
    if(effective.size||migratedTrajectoryIds.size)
      migrations.push({fieldId,addedColumns:[...addedColumns],migratedTrajectoryIds:[...migratedTrajectoryIds]});
  }
  return migrations.length?migrations:null;
}
function applyChanges(space,changes,before) {
  const level=change=>change.kind==='fragment'?0:['entity','fragment-entity'].includes(change.kind)?1:
    ['field','fragment-field'].includes(change.kind)?2:3;
  // Containers carry the frozen original nested bytes. Apply them first so
  // separately selected members survive regardless of request ordering. Every
  // original hash and frozen slot is checked before this function is called.
  for(const {change,index}of changes.map((change,index)=>({change,index})).sort((a,b)=>level(a.change)-level(b.change)||a.index-b.index))
    try{upsert(space,change,before.get(key(change.kind,change.objectId,change.parentId)));}
    catch(error){if(!error?.code)error=Object.assign(new Error('A drafted native component could not be assembled.'),{code:'EVOLUTION_REQUEST_INVALID'});
      error.diagnostics=error.diagnostics?.length?error.diagnostics:[{code:error.code,path:`/changes/${index}/value`,objectId:change.objectId,message:error.message}];throw error;}
}
// A failing step is identified by its trajectory, step, declared expectation and
// observed status. Only that exact signature can be excused as pre-existing.
const checkSignature=check=>canonicalHash({stepId:check?.stepId??null,expected:check?.expected??null,actualStatus:check?.actualStatus??null});
export function validateStructuralEvolutionSpace(space,options={}) {
  const baselineSpace=options.baselineSpace??null;
  const modifiedTrajectoryIds=options.modifiedTrajectoryIds instanceof Set?options.modifiedTrajectoryIds:new Set(options.modifiedTrajectoryIds??[]);
  const addedTrajectoryIds=options.addedTrajectoryIds instanceof Set?options.addedTrajectoryIds:new Set(options.addedTrajectoryIds??[]);
  const warnings=[];
  const seenWarnings=new Set();
  // A trajectory whose own steps this request rewrote, or which is new, can never
  // inherit a baseline excuse. Only untouched trajectories are compared.
  const comparable=trajectoryId=>Boolean(baselineSpace)&&!addedTrajectoryIds.has(trajectoryId)&&!modifiedTrajectoryIds.has(trajectoryId);
  let baselineFailures=null;
  function preexisting(trajectoryId,check) {
    if(!comparable(trajectoryId))return false;
    if(!baselineFailures) {
      baselineFailures=new Map();
      const domain=buildCandidates(baselineSpace,{maxCandidates:4096}),working=chooseWorkingCandidate(domain,baselineSpace);
      for(const trajectory of baselineSpace.trajectories??[]) {
        let run=null;
        try {run=working?runTrajectory(baselineSpace,working,trajectory.id):null;} catch {run=null;}
        const signatures=new Set((run?.expectations?.checks??[]).filter(item=>item?.passed===false).map(checkSignature));
        baselineFailures.set(trajectory.id,signatures);
      }
    }
    return baselineFailures.get(trajectoryId)?.has(checkSignature(check))??false;
  }
  function downgrade(issue,stepId,check) {
    if(!preexisting(issue.trajectoryId,check))return false;
    const identity=`${issue.trajectoryId}:${stepId}`;
    if(!seenWarnings.has(identity)) {
      seenWarnings.add(identity);
      warnings.push({code:'EVOLUTION_PREEXISTING_TRAJECTORY_FAILURE',trajectoryId:issue.trajectoryId,stepId,
        message:`Trajectory ${issue.trajectoryId} step ${stepId} already failed identically in the baseline Space; this request neither rewrote that step nor introduced the failure.`});
    }
    return true;
  }
  const gate=validateCompiledSpace(space,{includeComponentDiagnostics:true});
  const diagnostics=gate.diagnostics.map(issue=>{
    if(issue.code!=='DRAFT_SPACE_INVALID')return issue;
    // Schema diagnostics may identify a nested step or input instead of its planned component.
    const trajectoryPath=issue.path?.match(/^\/trajectories\/(\d+)(?:\/|$)/u);
    const trajectoryId=trajectoryPath&&space.trajectories?.[Number(trajectoryPath[1])]?.id;
    if(isSafeSpaceId(trajectoryId))return {...issue,trajectoryId};
    const inputPath=issue.path?.match(/^\/base\/model\/actions\/(\d+)\/inputFields(?:\/|$)/u);
    const actionId=inputPath&&space.base?.model?.actions?.[Number(inputPath[1])]?.id;
    return isSafeSpaceId(actionId)?{...issue,actionId}:issue;
  }).filter(issue=>issue.code!=='DRAFT_TRAJECTORY_EXPECTATION_FAILED'
    ||!downgrade(issue,issue.stepId??issue.objectId,issue.expectation));
  if(diagnostics.length)return {valid:false,diagnostics,warnings};
  const domain=buildCandidates(space,{maxCandidates:4096}),working=chooseWorkingCandidate(domain,space);
  if(!working)diagnostics.push({code:'EVOLUTION_CANDIDATE_INVALID',message:'The current assignment must remain materializable.'});
  if(working)for(const trajectory of space.trajectories){
    const run=runTrajectory(space,working,trajectory.id);
    if(run.expectations?.status!=='failed')continue;
    const failed=(run.expectations.checks??[]).filter(check=>check?.passed===false);
    const checks=failed.filter(check=>!downgrade({trajectoryId:trajectory.id},check.stepId,check));
    if(checks.length)diagnostics.push({code:'EVOLUTION_EXPECTATION_FAILED',trajectoryId:trajectory.id,checks});
  }
  return {valid:diagnostics.length===0,diagnostics,warnings};
}
function build(space,request) {
  assert(closed(request,['candidateId','expectedWorking','targets','source','changes'])&&Array.isArray(request.changes)&&request.changes.length>0&&request.changes.length<=64
    &&Buffer.byteLength(JSON.stringify(request))<=512*1024,'EVOLUTION_REQUEST_INVALID','Use the closed bounded structural request.');
  const workset=structuralEvolutionWorkset(space,request),before=inventory(space),next=structuredClone(space),parts=appendSource(next,request.source,request.candidateId);
  const selected=new Set(request.targets.map(target=>key(target.kind,target.id,target.parentId))),seen=new Set(),ids=new Set(),newIds=new Set();
  const addedTrajectoryIds=new Set(),modifiedTrajectoryIds=new Set(),columnPlans=[];
  const namespace=`evolution.${request.candidateId}.`;
  for(const [index,change]of request.changes.entries()) {
    const optional=change.kind==='field'||isFragmentMember(change.kind)?['parentId']:[];
    if(recordColumnKinds.has(change.kind))optional.push('recordColumnDefaults');
    assert(closed(change,['id','kind','objectId','expectedObjectHash','value','provenance'],optional)
      &&isSafeSpaceId(change.id)&&isSafeSpaceId(change.objectId)&&!ids.has(change.id)&&!seen.has(key(change.kind,change.objectId,change.parentId))
      &&(modelKinds[change.kind]||spaceKinds[change.kind]||fragmentKinds.has(change.kind)||['field','default','delivery-capabilities'].includes(change.kind)),
      'EVOLUTION_REQUEST_INVALID','Changes must be unique, closed typed upserts.');
    ids.add(change.id);seen.add(key(change.kind,change.objectId,change.parentId));validateProvenance(change.provenance,parts.length);
    if(isFragmentMember(change.kind))assert(isSafeSpaceId(change.parentId),'EVOLUTION_REQUEST_INVALID','Fragment member changes require their exact parentId.');
    const existing=before.get(key(change.kind,change.objectId,change.parentId));
    if(isFragmentMember(change.kind))assert(existing,'EVOLUTION_SCOPE_OUTSIDE','Only an individually selected existing fragment member can be replaced.');
    if(existing){
      assert(selected.has(key(change.kind,change.objectId,change.parentId)),'EVOLUTION_SCOPE_OUTSIDE','Read-only dependencies require their own explicit selection before a write.');
      assert(change.expectedObjectHash===canonicalHash(existing.value),'EVOLUTION_OBJECT_STALE','The component hash differs from the current object.');
      validateFieldParent(change,index,workset);
      if(change.kind==='field')assert(change.parentId===existing.parentId,'EVOLUTION_SCOPE_OUTSIDE','An existing field cannot move to another entity.');
      if(['entity','fragment-entity'].includes(change.kind))requireUnchangedEntityFields(change.value,existing.value,`/changes/${index}/value/fields`);
      if(isFragmentMember(change.kind)&&change.kind!=='fragment-default')assert(plain(change.value)&&change.value.id===change.objectId,
        'EVOLUTION_REQUEST_INVALID','A fragment member replacement must preserve its native identity.');
      if(change.kind==='fragment')for(const slot of ['model','defaults','slots','capabilities','policyFacts'])assert(same(change.value[slot],existing.value[slot]),
        'EVOLUTION_SCOPE_OUTSIDE','Existing fragment contents require a separately scoped operation; a container cannot overwrite nested canonical objects.');
      for(const slot of ['inputFields'])if(Array.isArray(existing.value?.[slot]))assert(existing.value[slot].every(item=>(change.value?.[slot]??[]).some(value=>value.id===item.id)),
        'EVOLUTION_SCOPE_OUTSIDE','Existing nested component identities cannot be deleted.');
      const columnPlan=recordColumnPlan(space,change,existing,index);
      if(columnPlan)columnPlans.push(columnPlan);
    }else{
      assert(change.expectedObjectHash===null&&change.objectId.startsWith(namespace),'EVOLUTION_SCOPE_OUTSIDE','New objects need fresh candidate names and a null prior hash.');
      validateFieldParent(change,index,workset);
      // A default shares the identity of its field, but cannot create a hidden overwrite of another kind.
      assert(change.kind==='default'||![...before.values()].some(entry=>entry.id===change.objectId),'EVOLUTION_SCOPE_OUTSIDE','New object identities must be globally fresh.');
      newIds.add(change.objectId);
      if(change.kind==='entity')assert((change.value.fields??[]).every(field=>isSafeSpaceId(field?.id)&&field.id.startsWith(namespace)),
        'EVOLUTION_REQUEST_INVALID','Nested entity fields need declared fresh IDs.');
      if(change.kind==='fragment'){
        const nested=[...Object.values(change.value.model??{}).flatMap(values=>Array.isArray(values)?values:[]),
          ...(change.value.capabilities??[]),...(change.value.policyFacts??[])];
        assert(nested.every(object=>object.id?.startsWith(namespace))&&Object.keys(change.value.defaults??{}).every(id=>id.startsWith(namespace)),
          'EVOLUTION_SCOPE_OUTSIDE','New fragment contents must use fresh candidate identities.');
      }
      assert(!Object.hasOwn(change,'recordColumnDefaults'),'EVOLUTION_REQUEST_INVALID',
        'A new field has no stored rows; omit recordColumnDefaults.',{diagnostics:[{code:'EVOLUTION_REQUEST_INVALID',
          path:`/changes/${index}/recordColumnDefaults`,objectId:change.objectId,message:'A new field has no stored rows to migrate.'}]});
    }
    requireCandidateInputIds(change.value,existing?.value,namespace,`/changes/${index}/value/inputFields`);
    if(change.kind==='trajectory') {
      if(!existing)addedTrajectoryIds.add(change.objectId);
      else if(!same(change.value?.steps,existing.value?.steps))modifiedTrajectoryIds.add(change.objectId);
    }
  }
  applyChanges(next,request.changes,before);
  // Widen the stored record rows only after the typed field upsert landed.
  const migrations=migrateRecordColumns(next,columnPlans);
  // Bind feedback only to the directly changed semantic object named by its
  // own exact source interpretation. History archives never supply authority.
  const changedObjects=inventory(next),feedbackSourceId=`source.evolution.${request.candidateId}`;
  for(const change of request.changes) {
    const object=changedObjects.get(key(change.kind,change.objectId,change.parentId))?.value;
    if(Array.isArray(object?.sourceRefs)&&change.provenance.clauseIndexes.some(index=>
      request.source.interpretations[index].objectRefs.includes(change.objectId)))
      object.sourceRefs=[...new Set([...object.sourceRefs,feedbackSourceId])];
  }
  const after=inventory(next),knownIds=new Set([...after.values()].map(entry=>entry.id));
  for(const [sourceIndex,interpretation]of request.source.interpretations.entries())for(const [refIndex,objectId]of interpretation.objectRefs.entries())
    assert(knownIds.has(objectId),'EVOLUTION_SOURCE_INVALID','Every source interpretation must reference a real resulting component.',{
      diagnostics:[{code:'EVOLUTION_SOURCE_INVALID',path:`/source/interpretations/${sourceIndex}/objectRefs/${refIndex}`,sourceIndex,objectId,
        message:'Reference an exact declared resulting component ID.'}]});
  const valid=validateStructuralEvolutionSpace(next,{baselineSpace:space,modifiedTrajectoryIds,addedTrajectoryIds});
  assert(valid.valid,'EVOLUTION_VALIDATION_FAILED','The structural proposal failed native schema, candidate or trajectory checks.',{diagnostics:valid.diagnostics});
  const oldIndex=nativeIndex(space),nextIndex=nativeIndex(next),allowed=new Set([...request.targets.map(target=>target.id),...newIds]);
  const reachable=new Set(request.targets.map(target=>target.id));let changed=true;
  while(changed){changed=false;for(const edge of nextIndex.edges)if(allowed.has(edge.from)&&allowed.has(edge.to)){
    if(reachable.has(edge.from)&&!reachable.has(edge.to)){reachable.add(edge.to);changed=true;}
    if(reachable.has(edge.to)&&!reachable.has(edge.from)){reachable.add(edge.from);changed=true;}
  }}
  for(const id of newIds)assert(reachable.has(id),'EVOLUTION_NEW_OBJECT_UNBOUND','New objects must attach to a selected component through typed dependencies.');
  const changedIds=[...new Set(request.changes.map(change=>change.objectId))];
  const graph={nodes:nextIndex.nodes,edges:[...oldIndex.edges,...nextIndex.edges]};
  const impact={...reverseDependencyClosure(graph,changedIds),...(migrations?{migrations}:{})};
  return {space:next,workset,impact,warnings:valid.warnings,changes:request.changes.map(change=>({id:change.id,kind:change.kind,objectId:change.objectId,
    ...(isFragmentMember(change.kind)?{parentId:change.parentId}:{}),
    beforeHash:before.has(key(change.kind,change.objectId,change.parentId))?canonicalHash(before.get(key(change.kind,change.objectId,change.parentId)).value):null,
    afterHash:canonicalHash(after.get(key(change.kind,change.objectId,change.parentId)).value),provenance:{...structuredClone(change.provenance),
      sourceSpans:change.provenance.clauseIndexes.map(index=>{
        const clause=next.sourceLedger.clauses.find(item=>item.id===`clause.evolution.${request.candidateId}.${index}`);
        return {sourceId:clause.sourceIds[0],clauseId:clause.id,start:clause.start,end:clause.end,text:clause.text};
      })}}))};
}
// These helpers inspect a private clone only; neither creates a candidate seal.
export function validateStructuralEvolutionRequest(space,request){return build(space,request);}
export function structuralEvolutionResultingObjects(space,changes) {
  const next=structuredClone(space),before=inventory(space);
  applyChanges(next,changes,before);
  return [...inventory(next).values()].map(entry=>({...structuralTargetIdentity(entry),label:entry.value?.name??entry.value?.title??entry.id}));
}
export function prepareStructuralEvolution(projectDir,request){return prepareEvolutionCandidate(projectDir,'structural',request,build);}
export function adoptStructuralEvolution(projectDir,body,options){return adoptEvolutionCandidate(projectDir,'structural',body,options,build);}
export function previewStructuralEvolution(projectDir,body,options){return previewEvolutionCandidate(projectDir,'structural',body,build,options);}
