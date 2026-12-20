// Requirement IR -> AISEP Domain IR deterministic projector (quotation fixture slice).
//
// Trust model:
//   - The executable engine semantics (symbols/rules/quality/acceptance/bindings) come from
//     the registered, trusted quotation fixture runner. This module never invents command
//     contracts, effects, observers or handlers.
//   - Requirement provenance is overlaid deterministically: one `source` per user-stated
//     point of the frozen Requirement IR (byte span into the original IR bytes), one node
//     per active REQ, one quality requirement per REQ acceptance statement.
//   - Natural-language rules and acceptance cannot become expressions/assertions without a
//     model or human complement. They are therefore returned as explicit `gaps` and in the
//     coverage artifact; they are never written into `domain.uncompiled` because the
//     compiler treats every uncompiled object as an error and the execution slice must stay
//     independent from requirement gaps.
//   - The execution scope remains the registered fixture command closure
//     (`rootNodeIds=[REQ.quote.convert]`, `commandIds=[quote.convert]`, mode fixture).
//     Requirement-derived nodes live outside that closure, so their gaps cannot block the
//     executable slice while coverage still reports them.
//   - scope/baseline/decisions are derived from the projected candidate + frozen IR hash by
//     `projectionFixtureTrust`; callers can never supply trust. They are trust records with
//     authority 'fixture_policy' and are explicitly *not* a user adoption.
//
// The functions are pure (no project I/O) and deterministic: the same IR bytes + frozen hash
// + options always produce the same semantic candidate.
import {hash, hashBytes, objectSemanticHash} from '../hash.mjs';
import {diagnostic, identifyLegacyIR, validateCandidate} from '../schema.mjs';
import {fixtureWithActualHashes} from '../runners/quotation-runner.mjs';
import {compileRequirements} from '../compile.mjs';
import {domainSemanticObjects, sealProjection, semanticTargets} from './seal.mjs';
import {activeRequirements, buildProjectionCoverage, collectRequirementGaps, requirementNodeId, requirementQualityId} from './coverage.mjs';
import {validateQuotationGuardBoundary} from './business-guards.mjs';
import {requirementSemanticRef} from '../../engine2/requirement-ir.mjs';
import {isFixtureFeedbackSource} from './fixture-feedback.mjs';

export const PROJECTION_SCHEMA='aisep-requirement-projection/1';
export const PROJECTION_VERSION='1';
export const REQUIREMENT_IR_SCHEMA='aisep-requirement-ir/1';
export const PROJECTION_PROFILES=Object.freeze(['quotation']);

/** The registered quotation execution closure; requirement nodes are deliberately outside it. */
export const EXECUTION_ROOT_NODE_IDS=Object.freeze(['REQ.quote.convert']);
export const EXECUTION_COMMAND_IDS=Object.freeze(['quote.convert']);
export const FIXTURE_SOURCE_ID='source.fixture-policy';
// The fixture source stays model_inferred: it is a synthetic policy oracle authored before
// execution. `implementation_observed` is rejected by compileAcceptance as an oracle source.
export const FIXTURE_SOURCE_KIND='model_inferred';
export const FIXTURE_SOURCE_ARTIFACT_REF='agent-v1/server/dsl/runners/quotation-runner.mjs#quotation-fixture';
export const FIXTURE_SOURCE_ORIGIN='registered quotation fixture (synthetic policy oracle)';
const FIXTURE_SOURCE_ANNOTATION_ORIGIN='registered quotation fixture (trusted code)';

const asList=value=>Array.isArray(value)?value:[];

function projectionError(code,message){const error=new Error(`${code}: ${message}`);error.code=code;return error;}
function failDiagnostic(code,message,{objectId='',path='',category='invalid',sourceRefs=[],relatedIds=[]}={}){
 return diagnostic(code,objectId,path,message,category,sourceRefs,relatedIds);
}
function rejected(diagnostics){
 return {schema:PROJECTION_SCHEMA,candidate:null,coverage:null,gaps:[],diagnostics,identity:null};
}
function rawBytes(value){
 if(Buffer.isBuffer(value))return Buffer.from(value);
 if(value instanceof Uint8Array)return Buffer.from(value);
 if(typeof value==='string')return Buffer.from(value,'utf8');
 if(value&&typeof value==='object'&&!Array.isArray(value))return Buffer.from(JSON.stringify(value),'utf8');
 return null;
}

