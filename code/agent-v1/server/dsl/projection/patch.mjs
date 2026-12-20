// Restricted semantic patch for projected DSL candidates.
//
// A Requirement IR projection cannot deterministically turn natural-language rules or
// acceptance statements into executable semantics. This module is the only sanctioned way
// for a model or a human to narrow that gap on a shadow/fixture projection:
//   - the operation set is closed (PATCH_OPS);
//   - every value is validated deterministically with the same contracts the compiler uses;
//   - addRule only maps a candidate; mountBusinessGuard explicitly assembles a registered
//     finite business slot before independent review/adoption;
//   - every derived hash/pin is recomputed by sealing the patched candidate, then re-verified
//     with the strict projectionFixtureTrust gate;
//   - any invalid patch rejects the whole batch (no partially patched candidate is returned);
//   - the module never writes to disk and never mutates the base candidate: the caller saves
//     the returned candidate as a new revision.
//
// This is not an adoption path: fixture trust still has authority 'fixture_policy' and
// `formalPolicyAdopted` stays false downstream.
import {hash} from '../hash.mjs';
import {ID_PATTERN, collectIdentities, validateCandidate} from '../schema.mjs';
import {validateExpression} from '../expressions.mjs';
import {compileRequirements} from '../compile.mjs';
import {EXECUTION_COMMAND_IDS, projectionFixtureTrust, sealPatchedProjection} from './requirement-domain.mjs';
import {activeRequirements, buildProjectionCoverage} from './coverage.mjs';
import {mountBusinessGuard,refreshCommitment} from './business-guards.mjs';
import {compileAcceptance} from '../acceptance.mjs';
import {deriveContracts} from '../contracts.mjs';
import {fixtureFeedbackSource,isFixtureFeedbackSource} from './fixture-feedback.mjs';

export const PATCH_SCHEMA='aisep-projection-patch/1';
export const PATCH_OPS=Object.freeze(['addRule','setRuleCondition','bindAcceptanceGap','mountBusinessGuard','setAcceptanceAssertions','addAcceptanceScenario','recordFixtureFeedback']);
export const PATCH_LIMIT=32;
const ID_RE=new RegExp(ID_PATTERN);
const ITEM_KEYS=Object.freeze(['op','target','value','reason','sourceRefs']);
const VALUE_KEYS=Object.freeze({
 addRule:['id','commandId','condition','denyReasonCode','requirementId','ruleIndex'],
 setRuleCondition:['ruleId','condition'],
 bindAcceptanceGap:['requirementId','gapKind','specId'],
 mountBusinessGuard:['slotId','ruleId'],
 setAcceptanceAssertions:['specId','assertions'],
 addAcceptanceScenario:['scenario','specs'],
 recordFixtureFeedback:['id','version','text'],
});

const asList=value=>Array.isArray(value)?value:[];
const isPlainObject=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const ownKeys=(value,allowed)=>isPlainObject(value)&&Object.keys(value).every(key=>allowed.includes(key));
const isSafeInteger=value=>Number.isSafeInteger(value)&&!Object.is(value,-0);

function patchIssue(code,message,index,{objectId=''}={}){
 return {code,severity:'error',category:'invalid',objectId,path:`/patches/${index}`,sourceRefs:[],relatedIds:[],message,index};
}
function reject(index,patch,code,message,objectId=''){const result=rejection(index,patch,code,message,objectId);return rejectedPatch(result.diagnostics,result.rejected);}
function rejectedPatch(diagnostics,rejected){
 const list=Array.isArray(rejected)&&rejected.length?rejected:asList(diagnostics).map(item=>({index:Number.isSafeInteger(item?.index)?item.index:-1,op:null,code:item?.code??'PATCH_INVALID',message:item?.message??''}));
 return {schema:PATCH_SCHEMA,candidate:null,applied:[],diagnostics,rejected:list,coveragePreview:null,trust:null,readiness:'blocked'};
}
function rejection(index,patch,code,message,objectId=''){
 return {diagnostics:[patchIssue(code,message,index,{objectId})],rejected:[{index,op:typeof patch?.op==='string'?patch.op:null,code,message}]};
}
function parseRequirementIr(requirementIrRaw){
 if(isPlainObject(requirementIrRaw))return requirementIrRaw;
 try{
  if(Buffer.isBuffer(requirementIrRaw)||requirementIrRaw instanceof Uint8Array)return JSON.parse(Buffer.from(requirementIrRaw).toString('utf8'));
  if(typeof requirementIrRaw==='string')return JSON.parse(requirementIrRaw);
 }catch{return null;}
 return null;
}

