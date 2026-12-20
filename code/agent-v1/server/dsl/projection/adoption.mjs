// Controlled (user_event) adoption re-sealing for projection candidates.
//
// A fixture-policy projection candidate cannot be adopted as trusted project policy by
// simply swapping decision authority: its acceptance specs' oracles point at the fixture
// decision, its bundle pins the fixture scope/baseline, and its domain decisions pin the
// fixture-policy decision. This module performs the deterministic re-sealing step between a
// user confirmation and `workspace.adoptControlledCandidate`:
//
//   fixture projection candidate + confirmation
//     -> controlled scope (same id/roots/commands, mode='controlled')
//     -> project baseline (all semantic objects adopted by one user_event decision)
//     -> user_event decision (targets pin every semantic object and acceptance spec)
//     -> re-sealed candidate (decisions, oracle refs, bundle pins)
//
// Trust is derived here; the caller (confirmation service) records it and hands the sealed
// candidate to the workspace adoption path, which re-compiles under that exact trust. This
// module is pure (no I/O, no clock, no randomness) and never mutates its base candidate.
import {hash, objectSemanticHash, pin} from '../hash.mjs';
import {ID_PATTERN, validateCandidate} from '../schema.mjs';
import {projectionFixtureTrust} from './requirement-domain.mjs';
import {documentPin, domainSemanticObjects} from './seal.mjs';

export const CONTROLLED_ADOPTION_SCHEMA='aisep-controlled-adoption/1';

const asList=value=>Array.isArray(value)?value:[];
const isPlainObject=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const ID_RE=new RegExp(ID_PATTERN);
const CONFIRMATION_FIELDS=Object.freeze(['id','confirmedBy','confirmedAt','note','requirementIrHash']);
const CONFIRMATION_ID_RE=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const CANONICAL_ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const FROZEN_HASH_RE=/^[a-f0-9]{64}$/;

function fail(code,message){const error=new Error(`${code}: ${message}`);error.code=code;throw error;}
function frozenHashOf(frozenHash){
 if(typeof frozenHash!=='string'||!FROZEN_HASH_RE.test(frozenHash))fail('CONTROLLED_FROZEN_HASH_INVALID','a frozen 64-hex requirement IR hash is required');
 return frozenHash;
}
function validateConfirmation(confirmation,frozenHash){
 if(!isPlainObject(confirmation))fail('CONTROLLED_CONFIRMATION_INVALID','confirmation must be a closed JSON object');
 const missing=CONFIRMATION_FIELDS.filter(key=>!Object.hasOwn(confirmation,key));
 if(missing.length)fail('CONTROLLED_CONFIRMATION_INVALID',`confirmation is missing required field(s): ${missing.join(', ')}`);
 const unexpected=Object.keys(confirmation).filter(key=>!CONFIRMATION_FIELDS.includes(key));
 if(unexpected.length)fail('CONTROLLED_CONFIRMATION_FIELD_INVALID',`confirmation accepts only ${CONFIRMATION_FIELDS.join('/')}; unexpected ${unexpected.join(', ')}`);
 const {id,confirmedBy,confirmedAt,note,requirementIrHash}=confirmation;
 if(typeof id!=='string'||!CONFIRMATION_ID_RE.test(id))fail('CONTROLLED_CONFIRMATION_ID_INVALID','confirmation id must be 1-96 chars of [A-Za-z0-9._:-] starting with alphanumeric');
 if(typeof confirmedBy!=='string'||!confirmedBy.trim()||confirmedBy.length>200)fail('CONTROLLED_CONFIRMATION_INVALID','confirmedBy must be a bounded nonempty string');
 if(typeof confirmedAt!=='string'||!CANONICAL_ISO.test(confirmedAt)||new Date(confirmedAt).toISOString()!==confirmedAt)fail('CONTROLLED_CONFIRMATION_TIME_INVALID','confirmedAt must be a canonical ISO-8601 UTC timestamp');
 if(typeof note!=='string'||note.length>1024)fail('CONTROLLED_CONFIRMATION_INVALID','note must be a bounded string');
 if(typeof requirementIrHash!=='string'||requirementIrHash!==frozenHash)fail('CONTROLLED_REQUIREMENT_HASH_MISMATCH','confirmation.requirementIrHash must equal the frozen requirement IR hash being adopted');
 return {id,confirmedBy:confirmedBy.trim(),confirmedAt,note,requirementIrHash};
}