let cachedFixture=null;
/** Lazy, cached trusted fixture skeleton. The fixture is registered trusted code, not input. */
function fixtureBundle(){
 if(cachedFixture)return cachedFixture;
 const fixture=fixtureWithActualHashes();
 const capabilityEntries=fixture.registry?.capabilities instanceof Map?[...fixture.registry.capabilities].map(([id,value])=>[id,structuredClone(value)]):Object.entries(fixture.capabilities??{}).map(([id,value])=>[id,structuredClone(value)]);
 cachedFixture={
  candidate:structuredClone(fixture.candidate),
  scope:structuredClone(fixture.scope),
  baseline:structuredClone(fixture.baseline),
  decisions:[...fixture.decisionStore.values()].map(decision=>structuredClone(decision)),
  capabilityEntries,
  versions:structuredClone(fixture.versions),
  serialized:JSON.stringify(fixture.candidate),
 };
 return cachedFixture;
}

function requirementPoints(ir){
 const points=[];
 for(const [roundIndex,round] of asList(ir.sourceRounds).entries()){
  const roundNumber=Number(round?.round)||roundIndex+1;
  asList(round?.points).forEach((text,pointIndex)=>{
   const value=String(text).trim();
   if(value)points.push({round:roundNumber,point:pointIndex+1,ref:`${roundNumber}.${pointIndex+1}`,text:value});
  });
 }
 return points;
}

/** Deterministically locate every user-stated point inside the original frozen IR bytes. */
function locatePointSpans(points,bytes){
 const spans=[];
 const diagnostics=[];
 let cursor=0;
 for(const point of points){
  const needle=Buffer.from(point.text,'utf8');
  const escaped=Buffer.from(JSON.stringify(point.text).slice(1,-1),'utf8');
  let start=-1;
  let length=needle.length;
  for(const candidate of [needle,escaped]){
   if(!candidate.length)continue;
   let index=bytes.indexOf(candidate,cursor);
   if(index<0)index=bytes.indexOf(candidate);
   if(index>=0){start=index;length=candidate.length;break;}
  }
  if(start<0){
   diagnostics.push(failDiagnostic('SOURCE_UNRESOLVED',`User-stated point ${point.ref} cannot be located in the frozen requirement IR bytes; its span is only approximate`,{objectId:`source.r${point.round}.p${point.point}`,path:'/sourceRounds',category:'unresolved'}));
   start=0;length=Math.max(1,Math.min(bytes.length,needle.length));
  }
  if(start+length>bytes.length)length=bytes.length-start;
  spans.push({startByte:start,endByte:start+length});
  cursor=start+length;
 }
 return {spans,diagnostics};
}

function projectionAnnotations({frozenHash,ir,artifactRef,bytes,profile,profileConfig,requirementCount,sourceCount,gapCount,generatedAt}){
 const annotation={
  schema:PROJECTION_SCHEMA,
  profile:{id:profile,version:PROJECTION_VERSION,...(profileConfig&&typeof profileConfig==='object'&&typeof profileConfig.id==='string'?{profileConfigId:profileConfig.id}:{})},
  requirementIrSchema:typeof ir.schema==='string'?ir.schema:REQUIREMENT_IR_SCHEMA,
  requirementIrHash:frozenHash,
  requirementSemanticRef:requirementSemanticRef(ir),
  requirementIrFrozenAt:typeof ir.frozenAt==='string'?ir.frozenAt:null,
  sourceArtifact:{artifactRef,contentHash:hashBytes(bytes),byteLength:bytes.length},
  requirementCount,
  sourceCount,
  gapCount,
 };
 if(typeof generatedAt==='string')annotation.generatedAt=generatedAt;
 return annotation;
}