/** Expression field dependencies, mirroring the compiler's guard analysis. */
function expressionDependencies(expression){
 const ids=[],stack=[expression];
 while(stack.length){const node=stack.pop();if(!node||typeof node!=='object')continue;
  if(node.op==='field')ids.push(node.id);
  if(node.op==='hasRole')ids.push(node.roleId);
  if(node.valueType?.enumId)ids.push(node.valueType.enumId);
  if(node.valueType?.entityId)ids.push(node.valueType.entityId);
  for(const key of ['arg','left','right'])if(node[key])stack.push(node[key]);
  stack.push(...asList(node.args),...asList(node.options));
 }
 return ids;
}

function validateCondition(condition,command,domain){
 const checked=validateExpression(condition,{symbols:domain.symbols});
 if(checked.diagnostics.length){
  const unknown=checked.diagnostics.some(item=>item.code==='SYMBOL_UNKNOWN');
  const message=checked.diagnostics.map(item=>item.message).filter(Boolean).join('; ')||'Guard expression is invalid';
  return {ok:false,code:unknown?'PATCH_REF_UNRESOLVED':'PATCH_VALUE_INVALID',message};
 }
 if(checked.type?.baseType?.kind!=='bool')return {ok:false,code:'PATCH_VALUE_INVALID',message:'Guard condition must have boolean type'};
 const declared=new Set([...asList(command.inputFields),...asList(command.readFields)]);
 const symbols=new Map(asList(domain.symbols).map(symbol=>[symbol.id,symbol]));
 for(const id of expressionDependencies(condition)){
  const symbol=symbols.get(id);
  if(symbol?.kind==='field'&&!declared.has(id))return {ok:false,code:'PATCH_VALUE_INVALID',message:`Guard reads field outside the declared command input/read set: ${id}`};
 }
 return {ok:true};
}

function validateRuleSources(sourceRefs,domain){
 const sources=new Map(asList(domain.sources).map(source=>[source.id,source]));
 const resolved=[];
 for(const id of asList(sourceRefs)){
  const source=sources.get(id);
  if(!source||!((source.kind==='user_stated'&&/^source\.r\d+\.p\d+$/.test(id))||isFixtureFeedbackSource(source))){
   return {ok:false,code:'PATCH_REF_UNRESOLVED',message:`Rule source reference must resolve to a frozen requirement or explicitly synthetic fixture feedback source: ${String(id)}`};
  }
  if(!resolved.includes(id))resolved.push(id);
 }
 if(!resolved.length)return {ok:false,code:'PATCH_REF_UNRESOLVED',message:'A projected rule requires at least one IR-derived sourceRefs entry'};
 return {ok:true,value:resolved};
}

function writeRuleSummary(working,baseCandidate,applied){
 const previous=working.domain.annotations?.projection?.patch;
 const projectedRuleIds=asList(working.domain.rules).filter(rule=>rule?.annotations?.projectedRule===true&&typeof rule.annotations.requirementId==='string').map(rule=>rule.id).sort();
 const acceptanceSpecIds=[...new Set(asList(working.domain.nodes).flatMap(node=>asList(node?.annotations?.projectedAcceptanceSpecIds)))].sort();
 const summary={
  schema:PATCH_SCHEMA,
  rounds:(Number(previous?.rounds)||0)+1,
  patchCount:applied.length,
  totalPatchCount:(Number(previous?.totalPatchCount)||0)+applied.length,
  ops:[...new Set(applied.map(item=>item.op))].sort(),
  projectedRuleIds,
  acceptanceSpecIds,
  baseCandidateHash:hash(baseCandidate),
 };
 working.domain.annotations={...working.domain.annotations,projection:{...working.domain.annotations.projection,patch:summary}};
 return summary;
}

/**
 * Apply a closed batch of semantic patches to a sealed projected candidate.
 *
 * @param {object} baseCandidate sealed projection candidate (as returned by projectRequirementIR)
 * @param {object[]} patches restricted patch operations (maximum 32)
 * @param {object} options
 * @param {string} options.frozenHash frozen Requirement IR content hash the base candidate pins
 * @param {Buffer|string|object} [options.requirementIrRaw] frozen IR bytes (validated against provenance)
 * @param {object} [options.profileConfig] registered template profile configuration
 * @returns {{schema:string,candidate:object|null,applied:object[],diagnostics:object[],rejected:object[],coveragePreview:object|null,trust:object|null,readiness:string}}
 */