/** Acceptance specs cloned with the controlled decision as their oracle decision. */
function controlledSpecs(candidate,decisionId){
 const acceptance=candidate?.acceptance;
 if(!acceptance||!Array.isArray(acceptance.specs))fail('CONTROLLED_BASE_INVALID','base candidate must carry an acceptance document with specs');
 return acceptance.specs.map(spec=>{
  if(!isPlainObject(spec)||!isPlainObject(spec.oracle))fail('CONTROLLED_BASE_INVALID','every acceptance spec requires an oracle');
  return {...structuredClone(spec),oracle:{...structuredClone(spec.oracle),decisionRefs:[decisionId]}};
 });
}

/** Strict provenance check of the base candidate; returns its fixture-policy trust. */
function verifyBaseCandidate(baseCandidate,{frozenHash,requirementIrRaw}){
 if(!isPlainObject(baseCandidate))fail('CONTROLLED_BASE_INVALID','baseCandidate must be a sealed projection candidate object');
 try{
  return projectionFixtureTrust(baseCandidate,{requirementIrRaw,frozenHash});
 }catch(error){
  if(typeof error?.code==='string')throw error;
  fail('CONTROLLED_BASE_INVALID',error?.message??String(error));
 }
}
function decisionIdOf(frozenHash,confirmationId){return `decision.user.${frozenHash.slice(0,16)}.${confirmationId}`;}

/**
 * Derive the controlled adoption trust records (controlled scope, project baseline, single
 * user_event decision) for an already sealed projection candidate.
 *
 * The decision targets are computed only after every acceptance spec's oracle has been
 * pointed at the new decision, because `oracle.decisionRefs` participates in the spec's
 * semantic hash. Throws a coded error on invalid input; never returns partial trust.
 *
 * @param {object} baseCandidate sealed fixture-policy projection candidate
 * @param {object} options
 * @param {string} options.frozenHash frozen requirement IR content hash the candidate pins
 * @param {object} options.confirmation {id,confirmedBy,confirmedAt,note,requirementIrHash}
 * @param {Buffer|string} [options.requirementIrRaw] frozen IR bytes for byte-level provenance
 */
export function deriveControlledTrust(baseCandidate,{frozenHash,confirmation,requirementIrRaw}={}){
 const frozen=frozenHashOf(frozenHash);
 const normalized=validateConfirmation(confirmation,frozen);
 if(isPlainObject(baseCandidate)){
  // Re-adoption is rejected before provenance re-derivation so the reason is explicit.
  const existing=asList(baseCandidate.domain?.decisions);
  const expectedId=decisionIdOf(frozen,normalized.id);
  if(existing.some(decision=>decision?.id===expectedId))fail('CONTROLLED_DECISION_CONFLICT',`The candidate already carries the derived controlled decision ${expectedId}`);
  if(existing.some(decision=>decision?.authority==='user_event'))fail('CONTROLLED_ALREADY_ADOPTED','The candidate already carries a user_event adoption decision; controlled adoption is not repeated on an adopted candidate');
 }
 const baseTrust=verifyBaseCandidate(baseCandidate,{frozenHash:frozen,requirementIrRaw});
 const domain=baseCandidate.domain;
 const scopeId=baseTrust.scope.id;
 const decisionId=decisionIdOf(frozen,normalized.id);
 const baselineId=`baseline.controlled.${frozen.slice(0,16)}.${normalized.id}`;
 if(!ID_RE.test(decisionId))fail('CONTROLLED_CONFIRMATION_ID_INVALID','confirmation id produces an invalid controlled decision identity');
 const scope={...structuredClone(baseTrust.scope),mode:'controlled'};
 const specs=controlledSpecs(baseCandidate,decisionId);
 const objects=domainSemanticObjects(domain);
 const targets=[...objects,...specs].map(object=>({objectId:object.id,semanticHash:objectSemanticHash(object)}));
 const candidateHash=hash(baseCandidate);
 const decision={
  id:decisionId,
  revision:1,
  statement:`User confirmed controlled adoption of candidate ${candidateHash} for scope ${scopeId}; not business acceptance. Frozen requirement IR ${frozen}.`,
  scopeId,
  targets,
  sourceRefs:asList(domain.sources).map(source=>source.id),
  authority:'user_event',
  status:'recorded',
  annotations:{confirmationRef:normalized.id,confirmedBy:normalized.confirmedBy,note:normalized.note,confirmedAt:normalized.confirmedAt,requirementIrHash:frozen},
 };
 const baseline={
  schema:'aisep-adoption-baseline/1',
  id:baselineId,
  revision:1,
  mode:'project',
  scopeId,
  domainRef:{documentId:domain.id},
  entries:objects.map(object=>({objectId:object.id,semanticHash:objectSemanticHash(object),state:'adopted',decisionRefs:[decisionId]})),
  decisionRefs:[decisionId],
  annotations:{confirmationRef:normalized.id,confirmedAt:normalized.confirmedAt,requirementIrHash:frozen},
 };
 return {schema:CONTROLLED_ADOPTION_SCHEMA,scope,baseline,decisions:[decision],decision,decisionId,baselineId,confirmation:normalized,baseCandidateHash:candidateHash};
}