function deriveTrust(candidate,frozenHash,{profileConfig}={}){
 validateQuotationGuardBoundary(candidate);
 const domain=candidate?.domain;
 const acceptance=candidate?.acceptance;
 if(!domain||!acceptance)throw projectionError('PROJECTION_CANDIDATE_INVALID','trust derivation requires domain and acceptance documents');
 const frozen=(()=>{if(typeof frozenHash!=='string'||!/^[a-f0-9]{64}$/.test(frozenHash))throw projectionError('PROJECTION_IR_NOT_FROZEN','a frozen 64-hex requirement IR hash is required for trust derivation');return frozenHash;})();
 const id16=frozen.slice(0,16);
 const fixture=fixtureBundle();
 const scopeId=`scope.projection.${id16}`;
 const baselineId=`baseline.projection.${id16}`;
 const decisionId=`decision.projection.${id16}`;
 const profileId=PROJECTION_PROFILES[0];
 const specs=asList(acceptance.specs);
 const assembled=Boolean(domain.annotations?.projection?.assembly);
 const scope={
  id:scopeId,
  revision:1,
  mode:'fixture',
  rootNodeIds:[...EXECUTION_ROOT_NODE_IDS],
  commandIds:[...EXECUTION_COMMAND_IDS],
  exclusions:[{objectId:'inventory.transactions',reason:'This quotation slice creates an isolated order without inventory effects',decisionRefs:[]}],
  claims:[{id:`claim.projection.${id16}`,statement:assembled?'Technical fixture execution of the registered quotation closure with an explicitly assembled customer acceptance candidate; delivery requires independent current step evidence.':'Trusted fixture-policy execution of the registered quotation command closure; projected requirement semantics remain uncompiled gaps.',acceptanceSpecIds:specs.map(spec=>spec.id)}],
 };
 const feedbackSources=asList(domain.sources).filter(source=>source?.annotations?.syntheticFixtureFeedback);
 if(feedbackSources.some(source=>!isFixtureFeedbackSource(source)))throw projectionError('PROJECTION_TRUST_INVALID','synthetic feedback source content or provenance is invalid');
 const requirementSourceIds=asList(domain.sources).filter(source=>(source?.kind==='user_stated'&&source?.id!==FIXTURE_SOURCE_ID)||isFixtureFeedbackSource(source)).map(source=>source.id).sort();
 const decision={
  id:decisionId,
  revision:1,
  statement:`Derived from frozen requirement IR ${frozen}; not a user adoption. Fixture-policy trust covers only the registered quotation execution closure${assembled?' and its explicitly assembled finite customer acceptance candidate; technical expectations remain subject to independent execution.':'; projected requirement rules and acceptance remain uncompiled.'}`,
  scopeId,
  targets:semanticTargets(candidate),
  sourceRefs:[FIXTURE_SOURCE_ID,...requirementSourceIds],
  authority:'fixture_policy',
  status:'recorded',
  annotations:{synthetic:true,projection:true,requirementIrHash:frozen,profile:{id:profileId,version:PROJECTION_VERSION}},
 };
 const objects=domainSemanticObjects(domain);
 const baseline={
  schema:'aisep-adoption-baseline/1',
  id:baselineId,
  revision:1,
  mode:'fixture',
  scopeId,
  domainRef:{documentId:domain.id},
  entries:objects.map(object=>({objectId:object.id,semanticHash:objectSemanticHash(object),state:'fixture_only',decisionRefs:[decisionId]})),
  decisionRefs:[decisionId],
  annotations:{formalPolicyAdopted:false,projection:{schema:PROJECTION_SCHEMA,requirementIrHash:frozen}},
 };
 const decisions=[decision];
 const fixtureRecord={
  candidateHash:hash(candidate),
  requirementIrHash:frozen,
  projectionSchema:PROJECTION_SCHEMA,
  scope:structuredClone(scope),
  baseline:structuredClone(baseline),
  decisions:decisions.map(decision=>structuredClone(decision)),
 };
 return {scope,baseline,decisions,capabilities:structuredClone(fixture.capabilityEntries),versions:structuredClone(fixture.versions),fixture:fixtureRecord};
}

/**
 * Project a frozen engine2-dialect Requirement IR into a sealed quotation DSL candidate.
 *
 * @param {Buffer|string|object} requirementIrRaw original Requirement IR bytes (the content
 *   hash is computed over these exact bytes). A parsed object is accepted for tests only.
 * @param {object} options
 * @param {string} options.frozenHash frozen IR content hash (64 lowercase hex)
 * @param {object} [options.profileConfig] registered template profile configuration (recorded)
 * @param {string} [options.sourceArtifactRef] project-relative artifact ref of the copied IR bytes
 * @param {string} [options.generatedAt] caller supplied ISO timestamp (annotations/coverage only)
 * @param {string} [options.profile='quotation'] projection profile
 * @returns {{schema:string,candidate:object|null,coverage:object|null,gaps:object[],diagnostics:object[],identity:object|null}}
 */