export function applySemanticPatch(baseCandidate,patches,{frozenHash,requirementIrRaw,profileConfig}={}){
 // 1. The base must be a sealed projection candidate: strict trust re-derivation also proves
 //    that all current pins/decisions were derived, not authored.
 try{projectionFixtureTrust(baseCandidate,{requirementIrRaw,frozenHash,profileConfig});}
 catch(error){return rejectedPatch([patchIssue(typeof error?.code==='string'?error.code:'PROJECTION_TRUST_INVALID',error?.message??String(error),-1)],[]);}
 // 2. Batch envelope is closed and bounded.
 if(!Array.isArray(patches))return rejectedPatch([patchIssue('PATCH_VALUE_INVALID','patches must be a JSON array',-1)],[]);
 if(patches.length===0)return rejectedPatch([patchIssue('PATCH_VALUE_INVALID','at least one patch operation is required',-1)],[]);
 if(patches.length>PATCH_LIMIT)return rejectedPatch([patchIssue('PATCH_LIMIT',`A patch batch is limited to ${PATCH_LIMIT} operations; received ${patches.length}`,-1)],[]);
 const ir=parseRequirementIr(requirementIrRaw);
 const active=new Map(activeRequirements(ir??{}).map(requirement=>[requirement.id,requirement]));
 const working=structuredClone(baseCandidate);
 const domain=working.domain;
 const acceptance=working.acceptance;
 const symbols=new Map(asList(domain.symbols).map(symbol=>[symbol.id,symbol]));
 const commands=new Map(asList(domain.symbols).filter(symbol=>symbol?.kind==='command').map(symbol=>[symbol.id,symbol]));
 const nodesByRequirement=new Map(asList(domain.nodes).filter(node=>typeof node?.annotations?.requirementId==='string').map(node=>[node.annotations.requirementId,node]));
 const specsById=new Map(asList(acceptance.specs).map(spec=>[spec.id,spec]));
 const scenariosById=new Map(asList(acceptance.scenarios).map(scenario=>[scenario.id,scenario]));
 const identities=new Set(collectIdentities(working).map(({object})=>object?.id));
 for(const rule of asList(domain.rules))identities.add(rule.id);
 const applied=[];
 // 3. Apply operations sequentially on the clone; fail fast so no partial candidate escapes.
 for(const [index,patch] of patches.entries()){
  if(!ownKeys(patch,ITEM_KEYS))return reject(index,patch,'PATCH_FIELD_UNKNOWN','Patch items accept only op/target/value/reason/sourceRefs');
  if(typeof patch.reason!=='string'||!patch.reason.trim()||patch.reason.length>1024)return reject(index,patch,'PATCH_VALUE_INVALID','Every patch requires a bounded nonempty reason');
  if(patch.target!==undefined&&(typeof patch.target!=='string'||!patch.target||patch.target.length>256))return reject(index,patch,'PATCH_VALUE_INVALID','Patch target must be a bounded nonempty string');
  if(patch.sourceRefs!==undefined&&(!Array.isArray(patch.sourceRefs)||patch.sourceRefs.some(ref=>typeof ref!=='string')))return reject(index,patch,'PATCH_VALUE_INVALID','Patch sourceRefs must be an array of source ids');
  if(!PATCH_OPS.includes(patch.op))return reject(index,patch,'PATCH_OP_UNKNOWN',`Unknown patch operation: ${String(patch.op)}`);
  if(!isPlainObject(patch.value))return reject(index,patch,'PATCH_VALUE_INVALID','Patch value must be an object');
  if(!ownKeys(patch.value,VALUE_KEYS[patch.op]))return reject(index,patch,'PATCH_FIELD_UNKNOWN',`Patch ${patch.op} value accepts only ${VALUE_KEYS[patch.op].join('/')}`);
  const reason=patch.reason.trim();
  if(patch.op==='recordFixtureFeedback'){
   let source;
   try{source=fixtureFeedbackSource(patch.value);}catch(error){return reject(index,patch,'PATCH_VALUE_INVALID',error.message);}
   if(identities.has(source.id))return reject(index,patch,'PATCH_DUPLICATE_ID','Feedback identity already exists');
   domain.sources.push(source);identities.add(source.id);
   applied.push({index,op:patch.op,sourceId:source.id,authority:'fixture_only'});
   continue;
  }
  if(patch.op==='addRule'){
   const value=patch.value;
   if(typeof value.commandId!=='string'||!EXECUTION_COMMAND_IDS.includes(value.commandId))return reject(index,patch,'PATCH_VALUE_INVALID','addRule commandId must be the registered quotation execution command');
   const command=commands.get(value.commandId);
   if(!command)return reject(index,patch,'PATCH_TARGET_UNKNOWN',`Unknown command: ${value.commandId}`);
   if(typeof value.requirementId!=='string'||!value.requirementId)return reject(index,patch,'PATCH_VALUE_INVALID','addRule requires a requirementId');
   const requirement=active.get(value.requirementId);
   const node=nodesByRequirement.get(value.requirementId);
   if((ir&&!requirement)||!node)return reject(index,patch,'PATCH_TARGET_UNKNOWN',`Unknown active requirement: ${value.requirementId}`);
   if(!isSafeInteger(value.ruleIndex)||value.ruleIndex<0)return reject(index,patch,'PATCH_VALUE_INVALID','addRule ruleIndex must be a nonnegative integer');
   if(requirement&&value.ruleIndex>=asList(requirement.rules).length)return reject(index,patch,'PATCH_VALUE_INVALID',`ruleIndex ${value.ruleIndex} does not exist on ${value.requirementId}`);
   if(asList(domain.rules).some(rule=>rule?.annotations?.projectedRule===true&&rule.annotations.requirementId===value.requirementId&&rule.annotations.ruleIndex===value.ruleIndex))return reject(index,patch,'PATCH_DUPLICATE_ID',`Requirement rule ${value.requirementId}[${value.ruleIndex}] already has a projected rule`);
   const conditionCheck=validateCondition(value.condition,command,domain);
   if(!conditionCheck.ok)return reject(index,patch,conditionCheck.code,conditionCheck.message);
   if(typeof value.denyReasonCode!=='string'||!value.denyReasonCode.trim()||value.denyReasonCode.length>200)return reject(index,patch,'PATCH_VALUE_INVALID','addRule denyReasonCode must be a bounded nonempty string');
   const ruleId=value.id===undefined?`rule.projected.${value.requirementId.replaceAll('-','_')}.${value.ruleIndex+1}`:value.id;
   if(typeof ruleId!=='string'||!ID_RE.test(ruleId))return reject(index,patch,'PATCH_VALUE_INVALID','addRule id must match the registered object id pattern');
   if(identities.has(ruleId))return reject(index,patch,'PATCH_DUPLICATE_ID',`Patch rule id is not globally unique: ${ruleId}`);
   const sourceCheck=validateRuleSources(patch.sourceRefs??node.sourceRefs,domain);
   if(!sourceCheck.ok)return reject(index,patch,sourceCheck.code,sourceCheck.message);
   const rule={id:ruleId,revision:1,commandId:value.commandId,condition:structuredClone(value.condition),denyReasonCode:value.denyReasonCode.trim(),sourceRefs:[...sourceCheck.value],annotations:{requirementId:value.requirementId,ruleIndex:value.ruleIndex,projectedRule:true,patchReason:reason,sourceRefs:[...sourceCheck.value]}};
   domain.rules.push(rule);
   identities.add(ruleId);
   applied.push({index,op:'addRule',ruleId,requirementId:value.requirementId,ruleIndex:value.ruleIndex});
   continue;
  }
  if(patch.op==='setRuleCondition'){
   const value=patch.value;
   const ruleId=typeof value.ruleId==='string'?value.ruleId:patch.target;
   if(typeof ruleId!=='string'||!ruleId)return reject(index,patch,'PATCH_TARGET_UNKNOWN','setRuleCondition requires a ruleId');
   const rule=asList(domain.rules).find(item=>item.id===ruleId);
   if(!rule)return reject(index,patch,'PATCH_TARGET_UNKNOWN',`Unknown rule: ${ruleId}`);
   if(rule.annotations?.projectedRule!==true)return reject(index,patch,'PATCH_TARGET_NOT_PATCHABLE',`Only projected rules are patchable; engine guards are immutable in a patch: ${ruleId}`);
   const command=commands.get(rule.commandId);
   if(!command)return reject(index,patch,'PATCH_TARGET_UNKNOWN',`Projected rule command is not registered: ${rule.commandId}`);
   const conditionCheck=validateCondition(value.condition,command,domain);
   if(!conditionCheck.ok)return reject(index,patch,conditionCheck.code,conditionCheck.message);
   const updatedSources=validateRuleSources(patch.sourceRefs??rule.sourceRefs,domain);
   if(!updatedSources.ok)return reject(index,patch,updatedSources.code,updatedSources.message);
   rule.condition=structuredClone(value.condition);
   rule.sourceRefs=[...updatedSources.value];
   rule.annotations={...rule.annotations,sourceRefs:[...updatedSources.value],patchReason:reason,lastPatchOp:'setRuleCondition'};
   applied.push({index,op:'setRuleCondition',ruleId});
   continue;
  }
  if(patch.op==='mountBusinessGuard'){
   try{const mount=mountBusinessGuard(working,patch.value);applied.push({index,op:patch.op,...mount});}
   catch(error){return reject(index,patch,error.code??'PATCH_VALUE_INVALID',error.message);}
   continue;
  }
  if(patch.op==='setAcceptanceAssertions'){
   const spec=specsById.get(patch.value.specId);
   if(!spec||!Array.isArray(patch.value.assertions)||!patch.value.assertions.length)return reject(index,patch,'PATCH_VALUE_INVALID','Exact existing spec and independently authored assertions are required');
   const sourceCheck=validateRuleSources(patch.sourceRefs,domain);
   if(!sourceCheck.ok)return reject(index,patch,sourceCheck.code,sourceCheck.message);
   spec.assertions=structuredClone(patch.value.assertions);
   spec.oracle.sourceRefs=[...sourceCheck.value];
   spec.oracle.expectedHash=hash(spec.assertions);
   applied.push({index,op:patch.op,specId:spec.id});
   continue;
  }
  if(patch.op==='addAcceptanceScenario'){
   const {scenario,specs}=patch.value;
   const sourceCheck=validateRuleSources(patch.sourceRefs,domain);
   if(!sourceCheck.ok)return reject(index,patch,sourceCheck.code,sourceCheck.message);
   if(!isPlainObject(scenario)||!Array.isArray(specs)||!specs.length||!asList(scenario.steps).length||identities.has(scenario.id))return reject(index,patch,'PATCH_VALUE_INVALID','A new scenario and nonempty independently authored specs are required');
   if(asList(scenario.steps).some(step=>step.action?.commandId!=='quote.convert'||step.action.uncompiledText!==undefined))return reject(index,patch,'PATCH_VALUE_INVALID','Scenario actions must use the registered quotation command');
   const ids=[scenario.id,...scenario.steps.map(s=>s.id),...specs.flatMap(s=>[s.id,...asList(s.assertions).map(a=>a.id)])];
   if(ids.some(id=>typeof id!=='string'||!ID_RE.test(id)||identities.has(id))||new Set(ids).size!==ids.length)return reject(index,patch,'PATCH_DUPLICATE_ID','Scenario identities must be globally unique');
   if(specs.some(s=>s.scenarioId!==scenario.id||!scenario.steps.some(step=>step.id===s.stepId&&step.expectationIds?.includes(s.id))||!isPlainObject(s.oracle)||!Array.isArray(s.assertions)||!s.assertions.length))return reject(index,patch,'PATCH_VALUE_INVALID','Every spec must bind an explicit scenario step and independent assertions');
   const added=specs.map(s=>({...structuredClone(s),oracle:{...structuredClone(s.oracle),sourceRefs:[...sourceCheck.value],decisionRefs:[...asList(domain.decisions).map(d=>d.id)],expectedHash:hash(s.assertions)}}));
   acceptance.scenarios.push({...structuredClone(scenario),sourceRefs:[...sourceCheck.value]});
   acceptance.specs.push(...added);
   ids.forEach(id=>identities.add(id));
   added.forEach(s=>specsById.set(s.id,s));scenariosById.set(scenario.id,acceptance.scenarios.at(-1));
   refreshCommitment(working);
   applied.push({index,op:patch.op,scenarioId:scenario.id,specIds:added.map(s=>s.id)});
   continue;
  }
  // bindAcceptanceGap
  const value=patch.value;
  if(value.gapKind!=='acceptance')return reject(index,patch,'PATCH_VALUE_INVALID',"bindAcceptanceGap gapKind must be 'acceptance'");
  if(typeof value.requirementId!=='string'||!value.requirementId)return reject(index,patch,'PATCH_VALUE_INVALID','bindAcceptanceGap requires a requirementId');
  const node=nodesByRequirement.get(value.requirementId);
  if((ir&&!active.has(value.requirementId))||!node)return reject(index,patch,'PATCH_TARGET_UNKNOWN',`Unknown active requirement node: ${value.requirementId}`);
  const specId=typeof value.specId==='string'?value.specId:patch.target;
  const spec=typeof specId==='string'?specsById.get(specId):undefined;
  if(!spec)return reject(index,patch,'PATCH_TARGET_UNKNOWN',`Unknown acceptance spec: ${String(value.specId)}`);
  for(const ref of asList(spec.coverageRefs))if(!identities.has(ref))return reject(index,patch,'PATCH_REF_UNRESOLVED',`Existing acceptance coverage reference does not resolve: ${String(ref)}`);
  const scenario=typeof spec.scenarioId==='string'?scenariosById.get(spec.scenarioId):undefined;
  if(!scenario)return reject(index,patch,'PATCH_TARGET_UNKNOWN',`Acceptance spec scenario does not resolve: ${String(spec.scenarioId)}`);
  if(!asList(spec.coverageRefs).includes(node.id))spec.coverageRefs=[...asList(spec.coverageRefs),node.id];
  if(!asList(node.scenarioIds).includes(scenario.id))node.scenarioIds=[...asList(node.scenarioIds),scenario.id];
  const previousBindings=asList(node.annotations?.projectedAcceptance);
  node.annotations={...node.annotations,projectedAcceptance:[...previousBindings.filter(binding=>binding.specId!==specId),{specId,requirementId:value.requirementId,scenarioId:scenario.id,patchReason:reason}].sort((a,b)=>a.specId<b.specId?-1:a.specId>b.specId?1:0),projectedAcceptanceSpecIds:[...new Set([...asList(node.annotations?.projectedAcceptanceSpecIds),specId])].sort()};
  applied.push({index,op:'bindAcceptanceGap',requirementId:value.requirementId,specId,nodeId:node.id});
 }
 // 4. Re-seal every derived hash/pin and re-run the strict trust gate.
 const summary=writeRuleSummary(working,baseCandidate,applied);
 let sealed;
 try{sealed=sealPatchedProjection(working,{frozenHash,profileConfig,requirementIrRaw});}
 catch(error){return rejectedPatch([patchIssue('PATCH_SEAL_FAILED',error?.message??String(error),-1)],[]);}
 const candidateDiagnostics=validateCandidate(sealed);
 if(candidateDiagnostics.length)return rejectedPatch(candidateDiagnostics.map(item=>({...item,index:-1})),[]);
 let trust;
 try{trust=projectionFixtureTrust(sealed,{requirementIrRaw,frozenHash,profileConfig});}
 catch(error){return rejectedPatch([patchIssue(typeof error?.code==='string'?error.code:'PATCH_SEAL_FAILED',error?.message??String(error),-1)],[]);}
 if(['setAcceptanceAssertions','addAcceptanceScenario'].some(op=>applied.some(item=>item.op===op))){
  const {commandContracts}=deriveContracts(sealed.domain,sealed.bindings,{scope:trust.scope,baseline:trust.baseline,decisionStore:new Map(trust.decisions.map(decision=>[decision.id,decision])),capabilities:new Map(trust.capabilities),versions:trust.versions,bundle:sealed.bundle});
  const checked=compileAcceptance(sealed.acceptance,commandContracts,{observers:sealed.bindings.observers,sources:sealed.domain.sources,decisionStore:new Map(trust.decisions.map(decision=>[decision.id,decision]))});
  if(checked.diagnostics.some(item=>item.severity==='error'))return rejectedPatch(checked.diagnostics,[]);
 }
 // 5. Preview coverage from the patched candidate (read-only; the caller decides persistence).
 let coveragePreview=null;
 let readiness='unknown';
 if(ir){
  const compilation=compileRequirements(sealed,{scope:trust.scope,baseline:trust.baseline,decisionStore:new Map(trust.decisions.map(decision=>[decision.id,decision])),capabilities:new Map(trust.capabilities),versions:trust.versions});
  readiness=compilation.slices?.length&&compilation.slices.every(slice=>slice.readiness==='ready')?'ready':'blocked';
  coveragePreview=buildProjectionCoverage({requirementIr:ir,candidate:sealed,compilation,acceptance:sealed.acceptance,scope:trust.scope,baseline:trust.baseline,frozenHash});
 }
 return {schema:PATCH_SCHEMA,candidate:sealed,applied,diagnostics:[],rejected:[],coveragePreview,trust,readiness,summary};
}

