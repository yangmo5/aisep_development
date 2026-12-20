// Requirement IR -> inventory Domain IR deterministic projector (second domain).
//
// The quotation projector proves the mechanism on a single registered command closure; this
// module proves the projection is not quotation-specific by projecting the same frozen
// Requirement IR onto the registered **commerce/inventory** engine skeleton
// (`createCommerceFixture()`: 18 sales/inventory commands, their protocols, capabilities,
// contracts, versions and fixture scope/baseline/decisions).
//
// Projection rules:
//   - IR user-stated points become `source.r<round>.p<point>` sources pinned to the frozen
//     IR bytes; the commerce fixture source becomes `source.fixture-policy` with a real
//     artifactRef (never a `fixture:` claim) and all engine references are rewritten to it.
//   - One `requirement.<REQ-ID>` node per active REQ carrying the requirementId/status/
//     rules/acceptance/hash annotations; requirement nodes join the fixture execution
//     scope roots (they are structural only, no guards).
//   - Natural-language rules and acceptance cannot become guards/assertions. They are
//     explicit gaps stored in `domain.annotations.projection.gaps` and returned to the
//     caller; `candidate.domain.uncompiled` stays empty so requirement gaps never block the
//     executable fixture closure.
//   - Quality signals are recorded per REQ in `domain.annotations.projection.qualitySignals`.
//     The commerce fixture's Acceptance IR is intentionally empty (`specs:[]`, "no coverage
//     claim from empty acceptance"), so a signal is honestly `unmapped` rather than being
//     fabricated onto a non-existent acceptance spec.
//   - scope/baseline/decisions are derived deterministically from the projected candidate plus
//     the frozen IR hash by `inventoryProjectionTrust`; the fixture-policy decision keeps its
//     commerce identity and only the scope id is re-pinned.
import {createCommerceFixture} from '../commerce/fixture.mjs';
import {hash, hashBytes, objectSemanticHash} from '../hash.mjs';
import {diagnostic, identifyLegacyIR, validateCandidate} from '../schema.mjs';
import {compileRequirements} from '../compile.mjs';
import {domainSemanticObjects, sealProjection} from './seal.mjs';
import {PROJECTION_SCHEMA} from './requirement-domain.mjs';
import {activeRequirements, buildProjectionCoverage, requirementNodeId} from './coverage.mjs';

export const INVENTORY_PROJECTION_PROFILE='inventory';
export const INVENTORY_PROJECTION_VERSION='1';
export const INVENTORY_REQUIREMENT_IR_SCHEMA='aisep-requirement-ir/1';

const COMMERCE_FIXTURE_SOURCE_ID='source.fixture-policy';
const COMMERCE_LEGACY_SOURCE_ID='source.commerce.fixture-policy';
const COMMERCE_FIXTURE_ARTIFACT_REF='agent-v1/server/dsl/commerce/fixture.mjs#commerce-fixture';
const COMMERCE_FIXTURE_ORIGIN='registered commerce fixture (trusted code)';
const REQUIREMENT_SOURCE_ID_RE=/^source\.r\d+\.p\d+$/;

const asList=value=>Array.isArray(value)?value:[];
function projectionError(code,message){const error=new Error(`${code}: ${message}`);error.code=code;return error;}
function failDiagnostic(code,message,{objectId='',path='',category='invalid',relatedIds=[]}={}){
 return diagnostic(code,objectId,path,message,category,[],relatedIds);
}
function rejected(diagnostics){return {schema:PROJECTION_SCHEMA,candidate:null,coverage:null,gaps:[],qualitySignals:[],diagnostics,identity:null};}
function rawBytes(value){
 if(Buffer.isBuffer(value))return Buffer.from(value);
 if(value instanceof Uint8Array)return Buffer.from(value);
 if(typeof value==='string')return Buffer.from(value,'utf8');
 if(value&&typeof value==='object'&&!Array.isArray(value))return Buffer.from(JSON.stringify(value),'utf8');
 return null;
}
function parseRequirementIr(requirementIrRaw){
 if(requirementIrRaw&&typeof requirementIrRaw==='object'&&!Array.isArray(requirementIrRaw)&&!Buffer.isBuffer(requirementIrRaw)&&!(requirementIrRaw instanceof Uint8Array))return requirementIrRaw;
 const bytes=rawBytes(requirementIrRaw);if(!bytes)return null;
 try{return JSON.parse(bytes.toString('utf8'));}catch{return null;}
}