export function projectRequirementIR(requirementIrRaw,{frozenHash,profileConfig,sourceArtifactRef,generatedAt,profile='quotation'}={}){
 if(!PROJECTION_PROFILES.includes(profile)){
  return rejected([failDiagnostic('PROJECTION_PROFILE_UNSUPPORTED',`Only the quotation projection profile is supported; received ${String(profile)}`,{objectId:'',path:'/profile',category:'unsupported'})]);
 }
 const bytes=rawBytes(requirementIrRaw);
 if(!bytes||bytes.length===0){
  return rejected([failDiagnostic('PROJECTION_IR_INVALID','Requirement IR bytes are required for projection',{objectId:'',path:'/requirementIr'})]);
 }
 let ir;
 try{ir=JSON.parse(bytes.toString('utf8'));}catch(error){
  return rejected([failDiagnostic('PROJECTION_IR_INVALID',`Requirement IR bytes are not parseable JSON: ${error.message}`,{objectId:'',path:'/requirementIr'})]);
 }
 if(!ir||typeof ir!=='object'||Array.isArray(ir)){
  return rejected([failDiagnostic('PROJECTION_IR_INVALID','Requirement IR document must be a JSON object',{objectId:'',path:'/requirementIr'})]);
 }
 if(typeof frozenHash!=='string'||!/^[a-f0-9]{64}$/.test(frozenHash)){
  return rejected([failDiagnostic('PROJECTION_IR_NOT_FROZEN','A frozen 64-hex requirement IR content hash is required; an unfrozen IR cannot be projected',{objectId:'',path:'/frozenHash',category:'unresolved'})]);
 }
 if(typeof ir.frozenHash!=='string'||!ir.frozenHash){
  return rejected([failDiagnostic('PROJECTION_IR_NOT_FROZEN','The requirement IR document itself carries no frozenHash (not frozen)',{objectId:'',path:'/requirementIr/frozenHash',category:'unresolved'})]);
 }
 if(ir.frozenHash!==frozenHash){
  return rejected([failDiagnostic('PROJECTION_IR_HASH_MISMATCH',`Caller frozenHash does not match the frozen IR document hash ${ir.frozenHash}`,{objectId:'',path:'/requirementIr/frozenHash'})]);
 }
 const dialect=identifyLegacyIR(ir);
 if(dialect.kind!=='engine2'){
  const code=dialect.kind==='ambiguous'?'PROJECTION_DIALECT_AMBIGUOUS':dialect.kind==='unknown'?'PROJECTION_DIALECT_UNKNOWN':'PROJECTION_DIALECT_UNSUPPORTED';
  const message=dialect.kind==='ambiguous'
   ?'Requirement IR mixes engine2 and core dialect signals; structural dialect is ambiguous'
   :dialect.kind==='unknown'
    ?'Requirement IR dialect is not recognized; engine2 sourceRounds/requirements structure is required'
    :`Requirement IR dialect ${dialect.kind} is not supported by the quotation projection profile`;
  return rejected([failDiagnostic(code,message,{objectId:'',path:'/requirementIr',category:'unsupported',relatedIds:dialect.matchedSignals})]);
 }
 const defaultArtifactRef=`dsl/sources/requirements-ir.${frozenHash}.json`;
 const artifactRef=typeof sourceArtifactRef==='string'&&sourceArtifactRef.trim()?sourceArtifactRef.trim():defaultArtifactRef;
 if(artifactRef.startsWith('fixture:')){
  return rejected([failDiagnostic('PROJECTION_SOURCE_ARTIFACT_INVALID','Projected requirement sources must not claim synthetic fixture provenance',{objectId:'',path:'/sourceArtifactRef'})]);
 }
 const points=requirementPoints(ir);
 if(!points.length){
  return rejected([failDiagnostic('PROJECTION_IR_NO_SOURCES','The frozen requirement IR carries no user-stated sourceRounds points',{objectId:'',path:'/sourceRounds/sourceRounds'})]);
 }
 const active=activeRequirements(ir);
 if(!active.length){
  return rejected([failDiagnostic('PROJECTION_IR_NO_ACTIVE_REQUIREMENT','At least one active requirement is required for projection',{objectId:'',path:'/requirementIr/requirements'})]);
 }
 const diagnostics=[];
 const {spans,diagnostics:spanDiagnostics}=locatePointSpans(points,bytes);
 diagnostics.push(...spanDiagnostics);
 const sourceRefToId=new Map();
 const usedSourceIds=new Set([FIXTURE_SOURCE_ID]);
 const requirementSources=points.map((point,index)=>{
  let sourceId=`source.r${point.round}.p${point.point}`;
  if(usedSourceIds.has(sourceId))sourceId=`source.r${point.round}.p${point.point}.${index+1}`;
  usedSourceIds.add(sourceId);
  if(!sourceRefToId.has(point.ref))sourceRefToId.set(point.ref,sourceId);
  return {id:sourceId,kind:'user_stated',artifactRef,contentHash:hashBytes(bytes),span:spans[index],annotations:{round:point.round,point:point.point,sourceRef:point.ref}};
 });
 const fixture=fixtureBundle();
 const fixtureSerialized=fixture.serialized;
 const fixtureSource={id:FIXTURE_SOURCE_ID,kind:FIXTURE_SOURCE_KIND,artifactRef:FIXTURE_SOURCE_ARTIFACT_REF,contentHash:hashBytes(fixtureSerialized),span:{startByte:0,endByte:Buffer.byteLength(fixtureSerialized,'utf8')},annotations:{origin:FIXTURE_SOURCE_ANNOTATION_ORIGIN,policyText:fixture.candidate.domain.sources?.[0]?.annotations?.policyText??null,policy:fixture.candidate.domain.annotations?.policy??null,repeatPolicy:fixture.candidate.domain.annotations?.repeatPolicy??null}};
 const requirementNodes=[];
 const requirementQualities=[];
 for(const requirement of active){
  const requirementId=String(requirement.id).trim();
  const nodeId=requirementNodeId(requirementId);
  const rawRefs=asList(requirement.sourceRefs).map(String);
  const mappedRefs=[];
  const unresolvedRefs=[];
  for(const ref of rawRefs){const sourceId=sourceRefToId.get(ref);if(sourceId)mappedRefs.push(sourceId);else unresolvedRefs.push(ref);}
  if(unresolvedRefs.length)diagnostics.push(failDiagnostic('SOURCE_UNRESOLVED',`Requirement ${requirementId} source references cannot be located in the frozen IR bytes: ${unresolvedRefs.join(', ')}`,{objectId:nodeId,path:'/requirements/sourceRefs',relatedIds:unresolvedRefs}));
  const title=typeof requirement.title==='string'?requirement.title.trim():'';
  const statement=typeof requirement.statement==='string'?requirement.statement.trim():'';
  const qualityId=requirementQualityId(requirementId);
  const acceptanceText=typeof requirement.acceptance==='string'?requirement.acceptance.trim():'';
  requirementNodes.push({
   id:nodeId,
   revision:1,
   statement:[title,statement].filter(Boolean).join(' — ')||requirementId,
   sourceRefs:[...new Set(mappedRefs)],
   childIds:[],
   dependencyIds:[],
   ruleIds:[],
   scenarioIds:[],
   qualityRequirementIds:[qualityId],
   annotations:{requirementId,title,primaryRef:typeof requirement.primaryRef==='string'?requirement.primaryRef:null,derived:Boolean(requirement.derived),requirementSourceRefs:[...rawRefs],statement:statement||null,executable:false},
  });
  requirementQualities.push({
   id:qualityId,
   statement:acceptanceText||title||requirementId,
   sourceRefs:[...new Set(mappedRefs)],
   annotations:{requirementId,origin:'requirement acceptance statement (UNRESOLVED; no executable assertion)'},
  });
 }
 const gaps=collectRequirementGaps(ir);
 const id16=frozenHash.slice(0,16);
 const domainId=`domain.projection.${id16}`;
 const bundleId=`bundle.projection.${id16}`;
 const scopeId=`scope.projection.${id16}`;
 const baselineId=`baseline.projection.${id16}`;
 const decisionId=`decision.projection.${id16}`;
 const domain=structuredClone(fixture.candidate.domain);
 domain.id=domainId;
 domain.revision=1;
 domain.sources=[...fixture.candidate.domain.sources.map(source=>source.id===FIXTURE_SOURCE_ID?structuredClone(fixtureSource):structuredClone(source)),...requirementSources];
 domain.nodes=[...domain.nodes,...requirementNodes];
 domain.qualityRequirements=[...domain.qualityRequirements,...requirementQualities];
 domain.uncompiled=[];
 domain.decisions=[];
 domain.annotations={...domain.annotations,projection:projectionAnnotations({frozenHash,ir,artifactRef,bytes,profile,profileConfig,requirementCount:active.length,sourceCount:requirementSources.length,gapCount:gaps.length,generatedAt})};
 const acceptance=structuredClone(fixture.candidate.acceptance);
 acceptance.domainRef={documentId:domainId};
 for(const spec of asList(acceptance.specs))if(spec.oracle)spec.oracle.decisionRefs=[decisionId];
 const bindings=structuredClone(fixture.candidate.bindings);
 bindings.domainRef={documentId:domainId};
 const documents=[['domain',domain],['acceptance',acceptance],['bindings',bindings]].map(([kind,document])=>({id:document.id,revision:document.revision,contentHash:hash(document),kind}));
 const skeleton={domain,acceptance,bindings,bundle:{schema:'aisep-compilation-bundle/1',id:bundleId,documents,scopeRef:scopeId,baselineRef:baselineId,templateLockRef:null}};
 const trust=deriveTrust(skeleton,frozenHash,{profileConfig});
 const sealed=sealProjection(skeleton,{scope:trust.scope,baseline:trust.baseline,decisions:trust.decisions});
 const candidateDiagnostics=validateCandidate(sealed);
 if(candidateDiagnostics.length)return rejected(candidateDiagnostics);
 const decisionStore=new Map(trust.decisions.map(decision=>[decision.id,decision]));
 const compilation=compileRequirements(sealed,{scope:trust.scope,baseline:trust.baseline,decisionStore,capabilities:new Map(fixture.capabilityEntries),versions:fixture.versions});
 const coverage=buildProjectionCoverage({requirementIr:ir,candidate:sealed,compilation,acceptance:sealed.acceptance,scope:trust.scope,baseline:trust.baseline,frozenHash,generatedAt});
 const contentHash=hashBytes(bytes);
 const projectionProfile={id:profile,version:PROJECTION_VERSION,...(profileConfig&&typeof profileConfig==='object'&&typeof profileConfig.id==='string'?{profileConfigId:profileConfig.id}:{})};
 const sourceArtifact={artifactRef,contentHash,byteLength:bytes.length};
 const candidateHash=hash(sealed);
 const requirementIrSchema=typeof ir.schema==='string'?ir.schema:REQUIREMENT_IR_SCHEMA;
 const requirementIrFrozenAt=typeof ir.frozenAt==='string'?ir.frozenAt:null;
 const provenance={requirementIrSchema,requirementIrHash:frozenHash,requirementIrFrozenAt,sourceArtifact:{...sourceArtifact},projectionProfile:{...projectionProfile},generatedAt:typeof generatedAt==='string'?generatedAt:null,candidateHash,projectionSchema:PROJECTION_SCHEMA,sealed:true};
 const identity={
  schema:PROJECTION_SCHEMA,
  status:'projected',
  profile:{...projectionProfile},
  requirementIr:{schema:requirementIrSchema,hash:frozenHash,frozenAt:requirementIrFrozenAt,contentHash,byteLength:bytes.length},
  sourceArtifact:{...sourceArtifact},
  generatedAt:typeof generatedAt==='string'?generatedAt:null,
  candidateHash,
  provenance,
  ids:{domain:sealed.domain.id,acceptance:sealed.acceptance.id,bindings:sealed.bindings.id,bundle:sealed.bundle.id,scope:trust.scope.id,baseline:trust.baseline.id,decision:trust.decisions[0].id},
  execution:{mode:trust.scope.mode,rootNodeIds:[...trust.scope.rootNodeIds],commandIds:[...trust.scope.commandIds],readiness:coverage.executionScope.readiness},
  counts:{sources:sealed.domain.sources.length,requirementSources:requirementSources.length,fixtureSources:sealed.domain.sources.length-requirementSources.length,nodes:sealed.domain.nodes.length,requirementNodes:requirementNodes.length,qualityRequirements:sealed.domain.qualityRequirements.length,requirementQualityRequirements:requirementQualities.length,uncompiled:sealed.domain.uncompiled.length,gaps:gaps.length,spanUnresolved:spanDiagnostics.length},
 };
 return {schema:PROJECTION_SCHEMA,candidate:sealed,coverage,gaps,diagnostics,identity};
}