/** Structural and semantic verification of trust records before they are pinned into a candidate. */
function verifyControlledTrust(baseCandidate,{frozenHash,trust}){
 if(!isPlainObject(trust))fail('CONTROLLED_TRUST_INVALID','controlled trust object is required');
 const {scope,baseline,decisions,decision,decisionId,baselineId}=trust;
 if(!isPlainObject(scope)||scope.mode!=='controlled')fail('CONTROLLED_TRUST_INVALID',"controlled trust scope must have mode 'controlled'");
 if(!isPlainObject(baseline)||baseline.mode!=='project')fail('CONTROLLED_TRUST_INVALID',"controlled trust baseline must have mode 'project'");
 if(baseline.scopeId!==scope.id)fail('CONTROLLED_TRUST_INVALID','controlled baseline must name the controlled scope');
 if(!Array.isArray(decisions)||decisions.length!==1||!isPlainObject(decision)||decisions[0].id!==decision.id)fail('CONTROLLED_TRUST_INVALID','controlled trust must carry exactly the derived decision');
 if(typeof decisionId==='string'&&decision.id!==decisionId)fail('CONTROLLED_TRUST_INVALID','controlled decision identity differs from its declared id');
 if(typeof baselineId==='string'&&baseline.id!==baselineId)fail('CONTROLLED_TRUST_INVALID','controlled baseline identity differs from its declared id');
 if(decision.authority!=='user_event'||decision.status!=='recorded'||decision.scopeId!==scope.id)fail('CONTROLLED_TRUST_INVALID','controlled decision must be a recorded user_event decision in the controlled scope');
 if(baseline.domainRef?.documentId!==baseCandidate.domain.id)fail('CONTROLLED_TRUST_INVALID','controlled baseline must reference the adopted domain identity');
 // Every baseline entry must pin the exact base semantics and be adopted by this decision.
 const objects=new Map(domainSemanticObjects(baseCandidate.domain).map(object=>[object.id,object]));
 for(const entry of asList(baseline.entries)){
  const object=objects.get(entry.objectId);
  if(!object||entry.semanticHash!==objectSemanticHash(object)||entry.state!=='adopted'||!asList(entry.decisionRefs).includes(decision.id))fail('CONTROLLED_TRUST_INVALID',`controlled baseline entry does not pin the adopted semantics: ${entry.objectId}`);
 }
 if(entriesCount(baseline)!==objects.size)fail('CONTROLLED_TRUST_INVALID','controlled baseline must carry exactly one adopted entry per semantic object');
 // Decision targets must pin every semantic object and every spec *after* oracle refs are set.
 const specs=controlledSpecs(baseCandidate,decision.id);
 const expectedTargets=[...objects.values(),...specs].map(object=>({objectId:object.id,semanticHash:objectSemanticHash(object)}));
 const targets=asList(decision.targets);
 if(targets.length!==expectedTargets.length)fail('CONTROLLED_TRUST_INVALID','controlled decision must pin every semantic object and acceptance spec');
 const byId=new Map(targets.map(target=>[target?.objectId,target?.semanticHash]));
 for(const expected of expectedTargets)if(byId.get(expected.objectId)!==expected.semanticHash)fail('CONTROLLED_TRUST_INVALID',`controlled decision target is stale or missing: ${expected.objectId}`);
 return trust;
}
function entriesCount(baseline){return asList(baseline?.entries).length;}