let cachedSkeleton=null;
/** Lazy, cached trusted commerce fixture skeleton (registered code, not input). */
function commerceSkeleton(){
 if(cachedSkeleton)return cachedSkeleton;
 const fixture=createCommerceFixture();
 const serialized=JSON.stringify(fixture.candidate);
 cachedSkeleton={
  candidate:structuredClone(fixture.candidate),
  scope:structuredClone(fixture.scope),
  baseline:structuredClone(fixture.baseline),
  decisions:[...fixture.decisionStore.values()].map(decision=>structuredClone(decision)),
  capabilities:[...fixture.registry.capabilities].map(([id,value])=>[id,structuredClone(value)]),
  protocols:[...fixture.registry.protocols].map(([id,protocol])=>[id,structuredClone(protocol)]),
  versions:structuredClone(fixture.versions),
  serialized,
 };
 return cachedSkeleton;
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
function locatePointSpans(points,bytes){
 const spans=[];let cursor=0;
 for(const point of points){
  const needle=Buffer.from(point.text,'utf8');
  const escaped=Buffer.from(JSON.stringify(point.text).slice(1,-1),'utf8');
  let start=-1;let length=needle.length;
  for(const candidate of [needle,escaped]){
   if(!candidate.length)continue;
   let index=bytes.indexOf(candidate,cursor);
   if(index<0)index=bytes.indexOf(candidate);
   if(index>=0){start=index;length=candidate.length;break;}
  }
  if(start<0){start=0;length=Math.max(1,Math.min(bytes.length,needle.length));}
  if(start+length>bytes.length)length=bytes.length-start;
  spans.push({startByte:start,endByte:start+length});
  cursor=start+length;
 }
 return spans;
}
function rewriteSourceReferences(domain,bindings){
 const rename=list=>asList(list).map(id=>id===COMMERCE_LEGACY_SOURCE_ID?COMMERCE_FIXTURE_SOURCE_ID:id);
 for(const rule of asList(domain.rules))rule.sourceRefs=rename(rule.sourceRefs);
 for(const node of asList(domain.nodes))node.sourceRefs=rename(node.sourceRefs);
 for(const quality of asList(domain.qualityRequirements))quality.sourceRefs=rename(quality.sourceRefs);
 for(const iface of asList(bindings?.interfaces))iface.designSourceRefs=rename(iface.designSourceRefs);
}

/** Deterministic scope/baseline/decisions derived from a projected inventory candidate. */
function deriveInventoryTrustObjects(candidate,frozenHash){
 const commerce=commerceSkeleton();
 if(typeof frozenHash!=='string'||!/^[a-f0-9]{64}$/.test(frozenHash))throw projectionError('PROJECTION_IR_NOT_FROZEN','a frozen 64-hex requirement IR hash is required');
 const h16=frozenHash.slice(0,16);
 const domain=candidate?.domain;
 if(!domain||typeof domain!=='object')throw projectionError('PROJECTION_TRUST_INVALID','candidate domain document is required');
 const commerceRootIds=[...commerce.scope.rootNodeIds];
 const domainNodeIds=new Set(asList(domain.nodes).map(node=>node?.id));
 for(const id of commerceRootIds)if(!domainNodeIds.has(id))throw projectionError('PROJECTION_TRUST_MISMATCH',`candidate is missing the registered commerce node ${id}`);
 const requirementNodes=asList(domain.nodes)
  .filter(node=>typeof node?.annotations?.requirementId==='string'&&!commerceRootIds.includes(node.id))
  .sort((a,b)=>a.annotations.requirementId<b.annotations.requirementId?-1:a.annotations.requirementId>b.annotations.requirementId?1:0);
 const scope={
  ...structuredClone(commerce.scope),
  id:`scope.projection.${h16}`,
  mode:'fixture',
  rootNodeIds:[...commerceRootIds,...requirementNodes.map(node=>node.id)],
  commandIds:[...commerce.scope.commandIds],
 };
 const decisionTemplate=commerce.decisions[0];
 if(!decisionTemplate)throw projectionError('PROJECTION_TRUST_INVALID','registered commerce fixture carries no fixture-policy decision');
 const decisionId=decisionTemplate.id;
 const objects=domainSemanticObjects(domain);
 const specs=asList(candidate?.acceptance?.specs);
 const decision={
  ...structuredClone(decisionTemplate),
  scopeId:scope.id,
  targets:[...objects,...specs].map(object=>({objectId:object.id,semanticHash:objectSemanticHash(object)})),
  sourceRefs:asList(domain.sources).map(source=>source.id),
 };
 const baseline={
  ...structuredClone(commerce.baseline),
  id:`baseline.fixture.projection.${h16}`,
  scopeId:scope.id,
  domainRef:{documentId:domain.id},
  entries:objects.map(object=>({objectId:object.id,semanticHash:objectSemanticHash(object),state:'fixture_only',decisionRefs:[decisionId]})),
  decisionRefs:[decisionId],
  annotations:{...commerce.baseline.annotations,projection:{schema:PROJECTION_SCHEMA,requirementIrHash:frozenHash}},
 };
 return {scope,baseline,decisions:[decision],decision,capabilities:commerce.capabilities,versions:commerce.versions,protocols:commerce.protocols};
}

function requirementNodesFor(ir,sourceIdByRef,diagnostics){
 const nodes=[];const qualitySignals=[];const gaps=[];
 const commerceSpecCount=commerceSkeleton().candidate.acceptance.specs.length;
 for(const requirement of activeRequirements(ir)){
  const requirementId=String(requirement.id).trim();
  const nodeId=requirementNodeId(requirementId);
  const rawRefs=asList(requirement.sourceRefs).map(String);
  const mappedRefs=[];const unresolved=[];
  for(const ref of rawRefs){const sourceId=sourceIdByRef.get(ref);if(sourceId)mappedRefs.push(sourceId);else unresolved.push(ref);}
  if(unresolved.length)diagnostics.push(failDiagnostic('SOURCE_UNRESOLVED',`Requirement ${requirementId} source references cannot be located in the frozen IR bytes: ${unresolved.join(', ')}`,{objectId:nodeId,path:'/requirements/sourceRefs',relatedIds:unresolved}));
  const title=typeof requirement.title==='string'?requirement.title.trim():'';
  const acceptanceText=typeof requirement.acceptance==='string'?requirement.acceptance.trim():'';
  const rules=asList(requirement.rules).map(String);
  nodes.push({
   id:nodeId,
   revision:1,
   statement:title||requirementId,
   sourceRefs:[...new Set(mappedRefs)],
   childIds:[],
   dependencyIds:[],
   ruleIds:[],
   scenarioIds:[],
   qualityRequirementIds:[],
   annotations:{requirementId,status:typeof requirement.status==='string'?requirement.status:'active',title,primaryRef:typeof requirement.primaryRef==='string'?requirement.primaryRef:null,derived:Boolean(requirement.derived),rules:[...rules],acceptance:acceptanceText,requirementSourceRefs:[...rawRefs],requirementHash:hash(requirement)},
  });
  qualitySignals.push({
   id:`quality.signal.${requirementId.replaceAll('-','_')}`,
   requirementId,
   statement:acceptanceText||title||requirementId,
   sourceRefs:[...new Set(mappedRefs)],
   status:'unmapped',
   reasonCode:'NO_REGISTERED_ACCEPTANCE_SPEC',
   mappedSpecIds:[],
   registeredCommerceSpecCount:commerceSpecCount,
  });
  rules.forEach((rule,index)=>gaps.push({id:`${nodeId}.rule.${index+1}`,kind:'rule',ruleIndex:index,ownerId:nodeId,requirementId,rawText:rule,sourceRefs:[...new Set(mappedRefs)],reasonCode:'REQUIREMENT_RULE_UNCOMPILED'}));
  if(acceptanceText)gaps.push({id:`${nodeId}.acceptance`,kind:'acceptance',ownerId:nodeId,requirementId,rawText:acceptanceText,sourceRefs:[...new Set(mappedRefs)],reasonCode:'REQUIREMENT_ACCEPTANCE_UNCOMPILED'});
 }
 return {nodes,qualitySignals,gaps};
}

/**
 * Project a frozen engine2-dialect Requirement IR onto the registered commerce/inventory
 * engine skeleton. Pure/deterministic; every derived hash is produced by sealing the candidate.
 *
 * @param {Buffer|string|object} requirementIrRaw frozen Requirement IR bytes
 * @param {object} options
 * @param {string} options.frozenHash frozen IR content hash (64 lowercase hex)
 * @param {object} [options.profileConfig] registered template profile config (recorded only)
 * @param {string} [options.sourceArtifactRef] project-relative artifact ref of the copied IR bytes
 * @param {string} [options.generatedAt] caller supplied ISO timestamp (annotations/coverage only)
 */
export function projectInventoryRequirementIR(requirementIrRaw,{frozenHash,profileConfig,sourceArtifactRef,generatedAt}={}){
 const bytes=rawBytes(requirementIrRaw);
 if(!bytes||bytes.length===0)return rejected([failDiagnostic('PROJECTION_IR_INVALID','Requirement IR bytes are required for projection',{path:'/requirementIr'})]);
 let ir;
 try{ir=JSON.parse(bytes.toString('utf8'));}catch(error){return rejected([failDiagnostic('PROJECTION_IR_INVALID',`Requirement IR bytes are not parseable JSON: ${error.message}`,{path:'/requirementIr'})]);}
 if(!ir||typeof ir!=='object'||Array.isArray(ir))return rejected([failDiagnostic('PROJECTION_IR_INVALID','Requirement IR document must be a JSON object',{path:'/requirementIr'})]);
 if(typeof frozenHash!=='string'||!/^[a-f0-9]{64}$/.test(frozenHash))return rejected([failDiagnostic('PROJECTION_IR_NOT_FROZEN','A frozen 64-hex requirement IR content hash is required; an unfrozen IR cannot be projected',{path:'/frozenHash',category:'unresolved'})]);
 if(typeof ir.frozenHash!=='string'||!ir.frozenHash)return rejected([failDiagnostic('PROJECTION_IR_NOT_FROZEN','The requirement IR document itself carries no frozenHash (not frozen)',{path:'/requirementIr/frozenHash',category:'unresolved'})]);
 if(ir.frozenHash!==frozenHash)return rejected([failDiagnostic('PROJECTION_IR_HASH_MISMATCH',`Caller frozenHash does not match the frozen IR document hash ${ir.frozenHash}`,{path:'/requirementIr/frozenHash'})]);
 const dialect=identifyLegacyIR(ir);
 if(dialect.kind!=='engine2'){
  const code=dialect.kind==='ambiguous'?'PROJECTION_DIALECT_AMBIGUOUS':dialect.kind==='unknown'?'PROJECTION_DIALECT_UNKNOWN':'PROJECTION_DIALECT_UNSUPPORTED';
  return rejected([failDiagnostic(code,`Requirement IR dialect ${dialect.kind} is not supported by the inventory projection profile`,{path:'/requirementIr',category:'unsupported',relatedIds:dialect.matchedSignals})]);
 }
 const defaultArtifactRef=`dsl/sources/requirements-ir.${frozenHash}.json`;
 const artifactRef=typeof sourceArtifactRef==='string'&&sourceArtifactRef.trim()?sourceArtifactRef.trim():defaultArtifactRef;
 if(artifactRef.startsWith('fixture:'))return rejected([failDiagnostic('PROJECTION_SOURCE_ARTIFACT_INVALID','Projected requirement sources must not claim synthetic fixture provenance',{path:'/sourceArtifactRef'})]);
 const points=requirementPoints(ir);
 if(!points.length)return rejected([failDiagnostic('PROJECTION_IR_NO_SOURCES','The frozen requirement IR carries no user-stated sourceRounds points',{path:'/sourceRounds'})]);
 const active=activeRequirements(ir);
 if(!active.length)return rejected([failDiagnostic('PROJECTION_IR_NO_ACTIVE_REQUIREMENT','At least one active requirement is required for projection',{path:'/requirementIr/requirements'})]);
 const diagnostics=[];
 const spans=locatePointSpans(points,bytes);
 const sourceRefToId=new Map();
 const requirementSources=points.map((point,index)=>{
  let sourceId=`source.r${point.round}.p${point.point}`;
  if(sourceRefToId.has(point.ref)||requirementSourcesHasId(sourceId,points,index))sourceId=`source.r${point.round}.p${point.point}.${index+1}`;
  if(!sourceRefToId.has(point.ref))sourceRefToId.set(point.ref,sourceId);
  return {id:sourceId,kind:'user_stated',artifactRef,contentHash:hashBytes(bytes),span:spans[index],annotations:{round:point.round,point:point.point,sourceRef:point.ref}};
 });
 function requirementSourcesHasId(id,allPoints,currentIndex){return allPoints.slice(0,currentIndex).some((previous,previousIndex)=>`source.r${previous.round}.p${previous.point}`===id);}
 const commerce=commerceSkeleton();
 const h16=frozenHash.slice(0,16);
 const domainId=`domain.projection.${h16}`;
 const bundleId=`bundle.projection.inventory.${h16}`;
 const decisionId=commerce.decisions[0].id;
 const domain=structuredClone(commerce.candidate.domain);
 const rewritableBindings=structuredClone(commerce.candidate.bindings);
 rewriteSourceReferences(domain,rewritableBindings);
 const fixtureSourceOriginal=domain.sources.find(source=>source.id===COMMERCE_LEGACY_SOURCE_ID);
 const fixtureSource={
  ...(fixtureSourceOriginal?structuredClone(fixtureSourceOriginal):{id:COMMERCE_FIXTURE_SOURCE_ID,kind:'model_inferred'}),
  id:COMMERCE_FIXTURE_SOURCE_ID,
  kind:'model_inferred',
  artifactRef:COMMERCE_FIXTURE_ARTIFACT_REF,
  contentHash:hashBytes(commerce.serialized),
  span:{startByte:0,endByte:Buffer.byteLength(commerce.serialized,'utf8')},
  annotations:{...(fixtureSourceOriginal?.annotations??{}),origin:COMMERCE_FIXTURE_ORIGIN,sourceRef:'server/dsl/commerce/fixture.mjs'},
 };
 domain.id=domainId;
 domain.revision=1;
 domain.sources=[...domain.sources.map(source=>source.id===COMMERCE_LEGACY_SOURCE_ID?fixtureSource:source),...requirementSources];
 const {nodes:requirementNodes,qualitySignals,gaps}=requirementNodesFor(ir,sourceRefToId,diagnostics);
 domain.nodes=[...domain.nodes,...requirementNodes];
 domain.qualityRequirements=[];
 domain.uncompiled=[];
 domain.decisions=[];
 const qualitySignalsValue=qualitySignals;
 const projectionMeta={
  schema:PROJECTION_SCHEMA,
  profile:{id:INVENTORY_PROJECTION_PROFILE,version:INVENTORY_PROJECTION_VERSION,profileConfigId:profileConfig&&typeof profileConfig==='object'&&typeof profileConfig.id==='string'?profileConfig.id:null},
  requirementIrSchema:typeof ir.schema==='string'?ir.schema:INVENTORY_REQUIREMENT_IR_SCHEMA,
  requirementIrHash:frozenHash,
  requirementIrFrozenAt:typeof ir.frozenAt==='string'?ir.frozenAt:null,
  sourceArtifact:{artifactRef,contentHash:hashBytes(bytes),byteLength:bytes.length},
  requirementCount:active.length,
  sourceCount:requirementSources.length,
  gapCount:gaps.length,
  qualitySignals:qualitySignalsValue,
  gaps,
 };
 if(typeof generatedAt==='string')projectionMeta.generatedAt=generatedAt;
 domain.annotations={...domain.annotations,projection:projectionMeta};
 const acceptance=structuredClone(commerce.candidate.acceptance);
 acceptance.domainRef={documentId:domainId};
 const bindings=rewritableBindings;
 bindings.domainRef={documentId:domainId};
 const preliminary={domain,acceptance,bindings,bundle:{schema:'aisep-compilation-bundle/1',id:bundleId,documents:[],scopeRef:`scope.projection.${h16}`,baselineRef:`baseline.fixture.projection.${h16}`,templateLockRef:null}};
 let trust;
 try{trust=deriveInventoryTrustObjects(preliminary,frozenHash);}
 catch(error){return rejected([failDiagnostic(typeof error?.code==='string'?error.code:'PROJECTION_TRUST_INVALID',error?.message??String(error),{path:'/candidate'})]);}
 let sealed;
 try{sealed=sealProjection(preliminary,{scope:trust.scope,baseline:trust.baseline,decisions:trust.decisions});}
 catch(error){return rejected([failDiagnostic(typeof error?.code==='string'?error.code:'PROJECTION_SEAL_FAILED',error?.message??String(error),{path:'/candidate'})]);}
 const candidateDiagnostics=validateCandidate(sealed);
 if(candidateDiagnostics.length)return rejected(candidateDiagnostics);
 const capabilityMap=new Map(trust.capabilities);
 const compilation=compileRequirements(sealed,{scope:trust.scope,baseline:trust.baseline,decisionStore:new Map(trust.decisions.map(decision=>[decision.id,decision])),capabilities:capabilityMap,versions:trust.versions});
 const coverage=buildProjectionCoverage({requirementIr:ir,candidate:sealed,compilation,acceptance:sealed.acceptance,scope:trust.scope,baseline:trust.baseline,frozenHash,generatedAt});
 const contentHash=hashBytes(bytes);
 const candidateHash=hash(sealed);
 const sourceArtifact={artifactRef,contentHash,byteLength:bytes.length};
 const requirementIrSchema=typeof ir.schema==='string'?ir.schema:INVENTORY_REQUIREMENT_IR_SCHEMA;
 const requirementIrFrozenAt=typeof ir.frozenAt==='string'?ir.frozenAt:null;
 const provenance={requirementIrSchema,requirementIrHash:frozenHash,requirementIrFrozenAt,sourceArtifact:{...sourceArtifact},projectionProfile:{id:INVENTORY_PROJECTION_PROFILE,version:INVENTORY_PROJECTION_VERSION},generatedAt:typeof generatedAt==='string'?generatedAt:null,candidateHash,projectionSchema:PROJECTION_SCHEMA,sealed:true};
 const identity={
  schema:PROJECTION_SCHEMA,
  status:'projected',
  profile:{id:INVENTORY_PROJECTION_PROFILE,version:INVENTORY_PROJECTION_VERSION,profileConfigId:typeof profileConfig?.id==='string'?profileConfig.id:null},
  requirementIr:{schema:requirementIrSchema,hash:frozenHash,frozenAt:requirementIrFrozenAt,contentHash,byteLength:bytes.length},
  sourceArtifact:{...sourceArtifact},
  generatedAt:typeof generatedAt==='string'?generatedAt:null,
  candidateHash,
  provenance,
  ids:{domain:sealed.domain.id,acceptance:sealed.acceptance.id,bindings:sealed.bindings.id,bundle:sealed.bundle.id,scope:trust.scope.id,baseline:trust.baseline.id,decision:trust.decisions[0].id},
  execution:{mode:trust.scope.mode,rootNodeIds:[...trust.scope.rootNodeIds],commandIds:[...trust.scope.commandIds],readiness:coverage.executionScope.readiness},
  counts:{sources:sealed.domain.sources.length,requirementSources:requirementSources.length,fixtureSources:sealed.domain.sources.length-requirementSources.length,nodes:sealed.domain.nodes.length,requirementNodes:requirementNodes.length,commands:trust.scope.commandIds.length,gaps:gaps.length,qualitySignals:qualitySignals.length,acceptanceSpecs:sealed.acceptance.specs.length},
  qualitySignals:qualitySignalsValue.map(signal=>structuredClone(signal)),
 };
 return {schema:PROJECTION_SCHEMA,candidate:sealed,coverage,gaps,qualitySignals:qualitySignalsValue,diagnostics,identity};
}

/**
 * Rebuild the inventory fixture-policy trust records from the projected candidate content and
 * the registered commerce skeleton. Verifies the projection provenance and every derived pin
 * before returning; a tampered candidate or a different frozen IR hash throws a coded error.
 *
 * @param {object} candidate sealed inventory projection candidate
 * @param {object} options
 * @param {Buffer|string} [options.requirementIrRaw] frozen IR bytes (byte-level provenance check)
 * @param {string} options.frozenHash frozen IR content hash
 * @param {object} [options.profileConfig] registered template profile config (recorded selection only)
 */
export function inventoryProjectionTrust(candidate,{requirementIrRaw,frozenHash,profileConfig}={}){
 if(!candidate||typeof candidate!=='object'||Array.isArray(candidate))throw projectionError('PROJECTION_TRUST_INVALID','a sealed inventory projection candidate object is required');
 if(typeof frozenHash!=='string'||!/^[a-f0-9]{64}$/.test(frozenHash))throw projectionError('PROJECTION_IR_NOT_FROZEN','a frozen 64-hex requirement IR hash is required for trust derivation');
 const domain=candidate.domain;
 if(!domain||typeof domain!=='object')throw projectionError('PROJECTION_TRUST_INVALID','candidate domain document is required');
 const projection=domain.annotations?.projection;
 if(!projection||projection.schema!==PROJECTION_SCHEMA)throw projectionError('PROJECTION_TRUST_INVALID','candidate carries no requirement projection provenance');
 if(projection.profile?.id!==INVENTORY_PROJECTION_PROFILE)throw projectionError('PROJECTION_TRUST_INVALID','candidate was not projected with the inventory profile');
 if(projection.requirementIrHash!==frozenHash)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate provenance pins a different requirement IR hash');
 if(domain.id!==`domain.projection.${frozenHash.slice(0,16)}`)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate domain identity is not derived from the frozen requirement IR hash');
 const sourceArtifact=projection.sourceArtifact;
 if(!sourceArtifact||typeof sourceArtifact.artifactRef!=='string'||!sourceArtifact.artifactRef||sourceArtifact.artifactRef.startsWith('fixture:'))throw projectionError('PROJECTION_TRUST_INVALID','candidate source artifact must be a non-fixture project artifact');
 const projectedSources=asList(domain.sources).filter(source=>source?.kind==='user_stated'&&REQUIREMENT_SOURCE_ID_RE.test(String(source?.id)));
 if(!projectedSources.length)throw projectionError('PROJECTION_TRUST_INVALID','candidate carries no frozen-IR derived requirement sources');
 for(const source of projectedSources){
  if(source.artifactRef!==sourceArtifact.artifactRef)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate requirement source artifact does not match its projection provenance');
  if(source.contentHash!==sourceArtifact.contentHash)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate requirement source content hash does not match its projection provenance');
 }
 if(requirementIrRaw!==undefined&&requirementIrRaw!==null&&(Buffer.isBuffer(requirementIrRaw)||typeof requirementIrRaw==='string'||requirementIrRaw instanceof Uint8Array)){
  const bytes=rawBytes(requirementIrRaw);
  if(hashBytes(bytes)!==sourceArtifact.contentHash)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate sources do not pin the supplied frozen requirement IR bytes');
  if(sourceArtifact.byteLength!==bytes.length)throw projectionError('PROJECTION_TRUST_MISMATCH','candidate sources were projected from different requirement IR bytes');
  for(const source of projectedSources){
   const start=source.span?.startByte;const end=source.span?.endByte;
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>bytes.length)throw projectionError('PROJECTION_TRUST_MISMATCH',`candidate requirement source span is invalid: ${source.id}`);
  }
 }
 const trust=deriveInventoryTrustObjects(candidate,frozenHash);
 const bundle=candidate.bundle;
 if(!bundle||typeof bundle!=='object')throw projectionError('PROJECTION_TRUST_INVALID','candidate compilation bundle is required');
 if(bundle.scopeRef?.id!==trust.scope.id||bundle.scopeRef?.contentHash!==hash(trust.scope))throw projectionError('PROJECTION_TRUST_MISMATCH','candidate scope pin does not match the derived inventory fixture scope');
 if(bundle.baselineRef?.id!==trust.baseline.id||bundle.baselineRef?.contentHash!==hash(trust.baseline))throw projectionError('PROJECTION_TRUST_MISMATCH','candidate baseline pin does not match the derived inventory fixture baseline');
 if(hash(domain.decisions)!==hash(trust.decisions))throw projectionError('PROJECTION_TRUST_MISMATCH','candidate decisions do not match the derived inventory fixture-policy decisions');
 const documents=new Map(asList(bundle.documents).map(document=>[document.kind,document]));
 for(const [kind,document] of [['domain',domain],['acceptance',candidate.acceptance],['bindings',candidate.bindings]]){
  if(!document)throw projectionError('PROJECTION_TRUST_INVALID',`candidate ${kind} document is required`);
  const pinned=documents.get(kind);
  if(!pinned||pinned.id!==document.id||pinned.revision!==document.revision||pinned.contentHash!==hash(document))throw projectionError('PROJECTION_TRUST_MISMATCH',`candidate ${kind} document pin does not match its sealed content`);
  if(typeof document.domainRef?.documentId==='string'&&document.domainRef.documentId!==domain.id)throw projectionError('PROJECTION_TRUST_MISMATCH',`candidate ${kind} domain reference does not match the sealed domain identity`);
 }
 return trust;
}