/**
 * Rebuild the fixture-policy trust records for a projected candidate from its own sealed
 * content and the frozen IR hash. Callers can never supply scope/baseline/decisions.
 *
 * The function verifies the projection provenance and every derived pin before returning:
 * a tampered candidate, a different frozen IR hash or a different IR byte artifact throws a
 * coded error (`error.code` is `PROJECTION_IR_NOT_FROZEN`, `PROJECTION_TRUST_INVALID` or
 * `PROJECTION_TRUST_MISMATCH`).
 */
export function projectionFixtureTrust(candidate,{requirementIrRaw,frozenHash,profileConfig}={}){
 if(!candidate||typeof candidate!=='object'||Array.isArray(candidate))throw projectionError('PROJECTION_TRUST_INVALID','a sealed projection candidate object is required');
 if(typeof frozenHash!=='string'||!/^[a-f0-9]{64}$/.test(frozenHash))throw projectionError('PROJECTION_IR_NOT_FROZEN','a frozen 64-hex requirement IR hash is required for trust derivation');
 const domain=candidate.domain;
 if(!domain||typeof domain!=='object')throw projectionError('PROJECTION_TRUST_INVALID','candidate domain document is required');
 const projection=domain.annotations?.projection;
 if(!projection||projection.schema!==PROJECTION_SCHEMA)throw projectionError('PROJECTION_TRUST_INVALID','candidate carries no requirement projection provenance');
 if(projection.requirementIrHash!==frozenHash)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate provenance pins a different requirement IR hash');
 if(domain.id!==`domain.projection.${frozenHash.slice(0,16)}`)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate domain identity is not derived from the frozen requirement IR hash');
 const sourceArtifact=projection.sourceArtifact;
 if(!sourceArtifact||typeof sourceArtifact.artifactRef!=='string'||!sourceArtifact.artifactRef||sourceArtifact.artifactRef.startsWith('fixture:'))throw projectionError('PROJECTION_TRUST_INVALID','candidate source artifact must be a non-fixture project artifact');
 const projectedSources=asList(domain.sources).filter(source=>source?.kind==='user_stated');
 if(!projectedSources.length)throw projectionError('PROJECTION_TRUST_INVALID','candidate carries no user-stated requirement sources');
 for(const source of projectedSources){
  if(source.artifactRef!==sourceArtifact.artifactRef)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate requirement source artifact does not match its projection provenance');
  if(source.contentHash!==sourceArtifact.contentHash)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate requirement source content hash does not match its projection provenance');
 }
 if(requirementIrRaw!==undefined&&requirementIrRaw!==null&&(Buffer.isBuffer(requirementIrRaw)||typeof requirementIrRaw==='string'||requirementIrRaw instanceof Uint8Array)){
  const bytes=rawBytes(requirementIrRaw);
  if(hashBytes(bytes)!==sourceArtifact.contentHash)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate sources do not pin the supplied frozen requirement IR bytes');
  if(sourceArtifact.byteLength!==bytes.length)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate sources were projected from different requirement IR bytes');
 }
 const trust=deriveTrust(candidate,frozenHash,{profileConfig});
 const bundle=candidate.bundle;
 if(!bundle||typeof bundle!=='object')throw projectionError('PROJECTION_TRUST_INVALID','candidate compilation bundle is required');
 if(bundle.scopeRef?.contentHash!==hash(trust.scope)||bundle.scopeRef?.id!==trust.scope.id)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate scope pin does not match the derived fixture execution scope');
 if(bundle.baselineRef?.contentHash!==hash(trust.baseline)||bundle.baselineRef?.id!==trust.baseline.id)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate baseline pin does not match the derived fixture adoption baseline');
 if(hash(domain.decisions)!==hash(trust.decisions))throw projectionError('PROJECTION_TRUST_MISMATCH','candidate decisions do not match the derived fixture-policy decisions');
 const documents=new Map(asList(bundle.documents).map(document=>[document.kind,document]));
 for(const [kind,document] of [['domain',domain],['acceptance',candidate.acceptance],['bindings',candidate.bindings]]){
  if(!document)throw projectionError('PROJECTION_TRUST_INVALID',`candidate ${kind} document is required`);
  const pinned=documents.get(kind);
  if(!pinned||pinned.id!==document.id||pinned.revision!==document.revision||pinned.contentHash!==hash(document))throw projectionError('PROJECTION_TRUST_MISMATCH',`candidate ${kind} document pin does not match its sealed content`);
  if(typeof document.domainRef?.documentId==='string'&&document.domainRef.documentId!==domain.id)throw projectionError('PROJECTION_TRUST_MISMATCH',`candidate ${kind} domain reference does not match the sealed domain identity`);
 }
 return trust;
}