/**
 * Re-seal a projection candidate as a controlled-adoption candidate under derived trust.
 *
 * Sets `domain.decisions` to the user_event decision, points every acceptance oracle at it
 * (assertions and expectedHash are untouched), re-pins the three bundle documents and binds
 * `scopeRef`/`baselineRef` to the exact controlled scope/project baseline.
 *
 * @param {object} baseCandidate sealed fixture-policy projection candidate
 * @param {object} options
 * @param {string} options.frozenHash frozen requirement IR content hash
 * @param {object} options.trust trust object from `deriveControlledTrust`
 * @returns {object} sealed controlled-adoption candidate
 */
export function sealControlledCandidate(baseCandidate,{frozenHash,trust}={}){
 const frozen=frozenHashOf(frozenHash);
 verifyBaseCandidate(baseCandidate,{frozenHash:frozen});
 const controlled=verifyControlledTrust(baseCandidate,{frozenHash:frozen,trust});
 const sealed=structuredClone(baseCandidate);
 const decisionId=controlled.decision.id;
 sealed.domain.decisions=[structuredClone(controlled.decision)];
 for(const spec of asList(sealed.acceptance.specs)){
  if(!isPlainObject(spec.oracle))fail('CONTROLLED_BASE_INVALID','every acceptance spec requires an oracle');
  spec.oracle.decisionRefs=[decisionId];
 }
 sealed.acceptance.domainRef={documentId:sealed.domain.id};
 sealed.bindings.domainRef={documentId:sealed.domain.id};
 sealed.bundle={
  schema:'aisep-compilation-bundle/1',
  id:sealed.bundle?.id??`bundle.${sealed.domain.id}`,
  documents:[['domain',sealed.domain],['acceptance',sealed.acceptance],['bindings',sealed.bindings]].map(([kind,document])=>({...documentPin(document),kind})),
  scopeRef:pin(controlled.scope),
  baselineRef:pin(controlled.baseline),
  templateLockRef:sealed.bundle?.templateLockRef??null,
 };
 const diagnostics=validateCandidate(sealed);
 if(diagnostics.length)fail('CONTROLLED_SEAL_INVALID',`controlled candidate does not match the closed contract: ${[...new Set(diagnostics.map(item=>item.code))].join(', ')}`);
 return sealed;
}

/**
 * One-call controlled adoption: derive trust, seal the candidate, and describe the exact
 * confirmation the caller must persist. Invalid input is reported with coded diagnostics
 * instead of throwing, so a confirmation service can return an auditable rejection.
 */
export function buildControlledAdoption(baseCandidate,{frozenHash,confirmation,requirementIrRaw}={}){
 try{
  const trust=deriveControlledTrust(baseCandidate,{frozenHash,confirmation,requirementIrRaw});
  const candidate=sealControlledCandidate(baseCandidate,{frozenHash,trust});
  return {
   schema:CONTROLLED_ADOPTION_SCHEMA,
   candidate,
   trust,
   confirmation:{id:trust.confirmation.id,confirmedBy:trust.confirmation.confirmedBy,confirmedAt:trust.confirmation.confirmedAt,note:trust.confirmation.note,requirementIrHash:trust.confirmation.requirementIrHash,candidateHash:hash(candidate)},
   diagnostics:[],
   rejected:false,
  };
 }catch(error){
  return {
   schema:CONTROLLED_ADOPTION_SCHEMA,
   candidate:null,
   trust:null,
   confirmation:null,
   diagnostics:[{code:typeof error?.code==='string'?error.code:'CONTROLLED_ADOPTION_INVALID',severity:'error',category:'invalid',objectId:'',path:'',sourceRefs:[],relatedIds:[],message:error?.message??String(error)}],
   rejected:true,
  };
 }
}