/** Validate projection provenance of an already-projected candidate whose derived pins may be stale. */
function patchedCandidateProvenance(candidate,frozenHash){
 if(!candidate||typeof candidate!=='object'||Array.isArray(candidate))throw projectionError('PROJECTION_TRUST_INVALID','a patched projection candidate object is required');
 if(typeof frozenHash!=='string'||!/^[a-f0-9]{64}$/.test(frozenHash))throw projectionError('PROJECTION_IR_NOT_FROZEN','a frozen 64-hex requirement IR hash is required for patched re-sealing');
 const domain=candidate.domain;
 if(!domain||typeof domain!=='object')throw projectionError('PROJECTION_TRUST_INVALID','candidate domain document is required');
 const projection=domain.annotations?.projection;
 if(!projection||projection.schema!==PROJECTION_SCHEMA)throw projectionError('PROJECTION_TRUST_INVALID','candidate carries no requirement projection provenance');
 if(projection.requirementIrHash!==frozenHash)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate provenance pins a different requirement IR hash');
 if(domain.id!==`domain.projection.${frozenHash.slice(0,16)}`)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate domain identity is not derived from the frozen requirement IR hash');
 const sourceArtifact=projection.sourceArtifact;
 if(!sourceArtifact||typeof sourceArtifact.artifactRef!=='string'||!sourceArtifact.artifactRef||sourceArtifact.artifactRef.startsWith('fixture:'))throw projectionError('PROJECTION_TRUST_INVALID','candidate source artifact must be a non-fixture project artifact');
 const projectedSources=asList(domain.sources).filter(source=>source?.kind==='user_stated');
 if(!projectedSources.length)throw projectionError('PROJECTION_TRUST_INVALID','candidate carries no user-stated requirement sources');
 for(const source of projectedSources){
  if(source.artifactRef!==sourceArtifact.artifactRef||source.contentHash!==sourceArtifact.contentHash)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate requirement sources do not match the projection provenance');
 }
 return frozenHash;
}

/**
 * Derive fresh fixture-policy trust for a patched candidate. Unlike `projectionFixtureTrust`
 * this intentionally does not require the candidate's existing bundle pins to be current:
 * a patch changes domain semantics, so every pin is going to be recomputed by the caller
 * via `sealProjection`. Provenance (frozen IR hash, source artifact, domain identity) is
 * still fully validated.
 */
export function deriveProjectionTrustForPatch(candidate,{frozenHash,profileConfig}={}){
 const frozen=patchedCandidateProvenance(candidate,frozenHash);
 return deriveTrust(candidate,frozen,{profileConfig});
}

/**
 * Re-seal a patched candidate from scratch and then re-verify it with the strict
 * `projectionFixtureTrust` gate. Used by the restricted semantic patch module; the returned
 * candidate is a normal sealed projection candidate that can be saved as a new revision.
 */
export function sealPatchedProjection(candidate,{frozenHash,profileConfig,requirementIrRaw}={}){
 const trust=deriveProjectionTrustForPatch(candidate,{frozenHash,profileConfig});
 const sealed=sealProjection(candidate,{scope:trust.scope,baseline:trust.baseline,decisions:trust.decisions});
 projectionFixtureTrust(sealed,{requirementIrRaw,frozenHash,profileConfig});
 return sealed;
}

